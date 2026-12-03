import { Injectable } from '@nestjs/common';
import { randomUUID } from 'crypto';
import {
  SYSTEM_ROLES,
  changeOwnPasswordSchema,
  createPlanSchema,
  resetOwnerPasswordSchema,
  updatePlanSchema,
  updateSchoolSchema,
  updateSubscriptionSchema,
  createSchoolSchema,
  platformLoginSchema,
  updateSchoolStatusSchema,
} from '@school/shared';
import { config } from '../../config';
import { DbService } from '../../db/db.service';
import { audit, platformAudit } from '../../common/audit';
import { PlatformAuth, signAccessToken } from '../../common/auth';
import { getDummyHash, hashPassword, randomToken, sha256, verifyPassword } from '../../common/crypto';
import { AppError, badRequest, notFound, parse } from '../../common/errors';

type Meta = { ip: string | null; userAgent: string; requestId: string };

@Injectable()
export class PlatformService {
  constructor(private db: DbService) {}

  // ---------- Super Admin auth ----------
  private async issue(tx: any, userId: string, meta: Meta, familyId = randomUUID()) {
    const secret = randomToken();
    const id = randomUUID();
    await tx.query(
      `INSERT INTO platform_sessions (id, platform_user_id, token_hash, family_id, expires_at, ip, user_agent)
       VALUES ($1,$2,$3,$4, now() + make_interval(days => $5), $6, $7)`,
      [id, userId, sha256(secret), familyId, config.REFRESH_TOKEN_TTL_DAYS, meta.ip, meta.userAgent],
    );
    return {
      accessToken: await signAccessToken({ typ: 'platform', sub: userId, sid: id }),
      refreshToken: `p.${id}.${secret}`,
    };
  }

  async login(input: unknown, meta: Meta) {
    const { email, password } = parse(platformLoginSchema, input);
    const outcome = await this.db.platform(async (tx) => {
      const u = await tx.one('SELECT * FROM platform_users WHERE email = $1 FOR UPDATE', [email]);
      const fail = () => new AppError(401, 'Sign-in failed', 'Invalid email or password');
      if (!u) {
        await verifyPassword(await getDummyHash(), password);
        return { error: fail() };
      }
      if (u.locked_until && new Date(u.locked_until) > new Date()) {
        return { error: new AppError(423, 'Account locked', 'Too many failed attempts. Try again later.') };
      }
      if (u.status !== 'active' || !(await verifyPassword(u.password_hash, password))) {
        const failed = u.failed_logins + 1;
        await tx.query(
          `UPDATE platform_users SET failed_logins = CASE WHEN $2::int >= 5 THEN 0 ELSE $2::int END,
             locked_until = CASE WHEN $2::int >= 5 THEN now() + interval '30 minutes' ELSE locked_until END WHERE id = $1`,
          [u.id, failed],
        );
        await platformAudit(tx, u.id, meta.ip, { action: 'platform.login_failed', entity: 'platform_user', entityId: u.id });
        return { error: fail() };
      }
      await tx.query('UPDATE platform_users SET failed_logins = 0, locked_until = NULL, last_login_at = now() WHERE id = $1', [u.id]);
      await platformAudit(tx, u.id, meta.ip, { action: 'platform.login', entity: 'platform_user', entityId: u.id });
      return { tokens: await this.issue(tx, u.id, meta), user: { id: u.id, name: u.name, email: u.email } };
    });
    if ('error' in outcome) throw outcome.error;
    return outcome;
  }

  async refresh(token: string | undefined, meta: Meta) {
    const [p, id, secret] = (token ?? '').split('.');
    const unauthorized = () => new AppError(401, 'Unauthorized', 'Please sign in again');
    if (p !== 'p' || !/^[0-9a-f-]{36}$/.test(id ?? '') || !secret) throw unauthorized();
    const r = await this.db.platform(async (tx) => {
      const s = await tx.one(
        `SELECT s.*, u.status FROM platform_sessions s JOIN platform_users u ON u.id = s.platform_user_id
         WHERE s.id = $1 FOR UPDATE OF s`,
        [id],
      );
      if (!s || s.token_hash !== sha256(secret)) return null;
      if (s.revoked_at) {
        await tx.query('UPDATE platform_sessions SET revoked_at = now() WHERE family_id = $1 AND revoked_at IS NULL', [s.family_id]);
        return null;
      }
      if (new Date(s.expires_at) < new Date() || s.status !== 'active') return null;
      const t = await this.issue(tx, s.platform_user_id, meta, s.family_id);
      await tx.query('UPDATE platform_sessions SET revoked_at = now() WHERE id = $1', [s.id]);
      return t;
    });
    if (!r) throw unauthorized();
    return r;
  }

  async logout(token: string | undefined) {
    const [p, id] = (token ?? '').split('.');
    if (p !== 'p' || !/^[0-9a-f-]{36}$/.test(id ?? '')) return;
    await this.db.platform((tx) =>
      tx.query(
        `UPDATE platform_sessions SET revoked_at = now()
         WHERE family_id = (SELECT family_id FROM platform_sessions WHERE id = $1) AND revoked_at IS NULL`,
        [id],
      ),
    );
  }

  async me(auth: PlatformAuth) {
    return this.db.platform((tx) => tx.one('SELECT id, name, email FROM platform_users WHERE id = $1', [auth.platformUserId]));
  }

  // ---------- Plans ----------
  listPlans() {
    return this.db.platform((tx) =>
      tx.query(
        `SELECT id, name, price_monthly AS "priceMonthly", price_yearly AS "priceYearly",
                max_students AS "maxStudents", is_active AS "isActive", features FROM plans ORDER BY price_monthly`,
      ),
    );
  }

  async createPlan(auth: PlatformAuth, input: unknown) {
    const p = parse(createPlanSchema, input);
    return this.db.platform(async (tx) => {
      const row = await tx.one(
        `INSERT INTO plans (name, price_monthly, price_yearly, max_students, features) VALUES ($1,$2,$3,$4,$5)
         RETURNING id, name, price_monthly AS "priceMonthly", price_yearly AS "priceYearly", max_students AS "maxStudents", features`,
        [p.name, p.priceMonthly, p.priceYearly, p.maxStudents, JSON.stringify(p.features)],
      );
      await platformAudit(tx, auth.platformUserId, auth.ip, { action: 'plan.create', entity: 'plan', entityId: row!.id, details: p });
      return row;
    });
  }

  async updatePlan(auth: PlatformAuth, id: string, input: unknown) {
    const p = parse(updatePlanSchema, input);
    return this.db.platform(async (tx) => {
      const before = await tx.one(`SELECT name, price_monthly, price_yearly, max_students, is_active, features FROM plans WHERE id = $1 FOR UPDATE`, [id]);
      if (!before) throw notFound('Plan');
      await tx.query(`UPDATE plans SET name = $2, price_monthly = $3, price_yearly = $4, max_students = $5, is_active = $6, features = features || $7::jsonb WHERE id = $1`, [
        id, p.name, p.priceMonthly, p.priceYearly, p.maxStudents, p.isActive, JSON.stringify(p.features),
      ]);
      await platformAudit(tx, auth.platformUserId, auth.ip, { action: 'plan.update', entity: 'plan', entityId: id, details: { before, after: p } });
      return { ok: true };
    });
  }

  // ---------- Super Admin account ----------
  async changeOwnPassword(auth: PlatformAuth, input: unknown) {
    const p = parse(changeOwnPasswordSchema, input);
    return this.db.platform(async (tx) => {
      const u = await tx.one(`SELECT password_hash FROM platform_users WHERE id = $1 FOR UPDATE`, [auth.platformUserId]);
      if (!u || !(await verifyPassword(u.password_hash, p.currentPassword))) throw badRequest('Current password is wrong');
      await tx.query(`UPDATE platform_users SET password_hash = $2 WHERE id = $1`, [auth.platformUserId, await hashPassword(p.newPassword)]);
      await platformAudit(tx, auth.platformUserId, auth.ip, { action: 'platform.password_change', entity: 'platform_user', entityId: auth.platformUserId });
      return { ok: true };
    });
  }

  // ---------- Schools ----------
  async getSchool(id: string) {
    const school = await this.db.platform((tx) =>
      tx.one(
        `SELECT id, name, slug, status, timezone, phone, email, address, created_at AS "createdAt" FROM schools WHERE id = $1`,
        [id],
      ),
    );
    if (!school) throw notFound('School');
    const subscriptions = await this.db.platform((tx) =>
      tx.query(
        `SELECT sub.id, sub.plan_id AS "planId", p.name AS "planName", sub.billing_cycle AS "billingCycle", sub.status,
                to_char(sub.period_start,'YYYY-MM-DD') AS "periodStart", to_char(sub.period_end,'YYYY-MM-DD') AS "periodEnd", sub.created_at AS "createdAt"
         FROM subscriptions sub JOIN plans p ON p.id = sub.plan_id WHERE sub.school_id = $1 ORDER BY sub.period_end DESC, sub.created_at DESC LIMIT 24`,
        [id],
      ),
    );
    // Only the owners' names and emails, so the Super Admin can help them sign in. No student data.
    const owners = await this.db.tenant(id, (tx) =>
      tx.query(
        `SELECT u.id, u.name, u.email, u.status, u.last_login_at AS "lastLoginAt" FROM users u
         JOIN user_roles ur ON ur.user_id = u.id JOIN roles r ON r.id = ur.role_id WHERE r.key = 'owner' ORDER BY u.created_at`,
      ),
    );
    return { school, subscription: subscriptions[0] ?? null, subscriptions, owners };
  }

  async updateSchool(auth: PlatformAuth, id: string, input: unknown) {
    const p = parse(updateSchoolSchema, input);
    return this.db.platform(async (tx) => {
      const before = await tx.one(`SELECT name, phone, email, address, timezone FROM schools WHERE id = $1 FOR UPDATE`, [id]);
      if (!before) throw notFound('School');
      await tx.query(`UPDATE schools SET name = $2, phone = $3, email = $4, address = $5, timezone = $6 WHERE id = $1`, [id, p.name, p.phone, p.email, p.address, p.timezone]);
      await platformAudit(tx, auth.platformUserId, auth.ip, { action: 'school.update', entity: 'school', entityId: id, details: { before, after: p } });
      return { ok: true };
    });
  }

  /** Records a new subscription period (history is kept) and keeps the school status in step. */
  async updateSubscription(auth: PlatformAuth, id: string, input: unknown) {
    const p = parse(updateSubscriptionSchema, input);
    return this.db.platform(async (tx) => {
      const s = await tx.one(`SELECT status FROM schools WHERE id = $1 FOR UPDATE`, [id]);
      if (!s) throw notFound('School');
      const plan = await tx.one(`SELECT id FROM plans WHERE id = $1`, [p.planId]);
      if (!plan) throw notFound('Plan');
      const r = await tx.one(
        `INSERT INTO subscriptions (school_id, plan_id, billing_cycle, status, period_start, period_end) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
        [id, p.planId, p.billingCycle, p.status, p.periodStart, p.periodEnd],
      );
      // A suspended school stays suspended until the admin activates it.
      const next = s.status === 'suspended' ? 'suspended' : p.status === 'active' ? 'active' : p.status === 'trial' ? 'trial' : p.status === 'cancelled' ? 'cancelled' : s.status;
      if (next !== s.status) await tx.query(`UPDATE schools SET status = $2 WHERE id = $1`, [id, next]);
      await platformAudit(tx, auth.platformUserId, auth.ip, { action: 'subscription.update', entity: 'school', entityId: id, details: { ...p, subscriptionId: r!.id } });
      return { ok: true, schoolStatus: next };
    });
  }

  /** Sets a new password for a school owner who is locked out, and signs them out everywhere. */
  async resetOwnerPassword(auth: PlatformAuth, schoolId: string, input: unknown) {
    const p = parse(resetOwnerPasswordSchema, input);
    const hash = await hashPassword(p.password);
    await this.db.tenant(schoolId, async (tx) => {
      const u = await tx.one(
        `SELECT u.id FROM users u JOIN user_roles ur ON ur.user_id = u.id JOIN roles r ON r.id = ur.role_id WHERE u.id = $1 AND r.key = 'owner'`,
        [p.userId],
      );
      if (!u) throw notFound('Owner');
      await tx.query(`UPDATE users SET password_hash = $2, failed_logins = 0, locked_until = NULL WHERE id = $1`, [p.userId, hash]);
      await tx.query(`UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL`, [p.userId]);
      await audit(tx, { schoolId, userId: null, ip: auth.ip, requestId: auth.requestId }, { action: 'user.password_reset_by_platform', entity: 'user', entityId: p.userId, actorType: 'platform' });
    });
    await this.db.platform((tx) => platformAudit(tx, auth.platformUserId, auth.ip, { action: 'school.owner_password_reset', entity: 'school', entityId: schoolId, details: { userId: p.userId } }));
    return { ok: true };
  }

  async listSchools() {
    const schools = await this.db.platform((tx) =>
      tx.query(
        `SELECT s.id, s.name, s.slug, s.status, s.created_at AS "createdAt",
                sub.billing_cycle AS "billingCycle", sub.period_end AS "periodEnd", p.name AS "planName", p.max_students AS "maxStudents"
         FROM schools s
         LEFT JOIN LATERAL (
           SELECT * FROM subscriptions WHERE school_id = s.id ORDER BY period_end DESC LIMIT 1
         ) sub ON true
         LEFT JOIN plans p ON p.id = sub.plan_id
         ORDER BY s.created_at DESC`,
      ),
    );
    // Usage counts only (never student data): computed per tenant so RLS still applies.
    for (const s of schools) {
      const c = await this.db.tenant(s.id, (tx) =>
        tx.one(
          `SELECT (SELECT count(*) FROM students WHERE status = 'active')::int AS students,
                  (SELECT count(*) FROM users WHERE status = 'active')::int AS users`,
        ),
      );
      s.activeStudents = c!.students;
      s.activeUsers = c!.users;
    }
    return schools;
  }

  /** Onboards a school in one transaction: school, subscription, campus, roles, owner, sequences. */
  async createSchool(auth: PlatformAuth | null, input: unknown) {
    const p = parse(createSchoolSchema, input);
    const schoolId = randomUUID();
    const passwordHash = await hashPassword(p.ownerPassword);
    return this.db.platform(async (tx) => {
      const plan = await tx.one('SELECT id FROM plans WHERE id = $1 AND is_active', [p.planId]);
      if (!plan) throw notFound('Plan');
      await tx.query(`INSERT INTO schools (id, name, slug, status, timezone) VALUES ($1,$2,$3,'trial',$4)`, [
        schoolId,
        p.name,
        p.slug,
        p.timezone,
      ]);
      // Switch this transaction into the new tenant for tenant-table inserts (RLS enforced).
      await tx.query("SELECT set_config('app.school_id', $1, true)", [schoolId]);
      await tx.query(
        `INSERT INTO subscriptions (school_id, plan_id, billing_cycle, status, period_start, period_end)
         VALUES ($1, $2, $3, 'trial', current_date, current_date + interval '14 days')`,
        [schoolId, p.planId, p.billingCycle],
      );
      await tx.query(`INSERT INTO campuses (school_id, name, is_default) VALUES ($1, 'Main Campus', true)`, [schoolId]);
      await tx.query(`INSERT INTO number_sequences (school_id, key, prefix, pad) VALUES ($1, 'student', 'STU-', 6)`, [schoolId]);
      const roleIds: Record<string, string> = {};
      for (const [key, role] of Object.entries(SYSTEM_ROLES)) {
        const r = await tx.one(`INSERT INTO roles (school_id, key, name, is_system) VALUES ($1,$2,$3,true) RETURNING id`, [
          schoolId,
          key,
          role.name,
        ]);
        roleIds[key] = r!.id;
        await tx.query(
          `INSERT INTO role_permissions (school_id, role_id, permission_code) SELECT $1, $2, unnest($3::text[])`,
          [schoolId, r!.id, role.permissions],
        );
      }
      const owner = await tx.one(
        `INSERT INTO users (school_id, name, email, password_hash) VALUES ($1,$2,$3,$4) RETURNING id`,
        [schoolId, p.ownerName, p.ownerEmail, passwordHash],
      );
      await tx.query(`INSERT INTO user_roles (school_id, user_id, role_id) VALUES ($1,$2,$3)`, [schoolId, owner!.id, roleIds.owner]);
      await audit(tx, { schoolId, userId: null, ip: auth?.ip ?? null, requestId: auth?.requestId }, {
        action: 'school.onboarded',
        entity: 'school',
        entityId: schoolId,
        actorType: 'platform',
        after: { name: p.name, slug: p.slug, ownerEmail: p.ownerEmail },
      });
      await tx.query("SELECT set_config('app.school_id', '', true)");
      await platformAudit(tx, auth?.platformUserId ?? null, auth?.ip ?? null, {
        action: 'school.create',
        entity: 'school',
        entityId: schoolId,
        details: { name: p.name, slug: p.slug },
      });
      return { id: schoolId, name: p.name, slug: p.slug, ownerUserId: owner!.id };
    });
  }

  async setSchoolStatus(auth: PlatformAuth, schoolId: string, input: unknown) {
    const { status } = parse(updateSchoolStatusSchema, input);
    await this.db.platform(async (tx) => {
      const r = await tx.one('UPDATE schools SET status = $2 WHERE id = $1 RETURNING id', [schoolId, status]);
      if (!r) throw notFound('School');
      if (status === 'suspended' || status === 'cancelled') {
        await tx.query("SELECT set_config('app.school_id', $1, true)", [schoolId]);
        await tx.query('UPDATE sessions SET revoked_at = now() WHERE revoked_at IS NULL');
        await tx.query("SELECT set_config('app.school_id', '', true)");
      }
      await platformAudit(tx, auth.platformUserId, auth.ip, { action: 'school.status', entity: 'school', entityId: schoolId, details: { status } });
    });
    return { id: schoolId, status };
  }
}
