import { Injectable } from '@nestjs/common';
import { randomBytes, timingSafeEqual } from 'crypto';
import type { Request } from 'express';
import { bankByKey, normalisePkPhone, parentLoginSchema, parentSetupSchema } from '@school/shared';
import { DbService, Tx } from '../../db/db.service';
import { audit } from '../../common/audit';
import { SchoolAuth } from '../../common/auth';
import { AppError, badRequest, notFound, parse } from '../../common/errors';
import { getDummyHash, hashPassword, randomToken, sha256, verifyPassword } from '../../common/crypto';
import { AttendanceService } from '../attendance/attendance.service';
import { ExamsService } from '../exams/exams.service';
import { FeesService } from '../fees/fees.service';

const MAX_FAILED = 5;
const LOCK_MINUTES = 15;
const SESSION_DAYS = 30;
const SETUP_DAYS = 7;
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O, 1/I
export const PARENT_COOKIE = 'parent_session';

const n = (v: unknown) => Number(v ?? 0);
const invalid = () => new AppError(401, 'Sign-in failed', 'Wrong school code, mobile number or password');

export type ParentAuth = { schoolId: string; guardianId: string; sessionId: string; ip: string | null; requestId: string };

function setupCode() {
  const b = randomBytes(8);
  return Array.from(b, (x) => CODE_ALPHABET[x % CODE_ALPHABET.length]).join('');
}

@Injectable()
export class PortalService {
  constructor(private db: DbService, private fees: FeesService, private attendance: AttendanceService, private exams: ExamsService) {}

  // ---------- Staff side ----------
  async status(auth: SchoolAuth, guardianId: string) {
    return this.db.tenant(auth.schoolId, async (tx) => {
      const g = await tx.one(`SELECT id FROM guardians WHERE id = $1`, [guardianId]);
      if (!g) throw notFound('Parent not found');
      const a = await tx.one(
        `SELECT enabled, password_hash IS NOT NULL AS "active", setup_expires_at AS "setupExpiresAt", last_login_at AS "lastLoginAt" FROM guardian_accounts WHERE guardian_id = $1`,
        [guardianId],
      );
      return a ?? { enabled: false, active: false, setupExpiresAt: null, lastLoginAt: null };
    });
  }

  /** Enables portal access and returns a one-time setup code (shown once). A new code replaces the old one and the old password. */
  async invite(auth: SchoolAuth, guardianId: string) {
    return this.db.tenant(auth.schoolId, async (tx) => {
      const g = await tx.one(`SELECT id, name, phone FROM guardians WHERE id = $1`, [guardianId]);
      if (!g) throw notFound('Parent not found');
      const phone = normalisePkPhone(g.phone ?? '');
      if (!/^03\d{9}$/.test(phone)) throw badRequest('This parent needs a valid mobile number (03XXXXXXXXX) first');
      const clash = await tx.one(`SELECT 1 FROM guardian_accounts WHERE phone = $1 AND enabled AND guardian_id <> $2`, [phone, guardianId]);
      if (clash) throw badRequest('Another parent already uses this mobile number for the portal');
      const code = setupCode();
      await tx.query(
        `INSERT INTO guardian_accounts (school_id, guardian_id, phone, setup_code_hash, setup_expires_at, enabled, created_by)
         VALUES (app_current_school(), $1, $2, $3, now() + interval '${SETUP_DAYS} days', true, $4)
         ON CONFLICT (guardian_id) DO UPDATE SET phone = EXCLUDED.phone, setup_code_hash = EXCLUDED.setup_code_hash,
           setup_expires_at = EXCLUDED.setup_expires_at, password_hash = NULL, enabled = true, failed_logins = 0, locked_until = NULL`,
        [guardianId, phone, sha256(code), auth.userId],
      );
      await tx.query(`UPDATE parent_sessions SET revoked_at = now() WHERE guardian_id = $1 AND revoked_at IS NULL`, [guardianId]);
      const school = await tx.one(`SELECT name, slug FROM schools WHERE id = app_current_school()`);
      await audit(tx, auth, { action: 'portal.invite', entity: 'guardian', entityId: guardianId });
      return { code, phone, schoolCode: school!.slug, schoolName: school!.name, guardianName: g.name, expiresInDays: SETUP_DAYS };
    });
  }

  async disable(auth: SchoolAuth, guardianId: string) {
    return this.db.tenant(auth.schoolId, async (tx) => {
      await tx.query(`UPDATE guardian_accounts SET enabled = false, setup_code_hash = NULL WHERE guardian_id = $1`, [guardianId]);
      await tx.query(`UPDATE parent_sessions SET revoked_at = now() WHERE guardian_id = $1 AND revoked_at IS NULL`, [guardianId]);
      await audit(tx, auth, { action: 'portal.disable', entity: 'guardian', entityId: guardianId });
      return { ok: true };
    });
  }

  // ---------- Parent sign-in ----------
  private findSchool(slug: string) {
    return this.db.platform((tx) => tx.one<{ id: string; status: string; name: string }>(`SELECT id, status, name FROM schools WHERE slug = $1`, [slug]));
  }

  private async issue(tx: Tx, schoolId: string, guardianId: string, meta: { ip: string | null; userAgent: string }) {
    const secret = randomToken(32);
    const s = await tx.one(
      `INSERT INTO parent_sessions (school_id, guardian_id, token_hash, ip, user_agent, expires_at)
       VALUES (app_current_school(), $1, $2, $3, $4, now() + interval '${SESSION_DAYS} days') RETURNING id`,
      [guardianId, sha256(secret), meta.ip, meta.userAgent],
    );
    await tx.query(`UPDATE guardian_accounts SET last_login_at = now(), failed_logins = 0, locked_until = NULL WHERE guardian_id = $1`, [guardianId]);
    return { token: `${schoolId}.${s!.id}.${secret}`, maxAgeMs: SESSION_DAYS * 86_400_000 };
  }

  async login(input: unknown, meta: { ip: string | null; userAgent: string; requestId: string }) {
    const p = parse(parentLoginSchema, input);
    const school = await this.findSchool(p.school);
    if (!school || school.status === 'suspended' || school.status === 'cancelled') {
      await verifyPassword(await getDummyHash(), p.password);
      throw invalid();
    }
    const out = await this.db.tenant(school.id, async (tx) => {
      const a = await tx.one(`SELECT guardian_id, password_hash, failed_logins, locked_until FROM guardian_accounts WHERE phone = $1 AND enabled FOR UPDATE`, [p.phone]);
      if (!a || !a.password_hash) {
        await verifyPassword(await getDummyHash(), p.password);
        return { error: invalid() };
      }
      if (a.locked_until && new Date(a.locked_until) > new Date()) return { error: new AppError(423, 'Account locked', 'Too many wrong attempts. Try again in 15 minutes.') };
      if (!(await verifyPassword(a.password_hash, p.password))) {
        const failed = a.failed_logins + 1;
        await tx.query(
          `UPDATE guardian_accounts SET failed_logins = CASE WHEN $2::int >= ${MAX_FAILED} THEN 0 ELSE $2::int END,
             locked_until = CASE WHEN $2::int >= ${MAX_FAILED} THEN now() + interval '${LOCK_MINUTES} minutes' ELSE locked_until END WHERE guardian_id = $1`,
          [a.guardian_id, failed],
        );
        return { error: invalid() };
      }
      return { session: await this.issue(tx, school.id, a.guardian_id, meta) };
    });
    if ('error' in out && out.error) throw out.error;
    return out.session!;
  }

  async setup(input: unknown, meta: { ip: string | null; userAgent: string; requestId: string }) {
    const p = parse(parentSetupSchema, input);
    const school = await this.findSchool(p.school);
    const bad = () => new AppError(400, 'Code not accepted', 'The code is wrong or has expired. Ask the school for a new code.');
    if (!school || school.status === 'suspended' || school.status === 'cancelled') throw bad();
    const out = await this.db.tenant(school.id, async (tx) => {
      const a = await tx.one(
        `SELECT guardian_id, setup_code_hash, setup_expires_at, failed_logins, locked_until FROM guardian_accounts WHERE phone = $1 AND enabled FOR UPDATE`,
        [p.phone],
      );
      if (!a || !a.setup_code_hash || new Date(a.setup_expires_at) < new Date()) return { error: bad() };
      if (a.locked_until && new Date(a.locked_until) > new Date()) return { error: new AppError(423, 'Account locked', 'Too many wrong attempts. Try again in 15 minutes.') };
      const ok = timingSafeEqual(Buffer.from(sha256(p.code)), Buffer.from(a.setup_code_hash));
      if (!ok) {
        const failed = a.failed_logins + 1;
        await tx.query(
          `UPDATE guardian_accounts SET failed_logins = CASE WHEN $2::int >= ${MAX_FAILED} THEN 0 ELSE $2::int END,
             locked_until = CASE WHEN $2::int >= ${MAX_FAILED} THEN now() + interval '${LOCK_MINUTES} minutes' ELSE locked_until END WHERE guardian_id = $1`,
          [a.guardian_id, failed],
        );
        return { error: bad() };
      }
      await tx.query(`UPDATE guardian_accounts SET password_hash = $2, setup_code_hash = NULL, setup_expires_at = NULL WHERE guardian_id = $1`, [a.guardian_id, await hashPassword(p.password)]);
      await audit(tx, { schoolId: school.id, userId: null, ip: meta.ip, requestId: meta.requestId }, { action: 'portal.activated', entity: 'guardian', entityId: a.guardian_id, actorType: 'system' });
      return { session: await this.issue(tx, school.id, a.guardian_id, meta) };
    });
    if ('error' in out && out.error) throw out.error;
    return out.session!;
  }

  /** Validates the parent session cookie (or X-Parent-Token header for apps). */
  async authenticate(req: Request): Promise<ParentAuth> {
    const raw = (req as any).cookies?.[PARENT_COOKIE] ?? req.headers['x-parent-token'];
    const fail = () => new AppError(401, 'Not signed in', 'Please sign in again');
    if (typeof raw !== 'string') throw fail();
    const [schoolId, sessionId, secret] = raw.split('.');
    if (!/^[0-9a-f-]{36}$/i.test(schoolId ?? '') || !/^[0-9a-f-]{36}$/i.test(sessionId ?? '') || !secret) throw fail();
    const s = await this.db.tenant(schoolId, (tx) =>
      tx.one(
        `SELECT ps.guardian_id, ps.token_hash FROM parent_sessions ps JOIN guardian_accounts ga ON ga.guardian_id = ps.guardian_id
         WHERE ps.id = $1 AND ps.revoked_at IS NULL AND ps.expires_at > now() AND ga.enabled`,
        [sessionId],
      ),
    );
    if (!s || !timingSafeEqual(Buffer.from(sha256(secret)), Buffer.from(s.token_hash))) throw fail();
    const status = await this.db.platform((tx) => tx.one(`SELECT status FROM schools WHERE id = $1`, [schoolId]));
    if (!status || status.status === 'suspended' || status.status === 'cancelled') throw fail();
    return { schoolId, guardianId: s.guardian_id, sessionId, ip: req.ip ?? null, requestId: (req as any).requestId };
  }

  async logout(pa: ParentAuth) {
    await this.db.tenant(pa.schoolId, (tx) => tx.query(`UPDATE parent_sessions SET revoked_at = now() WHERE id = $1`, [pa.sessionId]));
    return { ok: true };
  }

  // ---------- Parent data ----------
  private async assertChild(tx: Tx, pa: ParentAuth, studentId: string) {
    const r = await tx.one(`SELECT 1 FROM student_guardians WHERE guardian_id = $1 AND student_id = $2`, [pa.guardianId, studentId]);
    if (!r) throw notFound('Student not found');
  }

  async me(pa: ParentAuth) {
    return this.db.tenant(pa.schoolId, async (tx) => {
      const g = await tx.one(`SELECT name, phone FROM guardians WHERE id = $1`, [pa.guardianId]);
      const school = await tx.one(`SELECT name, phone, address, slug FROM schools WHERE id = app_current_school()`);
      const children = await tx.query(
        `SELECT s.id, s.full_name AS "fullName", s.student_code AS "studentCode", s.status, s.photo_key IS NOT NULL AS "hasPhoto",
                c.name AS "className", sec.name AS "sectionName",
                (SELECT COALESCE(sum(i.total - i.paid),0) FROM invoices i WHERE i.student_id = s.id AND i.status IN ('unpaid','partial')) AS outstanding
         FROM student_guardians sg JOIN students s ON s.id = sg.student_id
         LEFT JOIN enrollments en ON en.student_id = s.id AND en.status = 'active'
         LEFT JOIN classes c ON c.id = en.class_id LEFT JOIN sections sec ON sec.id = en.section_id
         WHERE sg.guardian_id = $1 ORDER BY s.full_name`,
        [pa.guardianId],
      );
      return { guardian: g, school, children: children.map((c) => ({ ...c, outstanding: n(c.outstanding) })) };
    });
  }

  async child(pa: ParentAuth, studentId: string) {
    return this.db.tenant(pa.schoolId, async (tx) => {
      await this.assertChild(tx, pa, studentId);
      const st = await tx.one(
        `SELECT s.id, s.full_name AS "fullName", s.student_code AS "studentCode", s.status, s.photo_key IS NOT NULL AS "hasPhoto",
                c.name AS "className", sec.name AS "sectionName", en.roll_no AS "rollNo"
         FROM students s LEFT JOIN enrollments en ON en.student_id = s.id AND en.status = 'active'
         LEFT JOIN classes c ON c.id = en.class_id LEFT JOIN sections sec ON sec.id = en.section_id WHERE s.id = $1`,
        [studentId],
      );
      const invoices = await tx.query(
        `SELECT id, invoice_no AS "invoiceNo", kind, period, to_char(due_date,'YYYY-MM-DD') AS "dueDate", total, paid, status
         FROM invoices WHERE student_id = $1 AND status <> 'void' ORDER BY (kind = 'opening') DESC, period DESC LIMIT 24`,
        [studentId],
      );
      const payments = await tx.query(
        `SELECT id, receipt_no AS "receiptNo", to_char(paid_on,'YYYY-MM-DD') AS "paidOn", amount, method FROM payments
         WHERE student_id = $1 AND status = 'posted' ORDER BY paid_on DESC, created_at DESC LIMIT 24`,
        [studentId],
      );
      const settings = await tx.one(`SELECT bank_key AS "bankKey", bank_account_title AS "bankAccountTitle", bank_account_no AS "bankAccountNo" FROM fee_settings`);
      const attendance = await this.attendance.studentSummary(tx, studentId);
      const results = await this.exams.studentResults(tx, null, studentId, true);
      const open = invoices.filter((i) => i.status === 'unpaid' || i.status === 'partial');
      return {
        student: st,
        fees: {
          outstanding: open.reduce((a, i) => a + n(i.total) - n(i.paid), 0),
          invoices: invoices.map((i) => ({ ...i, total: n(i.total), paid: n(i.paid) })),
          payments: payments.map((p) => ({ ...p, amount: n(p.amount) })),
          bank: settings?.bankKey ? { name: bankByKey(settings.bankKey)?.name, title: settings.bankAccountTitle, accountNo: settings.bankAccountNo } : null,
        },
        attendance,
        results,
      };
    });
  }

  async invoice(pa: ParentAuth, studentId: string, invoiceId: string) {
    return this.db.tenant(pa.schoolId, async (tx) => {
      await this.assertChild(tx, pa, studentId);
      const own = await tx.one(`SELECT 1 FROM invoices WHERE id = $1 AND student_id = $2 AND status <> 'void'`, [invoiceId, studentId]);
      if (!own) throw notFound('Voucher not found');
      return this.fees.invoiceData(tx, invoiceId);
    });
  }

  async reportCard(pa: ParentAuth, studentId: string, examId: string) {
    return this.db.tenant(pa.schoolId, async (tx) => {
      await this.assertChild(tx, pa, studentId);
      const pub = await tx.one(`SELECT 1 FROM exams WHERE id = $1 AND status = 'published'`, [examId]);
      if (!pub) throw notFound('Result not published yet');
      return this.exams.buildReportCard(tx, examId, studentId);
    });
  }
}
