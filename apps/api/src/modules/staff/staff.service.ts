import { Injectable } from '@nestjs/common';
import { parse as parseCsv } from 'csv-parse/sync';
import {
  advanceSchema,
  createStaffSchema,
  salaryComponentsSchema,
  salaryRevisionSchema,
  updateStaffSchema,
} from '@school/shared';
import { DbService, Tx } from '../../db/db.service';
import { audit } from '../../common/audit';
import { SchoolAuth, can } from '../../common/auth';
import { badRequest, forbidden, notFound, parse } from '../../common/errors';
import { decryptField, encryptField } from '../../common/crypto';
import type { UploadedFile } from '../students/students.service';

const cnicKey = (schoolId: string) => `${schoolId}:staff-cnic`;
const bankKey = (schoolId: string) => `${schoolId}:staff-bank`;
const n = (v: unknown) => Number(v ?? 0);
const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => '\\' + c);

export const canSeeSalary = (auth: SchoolAuth) =>
  can(auth, 'staff.manage') || can(auth, 'payroll.prepare') || can(auth, 'payroll.approve');

async function nextEmployeeCode(tx: Tx) {
  await tx.query(
    `INSERT INTO number_sequences (school_id, key, prefix, pad, next_value) VALUES (app_current_school(), 'staff', 'EMP-', 4, 1)
     ON CONFLICT (school_id, key) DO NOTHING`,
  );
  // Skip codes already used (e.g. typed by hand) so the sequence never collides.
  for (;;) {
    const r = await tx.one(
      `UPDATE number_sequences SET next_value = next_value + 1 WHERE key = 'staff' RETURNING prefix, pad, next_value - 1 AS value`,
    );
    const code = `${r!.prefix}${String(r!.value).padStart(r!.pad, '0')}`;
    const used = await tx.one(`SELECT 1 FROM staff WHERE employee_code = $1`, [code]);
    if (!used) return code;
  }
}

const STAFF_COLS = `s.id, s.employee_code AS "employeeCode", s.full_name AS "fullName", s.gender, s.phone, s.email,
  s.cnic_last4 AS "cnicLast4", s.designation, s.department, to_char(s.joining_date,'YYYY-MM-DD') AS "joiningDate",
  to_char(s.leaving_date,'YYYY-MM-DD') AS "leavingDate", s.status, s.bank_name AS "bankName", s.bank_last4 AS "bankLast4",
  s.address, s.notes, s.user_id AS "userId", s.created_at AS "createdAt"`;

/** Basic salary in effect on a date (latest revision on or before it; else the first revision). */
export const BASIC_ON = (dateParam: string) => `COALESCE(
  (SELECT r.basic FROM salary_revisions r WHERE r.staff_id = s.id AND r.effective_from <= ${dateParam} ORDER BY r.effective_from DESC LIMIT 1),
  (SELECT r.basic FROM salary_revisions r WHERE r.staff_id = s.id ORDER BY r.effective_from ASC LIMIT 1), 0)`;

type CreateInput = ReturnType<typeof createStaffSchema.parse>;

@Injectable()
export class StaffService {
  constructor(private db: DbService) {}

  async list(auth: SchoolAuth, q: Record<string, string>) {
    const salary = canSeeSalary(auth);
    return this.db.tenant(auth.schoolId, async (tx) => {
      const where: string[] = [];
      const params: unknown[] = [];
      if (q.q?.trim()) {
        params.push(`%${escapeLike(q.q.trim().toLowerCase())}%`);
        where.push(`(lower(s.full_name) LIKE $${params.length} OR lower(s.employee_code) LIKE $${params.length} OR s.phone LIKE $${params.length})`);
      }
      if (q.status && q.status !== 'all') {
        params.push(q.status);
        where.push(`s.status = $${params.length}`);
      } else if (!q.status) where.push(`s.status <> 'left'`);
      if (q.department?.trim()) {
        params.push(q.department.trim());
        where.push(`s.department = $${params.length}`);
      }
      const rows = await tx.query(
        `SELECT ${STAFF_COLS}${salary ? `, ${BASIC_ON('CURRENT_DATE')} AS basic,
           (SELECT COALESCE(sum(amount - recovered),0) FROM staff_advances a WHERE a.staff_id = s.id AND a.status = 'open') AS "advanceDue"` : ''}
         FROM staff s ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
         ORDER BY s.status = 'left', s.full_name LIMIT 1000`,
        params,
      );
      const counts = await tx.one(
        `SELECT count(*) FILTER (WHERE status = 'active') AS active, count(*) FILTER (WHERE status = 'on_leave') AS "onLeave",
                count(*) FILTER (WHERE status = 'left') AS "left" FROM staff`,
      );
      const departments = await tx.query(`SELECT DISTINCT department FROM staff WHERE department IS NOT NULL ORDER BY 1`);
      return {
        items: rows.map((r) => (salary ? { ...r, basic: n(r.basic), advanceDue: n(r.advanceDue) } : r)),
        counts: { active: n(counts!.active), onLeave: n(counts!.onLeave), left: n(counts!.left) },
        departments: departments.map((d) => d.department),
        canSeeSalary: salary,
      };
    });
  }

  private async insert(tx: Tx, auth: SchoolAuth, p: CreateInput) {
    if (p.userId) {
      const u = await tx.one(`SELECT 1 FROM users WHERE id = $1`, [p.userId]);
      if (!u) throw badRequest('That user account was not found');
    }
    const code = await nextEmployeeCode(tx);
    const row = await tx.one(
      `INSERT INTO staff (school_id, employee_code, user_id, full_name, gender, phone, email, cnic_enc, cnic_last4, designation,
         department, joining_date, bank_name, bank_account_enc, bank_last4, address, notes, created_by)
       VALUES (app_current_school(), $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17) RETURNING id, employee_code AS "employeeCode"`,
      [
        code, p.userId ?? null, p.fullName, p.gender, p.phone, p.email,
        encryptField(cnicKey(auth.schoolId), p.cnic), p.cnic ? p.cnic.slice(-4) : null,
        p.designation, p.department, p.joiningDate, p.bankName,
        encryptField(bankKey(auth.schoolId), p.bankAccount), p.bankAccount ? p.bankAccount.slice(-4) : null,
        p.address, p.notes, auth.userId,
      ],
    );
    await tx.query(
      `INSERT INTO salary_revisions (school_id, staff_id, basic, effective_from, reason, created_by)
       VALUES (app_current_school(), $1, $2, $3, 'Joining salary', $4)`,
      [row!.id, p.basic, p.joiningDate, auth.userId],
    );
    return row!;
  }

  async create(auth: SchoolAuth, input: unknown) {
    const p = parse(createStaffSchema, input);
    return this.db.tenant(auth.schoolId, async (tx) => {
      const row = await this.insert(tx, auth, p);
      await audit(tx, auth, { action: 'staff.create', entity: 'staff', entityId: row.id, after: { ...p, cnic: undefined, bankAccount: undefined } });
      return row;
    });
  }

  async get(auth: SchoolAuth, id: string) {
    const salary = canSeeSalary(auth);
    return this.db.tenant(auth.schoolId, async (tx) => {
      const s = await tx.one(`SELECT ${STAFF_COLS}, s.cnic_enc, s.bank_account_enc FROM staff s WHERE s.id = $1`, [id]);
      if (!s) throw notFound('Staff member not found');
      const { cnic_enc, bank_account_enc, ...staff } = s;
      const manage = can(auth, 'staff.manage');
      const out: any = {
        staff: {
          ...staff,
          // Full CNIC / account only for people who manage staff; others see the last 4 digits.
          cnic: manage ? decryptField(cnicKey(auth.schoolId), cnic_enc) : null,
          bankAccount: manage ? decryptField(bankKey(auth.schoolId), bank_account_enc) : null,
        },
        access: { canManage: manage, canSeeSalary: salary },
      };
      if (salary) {
        const basic = await tx.one(`SELECT ${BASIC_ON('CURRENT_DATE')} AS basic FROM staff s WHERE s.id = $1`, [id]);
        out.salary = {
          basic: n(basic!.basic),
          revisions: (
            await tx.query(
              `SELECT r.id, r.basic, to_char(r.effective_from,'YYYY-MM-DD') AS "effectiveFrom", r.reason, r.created_at AS "createdAt", u.name AS "createdBy"
               FROM salary_revisions r LEFT JOIN users u ON u.id = r.created_by WHERE r.staff_id = $1 ORDER BY r.effective_from DESC`,
              [id],
            )
          ).map((r) => ({ ...r, basic: n(r.basic) })),
          components: (
            await tx.query(`SELECT id, kind, name, amount FROM salary_components WHERE staff_id = $1 AND is_active ORDER BY kind, name`, [id])
          ).map((c) => ({ ...c, amount: n(c.amount) })),
          advances: (
            await tx.query(
              `SELECT id, amount, monthly_recovery AS "monthlyRecovery", recovered, to_char(issued_on,'YYYY-MM-DD') AS "issuedOn", reason, status
               FROM staff_advances WHERE staff_id = $1 ORDER BY issued_on DESC, created_at DESC`,
              [id],
            )
          ).map((a) => ({ ...a, amount: n(a.amount), monthlyRecovery: n(a.monthlyRecovery), recovered: n(a.recovered), remaining: n(a.amount) - n(a.recovered) })),
          payslips: (
            await tx.query(
              `SELECT p.id, r.id AS "runId", r.period, r.status, p.basic, p.allowances, p.bonus, p.deductions + p.extra_deduction AS deductions,
                      p.advance_recovery AS "advanceRecovery", p.net, to_char(r.paid_on,'YYYY-MM-DD') AS "paidOn"
               FROM payslips p JOIN payroll_runs r ON r.id = p.run_id WHERE p.staff_id = $1 AND r.status <> 'cancelled'
               ORDER BY r.period DESC LIMIT 36`,
              [id],
            )
          ).map((p) => ({ ...p, basic: n(p.basic), allowances: n(p.allowances), bonus: n(p.bonus), deductions: n(p.deductions), advanceRecovery: n(p.advanceRecovery), net: n(p.net) })),
        };
      }
      return out;
    });
  }

  async update(auth: SchoolAuth, id: string, input: unknown) {
    const p = parse(updateStaffSchema, input);
    return this.db.tenant(auth.schoolId, async (tx) => {
      const before = await tx.one(`SELECT ${STAFF_COLS} FROM staff s WHERE s.id = $1 FOR UPDATE`, [id]);
      if (!before) throw notFound('Staff member not found');
      const sets: string[] = [];
      const params: unknown[] = [];
      const set = (col: string, v: unknown) => {
        params.push(v);
        sets.push(`${col} = $${params.length}`);
      };
      const map: Record<string, string> = {
        fullName: 'full_name', gender: 'gender', phone: 'phone', email: 'email', designation: 'designation', department: 'department',
        joiningDate: 'joining_date', bankName: 'bank_name', address: 'address', notes: 'notes', userId: 'user_id',
      };
      for (const [k, col] of Object.entries(map)) if ((p as any)[k] !== undefined) set(col, (p as any)[k]);
      if (p.cnic !== undefined) {
        set('cnic_enc', encryptField(cnicKey(auth.schoolId), p.cnic));
        set('cnic_last4', p.cnic ? p.cnic.slice(-4) : null);
      }
      if (p.bankAccount !== undefined) {
        set('bank_account_enc', encryptField(bankKey(auth.schoolId), p.bankAccount));
        set('bank_last4', p.bankAccount ? p.bankAccount.slice(-4) : null);
      }
      if (p.status !== undefined) {
        if (p.status === 'left') {
          if (!p.leavingDate) throw badRequest('Enter the leaving date');
          set('leaving_date', p.leavingDate);
        } else set('leaving_date', null);
        set('status', p.status);
      }
      if (!sets.length) return { ok: true };
      params.push(id);
      await tx.query(`UPDATE staff SET ${sets.join(', ')} WHERE id = $${params.length}`, params);
      await audit(tx, auth, { action: 'staff.update', entity: 'staff', entityId: id, before, after: { ...p, cnic: p.cnic ? '[changed]' : p.cnic, bankAccount: p.bankAccount ? '[changed]' : p.bankAccount } });
      return { ok: true };
    });
  }

  async reviseSalary(auth: SchoolAuth, id: string, input: unknown) {
    const p = parse(salaryRevisionSchema, input);
    return this.db.tenant(auth.schoolId, async (tx) => {
      const s = await tx.one(`SELECT to_char(joining_date,'YYYY-MM-DD') AS j FROM staff WHERE id = $1`, [id]);
      if (!s) throw notFound('Staff member not found');
      if (p.effectiveFrom < s.j) throw badRequest('The new salary cannot start before the joining date');
      const locked = await tx.one(
        `SELECT r.period FROM payslips ps JOIN payroll_runs r ON r.id = ps.run_id
         WHERE ps.staff_id = $1 AND r.status IN ('approved','paid') AND r.period >= to_char($2::date,'YYYY-MM') ORDER BY r.period DESC LIMIT 1`,
        [id, p.effectiveFrom],
      );
      if (locked) throw badRequest(`Payroll for ${locked.period} is already approved. Choose a date after it.`);
      await tx.query(
        `INSERT INTO salary_revisions (school_id, staff_id, basic, effective_from, reason, created_by) VALUES (app_current_school(), $1,$2,$3,$4,$5)
         ON CONFLICT (staff_id, effective_from) DO UPDATE SET basic = EXCLUDED.basic, reason = EXCLUDED.reason, created_by = EXCLUDED.created_by`,
        [id, p.basic, p.effectiveFrom, p.reason, auth.userId],
      );
      await audit(tx, auth, { action: 'staff.salary_revise', entity: 'staff', entityId: id, after: p });
      return { ok: true };
    });
  }

  async saveComponents(auth: SchoolAuth, id: string, input: unknown) {
    const p = parse(salaryComponentsSchema, input);
    return this.db.tenant(auth.schoolId, async (tx) => {
      const s = await tx.one(`SELECT 1 FROM staff WHERE id = $1`, [id]);
      if (!s) throw notFound('Staff member not found');
      const before = await tx.query(`SELECT kind, name, amount FROM salary_components WHERE staff_id = $1 AND is_active`, [id]);
      await tx.query(`DELETE FROM salary_components WHERE staff_id = $1`, [id]);
      for (const c of p.components) {
        await tx.query(`INSERT INTO salary_components (school_id, staff_id, kind, name, amount) VALUES (app_current_school(), $1,$2,$3,$4)`, [id, c.kind, c.name, c.amount]);
      }
      await audit(tx, auth, { action: 'staff.components', entity: 'staff', entityId: id, before: { components: before }, after: p });
      return { ok: true };
    });
  }

  async addAdvance(auth: SchoolAuth, id: string, input: unknown) {
    const p = parse(advanceSchema, input);
    return this.db.tenant(auth.schoolId, async (tx) => {
      const s = await tx.one(`SELECT status FROM staff WHERE id = $1`, [id]);
      if (!s) throw notFound('Staff member not found');
      if (s.status === 'left') throw badRequest('This person has left the school');
      const row = await tx.one(
        `INSERT INTO staff_advances (school_id, staff_id, amount, monthly_recovery, issued_on, reason, created_by)
         VALUES (app_current_school(), $1,$2,$3,$4,$5,$6) RETURNING id`,
        [id, p.amount, p.monthlyRecovery, p.issuedOn, p.reason, auth.userId],
      );
      await audit(tx, auth, { action: 'staff.advance', entity: 'staff', entityId: id, after: p });
      return row;
    });
  }

  async importCsv(auth: SchoolAuth, file: UploadedFile | undefined, dryRun: boolean) {
    if (!file) throw badRequest('Choose a CSV file');
    let records: Record<string, string>[];
    try {
      records = parseCsv(file.buffer, { columns: (h: string[]) => h.map((x) => x.trim().toLowerCase().replace(/\s+/g, '_')), skip_empty_lines: true, trim: true, bom: true });
    } catch {
      throw badRequest('Could not read the CSV file');
    }
    if (records.length === 0) throw badRequest('The file has no rows');
    if (records.length > 1000) throw badRequest('Import at most 1,000 rows at a time');
    const errors: { row: number; message: string }[] = [];
    const valid: CreateInput[] = [];
    records.forEach((r, i) => {
      const row = i + 2;
      const salary = Number(String(r.basic_salary ?? '').replace(/,/g, ''));
      if (!Number.isFinite(salary) || salary < 0) return errors.push({ row, message: 'basic_salary must be a number in rupees' });
      const res = createStaffSchema.safeParse({
        fullName: r.full_name, gender: (r.gender || '').toLowerCase(), phone: r.phone, email: r.email, cnic: r.cnic,
        designation: r.designation, department: r.department, joiningDate: r.joining_date,
        bankName: r.bank_name, bankAccount: r.bank_account, address: r.address, basic: Math.round(salary * 100),
      });
      if (!res.success) return errors.push({ row, message: res.error.issues.map((x) => `${x.path.join('.') || 'row'}: ${x.message}`).join('; ') });
      valid.push(res.data);
    });
    if (dryRun || errors.length) return { dryRun: true, total: records.length, valid: valid.length, errors, imported: 0 };
    return this.db.tenant(auth.schoolId, async (tx) => {
      for (const p of valid) await this.insert(tx, auth, p);
      await audit(tx, auth, { action: 'staff.import', entity: 'staff', after: { count: valid.length } });
      return { dryRun: false, total: records.length, valid: valid.length, errors: [], imported: valid.length };
    });
  }

  assertSalary(auth: SchoolAuth) {
    if (!canSeeSalary(auth)) throw forbidden();
  }
}
