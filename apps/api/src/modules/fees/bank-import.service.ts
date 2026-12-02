import { Injectable } from '@nestjs/common';
import { BANK_KEYS, bankByKey, bankImportMappingSchema, bankRowAssignSchema, type StatementMapping } from '@school/shared';
import { DbService, Tx } from '../../db/db.service';
import { audit } from '../../common/audit';
import { SchoolAuth } from '../../common/auth';
import { badRequest, notFound, parse } from '../../common/errors';
import { sha256 } from '../../common/crypto';
import type { UploadedFile } from '../students/students.service';
import { FeesService } from './fees.service';
import { detectMapping, extractCredits, readSheet, type Txn } from './statement-parser';

const n = (v: unknown) => Number(v ?? 0);
const rs = (p: number) => `Rs. ${(p / 100).toLocaleString('en-PK', { maximumFractionDigits: 2 })}`;

type Student = { id: string; code: string; admission: string; outstanding: number };

/** Finds which student a deposit is for, from what the parent wrote in the description / reference. */
export function findStudent(text: string, idx: { byCode: Map<string, Student>; byInvoice: Map<string, Student>; byAdmission: Map<string, Student> }) {
  const t = ` ${text} `;
  const codes = new Set<Student>();
  for (const m of t.matchAll(/STU[\s\-_#:.]*0*(\d{1,7})(?!\d)/gi)) {
    const s = idx.byCode.get(`STU-${m[1].padStart(6, '0')}`);
    if (s) codes.add(s);
  }
  if (codes.size === 1) return { student: [...codes][0], reason: 'student_id' };
  if (codes.size > 1) return { student: null, reason: 'several', message: 'Mentions more than one Student ID' };
  for (const m of t.matchAll(/INV[\s\-_#:.]*0*(\d{1,7})(?!\d)/gi)) {
    const s = idx.byInvoice.get(`INV-${m[1].padStart(6, '0')}`);
    if (s) return { student: s, reason: 'voucher' };
  }
  const found = new Set<Student>();
  for (const tok of t.toLowerCase().split(/[\s,;:()|]+/)) {
    const clean = tok.replace(/^[#.\-]+|[#.\-]+$/g, '');
    // Short plain numbers (dates, amounts) are too ambiguous to be treated as admission numbers.
    if (clean.length < 3 || (/^\d+$/.test(clean) && clean.length < 4)) continue;
    const s = idx.byAdmission.get(clean);
    if (s) found.add(s);
  }
  if (found.size === 1) return { student: [...found][0], reason: 'admission_no' };
  if (found.size > 1) return { student: null, reason: 'several', message: 'Matches more than one admission number' };
  return { student: null, reason: null };
}

const ROW_COLS = `r.id, r.row_no AS "rowNo", to_char(r.txn_date,'YYYY-MM-DD') AS date, r.description, r.reference, r.amount, r.status,
  r.match_reason AS "matchReason", r.message, r.payment_id AS "paymentId", r.student_id AS "studentId",
  s.full_name AS "studentName", s.student_code AS "studentCode", c.name AS "className", sec.name AS "sectionName", p.receipt_no AS "receiptNo",
  (SELECT COALESCE(sum(i.total - i.paid),0) FROM invoices i WHERE i.student_id = r.student_id AND i.status IN ('unpaid','partial')) AS outstanding`;
const ROW_FROM = `bank_import_rows r
  LEFT JOIN students s ON s.id = r.student_id
  LEFT JOIN LATERAL (SELECT e.section_id FROM enrollments e WHERE e.student_id = s.id ORDER BY e.created_at DESC LIMIT 1) en ON true
  LEFT JOIN sections sec ON sec.id = en.section_id LEFT JOIN classes c ON c.id = sec.class_id
  LEFT JOIN payments p ON p.id = r.payment_id`;

@Injectable()
export class BankImportService {
  constructor(private db: DbService, private fees: FeesService) {}

  private async index(tx: Tx) {
    const students = await tx.query(
      `SELECT s.id, s.student_code AS code, lower(s.admission_no) AS admission,
              (SELECT COALESCE(sum(i.total - i.paid),0) FROM invoices i WHERE i.student_id = s.id AND i.status IN ('unpaid','partial')) AS outstanding
       FROM students s`,
    );
    const byCode = new Map<string, Student>();
    const byAdmission = new Map<string, Student>();
    const byId = new Map<string, Student>();
    const dupAdmission = new Set<string>();
    for (const r of students) {
      const s: Student = { id: r.id, code: r.code, admission: r.admission, outstanding: n(r.outstanding) };
      byCode.set(s.code.toUpperCase(), s);
      byId.set(s.id, s);
      if (byAdmission.has(s.admission)) dupAdmission.add(s.admission);
      byAdmission.set(s.admission, s);
    }
    for (const a of dupAdmission) byAdmission.delete(a);
    const byInvoice = new Map<string, Student>();
    for (const r of await tx.query(`SELECT invoice_no, student_id FROM invoices WHERE status IN ('unpaid','partial')`)) {
      const s = byId.get(r.student_id);
      if (s) byInvoice.set(String(r.invoice_no).toUpperCase(), s);
    }
    return { byCode, byInvoice, byAdmission, byId };
  }

  /** Status for a row matched to a student, checked against what the student owes. */
  private judge(amount: number, s: Student | null, pendingForStudent: number) {
    if (!s) return { status: 'unmatched', message: null as string | null };
    const left = s.outstanding - pendingForStudent;
    if (left <= 0) return { status: 'review', message: 'No fee due for this student' };
    if (amount > left) return { status: 'review', message: `More than the fee due (${rs(left)})` };
    return { status: 'matched', message: null };
  }

  async upload(auth: SchoolAuth, file: UploadedFile | undefined, bankKey: string, mappingJson?: string) {
    if (!file) throw badRequest('Choose the statement file');
    if (!BANK_KEYS.includes(bankKey)) throw badRequest('Choose your bank');
    let sheet;
    try {
      sheet = await readSheet(file.buffer, file.originalname ?? 'statement.csv');
    } catch (e: any) {
      throw badRequest(e?.message?.length < 200 ? e.message : 'Could not read this file. Download the statement as Excel (.xlsx) or CSV.');
    }
    if (!sheet.headers.length || !sheet.rows.length) throw badRequest('No transactions found in this file');
    if (sheet.rows.length > 5000) throw badRequest('Upload at most 5,000 rows at a time (one month is usually enough)');

    return this.db.tenant(auth.schoolId, async (tx) => {
      let mapping: StatementMapping | undefined;
      if (mappingJson) {
        try {
          mapping = JSON.parse(mappingJson);
        } catch {
          throw badRequest('Invalid column choice');
        }
      } else {
        const saved = await tx.one(`SELECT mapping FROM bank_profiles WHERE bank_key = $1`, [bankKey]);
        const savedMap = saved?.mapping as StatementMapping | undefined;
        // Use the remembered columns only if this file has them all.
        if (savedMap && Object.values(savedMap).every((h) => !h || sheet.headers.includes(h))) mapping = savedMap;
        else mapping = detectMapping(sheet.headers);
      }
      const check = bankImportMappingSchema.safeParse(mapping);
      const unknown = Object.values(mapping ?? {}).some((h) => h && !sheet.headers.includes(h));
      if (!check.success || unknown) {
        return { needsMapping: true, headers: sheet.headers, mapping, sample: sheet.rows.slice(0, 5) };
      }
      const m = check.data as StatementMapping;
      const { txns, skipped, debits } = extractCredits(sheet, m);
      if (!txns.length) {
        return {
          needsMapping: true, headers: sheet.headers, mapping: m, sample: sheet.rows.slice(0, 5),
          message: `No deposits found (${debits} withdrawals, ${skipped} unreadable rows). Check the columns below.`,
        };
      }
      await tx.query(
        `INSERT INTO bank_profiles (school_id, bank_key, mapping) VALUES (app_current_school(), $1, $2)
         ON CONFLICT (school_id, bank_key) DO UPDATE SET mapping = EXCLUDED.mapping, updated_at = now()`,
        [bankKey, JSON.stringify(m)],
      );
      const dates = txns.map((t) => t.date).sort();
      const imp = await tx.one(
        `INSERT INTO bank_imports (school_id, bank_key, file_name, from_date, to_date, created_by) VALUES (app_current_school(), $1,$2,$3,$4,$5) RETURNING id`,
        [bankKey, (file.originalname ?? 'statement').slice(0, 200), dates[0], dates[dates.length - 1], auth.userId],
      );
      const idx = await this.index(tx);
      const seen = new Map<string, number>();
      const pending = new Map<string, number>();
      const summary = { matched: 0, review: 0, unmatched: 0, duplicate: 0 };
      for (const t of txns) {
        const fp = this.fingerprint(bankKey, t, seen);
        const posted = await tx.one(`SELECT 1 FROM bank_import_rows WHERE fingerprint = $1 AND status = 'posted'`, [fp]);
        const found = findStudent(`${t.description} ${t.reference ?? ''}`, idx);
        let status: string;
        let message: string | null = found.message ?? null;
        if (posted) {
          status = 'duplicate';
          message = 'Already posted from an earlier statement';
        } else {
          const j = this.judge(t.amount, found.student, pending.get(found.student?.id ?? '') ?? 0);
          status = found.reason === 'several' ? 'unmatched' : j.status;
          message = message ?? j.message;
          if (status === 'matched' && found.student) pending.set(found.student.id, (pending.get(found.student.id) ?? 0) + t.amount);
        }
        summary[status as keyof typeof summary]++;
        await tx.query(
          `INSERT INTO bank_import_rows (school_id, import_id, row_no, txn_date, description, reference, amount, fingerprint, student_id, match_reason, status, message)
           VALUES (app_current_school(), $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
          [imp!.id, t.rowNo, t.date, t.description, t.reference, t.amount, fp, found.student?.id ?? null, found.student ? found.reason : null, status, message],
        );
      }
      await audit(tx, auth, { action: 'bank.import', entity: 'bank_import', entityId: imp!.id, after: { bankKey, deposits: txns.length, ...summary } });
      return { id: imp!.id, deposits: txns.length, skipped, debits, ...summary };
    });
  }

  private fingerprint(bankKey: string, t: Txn, seen: Map<string, number>) {
    const base = sha256([bankKey, t.date, t.amount, t.description.toLowerCase(), (t.reference ?? '').toLowerCase()].join('|'));
    const k = (seen.get(base) ?? 0) + 1; // identical deposits on the same day are told apart by their order
    seen.set(base, k);
    return `${base}:${k}`;
  }

  async list(auth: SchoolAuth) {
    return this.db.tenant(auth.schoolId, async (tx) => {
      const rows = await tx.query(
        `SELECT b.id, b.bank_key AS "bankKey", b.file_name AS "fileName", to_char(b.from_date,'YYYY-MM-DD') AS "fromDate", to_char(b.to_date,'YYYY-MM-DD') AS "toDate",
                b.created_at AS "createdAt", u.name AS "createdBy",
                count(r.*) AS deposits, COALESCE(sum(r.amount),0) AS total,
                count(r.*) FILTER (WHERE r.status = 'posted') AS posted, COALESCE(sum(r.amount) FILTER (WHERE r.status = 'posted'),0) AS "postedAmount",
                count(r.*) FILTER (WHERE r.status = 'matched') AS ready,
                count(r.*) FILTER (WHERE r.status IN ('unmatched','review')) AS attention
         FROM bank_imports b LEFT JOIN bank_import_rows r ON r.import_id = b.id LEFT JOIN users u ON u.id = b.created_by
         GROUP BY b.id, u.name ORDER BY b.created_at DESC LIMIT 100`,
      );
      return {
        items: rows.map((r) => ({
          ...r, bankName: bankByKey(r.bankKey)?.name ?? r.bankKey, deposits: n(r.deposits), total: n(r.total), posted: n(r.posted),
          postedAmount: n(r.postedAmount), ready: n(r.ready), attention: n(r.attention),
        })),
      };
    });
  }

  async get(auth: SchoolAuth, id: string) {
    return this.db.tenant(auth.schoolId, async (tx) => {
      const b = await tx.one(
        `SELECT b.id, b.bank_key AS "bankKey", b.file_name AS "fileName", to_char(b.from_date,'YYYY-MM-DD') AS "fromDate",
                to_char(b.to_date,'YYYY-MM-DD') AS "toDate", b.created_at AS "createdAt", u.name AS "createdBy"
         FROM bank_imports b LEFT JOIN users u ON u.id = b.created_by WHERE b.id = $1`,
        [id],
      );
      if (!b) throw notFound('Statement not found');
      const rows = await tx.query(`SELECT ${ROW_COLS} FROM ${ROW_FROM} WHERE r.import_id = $1 ORDER BY r.row_no`, [id]);
      const items = rows.map((r) => ({ ...r, amount: n(r.amount), outstanding: n(r.outstanding) }));
      const sum = (st: string[]) => items.filter((r) => st.includes(r.status));
      return {
        import: { ...b, bankName: bankByKey(b.bankKey)?.name ?? b.bankKey },
        rows: items,
        counts: {
          matched: sum(['matched']).length, review: sum(['review']).length, unmatched: sum(['unmatched']).length,
          posted: sum(['posted']).length, ignored: sum(['ignored']).length, duplicate: sum(['duplicate']).length,
        },
        readyAmount: sum(['matched']).reduce((a, r) => a + r.amount, 0),
        postedAmount: sum(['posted']).reduce((a, r) => a + r.amount, 0),
      };
    });
  }

  private async lockRow(tx: Tx, importId: string, rowId: string) {
    const r = await tx.one(`SELECT id, status, amount, student_id FROM bank_import_rows WHERE id = $1 AND import_id = $2 FOR UPDATE`, [rowId, importId]);
    if (!r) throw notFound('Row not found');
    if (r.status === 'posted') throw badRequest('This deposit is already posted. Reverse the payment from Payments if it was wrong.');
    return r;
  }

  async assign(auth: SchoolAuth, importId: string, rowId: string, input: unknown) {
    const p = parse(bankRowAssignSchema, input);
    return this.db.tenant(auth.schoolId, async (tx) => {
      const r = await this.lockRow(tx, importId, rowId);
      let status = 'unmatched';
      let message: string | null = null;
      if (p.studentId) {
        const idx = await this.index(tx);
        const s = idx.byId.get(p.studentId);
        if (!s) throw notFound('Student not found');
        const pending = await tx.one(
          `SELECT COALESCE(sum(amount),0) AS a FROM bank_import_rows WHERE import_id = $1 AND student_id = $2 AND status = 'matched' AND id <> $3`,
          [importId, p.studentId, rowId],
        );
        ({ status, message } = this.judge(n(r.amount), s, n(pending!.a)));
      }
      await tx.query(
        `UPDATE bank_import_rows SET student_id = $2, match_reason = $3, status = $4, message = $5 WHERE id = $1`,
        [rowId, p.studentId, p.studentId ? 'manual' : null, status, message],
      );
      await audit(tx, auth, { action: 'bank.assign', entity: 'bank_import_row', entityId: rowId, before: { studentId: r.student_id }, after: p });
      return { ok: true, status, message };
    });
  }

  async ignore(auth: SchoolAuth, importId: string, rowId: string, ignore: boolean) {
    return this.db.tenant(auth.schoolId, async (tx) => {
      const r = await this.lockRow(tx, importId, rowId);
      const status = ignore ? 'ignored' : r.student_id ? 'review' : 'unmatched';
      await tx.query(`UPDATE bank_import_rows SET status = $2, message = $3 WHERE id = $1`, [rowId, status, ignore ? 'Not a fee payment' : 'Check and post']);
      return { ok: true };
    });
  }

  /** Posts matched rows as payments (one receipt each). `rowIds` posts only those; review rows can be posted when chosen explicitly. */
  async post(auth: SchoolAuth, importId: string, rowIds?: string[]) {
    const { rows, bankKey } = await this.db.tenant(auth.schoolId, async (tx) => {
      const b = await tx.one(`SELECT bank_key FROM bank_imports WHERE id = $1`, [importId]);
      if (!b) throw notFound('Statement not found');
      const list = await tx.query(
        `SELECT id, to_char(txn_date,'YYYY-MM-DD') AS date, description, reference, amount, fingerprint, student_id, status
         FROM bank_import_rows WHERE import_id = $1 AND student_id IS NOT NULL
           AND ${rowIds?.length ? `id = ANY($2::uuid[]) AND status IN ('matched','review')` : `status = 'matched'`}
         ORDER BY txn_date, row_no`,
        rowIds?.length ? [importId, rowIds] : [importId],
      );
      return { rows: list, bankKey: b.bank_key as string };
    });
    const bank = bankByKey(bankKey);
    const result = { posted: 0, failed: 0, amount: 0, errors: [] as { rowId: string; message: string }[] };
    for (const r of rows) {
      try {
        const receipt: any = await this.fees.collect(
          auth,
          {
            studentId: r.student_id,
            amount: n(r.amount),
            method: bank?.method ?? 'bank',
            reference: (r.reference || r.description || '').slice(0, 100) || null,
            paidOn: r.date,
            notes: `From ${bank?.name ?? 'bank'} statement`,
          },
          `bank-${sha256(`${auth.schoolId}|${r.fingerprint}`).slice(0, 60)}`,
        );
        await this.db.tenant(auth.schoolId, (tx) =>
          tx.query(`UPDATE bank_import_rows SET status = 'posted', payment_id = $2, posted_at = now(), message = NULL WHERE id = $1`, [r.id, receipt.id]),
        );
        result.posted++;
        result.amount += n(r.amount);
      } catch (e: any) {
        const message = e?.getResponse?.()?.detail ?? (e?.code === '23505' ? 'Already posted from another statement' : 'Could not post');
        await this.db.tenant(auth.schoolId, (tx) =>
          tx.query(`UPDATE bank_import_rows SET status = $3, message = $2 WHERE id = $1`, [r.id, String(message).slice(0, 300), e?.code === '23505' ? 'duplicate' : 'review']),
        );
        result.failed++;
        result.errors.push({ rowId: r.id, message });
      }
    }
    await this.db.tenant(auth.schoolId, (tx) =>
      audit(tx, auth, { action: 'bank.post', entity: 'bank_import', entityId: importId, after: { posted: result.posted, failed: result.failed, amount: result.amount } }),
    );
    return result;
  }
}
