import { Injectable } from '@nestjs/common';
import { parse as parseCsv } from 'csv-parse/sync';
import {
  concessionSchema,
  createPaymentSchema,
  feeHeadSchema,
  feeSettingsSchema,
  feeStructureSchema,
  generateInvoicesSchema,
  invoiceListQuerySchema,
  lateFeeSchema,
  paymentListQuerySchema,
  reversePaymentSchema,
  voidInvoiceSchema,
} from '@school/shared';
import { DbService, Tx } from '../../db/db.service';
import { audit } from '../../common/audit';
import { SchoolAuth, can } from '../../common/auth';
import { badRequest, forbidden, notFound, parse } from '../../common/errors';
import type { UploadedFile } from '../students/students.service';

const rs = (paisa: number | string) => `Rs. ${(Number(paisa) / 100).toLocaleString('en-PK', { maximumFractionDigits: 2 })}`;
const n = (v: unknown) => Number(v ?? 0);
const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => '\\' + c);

const monthBounds = (period: string) => {
  const [y, m] = period.split('-').map(Number);
  const first = `${period}-01`;
  const last = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  return { first, last, year: y, month: m };
};

/** Local "today" in the school's time zone (YYYY-MM-DD). */
async function schoolToday(tx: Tx) {
  const r = await tx.one(
    `SELECT to_char((now() AT TIME ZONE (SELECT timezone FROM schools WHERE id = app_current_school()))::date, 'YYYY-MM-DD') AS d`,
  );
  return r!.d as string;
}

async function nextNumber(tx: Tx, key: string, prefix: string) {
  await tx.query(
    `INSERT INTO number_sequences (school_id, key, prefix, pad, next_value) VALUES (app_current_school(), $1, $2, 6, 1)
     ON CONFLICT (school_id, key) DO NOTHING`,
    [key, prefix],
  );
  const r = await tx.one(
    `UPDATE number_sequences SET next_value = next_value + 1 WHERE key = $1 RETURNING prefix, pad, next_value - 1 AS value`,
    [key],
  );
  return `${r!.prefix}${String(r!.value).padStart(r!.pad, '0')}`;
}

async function getSettings(tx: Tx) {
  const s = await tx.one(
    `SELECT due_day AS "dueDay", late_fee AS "lateFee", receipt_format AS "receiptFormat", voucher_note AS "voucherNote",
            bank_key AS "bankKey", bank_account_title AS "bankAccountTitle", bank_account_no AS "bankAccountNo" FROM fee_settings`,
  );
  return s
    ? { ...s, lateFee: n(s.lateFee) }
    : { dueDay: 10, lateFee: 0, receiptFormat: 'a5', voucherNote: null, bankKey: null, bankAccountTitle: null, bankAccountNo: null };
}

type Line = { feeHeadId: string | null; description: string; amount: number; concession: number };

@Injectable()
export class FeesService {
  constructor(private db: DbService) {}

  private assertStudentFeeAccess(auth: SchoolAuth) {
    if (!can(auth, 'fees.read') && !can(auth, 'students.read_fees')) throw forbidden();
  }

  // ======================= Settings, heads, structure =======================
  settings(auth: SchoolAuth) {
    return this.db.tenant(auth.schoolId, (tx) => getSettings(tx));
  }

  async updateSettings(auth: SchoolAuth, input: unknown) {
    const p = parse(feeSettingsSchema, input);
    return this.db.tenant(auth.schoolId, async (tx) => {
      const before = await getSettings(tx);
      await tx.query(
        `INSERT INTO fee_settings (school_id, due_day, late_fee, receipt_format, voucher_note, bank_key, bank_account_title, bank_account_no)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
         ON CONFLICT (school_id) DO UPDATE SET due_day = $2, late_fee = $3, receipt_format = $4, voucher_note = $5,
           bank_key = $6, bank_account_title = $7, bank_account_no = $8, updated_at = now()`,
        [auth.schoolId, p.dueDay, p.lateFee, p.receiptFormat, p.voucherNote, p.bankKey ?? null, p.bankAccountTitle ?? null, p.bankAccountNo ?? null],
      );
      await audit(tx, auth, { action: 'fees.settings', entity: 'fee_settings', before, after: p });
      return getSettings(tx);
    });
  }

  listHeads(auth: SchoolAuth) {
    return this.db.tenant(auth.schoolId, (tx) =>
      tx.query(
        `SELECT id, name, frequency, is_active AS "isActive", sort_order AS "sortOrder" FROM fee_heads ORDER BY sort_order, name`,
      ),
    );
  }

  async createHead(auth: SchoolAuth, input: unknown) {
    const p = parse(feeHeadSchema, input);
    return this.db.tenant(auth.schoolId, async (tx) => {
      const r = await tx.one(
        `INSERT INTO fee_heads (school_id, name, frequency, is_active, sort_order) VALUES ($1,$2,$3,$4,$5)
         RETURNING id, name, frequency, is_active AS "isActive", sort_order AS "sortOrder"`,
        [auth.schoolId, p.name, p.frequency, p.isActive, p.sortOrder],
      );
      await audit(tx, auth, { action: 'fee_head.create', entity: 'fee_head', entityId: r!.id, after: p });
      return r;
    });
  }

  async updateHead(auth: SchoolAuth, id: string, input: unknown) {
    const p = parse(feeHeadSchema, input);
    return this.db.tenant(auth.schoolId, async (tx) => {
      const r = await tx.one(
        `UPDATE fee_heads SET name = $2, frequency = $3, is_active = $4, sort_order = $5 WHERE id = $1
         RETURNING id, name, frequency, is_active AS "isActive", sort_order AS "sortOrder"`,
        [id, p.name, p.frequency, p.isActive, p.sortOrder],
      );
      if (!r) throw notFound('Fee head');
      await audit(tx, auth, { action: 'fee_head.update', entity: 'fee_head', entityId: id, after: p });
      return r;
    });
  }

  getStructure(auth: SchoolAuth, academicYearId: string) {
    if (!/^[0-9a-f-]{36}$/i.test(academicYearId ?? '')) throw badRequest('Choose an academic year');
    return this.db.tenant(auth.schoolId, async (tx) => {
      const year = await tx.one('SELECT id, name FROM academic_years WHERE id = $1', [academicYearId]);
      if (!year) throw notFound('Academic year');
      const items = await tx.query(
        `SELECT class_id AS "classId", fee_head_id AS "feeHeadId", amount FROM fee_structures WHERE academic_year_id = $1`,
        [academicYearId],
      );
      return { academicYear: year, items: items.map((i) => ({ ...i, amount: n(i.amount) })) };
    });
  }

  async saveStructure(auth: SchoolAuth, input: unknown) {
    const p = parse(feeStructureSchema, input);
    return this.db.tenant(auth.schoolId, async (tx) => {
      const year = await tx.one('SELECT id FROM academic_years WHERE id = $1', [p.academicYearId]);
      if (!year) throw notFound('Academic year');
      for (const it of p.items) {
        if (it.amount === 0) {
          await tx.query('DELETE FROM fee_structures WHERE academic_year_id = $1 AND class_id = $2 AND fee_head_id = $3', [
            p.academicYearId,
            it.classId,
            it.feeHeadId,
          ]);
        } else {
          await tx.query(
            `INSERT INTO fee_structures (school_id, academic_year_id, class_id, fee_head_id, amount) VALUES ($1,$2,$3,$4,$5)
             ON CONFLICT (academic_year_id, class_id, fee_head_id) DO UPDATE SET amount = EXCLUDED.amount`,
            [auth.schoolId, p.academicYearId, it.classId, it.feeHeadId, it.amount],
          );
        }
      }
      await audit(tx, auth, { action: 'fee_structure.save', entity: 'academic_year', entityId: p.academicYearId, after: { items: p.items.length } });
      return { saved: p.items.length };
    });
  }

  // ======================= Concessions =======================
  listConcessions(auth: SchoolAuth, studentId: string) {
    this.assertStudentFeeAccess(auth);
    return this.db.tenant(auth.schoolId, (tx) =>
      tx.query(
        `SELECT c.id, c.kind, c.mode, c.value, c.reason, to_char(c.valid_from,'YYYY-MM-DD') AS "validFrom",
                to_char(c.valid_to,'YYYY-MM-DD') AS "validTo", c.status, h.name AS "feeHead", c.fee_head_id AS "feeHeadId",
                u.name AS "createdBy", c.created_at AS "createdAt"
         FROM concessions c LEFT JOIN fee_heads h ON h.id = c.fee_head_id LEFT JOIN users u ON u.id = c.created_by
         WHERE c.student_id = $1 ORDER BY c.status, c.created_at DESC`,
        [studentId],
      ),
    );
  }

  async addConcession(auth: SchoolAuth, studentId: string, input: unknown) {
    const p = parse(concessionSchema, input);
    return this.db.tenant(auth.schoolId, async (tx) => {
      const s = await tx.one('SELECT id FROM students WHERE id = $1', [studentId]);
      if (!s) throw notFound('Student');
      if (p.feeHeadId && !(await tx.one('SELECT id FROM fee_heads WHERE id = $1', [p.feeHeadId]))) throw notFound('Fee head');
      const r = await tx.one(
        `INSERT INTO concessions (school_id, student_id, fee_head_id, kind, mode, value, reason, valid_from, valid_to, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
        [auth.schoolId, studentId, p.feeHeadId ?? null, p.kind, p.mode, p.value, p.reason, p.validFrom, p.validTo ?? null, auth.userId],
      );
      await audit(tx, auth, { action: 'student.concession_add', entity: 'student', entityId: studentId, after: p });
      return r;
    });
  }

  async revokeConcession(auth: SchoolAuth, id: string) {
    await this.db.tenant(auth.schoolId, async (tx) => {
      const r = await tx.one(
        `UPDATE concessions SET status = 'revoked', revoked_by = $2 WHERE id = $1 AND status = 'active' RETURNING student_id`,
        [id, auth.userId],
      );
      if (!r) throw notFound('Concession');
      await audit(tx, auth, { action: 'student.concession_revoke', entity: 'student', entityId: r.student_id, after: { concessionId: id } });
    });
  }

  // ======================= Voucher generation =======================
  async generate(auth: SchoolAuth, input: unknown) {
    const p = parse(generateInvoicesSchema, input);
    const { first, last, month } = monthBounds(p.period);
    return this.db.tenant(auth.schoolId, async (tx) => {
      const year = await tx.one(
        `SELECT id, name, to_char(start_date,'YYYY-MM-DD') AS start_date FROM academic_years
         WHERE start_date <= $1::date AND end_date >= $1::date ORDER BY is_current DESC LIMIT 1`,
        [first],
      );
      if (!year) throw badRequest(`No academic year covers ${p.period}. Add it in School settings first.`);
      const settings = await getSettings(tx);
      const today = await schoolToday(tx);
      const dueDate = p.dueDate ?? `${p.period}-${String(settings.dueDay).padStart(2, '0')}`;
      const yearStartMonth = Number(year.start_date.slice(5, 7));
      const [py, pm] = p.period.split('-').map(Number);
      const oneTimeFrom = new Date(Date.UTC(py, pm - 2, 1)).toISOString().slice(0, 10); // first day of previous month
      const monthName = new Date(Date.UTC(py, pm - 1, 1)).toLocaleString('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' });

      const params: unknown[] = [year.id, p.period];
      let filter = '';
      if (p.classId) { params.push(p.classId); filter += ` AND e.class_id = $${params.length}`; }
      if (p.sectionId) { params.push(p.sectionId); filter += ` AND e.section_id = $${params.length}`; }
      if (p.studentIds?.length) { params.push(p.studentIds); filter += ` AND s.id = ANY($${params.length}::uuid[])`; }
      const students = await tx.query(
        `SELECT s.id, s.full_name, s.student_code, to_char(s.admission_date,'YYYY-MM-DD') AS admission_date, e.class_id,
                c.name AS class_name, sec.name AS section_name,
                EXISTS (SELECT 1 FROM invoices i WHERE i.student_id = s.id AND i.period = $2 AND i.kind = 'monthly' AND i.status <> 'void') AS has_invoice
         FROM students s JOIN enrollments e ON e.student_id = s.id AND e.status = 'active' AND e.academic_year_id = $1
         JOIN classes c ON c.id = e.class_id JOIN sections sec ON sec.id = e.section_id
         WHERE s.status = 'active'${filter}
         ORDER BY c.sort_order, c.name, sec.name, s.full_name`,
        params,
      );
      const structure = await tx.query(
        `SELECT fs.class_id, fs.fee_head_id, fs.amount, h.name, h.frequency, h.sort_order
         FROM fee_structures fs JOIN fee_heads h ON h.id = fs.fee_head_id
         WHERE fs.academic_year_id = $1 AND h.is_active ORDER BY h.sort_order, h.name`,
        [year.id],
      );
      const ids = students.map((s) => s.id);
      const concessions = ids.length
        ? await tx.query(
            `SELECT student_id, fee_head_id, mode, value FROM concessions
             WHERE student_id = ANY($1::uuid[]) AND status = 'active' AND valid_from <= $2::date AND (valid_to IS NULL OR valid_to >= $3::date)`,
            [ids, last, first],
          )
        : [];
      const oneTimeDone = ids.length
        ? await tx.query(
            `SELECT DISTINCT i.student_id, l.fee_head_id FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id
             WHERE i.student_id = ANY($1::uuid[]) AND i.status <> 'void' AND l.fee_head_id IS NOT NULL`,
            [ids],
          )
        : [];
      const doneSet = new Set(oneTimeDone.map((r) => `${r.student_id}:${r.fee_head_id}`));

      const preview: any[] = [];
      let created = 0, existing = 0, noFees = 0, totalAmount = 0;
      for (const st of students) {
        if (st.has_invoice) { existing++; continue; }
        const lines: Line[] = [];
        for (const f of structure.filter((x) => x.class_id === st.class_id)) {
          if (f.frequency === 'annual' && month !== yearStartMonth) continue;
          // One-time fees (e.g. admission) only for students admitted this month or last month, never retroactively
          // for students who joined before the school started billing in Takhti.
          if (f.frequency === 'one_time' && (doneSet.has(`${st.id}:${f.fee_head_id}`) || st.admission_date < oneTimeFrom || st.admission_date > last)) continue;
          lines.push({ feeHeadId: f.fee_head_id, description: f.frequency === 'monthly' ? `${f.name} (${monthName})` : f.name, amount: n(f.amount), concession: 0 });
        }
        if (!lines.length) { noFees++; continue; }
        // Concessions: head-specific first, then "all heads". Percent rounds down to whole rupees.
        for (const c of concessions.filter((x) => x.student_id === st.id)) {
          const targets = c.fee_head_id ? lines.filter((l) => l.feeHeadId === c.fee_head_id) : lines;
          if (c.mode === 'percent') {
            for (const l of targets) l.concession = Math.min(l.amount, l.concession + Math.floor((l.amount * n(c.value)) / 10000 / 100) * 100);
          } else {
            let left = n(c.value);
            for (const l of targets) {
              const take = Math.min(left, l.amount - l.concession);
              l.concession += take;
              left -= take;
              if (left <= 0) break;
            }
          }
        }
        const gross = lines.reduce((a, l) => a + l.amount, 0);
        const concession = lines.reduce((a, l) => a + l.concession, 0);
        const total = gross - concession;
        totalAmount += total;
        if (p.dryRun) {
          if (preview.length < 200) preview.push({ studentId: st.id, name: st.full_name, studentCode: st.student_code, class: `${st.class_name}-${st.section_name}`, gross, concession, total });
          created++;
          continue;
        }
        const invoiceNo = await nextNumber(tx, 'invoice', 'INV-');
        const inv = await tx.one(
          `INSERT INTO invoices (school_id, student_id, invoice_no, period, academic_year_id, class_id, issue_date, due_date,
                                 gross, concession, total, paid, status, created_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,0,$12,$13) RETURNING id`,
          [auth.schoolId, st.id, invoiceNo, p.period, year.id, st.class_id, today, dueDate, gross, concession, total, total === 0 ? 'paid' : 'unpaid', auth.userId],
        );
        for (const l of lines) {
          await tx.query(
            `INSERT INTO invoice_lines (school_id, invoice_id, fee_head_id, description, amount, concession) VALUES ($1,$2,$3,$4,$5,$6)`,
            [auth.schoolId, inv!.id, l.feeHeadId, l.description, l.amount, l.concession],
          );
        }
        if (total > 0) {
          await tx.query(
            `INSERT INTO student_ledger (school_id, student_id, entry_date, type, ref_id, description, debit, created_by)
             VALUES ($1,$2,$3,'invoice',$4,$5,$6,$7)`,
            [auth.schoolId, st.id, today, inv!.id, `Fee voucher ${p.period} (${invoiceNo})`, total, auth.userId],
          );
        }
        created++;
      }
      if (!p.dryRun && created) {
        await audit(tx, auth, { action: 'invoices.generate', entity: 'invoice', after: { period: p.period, created, totalAmount } });
      }
      return { period: p.period, academicYear: year.name, dueDate, dryRun: p.dryRun, created, skippedExisting: existing, skippedNoFees: noFees, totalAmount, preview: p.dryRun ? preview : undefined };
    });
  }

  async applyLateFees(auth: SchoolAuth, input: unknown) {
    const { asOf } = parse(lateFeeSchema, input);
    return this.db.tenant(auth.schoolId, async (tx) => {
      const settings = await getSettings(tx);
      if (!settings.lateFee) throw badRequest('Set a late fee amount in Fee settings first');
      const rows = await tx.query(
        `UPDATE invoices SET late_fee = $2, total = total + $2,
            status = CASE WHEN paid = 0 THEN 'unpaid' ELSE 'partial' END
         WHERE status IN ('unpaid','partial') AND late_fee = 0 AND due_date < $1::date
         RETURNING id, student_id, invoice_no, period`,
        [asOf, settings.lateFee],
      );
      for (const r of rows) {
        await tx.query(
          `INSERT INTO student_ledger (school_id, student_id, entry_date, type, ref_id, description, debit, created_by)
           VALUES ($1,$2,$3,'late_fee',$4,$5,$6,$7)`,
          [auth.schoolId, r.student_id, asOf, r.id, `Late fee ${r.period} (${r.invoice_no})`, settings.lateFee, auth.userId],
        );
      }
      if (rows.length) await audit(tx, auth, { action: 'invoices.late_fee', entity: 'invoice', after: { count: rows.length, amount: settings.lateFee, asOf } });
      return { applied: rows.length, amountEach: settings.lateFee };
    });
  }

  async voidInvoice(auth: SchoolAuth, id: string, input: unknown) {
    const { reason } = parse(voidInvoiceSchema, input);
    return this.db.tenant(auth.schoolId, async (tx) => {
      const inv = await tx.one('SELECT * FROM invoices WHERE id = $1 FOR UPDATE', [id]);
      if (!inv) throw notFound('Voucher');
      if (inv.status === 'void') throw badRequest('This voucher is already void');
      if (n(inv.paid) > 0) throw badRequest('Reverse the payments on this voucher before voiding it');
      const today = await schoolToday(tx);
      await tx.query(`UPDATE invoices SET status = 'void', void_reason = $2 WHERE id = $1`, [id, reason]);
      if (n(inv.total) > 0) {
        await tx.query(
          `INSERT INTO student_ledger (school_id, student_id, entry_date, type, ref_id, description, credit, created_by)
           VALUES ($1,$2,$3,'invoice_void',$4,$5,$6,$7)`,
          [auth.schoolId, inv.student_id, today, id, `Voucher ${inv.invoice_no} voided: ${reason}`, inv.total, auth.userId],
        );
      }
      await audit(tx, auth, { action: 'invoice.void', entity: 'invoice', entityId: id, after: { invoiceNo: inv.invoice_no, reason } });
      return { id, status: 'void' };
    });
  }

  // ======================= Opening balances (previous dues) =======================
  /** CSV with columns: admission_no (or student_id), amount (rupees), note. All-or-nothing; dry run by default. */
  async importOpeningBalances(auth: SchoolAuth, file: UploadedFile | undefined, dryRun: boolean) {
    if (!file) throw badRequest('Choose a CSV file');
    let rows: Record<string, string>[];
    try {
      rows = parseCsv(file.buffer, { columns: (h: string[]) => h.map((x) => x.trim().toLowerCase().replace(/\s+/g, '_')), skip_empty_lines: true, trim: true, bom: true });
    } catch {
      throw badRequest('Could not read the CSV file');
    }
    if (!rows.length) throw badRequest('The file has no rows');
    if (rows.length > 5000) throw badRequest('Import at most 5,000 rows at a time');
    return this.db.tenant(auth.schoolId, async (tx) => {
      const today = await schoolToday(tx);
      const errors: { row: number; message: string }[] = [];
      const valid: { studentId: string; name: string; amount: number; note: string }[] = [];
      const seen = new Set<string>();
      for (const [i, r] of rows.entries()) {
        const row = i + 2;
        const key = (r.admission_no || r.student_id || '').trim();
        const amount = Math.round(Number(String(r.amount ?? '').replace(/[, ]|rs\.?/gi, '')) * 100);
        if (!key) { errors.push({ row, message: 'admission_no is missing' }); continue; }
        if (!Number.isFinite(amount) || amount <= 0) { errors.push({ row, message: 'amount must be a positive number' }); continue; }
        const st = await tx.one(
          `SELECT id, full_name FROM students WHERE lower(admission_no) = lower($1) OR student_code = upper($1)`,
          [key],
        );
        if (!st) { errors.push({ row, message: `No student with admission number "${key}"` }); continue; }
        if (seen.has(st.id)) { errors.push({ row, message: 'Student appears twice in the file' }); continue; }
        if (await tx.one(`SELECT 1 FROM student_ledger WHERE student_id = $1 AND type = 'opening_balance'`, [st.id])) {
          errors.push({ row, message: `${st.full_name} already has an opening balance` });
          continue;
        }
        seen.add(st.id);
        valid.push({ studentId: st.id, name: st.full_name, amount, note: (r.note || 'Previous balance').slice(0, 200) });
      }
      const total = valid.reduce((a, v) => a + v.amount, 0);
      if (dryRun || errors.length) return { dryRun, rows: rows.length, valid: valid.length, total, errors, imported: 0 };
      for (const v of valid) {
        // An opening balance is a voucher of kind 'opening' so it is paid and allocated like any other (oldest first).
        const invoiceNo = await nextNumber(tx, 'invoice', 'INV-');
        const inv = await tx.one(
          `INSERT INTO invoices (school_id, student_id, invoice_no, kind, period, issue_date, due_date, gross, concession, total, paid, status, created_by)
           VALUES ($1,$2,$3,'opening',$4,$5,$5,$6,0,$6,0,'unpaid',$7) RETURNING id`,
          [auth.schoolId, v.studentId, invoiceNo, today.slice(0, 7), today, v.amount, auth.userId],
        );
        await tx.query(
          `INSERT INTO invoice_lines (school_id, invoice_id, description, amount) VALUES ($1,$2,$3,$4)`,
          [auth.schoolId, inv!.id, v.note, v.amount],
        );
        await tx.query(
          `INSERT INTO student_ledger (school_id, student_id, entry_date, type, ref_id, description, debit, created_by)
           VALUES ($1,$2,$3,'opening_balance',$4,$5,$6,$7)`,
          [auth.schoolId, v.studentId, today, inv!.id, v.note, v.amount, auth.userId],
        );
      }
      await audit(tx, auth, { action: 'fees.opening_balance_import', entity: 'invoice', after: { count: valid.length, total } });
      return { dryRun: false, rows: rows.length, valid: valid.length, total, errors: [], imported: valid.length };
    });
  }

  // ======================= Lists & details =======================
  async listInvoices(auth: SchoolAuth, raw: unknown) {
    const q = parse(invoiceListQuerySchema, raw);
    return this.db.tenant(auth.schoolId, async (tx) => {
      const today = await schoolToday(tx);
      const params: unknown[] = [today];
      const where: string[] = ['TRUE'];
      if (q.period) { params.push(q.period); where.push(`i.period = $${params.length}`); }
      if (q.status === 'open') where.push(`i.status IN ('unpaid','partial')`);
      else if (q.status === 'overdue') where.push(`i.status IN ('unpaid','partial') AND i.due_date < $1::date`);
      else if (q.status) { params.push(q.status); where.push(`i.status = $${params.length}`); }
      if (q.classId) { params.push(q.classId); where.push(`i.class_id = $${params.length}`); }
      if (q.studentId) { params.push(q.studentId); where.push(`i.student_id = $${params.length}`); }
      if (q.q) {
        params.push(`%${escapeLike(q.q.toLowerCase())}%`);
        where.push(`(lower(s.full_name) LIKE $${params.length} OR lower(s.student_code) LIKE $${params.length} OR lower(s.admission_no) LIKE $${params.length} OR lower(i.invoice_no) LIKE $${params.length})`);
      }
      params.push(q.pageSize, (q.page - 1) * q.pageSize);
      const rows = await tx.query(
        `SELECT i.id, i.invoice_no AS "invoiceNo", i.kind, i.period, to_char(i.due_date,'YYYY-MM-DD') AS "dueDate", i.gross, i.concession,
                i.late_fee AS "lateFee", i.total, i.paid, (i.total - i.paid) AS balance, i.status,
                (i.status IN ('unpaid','partial') AND i.due_date < $1::date) AS overdue,
                s.id AS "studentId", s.full_name AS "studentName", s.student_code AS "studentCode", c.name AS "className",
                count(*) OVER() AS total_count,
                sum(i.total - i.paid) FILTER (WHERE i.status <> 'void') OVER() AS sum_balance,
                sum(i.total) FILTER (WHERE i.status <> 'void') OVER() AS sum_total
         FROM invoices i JOIN students s ON s.id = i.student_id LEFT JOIN classes c ON c.id = i.class_id
         WHERE ${where.join(' AND ')}
         ORDER BY i.period DESC, c.sort_order NULLS LAST, s.full_name
         LIMIT $${params.length - 1} OFFSET $${params.length}`,
        params,
      );
      const first = rows[0];
      return {
        data: rows.map(({ total_count, sum_balance, sum_total, ...r }) => ({
          ...r, gross: n(r.gross), concession: n(r.concession), lateFee: n(r.lateFee), total: n(r.total), paid: n(r.paid), balance: n(r.balance),
        })),
        total: first ? Number(first.total_count) : 0,
        sumBalance: first ? n(first.sum_balance) : 0,
        sumTotal: first ? n(first.sum_total) : 0,
        page: q.page,
        pageSize: q.pageSize,
      };
    });
  }

  async getInvoice(auth: SchoolAuth, id: string) {
    return this.db.tenant(auth.schoolId, (tx) => this.invoiceData(tx, id));
  }

  /** Voucher data inside an open tenant transaction (staff and parent portal). */
  async invoiceData(tx: Tx, id: string) {
    {
      const inv = await tx.one(
        `SELECT i.id, i.invoice_no AS "invoiceNo", i.kind, i.period, to_char(i.issue_date,'YYYY-MM-DD') AS "issueDate",
                to_char(i.due_date,'YYYY-MM-DD') AS "dueDate", i.gross, i.concession, i.late_fee AS "lateFee", i.total, i.paid,
                (i.total - i.paid) AS balance, i.status, i.void_reason AS "voidReason",
                s.id AS "studentId", s.full_name AS "studentName", s.student_code AS "studentCode", s.admission_no AS "admissionNo",
                c.name AS "className", sec.name AS "sectionName", e.roll_no AS "rollNo",
                g.name AS "guardianName", g.phone AS "guardianPhone"
         FROM invoices i JOIN students s ON s.id = i.student_id LEFT JOIN classes c ON c.id = i.class_id
         LEFT JOIN enrollments e ON e.student_id = s.id AND e.status = 'active' LEFT JOIN sections sec ON sec.id = e.section_id
         LEFT JOIN LATERAL (SELECT gg.name, gg.phone FROM student_guardians sg JOIN guardians gg ON gg.id = sg.guardian_id
                            WHERE sg.student_id = s.id ORDER BY sg.is_primary DESC LIMIT 1) g ON true
         WHERE i.id = $1`,
        [id],
      );
      if (!inv) throw notFound('Voucher');
      const lines = await tx.query(`SELECT description, amount, concession FROM invoice_lines WHERE invoice_id = $1 ORDER BY amount DESC`, [id]);
      const payments = await tx.query(
        `SELECT p.id, p.receipt_no AS "receiptNo", to_char(p.paid_on,'YYYY-MM-DD') AS "paidOn", a.amount, p.method, p.status
         FROM payment_allocations a JOIN payments p ON p.id = a.payment_id WHERE a.invoice_id = $1 ORDER BY p.paid_on`,
        [id],
      );
      const prev = await tx.one(
        `SELECT COALESCE(sum(total - paid), 0) AS v FROM invoices WHERE student_id = $1 AND status IN ('unpaid','partial') AND id <> $2
           AND (kind = 'opening' OR period < $3)`,
        [inv.studentId, id, inv.period],
      );
      const school = await tx.one('SELECT name, address, phone FROM schools WHERE id = app_current_school()');
      const settings = await getSettings(tx);
      return {
        ...inv, gross: n(inv.gross), concession: n(inv.concession), lateFee: n(inv.lateFee), total: n(inv.total), paid: n(inv.paid), balance: n(inv.balance),
        lines: lines.map((l) => ({ ...l, amount: n(l.amount), concession: n(l.concession) })),
        payments: payments.map((p) => ({ ...p, amount: n(p.amount) })),
        previousBalance: n(prev!.v),
        school,
        settings,
      };
    }
  }

  /** Full voucher data for bulk printing (one month, optionally one class). */
  async printBatch(auth: SchoolAuth, raw: unknown) {
    const q = parse(invoiceListQuerySchema.pick({ period: true, classId: true }).required({ period: true }), raw);
    const ids = await this.db.tenant(auth.schoolId, (tx) =>
      tx.query(
        `SELECT i.id FROM invoices i JOIN students s ON s.id = i.student_id LEFT JOIN classes c ON c.id = i.class_id
         WHERE i.period = $1 AND i.kind = 'monthly' AND i.status IN ('unpaid','partial') ${q.classId ? 'AND i.class_id = $2' : ''}
         ORDER BY c.sort_order, c.name, s.full_name LIMIT 500`,
        q.classId ? [q.period, q.classId] : [q.period],
      ),
    );
    const out = [];
    for (const r of ids) out.push(await this.getInvoice(auth, r.id));
    return out;
  }

  // ======================= Payments =======================
  async collect(auth: SchoolAuth, input: unknown, idempotencyKey?: string) {
    const p = parse(createPaymentSchema, input);
    const key = idempotencyKey && /^[\w-]{8,100}$/.test(idempotencyKey) ? idempotencyKey : null;
    if (idempotencyKey && !key) throw badRequest('Invalid Idempotency-Key');
    try {
      return await this.db.tenant(auth.schoolId, async (tx) => {
        if (key) {
          const existing = await tx.one('SELECT id FROM payments WHERE idempotency_key = $1', [key]);
          if (existing) return { ...(await this.receiptData(tx, auth, existing.id)), replayed: true };
        }
        const st = await tx.one('SELECT id, full_name FROM students WHERE id = $1 FOR UPDATE', [p.studentId]);
        if (!st) throw notFound('Student');
        let open = await tx.query(
          `SELECT id, invoice_no, period, total, paid FROM invoices WHERE student_id = $1 AND status IN ('unpaid','partial')
           ORDER BY (kind = 'opening') DESC, period, created_at FOR UPDATE`,
          [p.studentId],
        );
        if (p.invoiceIds?.length) {
          const wanted = new Set(p.invoiceIds);
          if (open.filter((o) => wanted.has(o.id)).length !== wanted.size) throw badRequest('Some selected vouchers are not open for this student');
          open = open.filter((o) => wanted.has(o.id));
        }
        const outstanding = open.reduce((a, o) => a + n(o.total) - n(o.paid), 0);
        if (outstanding === 0) throw badRequest(`${st.full_name} has no outstanding fee`);
        if (p.amount > outstanding) throw badRequest(`Amount is more than the outstanding ${rs(outstanding)}`);

        const receiptNo = await nextNumber(tx, 'receipt', 'RCT-');
        const pay = await tx.one(
          `INSERT INTO payments (school_id, student_id, receipt_no, amount, method, reference, paid_on, notes, collected_by, idempotency_key)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
          [auth.schoolId, p.studentId, receiptNo, p.amount, p.method, p.reference, p.paidOn, p.notes, auth.userId, key],
        );
        let left = p.amount;
        for (const o of open) {
          if (left <= 0) break;
          const due = n(o.total) - n(o.paid);
          const take = Math.min(due, left);
          left -= take;
          await tx.query('INSERT INTO payment_allocations (school_id, payment_id, invoice_id, amount) VALUES ($1,$2,$3,$4)', [auth.schoolId, pay!.id, o.id, take]);
          await tx.query(
            `UPDATE invoices SET paid = paid + $2, status = CASE WHEN paid + $2 >= total THEN 'paid' ELSE 'partial' END WHERE id = $1`,
            [o.id, take],
          );
        }
        await tx.query(
          `INSERT INTO student_ledger (school_id, student_id, entry_date, type, ref_id, description, credit, created_by)
           VALUES ($1,$2,$3,'payment',$4,$5,$6,$7)`,
          [auth.schoolId, p.studentId, p.paidOn, pay!.id, `Payment ${receiptNo} (${p.method})`, p.amount, auth.userId],
        );
        await audit(tx, auth, { action: 'payment.collect', entity: 'payment', entityId: pay!.id, after: { receiptNo, amount: p.amount, method: p.method, studentId: p.studentId } });
        return this.receiptData(tx, auth, pay!.id);
      });
    } catch (e: any) {
      // Two identical requests at the same moment: the second hits the unique key; return the first.
      if (key && e?.code === '23505' && String(e.constraint).includes('idempotency')) {
        return this.db.tenant(auth.schoolId, async (tx) => {
          const existing = await tx.one('SELECT id FROM payments WHERE idempotency_key = $1', [key]);
          return { ...(await this.receiptData(tx, auth, existing!.id)), replayed: true };
        });
      }
      throw e;
    }
  }

  private async receiptData(tx: Tx, auth: SchoolAuth, id: string) {
    const p = await tx.one(
      `SELECT p.id, p.receipt_no AS "receiptNo", p.amount, p.method, p.reference, to_char(p.paid_on,'YYYY-MM-DD') AS "paidOn",
              p.notes, p.status, p.reverse_reason AS "reverseReason", p.created_at AS "createdAt",
              u.name AS "collectedBy", s.id AS "studentId", s.full_name AS "studentName", s.student_code AS "studentCode",
              s.admission_no AS "admissionNo", c.name AS "className", sec.name AS "sectionName",
              g.name AS "guardianName"
       FROM payments p JOIN students s ON s.id = p.student_id LEFT JOIN users u ON u.id = p.collected_by
       LEFT JOIN enrollments e ON e.student_id = s.id AND e.status = 'active'
       LEFT JOIN classes c ON c.id = e.class_id LEFT JOIN sections sec ON sec.id = e.section_id
       LEFT JOIN LATERAL (SELECT gg.name FROM student_guardians sg JOIN guardians gg ON gg.id = sg.guardian_id
                          WHERE sg.student_id = s.id ORDER BY sg.is_primary DESC LIMIT 1) g ON true
       WHERE p.id = $1`,
      [id],
    );
    if (!p) throw notFound('Payment');
    const allocations = await tx.query(
      `SELECT i.id AS "invoiceId", i.invoice_no AS "invoiceNo", i.kind, i.period, a.amount
       FROM payment_allocations a JOIN invoices i ON i.id = a.invoice_id WHERE a.payment_id = $1 ORDER BY i.period`,
      [id],
    );
    const bal = await tx.one(
      `SELECT COALESCE(sum(total - paid), 0) AS v FROM invoices WHERE student_id = $1 AND status IN ('unpaid','partial')`,
      [p.studentId],
    );
    const school = await tx.one('SELECT name, address, phone FROM schools WHERE id = app_current_school()');
    const settings = await getSettings(tx);
    return {
      ...p,
      amount: n(p.amount),
      allocations: allocations.map((a) => ({ ...a, amount: n(a.amount) })),
      balanceAfter: n(bal!.v),
      school,
      receiptFormat: settings.receiptFormat,
    };
  }

  receipt(auth: SchoolAuth, id: string) {
    return this.db.tenant(auth.schoolId, (tx) => this.receiptData(tx, auth, id));
  }

  async reverse(auth: SchoolAuth, id: string, input: unknown) {
    const { reason } = parse(reversePaymentSchema, input);
    return this.db.tenant(auth.schoolId, async (tx) => {
      const p = await tx.one('SELECT * FROM payments WHERE id = $1 FOR UPDATE', [id]);
      if (!p) throw notFound('Payment');
      if (p.status === 'reversed') throw badRequest('This payment is already reversed');
      const today = await schoolToday(tx);
      const allocs = await tx.query('SELECT invoice_id, amount FROM payment_allocations WHERE payment_id = $1', [id]);
      for (const a of allocs) {
        await tx.query(
          `UPDATE invoices SET paid = paid - $2, status = CASE WHEN paid - $2 = 0 THEN 'unpaid' ELSE 'partial' END WHERE id = $1`,
          [a.invoice_id, a.amount],
        );
      }
      await tx.query(`UPDATE payments SET status = 'reversed', reversed_by = $2, reversed_at = now(), reverse_reason = $3 WHERE id = $1`, [id, auth.userId, reason]);
      await tx.query(
        `INSERT INTO student_ledger (school_id, student_id, entry_date, type, ref_id, description, debit, created_by)
         VALUES ($1,$2,$3,'payment_reversal',$4,$5,$6,$7)`,
        [auth.schoolId, p.student_id, today, id, `Reversal of ${p.receipt_no}: ${reason}`, p.amount, auth.userId],
      );
      await audit(tx, auth, { action: 'payment.reverse', entity: 'payment', entityId: id, after: { receiptNo: p.receipt_no, amount: n(p.amount), reason } });
      return { id, status: 'reversed' };
    });
  }

  async listPayments(auth: SchoolAuth, raw: unknown) {
    const q = parse(paymentListQuerySchema, raw);
    return this.db.tenant(auth.schoolId, async (tx) => {
      const params: unknown[] = [];
      const where: string[] = ['TRUE'];
      if (q.from) { params.push(q.from); where.push(`p.paid_on >= $${params.length}`); }
      if (q.to) { params.push(q.to); where.push(`p.paid_on <= $${params.length}`); }
      if (q.method) { params.push(q.method); where.push(`p.method = $${params.length}`); }
      if (q.status) { params.push(q.status); where.push(`p.status = $${params.length}`); }
      if (q.q) {
        params.push(`%${escapeLike(q.q.toLowerCase())}%`);
        where.push(`(lower(s.full_name) LIKE $${params.length} OR lower(s.student_code) LIKE $${params.length} OR lower(p.receipt_no) LIKE $${params.length} OR lower(s.admission_no) LIKE $${params.length})`);
      }
      const base = `FROM payments p JOIN students s ON s.id = p.student_id LEFT JOIN users u ON u.id = p.collected_by WHERE ${where.join(' AND ')}`;
      const totals = await tx.one(
        `SELECT count(*)::int AS count, COALESCE(sum(p.amount) FILTER (WHERE p.status = 'posted'), 0) AS posted ${base}`,
        params,
      );
      const byMethod = await tx.query(`SELECT p.method, sum(p.amount) AS amount ${base} AND p.status = 'posted' GROUP BY p.method ORDER BY 2 DESC`, params);
      params.push(q.pageSize, (q.page - 1) * q.pageSize);
      const rows = await tx.query(
        `SELECT p.id, p.receipt_no AS "receiptNo", to_char(p.paid_on,'YYYY-MM-DD') AS "paidOn", p.amount, p.method, p.reference, p.status,
                s.id AS "studentId", s.full_name AS "studentName", s.student_code AS "studentCode", u.name AS "collectedBy"
         ${base} ORDER BY p.paid_on DESC, p.created_at DESC LIMIT $${params.length - 1} OFFSET $${params.length}`,
        params,
      );
      return {
        data: rows.map((r) => ({ ...r, amount: n(r.amount) })),
        total: totals!.count,
        sumPosted: n(totals!.posted),
        byMethod: byMethod.map((m) => ({ method: m.method, amount: n(m.amount) })),
        page: q.page,
        pageSize: q.pageSize,
      };
    });
  }

  // ======================= Student fee profile =======================
  async studentFees(auth: SchoolAuth, studentId: string) {
    this.assertStudentFeeAccess(auth);
    return this.db.tenant(auth.schoolId, async (tx) => {
      const st = await tx.one('SELECT id, full_name FROM students WHERE id = $1', [studentId]);
      if (!st) throw notFound('Student');
      const today = await schoolToday(tx);
      const sums = await tx.one(
        `SELECT COALESCE(sum(total) FILTER (WHERE status <> 'void'), 0) AS invoiced,
                COALESCE(sum(total - paid) FILTER (WHERE status IN ('unpaid','partial')), 0) AS outstanding,
                COALESCE(sum(total - paid) FILTER (WHERE status IN ('unpaid','partial') AND due_date < $2::date), 0) AS overdue,
                min(due_date) FILTER (WHERE status IN ('unpaid','partial')) AS next_due,
                count(*) FILTER (WHERE status <> 'void') AS invoices
         FROM invoices WHERE student_id = $1`,
        [studentId, today],
      );
      const paid = await tx.one(`SELECT COALESCE(sum(amount), 0) AS v, max(paid_on) AS last FROM payments WHERE student_id = $1 AND status = 'posted'`, [studentId]);
      const monthly = await tx.query(
        `SELECT h.name, h.frequency, fs.amount FROM enrollments e
         JOIN fee_structures fs ON fs.class_id = e.class_id AND fs.academic_year_id = e.academic_year_id
         JOIN fee_heads h ON h.id = fs.fee_head_id AND h.is_active
         WHERE e.student_id = $1 AND e.status = 'active' ORDER BY h.sort_order, h.name`,
        [studentId],
      );
      const invoices = await tx.query(
        `SELECT id, invoice_no AS "invoiceNo", kind, period, to_char(due_date,'YYYY-MM-DD') AS "dueDate", total, paid, (total - paid) AS balance,
                concession, late_fee AS "lateFee", status, (status IN ('unpaid','partial') AND due_date < $2::date) AS overdue
         FROM invoices WHERE student_id = $1 ORDER BY period DESC, created_at DESC LIMIT 36`,
        [studentId, today],
      );
      const payments = await tx.query(
        `SELECT p.id, p.receipt_no AS "receiptNo", to_char(p.paid_on,'YYYY-MM-DD') AS "paidOn", p.amount, p.method, p.reference,
                p.status, p.notes, u.name AS "collectedBy",
                (SELECT string_agg(i.period, ', ' ORDER BY i.period) FROM payment_allocations a JOIN invoices i ON i.id = a.invoice_id WHERE a.payment_id = p.id) AS months
         FROM payments p LEFT JOIN users u ON u.id = p.collected_by WHERE p.student_id = $1 ORDER BY p.paid_on DESC, p.created_at DESC LIMIT 60`,
        [studentId],
      );
      const ledger = await tx.query(
        `SELECT id, to_char(entry_date,'YYYY-MM-DD') AS date, type, description, debit, credit,
                sum(debit - credit) OVER (ORDER BY id) AS balance
         FROM student_ledger WHERE student_id = $1 ORDER BY id`,
        [studentId],
      );
      const concessions = await this.listConcessions(auth, studentId);
      const outstanding = n(sums!.outstanding);
      const overdue = n(sums!.overdue);
      return {
        status: n(sums!.invoices) === 0 ? 'none' : outstanding === 0 ? 'paid' : overdue > 0 ? 'overdue' : 'pending',
        outstanding,
        overdue,
        totalInvoiced: n(sums!.invoiced),
        totalPaid: n(paid!.v),
        lastPaymentOn: paid!.last,
        nextDue: sums!.next_due,
        feeStructure: monthly.map((m) => ({ ...m, amount: n(m.amount) })),
        invoices: invoices.map((i) => ({ ...i, total: n(i.total), paid: n(i.paid), balance: n(i.balance), concession: n(i.concession), lateFee: n(i.lateFee) })),
        payments: payments.map((p) => ({ ...p, amount: n(p.amount) })),
        ledger: ledger.reverse().map((l) => ({ ...l, debit: n(l.debit), credit: n(l.credit), balance: n(l.balance) })),
        concessions: concessions.map((c: any) => ({ ...c, value: n(c.value) })),
      };
    });
  }

  // ======================= Dashboard numbers =======================
  async dashboard(tx: Tx) {
    const today = await schoolToday(tx);
    const month = today.slice(0, 7);
    const r = await tx.one(
      `SELECT
         (SELECT COALESCE(sum(amount), 0) FROM payments WHERE status = 'posted' AND paid_on = $1::date) AS today,
         (SELECT COALESCE(sum(amount), 0) FROM payments WHERE status = 'posted' AND to_char(paid_on,'YYYY-MM') = $2) AS month,
         (SELECT COALESCE(sum(total - paid), 0) FROM invoices WHERE status IN ('unpaid','partial')) AS outstanding,
         (SELECT count(DISTINCT student_id) FROM invoices WHERE status IN ('unpaid','partial') AND due_date < $1::date) AS overdue_students,
         (SELECT COALESCE(sum(total), 0) FROM invoices WHERE status <> 'void' AND period = $2) AS month_billed,
         (SELECT COALESCE(sum(paid), 0) FROM invoices WHERE status <> 'void' AND period = $2) AS month_billed_paid`,
      [today, month],
    );
    const trend = await tx.query(
      `SELECT to_char(m, 'YYYY-MM') AS month, COALESCE(sum(p.amount), 0) AS amount
       FROM generate_series(date_trunc('month', $1::date) - interval '5 months', date_trunc('month', $1::date), interval '1 month') m
       LEFT JOIN payments p ON p.status = 'posted' AND date_trunc('month', p.paid_on) = m
       GROUP BY m ORDER BY m`,
      [today],
    );
    const defaulters = await tx.query(
      `SELECT s.id, s.full_name AS "fullName", s.student_code AS "studentCode", sum(i.total - i.paid) AS balance,
              min(i.period) AS since, count(*) AS months
       FROM invoices i JOIN students s ON s.id = i.student_id
       WHERE i.status IN ('unpaid','partial') AND i.due_date < $1::date
       GROUP BY s.id ORDER BY balance DESC LIMIT 6`,
      [today],
    );
    return {
      today: n(r!.today),
      month: n(r!.month),
      outstanding: n(r!.outstanding),
      overdueStudents: n(r!.overdue_students),
      monthBilled: n(r!.month_billed),
      monthBilledPaid: n(r!.month_billed_paid),
      trend: trend.map((t) => ({ month: t.month, amount: n(t.amount) })),
      defaulters: defaulters.map((d) => ({ ...d, balance: n(d.balance), months: n(d.months) })),
    };
  }

  /** Small summary for the student 360° header card. */
  async studentSummary(tx: Tx, studentId: string) {
    const today = await schoolToday(tx);
    const r = await tx.one(
      `SELECT count(*) FILTER (WHERE status <> 'void') AS invoices,
              COALESCE(sum(total - paid) FILTER (WHERE status IN ('unpaid','partial')), 0) AS outstanding,
              COALESCE(sum(total - paid) FILTER (WHERE status IN ('unpaid','partial') AND due_date < $2::date), 0) AS overdue
       FROM invoices WHERE student_id = $1`,
      [studentId, today],
    );
    const outstanding = n(r!.outstanding);
    return {
      enabled: true,
      status: n(r!.invoices) === 0 ? 'none' : outstanding === 0 ? 'paid' : n(r!.overdue) > 0 ? 'overdue' : 'pending',
      outstanding,
      overdue: n(r!.overdue),
    };
  }
}

export const _test = { monthBounds };
