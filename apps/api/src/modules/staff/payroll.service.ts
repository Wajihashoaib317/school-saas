import { Injectable } from '@nestjs/common';
import { cancelRunSchema, markPaidSchema, payrollRunSchema, payslipAdjustSchema } from '@school/shared';
import { DbService, Tx } from '../../db/db.service';
import { audit } from '../../common/audit';
import { SchoolAuth, can } from '../../common/auth';
import { badRequest, conflict, forbidden, notFound, parse } from '../../common/errors';
import { BASIC_ON } from './staff.service';

const n = (v: unknown) => Number(v ?? 0);
const toRupee = (paisa: number) => Math.round(paisa / 100) * 100; // salaries are paid in whole rupees
const dayMs = 86_400_000;

const monthBounds = (period: string) => {
  const [y, m] = period.split('-').map(Number);
  const last = new Date(Date.UTC(y, m, 0));
  return { first: `${period}-01`, last: last.toISOString().slice(0, 10), days: last.getUTCDate() };
};
const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / dayMs) + 1;

type Override = { bonus?: number; extraDeduction?: number; advanceRecovery?: number | null; daysPayable?: number | null; note?: string | null };
type Line = { kind: 'earning' | 'deduction'; name: string; amount: number };

const RUN_COLS = `r.id, r.period, r.status, r.total_gross AS "totalGross", r.total_deductions AS "totalDeductions", r.total_net AS "totalNet",
  r.prepared_by AS "preparedById", pu.name AS "preparedBy", r.approved_by AS "approvedById", au.name AS "approvedBy", r.approved_at AS "approvedAt",
  to_char(r.paid_on,'YYYY-MM-DD') AS "paidOn", r.payment_method AS "paymentMethod", bu.name AS "paidBy", r.cancel_reason AS "cancelReason",
  r.created_at AS "createdAt", (SELECT count(*) FROM payslips p WHERE p.run_id = r.id) AS staff`;
const RUN_FROM = `payroll_runs r LEFT JOIN users pu ON pu.id = r.prepared_by LEFT JOIN users au ON au.id = r.approved_by LEFT JOIN users bu ON bu.id = r.paid_by`;
const runOut = (r: any) => ({ ...r, totalGross: n(r.totalGross), totalDeductions: n(r.totalDeductions), totalNet: n(r.totalNet), staff: n(r.staff) });

@Injectable()
export class PayrollService {
  constructor(private db: DbService) {}

  private assertView(auth: SchoolAuth) {
    if (!can(auth, 'payroll.prepare') && !can(auth, 'payroll.approve')) throw forbidden();
  }

  /** Computes one payslip. Basic and allowances are pro-rated for partial months; amounts are whole rupees. */
  private async computeSlip(tx: Tx, staff: any, period: string, o: Override) {
    const { first, last, days } = monthBounds(period);
    const from = staff.joiningDate > first ? staff.joiningDate : first;
    const to = staff.leavingDate && staff.leavingDate < last ? staff.leavingDate : last;
    const employedDays = Math.max(0, daysBetween(from, to));
    const daysPayable = o.daysPayable != null ? Math.min(o.daysPayable, employedDays) : employedDays;
    const ratio = daysPayable / days;

    const fullBasic = n(staff.basic);
    const basic = toRupee(fullBasic * ratio);
    const lines: Line[] = [{ kind: 'earning', name: daysPayable < days ? `Basic salary (${daysPayable}/${days} days)` : 'Basic salary', amount: basic }];
    const comps = await tx.query(`SELECT kind, name, amount FROM salary_components WHERE staff_id = $1 AND is_active ORDER BY kind, name`, [staff.id]);
    let allowances = 0;
    let deductions = 0;
    for (const c of comps) {
      if (c.kind === 'allowance') {
        const a = toRupee(n(c.amount) * ratio);
        if (a > 0) lines.push({ kind: 'earning', name: c.name, amount: a });
        allowances += a;
      }
    }
    const bonus = o.bonus ?? 0;
    if (bonus) lines.push({ kind: 'earning', name: 'Bonus', amount: bonus });
    const gross = basic + allowances + bonus;

    // Deductions never take pay below zero: fixed deductions first, then the extra deduction, then advance recovery.
    for (const c of comps) {
      if (c.kind !== 'deduction' || daysPayable === 0) continue;
      const d = Math.min(n(c.amount), gross - deductions);
      if (d > 0) lines.push({ kind: 'deduction', name: c.name, amount: d });
      deductions += d;
    }
    const extraDeduction = Math.min(o.extraDeduction ?? 0, gross - deductions);
    if (extraDeduction) lines.push({ kind: 'deduction', name: o.note ? `Deduction: ${o.note}` : 'Other deduction', amount: extraDeduction });

    const adv = await tx.one(
      `SELECT COALESCE(sum(LEAST(monthly_recovery, amount - recovered)),0) AS due, COALESCE(sum(amount - recovered),0) AS remaining
       FROM staff_advances WHERE staff_id = $1 AND status = 'open' AND issued_on <= $2`,
      [staff.id, last],
    );
    const wanted = o.advanceRecovery != null ? Math.min(o.advanceRecovery, n(adv!.remaining)) : n(adv!.due);
    const advanceRecovery = Math.max(0, Math.min(wanted, gross - deductions - extraDeduction));
    if (advanceRecovery) lines.push({ kind: 'deduction', name: 'Advance recovery', amount: advanceRecovery });

    return {
      daysInMonth: days,
      daysPayable,
      basic,
      allowances,
      bonus,
      deductions,
      extraDeduction,
      advanceRecovery,
      net: gross - deductions - extraDeduction - advanceRecovery,
      lines,
    };
  }

  private async eligibleStaff(tx: Tx, period: string) {
    const { first, last } = monthBounds(period);
    return tx.query(
      `SELECT s.id, to_char(s.joining_date,'YYYY-MM-DD') AS "joiningDate", to_char(s.leaving_date,'YYYY-MM-DD') AS "leavingDate", ${BASIC_ON('$2::date')} AS basic
       FROM staff s WHERE s.joining_date <= $2 AND (s.leaving_date IS NULL OR s.leaving_date >= $1)
         AND (s.status <> 'left' OR s.leaving_date IS NOT NULL) ORDER BY s.full_name`,
      [first, last],
    );
  }

  private async writeSlip(tx: Tx, runId: string, staffId: string, slip: Awaited<ReturnType<PayrollService['computeSlip']>>, o: Override, flags: { days: boolean; advance: boolean }) {
    await tx.query(
      `INSERT INTO payslips (school_id, run_id, staff_id, days_in_month, days_payable, basic, allowances, bonus, deductions, extra_deduction,
         advance_recovery, net, lines, days_overridden, advance_overridden, note)
       VALUES (app_current_school(), $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
       ON CONFLICT (run_id, staff_id) DO UPDATE SET days_in_month = EXCLUDED.days_in_month, days_payable = EXCLUDED.days_payable,
         basic = EXCLUDED.basic, allowances = EXCLUDED.allowances, bonus = EXCLUDED.bonus, deductions = EXCLUDED.deductions,
         extra_deduction = EXCLUDED.extra_deduction, advance_recovery = EXCLUDED.advance_recovery, net = EXCLUDED.net, lines = EXCLUDED.lines,
         days_overridden = EXCLUDED.days_overridden, advance_overridden = EXCLUDED.advance_overridden, note = EXCLUDED.note`,
      [runId, staffId, slip.daysInMonth, slip.daysPayable, slip.basic, slip.allowances, slip.bonus, slip.deductions, slip.extraDeduction,
        slip.advanceRecovery, slip.net, JSON.stringify(slip.lines), flags.days, flags.advance, o.note ?? null],
    );
  }

  private async updateTotals(tx: Tx, runId: string) {
    await tx.query(
      `UPDATE payroll_runs r SET total_gross = t.g, total_deductions = t.d, total_net = t.n FROM (
         SELECT COALESCE(sum(basic + allowances + bonus),0) g, COALESCE(sum(deductions + extra_deduction + advance_recovery),0) d, COALESCE(sum(net),0) n
         FROM payslips WHERE run_id = $1) t WHERE r.id = $1`,
      [runId],
    );
  }

  /** Re-builds every payslip of a draft run, keeping bonuses, extra deductions, notes and manual day/advance changes. */
  private async rebuild(tx: Tx, runId: string, period: string) {
    const existing = await tx.query(
      `SELECT staff_id, bonus, extra_deduction, advance_recovery, days_payable, days_overridden, advance_overridden, note FROM payslips WHERE run_id = $1`,
      [runId],
    );
    const prev = new Map(existing.map((e) => [e.staff_id, e]));
    const staff = await this.eligibleStaff(tx, period);
    const keep = new Set<string>();
    for (const s of staff) {
      const e = prev.get(s.id);
      const o: Override = e
        ? { bonus: n(e.bonus), extraDeduction: n(e.extra_deduction), note: e.note, daysPayable: e.days_overridden ? n(e.days_payable) : null, advanceRecovery: e.advance_overridden ? n(e.advance_recovery) : null }
        : {};
      const slip = await this.computeSlip(tx, s, period, o);
      await this.writeSlip(tx, runId, s.id, slip, o, { days: !!e?.days_overridden, advance: !!e?.advance_overridden });
      keep.add(s.id);
    }
    const remove = existing.map((e) => e.staff_id).filter((id) => !keep.has(id));
    if (remove.length) await tx.query(`DELETE FROM payslips WHERE run_id = $1 AND staff_id = ANY($2::uuid[])`, [runId, remove]);
    await this.updateTotals(tx, runId);
  }

  async list(auth: SchoolAuth) {
    this.assertView(auth);
    return this.db.tenant(auth.schoolId, async (tx) => {
      const rows = await tx.query(`SELECT ${RUN_COLS} FROM ${RUN_FROM} ORDER BY r.period DESC, r.created_at DESC LIMIT 60`);
      return { items: rows.map(runOut) };
    });
  }

  async prepare(auth: SchoolAuth, input: unknown) {
    const { period } = parse(payrollRunSchema, input);
    return this.db.tenant(auth.schoolId, async (tx) => {
      const exists = await tx.one(`SELECT id, status FROM payroll_runs WHERE period = $1 AND status <> 'cancelled'`, [period]);
      if (exists) throw conflict(`Payroll for ${period} already exists (${exists.status}). Open it from the list.`);
      const staff = await this.eligibleStaff(tx, period);
      if (!staff.length) throw badRequest('No staff were working in this month. Add staff first.');
      const run = await tx.one(`INSERT INTO payroll_runs (school_id, period, prepared_by) VALUES (app_current_school(), $1, $2) RETURNING id`, [period, auth.userId]);
      await this.rebuild(tx, run!.id, period);
      await audit(tx, auth, { action: 'payroll.prepare', entity: 'payroll_run', entityId: run!.id, after: { period, staff: staff.length } });
      return { id: run!.id };
    });
  }

  async get(auth: SchoolAuth, id: string) {
    this.assertView(auth);
    return this.db.tenant(auth.schoolId, async (tx) => {
      const run = await tx.one(`SELECT ${RUN_COLS} FROM ${RUN_FROM} WHERE r.id = $1`, [id]);
      if (!run) throw notFound('Payroll not found');
      const slips = await tx.query(
        `SELECT p.id, p.staff_id AS "staffId", s.full_name AS "fullName", s.employee_code AS "employeeCode", s.designation, s.department,
                s.bank_name AS "bankName", s.bank_last4 AS "bankLast4", p.days_in_month AS "daysInMonth", p.days_payable AS "daysPayable",
                p.basic, p.allowances, p.bonus, p.deductions, p.extra_deduction AS "extraDeduction", p.advance_recovery AS "advanceRecovery",
                p.net, p.lines, p.note, p.days_overridden AS "daysOverridden", p.advance_overridden AS "advanceOverridden"
         FROM payslips p JOIN staff s ON s.id = p.staff_id WHERE p.run_id = $1 ORDER BY s.full_name`,
        [id],
      );
      const isOwner = await this.isOwner(tx, auth.userId);
      const school = await tx.one(`SELECT name, address, phone FROM schools WHERE id = app_current_school()`);
      const r = runOut(run);
      return {
        run: r,
        school,
        payslips: slips.map((p) => ({
          ...p, basic: n(p.basic), allowances: n(p.allowances), bonus: n(p.bonus), deductions: n(p.deductions),
          extraDeduction: n(p.extraDeduction), advanceRecovery: n(p.advanceRecovery), net: n(p.net),
        })),
        access: {
          canEdit: r.status === 'draft' && can(auth, 'payroll.prepare'),
          canApprove: r.status === 'draft' && can(auth, 'payroll.approve') && (r.preparedById !== auth.userId || isOwner),
          approveBlockedReason:
            r.status === 'draft' && can(auth, 'payroll.approve') && r.preparedById === auth.userId && !isOwner
              ? 'You prepared this payroll, so someone else must approve it.'
              : null,
          canMarkPaid: r.status === 'approved' && can(auth, 'payroll.approve'),
          canCancel: (r.status === 'draft' && can(auth, 'payroll.prepare')) || (r.status === 'approved' && can(auth, 'payroll.approve')),
        },
      };
    });
  }

  private async isOwner(tx: Tx, userId: string) {
    const r = await tx.one(`SELECT 1 FROM user_roles ur JOIN roles ro ON ro.id = ur.role_id WHERE ur.user_id = $1 AND ro.key = 'owner'`, [userId]);
    return !!r;
  }

  private async lockRun(tx: Tx, id: string) {
    const run = await tx.one(`SELECT id, period, status, prepared_by FROM payroll_runs WHERE id = $1 FOR UPDATE`, [id]);
    if (!run) throw notFound('Payroll not found');
    return run;
  }

  async refresh(auth: SchoolAuth, id: string) {
    return this.db.tenant(auth.schoolId, async (tx) => {
      const run = await this.lockRun(tx, id);
      if (run.status !== 'draft') throw badRequest('Only a draft payroll can be refreshed');
      await this.rebuild(tx, id, run.period);
      await audit(tx, auth, { action: 'payroll.refresh', entity: 'payroll_run', entityId: id });
      return { ok: true };
    });
  }

  async adjust(auth: SchoolAuth, runId: string, slipId: string, input: unknown) {
    const p = parse(payslipAdjustSchema, input);
    return this.db.tenant(auth.schoolId, async (tx) => {
      const run = await this.lockRun(tx, runId);
      if (run.status !== 'draft') throw badRequest('This payroll is no longer a draft');
      const e = await tx.one(
        `SELECT p.*, to_char(s.joining_date,'YYYY-MM-DD') AS "joiningDate", to_char(s.leaving_date,'YYYY-MM-DD') AS "leavingDate", ${BASIC_ON('$3::date')} AS basic_now
         FROM payslips p JOIN staff s ON s.id = p.staff_id WHERE p.id = $1 AND p.run_id = $2`,
        [slipId, runId, monthBounds(run.period).last],
      );
      if (!e) throw notFound('Payslip not found');
      const daysOverridden = p.daysPayable !== undefined ? true : e.days_overridden;
      const advanceOverridden = p.advanceRecovery !== undefined ? true : e.advance_overridden;
      const o: Override = {
        bonus: p.bonus ?? n(e.bonus),
        extraDeduction: p.extraDeduction ?? n(e.extra_deduction),
        note: p.note !== undefined ? p.note : e.note,
        daysPayable: daysOverridden ? (p.daysPayable ?? n(e.days_payable)) : null,
        advanceRecovery: advanceOverridden ? (p.advanceRecovery ?? n(e.advance_recovery)) : null,
      };
      const staff = { id: e.staff_id, joiningDate: e.joiningDate, leavingDate: e.leavingDate, basic: e.basic_now };
      const slip = await this.computeSlip(tx, staff, run.period, o);
      if ((p.extraDeduction ?? 0) > slip.extraDeduction) throw badRequest('The deduction is more than the salary left after other deductions');
      await this.writeSlip(tx, runId, e.staff_id, slip, o, { days: daysOverridden, advance: advanceOverridden });
      await this.updateTotals(tx, runId);
      await audit(tx, auth, { action: 'payroll.adjust', entity: 'payslip', entityId: slipId, before: { bonus: n(e.bonus), extra: n(e.extra_deduction), adv: n(e.advance_recovery), days: e.days_payable }, after: p });
      return { ok: true, net: slip.net };
    });
  }

  async approve(auth: SchoolAuth, id: string) {
    return this.db.tenant(auth.schoolId, async (tx) => {
      const run = await this.lockRun(tx, id);
      if (run.status !== 'draft') throw badRequest('Only a draft payroll can be approved');
      if (run.prepared_by === auth.userId && !(await this.isOwner(tx, auth.userId))) {
        throw forbidden('You prepared this payroll, so someone else must approve it.');
      }
      // Re-calculate first so the approved figures match current salaries and advances exactly.
      await this.rebuild(tx, id, run.period);
      const slips = await tx.query(`SELECT id, staff_id, advance_recovery FROM payslips WHERE run_id = $1 AND advance_recovery > 0`, [id]);
      for (const s of slips) {
        let left = n(s.advance_recovery);
        const advances = await tx.query(
          `SELECT id, amount - recovered AS remaining FROM staff_advances WHERE staff_id = $1 AND status = 'open' ORDER BY issued_on, created_at FOR UPDATE`,
          [s.staff_id],
        );
        for (const a of advances) {
          if (left <= 0) break;
          const take = Math.min(left, n(a.remaining));
          await tx.query(
            `UPDATE staff_advances SET recovered = recovered + $2, status = CASE WHEN recovered + $2 >= amount THEN 'closed' ELSE 'open' END WHERE id = $1`,
            [a.id, take],
          );
          await tx.query(`INSERT INTO advance_recoveries (school_id, payslip_id, advance_id, amount) VALUES (app_current_school(), $1,$2,$3)`, [s.id, a.id, take]);
          left -= take;
        }
        if (left > 0) throw badRequest('An advance changed while approving. Please try again.');
      }
      const count = await tx.one(`SELECT count(*) AS c FROM payslips WHERE run_id = $1`, [id]);
      if (!n(count!.c)) throw badRequest('This payroll has no staff');
      await tx.query(`UPDATE payroll_runs SET status = 'approved', approved_by = $2, approved_at = now() WHERE id = $1`, [id, auth.userId]);
      await audit(tx, auth, { action: 'payroll.approve', entity: 'payroll_run', entityId: id, after: { period: run.period } });
      return { ok: true };
    });
  }

  async markPaid(auth: SchoolAuth, id: string, input: unknown) {
    const p = parse(markPaidSchema, input);
    return this.db.tenant(auth.schoolId, async (tx) => {
      const run = await this.lockRun(tx, id);
      if (run.status !== 'approved') throw badRequest('Approve the payroll before marking it paid');
      await tx.query(`UPDATE payroll_runs SET status = 'paid', paid_by = $2, paid_on = $3, payment_method = $4 WHERE id = $1`, [id, auth.userId, p.paidOn, p.method]);
      await audit(tx, auth, { action: 'payroll.paid', entity: 'payroll_run', entityId: id, after: p });
      return { ok: true };
    });
  }

  async cancel(auth: SchoolAuth, id: string, input: unknown) {
    const p = parse(cancelRunSchema, input);
    return this.db.tenant(auth.schoolId, async (tx) => {
      const run = await this.lockRun(tx, id);
      if (run.status === 'paid') throw badRequest('A paid payroll cannot be cancelled');
      if (run.status === 'cancelled') throw badRequest('Already cancelled');
      if (run.status === 'draft' && !can(auth, 'payroll.prepare') && !can(auth, 'payroll.approve')) throw forbidden();
      if (run.status === 'approved' && !can(auth, 'payroll.approve')) throw forbidden();
      // Give back any advance amounts this run recovered.
      const rec = await tx.query(
        `SELECT ar.advance_id, ar.amount FROM advance_recoveries ar JOIN payslips ps ON ps.id = ar.payslip_id WHERE ps.run_id = $1`,
        [id],
      );
      for (const r of rec) {
        await tx.query(`UPDATE staff_advances SET recovered = recovered - $2, status = 'open' WHERE id = $1`, [r.advance_id, n(r.amount)]);
      }
      await tx.query(`DELETE FROM advance_recoveries ar USING payslips ps WHERE ps.id = ar.payslip_id AND ps.run_id = $1`, [id]);
      await tx.query(`UPDATE payroll_runs SET status = 'cancelled', cancelled_by = $2, cancel_reason = $3 WHERE id = $1`, [id, auth.userId, p.reason]);
      await audit(tx, auth, { action: 'payroll.cancel', entity: 'payroll_run', entityId: id, after: p });
      return { ok: true };
    });
  }

  async payslip(auth: SchoolAuth, id: string) {
    this.assertView(auth);
    return this.db.tenant(auth.schoolId, async (tx) => {
      const p = await tx.one(
        `SELECT p.id, r.id AS "runId", r.period, r.status, to_char(r.paid_on,'YYYY-MM-DD') AS "paidOn", r.payment_method AS "paymentMethod",
                s.full_name AS "fullName", s.employee_code AS "employeeCode", s.designation, s.department, s.cnic_last4 AS "cnicLast4",
                s.bank_name AS "bankName", s.bank_last4 AS "bankLast4", to_char(s.joining_date,'YYYY-MM-DD') AS "joiningDate",
                p.days_in_month AS "daysInMonth", p.days_payable AS "daysPayable", p.basic, p.allowances, p.bonus, p.deductions,
                p.extra_deduction AS "extraDeduction", p.advance_recovery AS "advanceRecovery", p.net, p.lines, p.note,
                (SELECT COALESCE(sum(a.amount - a.recovered),0) FROM staff_advances a WHERE a.staff_id = s.id AND a.status = 'open') AS "advanceBalance"
         FROM payslips p JOIN payroll_runs r ON r.id = p.run_id JOIN staff s ON s.id = p.staff_id WHERE p.id = $1`,
        [id],
      );
      if (!p) throw notFound('Payslip not found');
      const school = await tx.one(`SELECT name, address, phone FROM schools WHERE id = app_current_school()`);
      const nums = ['basic', 'allowances', 'bonus', 'deductions', 'extraDeduction', 'advanceRecovery', 'net', 'advanceBalance'];
      for (const k of nums) (p as any)[k] = n((p as any)[k]);
      return { payslip: p, school };
    });
  }

  async dashboard(tx: Tx, period: string) {
    const staff = await tx.one(`SELECT count(*) FILTER (WHERE status <> 'left') AS active FROM staff`);
    const current = await tx.one(`SELECT id, status, total_net AS net FROM payroll_runs WHERE period = $1 AND status <> 'cancelled'`, [period]);
    const last = await tx.one(
      `SELECT period, total_net AS net, to_char(paid_on,'YYYY-MM-DD') AS "paidOn" FROM payroll_runs WHERE status = 'paid' ORDER BY period DESC LIMIT 1`,
    );
    const adv = await tx.one(`SELECT COALESCE(sum(amount - recovered),0) AS due FROM staff_advances WHERE status = 'open'`);
    return {
      activeStaff: n(staff!.active),
      period,
      current: current ? { id: current.id, status: current.status, net: n(current.net) } : null,
      lastPaid: last ? { period: last.period, net: n(last.net), paidOn: last.paidOn } : null,
      advancesDue: n(adv!.due),
    };
  }
}
