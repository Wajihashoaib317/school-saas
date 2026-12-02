import { Injectable } from '@nestjs/common';
import { dateRangeSchema, expenseCategorySchema, expenseSchema, voidExpenseSchema } from '@school/shared';
import { DbService, Tx } from '../../db/db.service';
import { audit } from '../../common/audit';
import { SchoolAuth } from '../../common/auth';
import { badRequest, notFound, parse } from '../../common/errors';

const n = (v: unknown) => Number(v ?? 0);
const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => '\\' + c);
const DEFAULT_CATEGORIES = ['Utilities (electricity, gas, water)', 'Rent', 'Stationery & printing', 'Repairs & maintenance', 'Transport & fuel', 'Events & functions', 'Cleaning & supplies', 'Internet & phone', 'Other'];

async function nextVoucher(tx: Tx) {
  await tx.query(
    `INSERT INTO number_sequences (school_id, key, prefix, pad, next_value) VALUES (app_current_school(), 'expense', 'EXP-', 6, 1) ON CONFLICT (school_id, key) DO NOTHING`,
  );
  const r = await tx.one(`UPDATE number_sequences SET next_value = next_value + 1 WHERE key = 'expense' RETURNING prefix, pad, next_value - 1 AS value`);
  return `${r!.prefix}${String(r!.value).padStart(r!.pad, '0')}`;
}

@Injectable()
export class FinanceService {
  constructor(private db: DbService) {}

  // ---------- Categories ----------
  async categories(auth: SchoolAuth) {
    return this.db.tenant(auth.schoolId, async (tx) => {
      let rows = await tx.query(`SELECT id, name, is_active AS "isActive" FROM expense_categories ORDER BY name`);
      if (!rows.length) {
        for (const c of DEFAULT_CATEGORIES) await tx.query(`INSERT INTO expense_categories (school_id, name) VALUES (app_current_school(), $1) ON CONFLICT DO NOTHING`, [c]);
        rows = await tx.query(`SELECT id, name, is_active AS "isActive" FROM expense_categories ORDER BY name`);
      }
      return rows;
    });
  }

  async addCategory(auth: SchoolAuth, input: unknown) {
    const p = parse(expenseCategorySchema, input);
    return this.db.tenant(auth.schoolId, async (tx) => {
      const r = await tx.one(`INSERT INTO expense_categories (school_id, name) VALUES (app_current_school(), $1) RETURNING id`, [p.name]);
      await audit(tx, auth, { action: 'expense.category', entity: 'expense_category', entityId: r!.id, after: p });
      return r;
    });
  }

  // ---------- Expenses ----------
  async list(auth: SchoolAuth, q: Record<string, string>) {
    const range = parse(dateRangeSchema, { from: q.from, to: q.to });
    return this.db.tenant(auth.schoolId, async (tx) => {
      const params: unknown[] = [range.from, range.to];
      const where = ['e.spent_on BETWEEN $1 AND $2'];
      if (q.categoryId && /^[0-9a-f-]{36}$/i.test(q.categoryId)) {
        params.push(q.categoryId);
        where.push(`e.category_id = $${params.length}`);
      }
      if (q.q?.trim()) {
        params.push(`%${escapeLike(q.q.trim().toLowerCase())}%`);
        where.push(`(lower(e.description) LIKE $${params.length} OR lower(coalesce(e.paid_to,'')) LIKE $${params.length} OR lower(e.voucher_no) LIKE $${params.length})`);
      }
      const rows = await tx.query(
        `SELECT e.id, e.voucher_no AS "voucherNo", to_char(e.spent_on,'YYYY-MM-DD') AS "spentOn", e.amount, e.paid_to AS "paidTo", e.method, e.reference,
                e.description, e.status, e.void_reason AS "voidReason", c.id AS "categoryId", c.name AS "category", u.name AS "createdBy"
         FROM expenses e JOIN expense_categories c ON c.id = e.category_id LEFT JOIN users u ON u.id = e.created_by
         WHERE ${where.join(' AND ')} ORDER BY e.spent_on DESC, e.created_at DESC LIMIT 1000`,
        params,
      );
      const items = rows.map((r) => ({ ...r, amount: n(r.amount) }));
      const posted = items.filter((r) => r.status === 'posted');
      const byCategory = new Map<string, number>();
      for (const r of posted) byCategory.set(r.category, (byCategory.get(r.category) ?? 0) + r.amount);
      return {
        items,
        total: posted.reduce((a, r) => a + r.amount, 0),
        byCategory: [...byCategory.entries()].map(([category, amount]) => ({ category, amount })).sort((a, b) => b.amount - a.amount),
      };
    });
  }

  async create(auth: SchoolAuth, input: unknown) {
    const p = parse(expenseSchema, input);
    return this.db.tenant(auth.schoolId, async (tx) => {
      const c = await tx.one(`SELECT 1 FROM expense_categories WHERE id = $1`, [p.categoryId]);
      if (!c) throw badRequest('Choose a category');
      const no = await nextVoucher(tx);
      const r = await tx.one(
        `INSERT INTO expenses (school_id, voucher_no, category_id, spent_on, amount, paid_to, method, reference, description, created_by)
         VALUES (app_current_school(), $1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id, voucher_no AS "voucherNo"`,
        [no, p.categoryId, p.spentOn, p.amount, p.paidTo, p.method, p.reference, p.description, auth.userId],
      );
      await audit(tx, auth, { action: 'expense.create', entity: 'expense', entityId: r!.id, after: { ...p, voucherNo: no } });
      return r;
    });
  }

  async void(auth: SchoolAuth, id: string, input: unknown) {
    const p = parse(voidExpenseSchema, input);
    return this.db.tenant(auth.schoolId, async (tx) => {
      const e = await tx.one(`SELECT status, amount, voucher_no FROM expenses WHERE id = $1 FOR UPDATE`, [id]);
      if (!e) throw notFound('Expense not found');
      if (e.status === 'void') throw badRequest('Already cancelled');
      await tx.query(`UPDATE expenses SET status = 'void', void_reason = $2, voided_by = $3 WHERE id = $1`, [id, p.reason, auth.userId]);
      await audit(tx, auth, { action: 'expense.void', entity: 'expense', entityId: id, before: { status: 'posted', amount: n(e.amount) }, after: p });
      return { ok: true };
    });
  }

  // ---------- Reports ----------
  /** Income (fees) vs spending (expenses + salaries paid), month by month, for a date range. */
  async financeReport(auth: SchoolAuth, q: Record<string, string>) {
    const r = parse(dateRangeSchema, { from: q.from, to: q.to });
    return this.db.tenant(auth.schoolId, async (tx) => {
      const fees = await tx.query(
        `SELECT to_char(paid_on,'YYYY-MM') AS m, method, sum(amount) AS a FROM payments WHERE status = 'posted' AND paid_on BETWEEN $1 AND $2 GROUP BY 1, 2`,
        [r.from, r.to],
      );
      const exp = await tx.query(
        `SELECT to_char(e.spent_on,'YYYY-MM') AS m, c.name AS category, sum(e.amount) AS a FROM expenses e JOIN expense_categories c ON c.id = e.category_id
         WHERE e.status = 'posted' AND e.spent_on BETWEEN $1 AND $2 GROUP BY 1, 2`,
        [r.from, r.to],
      );
      const pay = await tx.query(
        `SELECT to_char(paid_on,'YYYY-MM') AS m, sum(total_net) AS a FROM payroll_runs WHERE status = 'paid' AND paid_on BETWEEN $1 AND $2 GROUP BY 1`,
        [r.from, r.to],
      );
      const months = new Map<string, { month: string; fees: number; expenses: number; salaries: number }>();
      const get = (m: string) => months.get(m) ?? (months.set(m, { month: m, fees: 0, expenses: 0, salaries: 0 }), months.get(m)!);
      const byMethod = new Map<string, number>();
      const byCategory = new Map<string, number>();
      for (const f of fees) {
        get(f.m).fees += n(f.a);
        byMethod.set(f.method, (byMethod.get(f.method) ?? 0) + n(f.a));
      }
      for (const e of exp) {
        get(e.m).expenses += n(e.a);
        byCategory.set(e.category, (byCategory.get(e.category) ?? 0) + n(e.a));
      }
      for (const p of pay) get(p.m).salaries += n(p.a);
      const rows = [...months.values()].sort((a, b) => a.month.localeCompare(b.month)).map((m) => ({ ...m, net: m.fees - m.expenses - m.salaries }));
      const totals = rows.reduce((a, m) => ({ fees: a.fees + m.fees, expenses: a.expenses + m.expenses, salaries: a.salaries + m.salaries, net: a.net + m.net }), { fees: 0, expenses: 0, salaries: 0, net: 0 });
      const outstanding = await tx.one(`SELECT COALESCE(sum(total - paid),0) AS a FROM invoices WHERE status IN ('unpaid','partial')`);
      return {
        from: r.from, to: r.to, months: rows, totals,
        feesByMethod: [...byMethod.entries()].map(([method, amount]) => ({ method, amount })).sort((a, b) => b.amount - a.amount),
        expensesByCategory: [...byCategory.entries()].map(([category, amount]) => ({ category, amount })).sort((a, b) => b.amount - a.amount),
        outstandingFees: n(outstanding!.a),
      };
    });
  }

  /** Billed vs collected per class for vouchers of the months in range. */
  async feeCollectionReport(auth: SchoolAuth, q: Record<string, string>) {
    const r = parse(dateRangeSchema, { from: q.from, to: q.to });
    return this.db.tenant(auth.schoolId, async (tx) => {
      const rows = await tx.query(
        `SELECT c.name AS "className", c.sort_order, count(DISTINCT i.student_id) AS students,
                sum(i.total) AS billed, sum(i.paid) AS collected, sum(i.total - i.paid) AS outstanding,
                sum(i.concession) AS concession
         FROM invoices i LEFT JOIN classes c ON c.id = i.class_id
         WHERE i.status <> 'void' AND i.kind = 'monthly' AND i.period BETWEEN to_char($1::date,'YYYY-MM') AND to_char($2::date,'YYYY-MM')
         GROUP BY c.name, c.sort_order ORDER BY c.sort_order NULLS LAST, c.name`,
        [r.from, r.to],
      );
      const items = rows.map((x) => ({
        className: x.className ?? '—', students: n(x.students), billed: n(x.billed), collected: n(x.collected), outstanding: n(x.outstanding), concession: n(x.concession),
        percent: n(x.billed) ? Math.round((n(x.collected) / n(x.billed)) * 1000) / 10 : null,
      }));
      const t = items.reduce((a, x) => ({ billed: a.billed + x.billed, collected: a.collected + x.collected, outstanding: a.outstanding + x.outstanding, concession: a.concession + x.concession }), { billed: 0, collected: 0, outstanding: 0, concession: 0 });
      return { from: r.from, to: r.to, items, totals: { ...t, percent: t.billed ? Math.round((t.collected / t.billed) * 1000) / 10 : null } };
    });
  }

  /** Students with unpaid fees, with the parent's phone for reminders. */
  async defaulters(auth: SchoolAuth, q: Record<string, string>) {
    const overdueOnly = q.overdue !== 'false';
    return this.db.tenant(auth.schoolId, async (tx) => {
      const today = (await tx.one(`SELECT to_char((now() AT TIME ZONE (SELECT timezone FROM schools WHERE id = app_current_school()))::date,'YYYY-MM-DD') AS d`))!.d;
      const params: unknown[] = [today];
      let cls = '';
      if (q.classId && /^[0-9a-f-]{36}$/i.test(q.classId)) {
        params.push(q.classId);
        cls = `AND en.class_id = $${params.length}`;
      }
      const rows = await tx.query(
        `SELECT s.id, s.full_name AS "fullName", s.student_code AS "studentCode", s.gender, c.name AS "className", sec.name AS "sectionName",
                g.name AS "guardianName", g.phone AS "guardianPhone",
                sum(i.total - i.paid) AS outstanding,
                sum(i.total - i.paid) FILTER (WHERE i.due_date < $1) AS overdue,
                count(*) AS vouchers, to_char(min(i.due_date),'YYYY-MM-DD') AS "oldestDue"
         FROM invoices i JOIN students s ON s.id = i.student_id
         LEFT JOIN enrollments en ON en.student_id = s.id AND en.status = 'active'
         LEFT JOIN classes c ON c.id = en.class_id LEFT JOIN sections sec ON sec.id = en.section_id
         LEFT JOIN LATERAL (SELECT gg.name, gg.phone FROM student_guardians sg JOIN guardians gg ON gg.id = sg.guardian_id
                            WHERE sg.student_id = s.id ORDER BY sg.is_primary DESC LIMIT 1) g ON true
         WHERE i.status IN ('unpaid','partial') ${cls}
         GROUP BY s.id, c.name, c.sort_order, sec.name, g.name, g.phone
         HAVING ${overdueOnly ? 'sum(i.total - i.paid) FILTER (WHERE i.due_date < $1) > 0' : 'sum(i.total - i.paid) > 0'}
         ORDER BY overdue DESC NULLS LAST, outstanding DESC LIMIT 2000`,
        params,
      );
      const settings = await tx.one(`SELECT bank_key AS "bankKey", bank_account_no AS "bankAccountNo", bank_account_title AS "bankAccountTitle" FROM fee_settings`);
      const school = await tx.one(`SELECT name, phone FROM schools WHERE id = app_current_school()`);
      const items = rows.map((r) => ({ ...r, outstanding: n(r.outstanding), overdue: n(r.overdue), vouchers: n(r.vouchers) }));
      return { today, items, total: items.reduce((a, r) => a + r.outstanding, 0), bank: settings ?? null, school };
    });
  }

  async dashboard(tx: Tx) {
    const m = await tx.one(
      `SELECT COALESCE(sum(amount),0) AS a FROM expenses WHERE status = 'posted'
         AND to_char(spent_on,'YYYY-MM') = to_char(now() AT TIME ZONE (SELECT timezone FROM schools WHERE id = app_current_school()),'YYYY-MM')`,
    );
    return { monthExpenses: n(m!.a) };
  }
}
