import { Injectable } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { authenticator } from 'otplib';
import {
  changePasswordSchema,
  forgotPasswordSchema,
  loginSchema,
  resetPasswordSchema,
} from '@school/shared';
import { config } from '../../config';
import { DbService, Tx } from '../../db/db.service';
import { audit } from '../../common/audit';
import { SchoolAuth, signAccessToken } from '../../common/auth';
import {
  decryptField,
  encryptField,
  getDummyHash,
  hashPassword,
  randomToken,
  sha256,
  verifyPassword,
} from '../../common/crypto';
import { AppError, badRequest, parse } from '../../common/errors';
import { MailerService } from '../../common/mailer.service';

const MAX_FAILED = 5;
const LOCK_MINUTES = 15;
const invalidLogin = () => new AppError(401, 'Sign-in failed', 'Invalid school code, email or password');

type Meta = { ip: string | null; userAgent: string; requestId: string };

@Injectable()
export class AuthService {
  constructor(private db: DbService, private mailer: MailerService) {}

  private async findSchool(slug: string) {
    return this.db.platform((tx) =>
      tx.one<{ id: string; slug: string; name: string; status: string }>(
        'SELECT id, slug, name, status FROM schools WHERE slug = $1',
        [slug],
      ),
    );
  }

  /** Creates a session row and returns the token pair. Refresh token = <school>.<session>.<secret>. */
  private async issue(tx: Tx, school: { id: string; slug: string }, userId: string, meta: Meta, familyId = randomUUID()) {
    const secret = randomToken();
    const sessionId = randomUUID();
    await tx.query(
      `INSERT INTO sessions (id, school_id, user_id, token_hash, family_id, expires_at, ip, user_agent)
       VALUES ($1, $2, $3, $4, $5, now() + make_interval(days => $6), $7, $8)`,
      [sessionId, school.id, userId, sha256(secret), familyId, config.REFRESH_TOKEN_TTL_DAYS, meta.ip, meta.userAgent],
    );
    const accessToken = await signAccessToken({ typ: 'school', sub: userId, sch: school.id, slug: school.slug, sid: sessionId });
    return { accessToken, refreshToken: `${school.id}.${sessionId}.${secret}`, sessionId };
  }

  async login(input: unknown, meta: Meta) {
    const { school: slug, email, password, totp } = parse(loginSchema, input);
    const school = await this.findSchool(slug);
    if (!school) {
      await verifyPassword(await getDummyHash(), password);
      throw invalidLogin();
    }
    if (school.status === 'suspended' || school.status === 'cancelled') {
      throw new AppError(403, 'School suspended', 'This school account is not active. Contact support.');
    }

    // Failure bookkeeping must survive the error, so it is committed before we throw.
    const outcome = await this.db.tenant(school.id, async (tx) => {
      const user = await tx.one(
        `SELECT id, name, email, password_hash, status, failed_logins, locked_until, mfa_enabled, mfa_secret_enc
         FROM users WHERE email = $1 FOR UPDATE`,
        [email],
      );
      if (!user) {
        await verifyPassword(await getDummyHash(), password);
        return { error: invalidLogin() };
      }
      if (user.locked_until && new Date(user.locked_until) > new Date()) {
        return { error: new AppError(423, 'Account locked', 'Too many failed attempts. Try again in a few minutes.') };
      }
      const ok = user.status === 'active' && (await verifyPassword(user.password_hash, password));
      if (!ok) {
        const failed = user.failed_logins + 1;
        await tx.query(
          `UPDATE users SET failed_logins = CASE WHEN $2::int >= ${MAX_FAILED} THEN 0 ELSE $2::int END,
             locked_until = CASE WHEN $2::int >= ${MAX_FAILED} THEN now() + interval '${LOCK_MINUTES} minutes' ELSE locked_until END
           WHERE id = $1`,
          [user.id, failed],
        );
        await audit(tx, { schoolId: school.id, userId: user.id, ip: meta.ip, requestId: meta.requestId }, {
          action: failed >= MAX_FAILED ? 'auth.locked' : 'auth.login_failed',
          entity: 'user',
          entityId: user.id,
        });
        return { error: invalidLogin() };
      }
      if (user.mfa_enabled) {
        if (!totp) return { error: new AppError(401, 'Two-factor code required', 'Enter the 6-digit code from your authenticator app', { mfaRequired: true }) };
        const secret = decryptField(`${school.id}:mfa`, user.mfa_secret_enc)!;
        if (!authenticator.verify({ token: totp, secret })) return { error: new AppError(401, 'Sign-in failed', 'Invalid two-factor code', { mfaRequired: true }) };
      }
      await tx.query('UPDATE users SET failed_logins = 0, locked_until = NULL, last_login_at = now() WHERE id = $1', [user.id]);
      const tokens = await this.issue(tx, school, user.id, meta);
      await audit(tx, { schoolId: school.id, userId: user.id, ip: meta.ip, requestId: meta.requestId }, {
        action: 'auth.login',
        entity: 'user',
        entityId: user.id,
      });
      return { tokens, userId: user.id };
    });
    if ('error' in outcome) throw outcome.error;
    const profile = await this.me(school.id, outcome.userId!);
    return { ...outcome.tokens, ...profile };
  }

  async refresh(refreshToken: string | undefined, meta: Meta) {
    const parts = (refreshToken ?? '').split('.');
    if (parts.length !== 3 || !/^[0-9a-f-]{36}$/.test(parts[0]) || !/^[0-9a-f-]{36}$/.test(parts[1])) {
      throw new AppError(401, 'Unauthorized', 'Please sign in again');
    }
    const [schoolId, sessionId, secret] = parts;
    const school = await this.db.platform((tx) => tx.one('SELECT id, slug, status FROM schools WHERE id = $1', [schoolId]));
    if (!school || ['suspended', 'cancelled'].includes(school.status)) throw new AppError(401, 'Unauthorized', 'Please sign in again');

    const result = await this.db.tenant(schoolId, async (tx) => {
      const s = await tx.one(
        `SELECT s.*, u.status AS user_status FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id = $1 FOR UPDATE OF s`,
        [sessionId],
      );
      if (!s || s.token_hash !== sha256(secret)) return null;
      if (s.revoked_at) {
        // A rotated token was used again: likely stolen. Revoke the whole family.
        await tx.query('UPDATE sessions SET revoked_at = now() WHERE family_id = $1 AND revoked_at IS NULL', [s.family_id]);
        await audit(tx, { schoolId, userId: s.user_id, ip: meta.ip, requestId: meta.requestId }, {
          action: 'auth.refresh_reuse_detected',
          entity: 'session',
          entityId: s.family_id,
        });
        return null;
      }
      if (new Date(s.expires_at) < new Date() || s.user_status !== 'active') return null;
      const tokens = await this.issue(tx, school, s.user_id, meta, s.family_id);
      await tx.query('UPDATE sessions SET revoked_at = now(), replaced_by = $2 WHERE id = $1', [s.id, tokens.sessionId]);
      return tokens;
    });
    if (!result) throw new AppError(401, 'Unauthorized', 'Please sign in again');
    return result;
  }

  async logout(refreshToken: string | undefined, auth?: SchoolAuth) {
    const parts = (refreshToken ?? '').split('.');
    const schoolId = auth?.schoolId ?? (parts.length === 3 ? parts[0] : null);
    const sessionId = auth?.sessionId ?? (parts.length === 3 ? parts[1] : null);
    if (!schoolId || !sessionId || !/^[0-9a-f-]{36}$/.test(schoolId) || !/^[0-9a-f-]{36}$/.test(sessionId)) return;
    await this.db.tenant(schoolId, async (tx) => {
      const s = await tx.one('SELECT family_id, user_id FROM sessions WHERE id = $1', [sessionId]);
      if (s) await tx.query('UPDATE sessions SET revoked_at = now() WHERE family_id = $1 AND revoked_at IS NULL', [s.family_id]);
    });
  }

  async me(schoolId: string, userId: string) {
    return this.db.tenant(schoolId, async (tx) => {
      const user = await tx.one(
        `SELECT u.id, u.name, u.email, u.phone, u.mfa_enabled, u.last_login_at,
                s.id AS school_id, s.name AS school_name, s.slug, s.status AS school_status, s.timezone, s.currency
         FROM users u JOIN schools s ON s.id = u.school_id WHERE u.id = $1`,
        [userId],
      );
      const roles = await tx.query(
        `SELECT r.id, r.key, r.name FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = $1 ORDER BY r.name`,
        [userId],
      );
      const perms = await tx.query(
        `SELECT DISTINCT rp.permission_code AS code FROM user_roles ur
         JOIN role_permissions rp ON rp.role_id = ur.role_id WHERE ur.user_id = $1 ORDER BY 1`,
        [userId],
      );
      return {
        user: { id: user.id, name: user.name, email: user.email, phone: user.phone, mfaEnabled: user.mfa_enabled, lastLoginAt: user.last_login_at },
        school: { id: user.school_id, name: user.school_name, slug: user.slug, status: user.school_status, timezone: user.timezone, currency: user.currency },
        roles,
        permissions: perms.map((p) => p.code),
      };
    });
  }

  async forgotPassword(input: unknown, meta: Meta) {
    const { school: slug, email } = parse(forgotPasswordSchema, input);
    const school = await this.findSchool(slug);
    if (!school || school.status === 'cancelled') return;
    const sent = await this.db.tenant(school.id, async (tx) => {
      const user = await tx.one("SELECT id, email, name FROM users WHERE email = $1 AND status = 'active'", [email]);
      if (!user) return null;
      const secret = randomToken();
      const row = await tx.one(
        `INSERT INTO password_reset_tokens (school_id, user_id, token_hash, expires_at)
         VALUES ($1, $2, $3, now() + interval '30 minutes') RETURNING id`,
        [school.id, user.id, sha256(secret)],
      );
      await audit(tx, { schoolId: school.id, userId: user.id, ip: meta.ip, requestId: meta.requestId }, {
        action: 'auth.password_reset_requested',
        entity: 'user',
        entityId: user.id,
      });
      return { user, token: `${school.id}.${row.id}.${secret}` };
    });
    if (sent) {
      await this.mailer.send({
        to: sent.user.email,
        subject: `Reset your ${school.name} password`,
        text: `Hello ${sent.user.name},\n\nUse this link within 30 minutes to set a new password:\n${config.WEB_ORIGIN.split(",")[0].trim()}/reset-password?token=${encodeURIComponent(sent.token)}\n\nIf you did not ask for this, ignore this email.`,
      });
    }
  }

  async resetPassword(input: unknown, meta: Meta) {
    const { token, password } = parse(resetPasswordSchema, input);
    const [schoolId, id, secret] = token.split('.');
    const bad = () => badRequest('This reset link is invalid or has expired');
    if (!/^[0-9a-f-]{36}$/.test(schoolId ?? '') || !/^[0-9a-f-]{36}$/.test(id ?? '') || !secret) throw bad();
    const ok = await this.db.tenant(schoolId, async (tx) => {
      const t = await tx.one('SELECT * FROM password_reset_tokens WHERE id = $1 FOR UPDATE', [id]);
      if (!t || t.used_at || new Date(t.expires_at) < new Date() || t.token_hash !== sha256(secret)) return false;
      await tx.query(
        'UPDATE users SET password_hash = $2, password_changed_at = now(), failed_logins = 0, locked_until = NULL WHERE id = $1',
        [t.user_id, await hashPassword(password)],
      );
      await tx.query('UPDATE password_reset_tokens SET used_at = now() WHERE user_id = $1 AND used_at IS NULL', [t.user_id]);
      await tx.query('UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL', [t.user_id]);
      await audit(tx, { schoolId, userId: t.user_id, ip: meta.ip, requestId: meta.requestId }, {
        action: 'auth.password_reset',
        entity: 'user',
        entityId: t.user_id,
      });
      return true;
    });
    if (!ok) throw bad();
  }

  async changePassword(auth: SchoolAuth, input: unknown) {
    const { currentPassword, newPassword } = parse(changePasswordSchema, input);
    await this.db.tenant(auth.schoolId, async (tx) => {
      const u = await tx.one('SELECT password_hash FROM users WHERE id = $1', [auth.userId]);
      if (!(await verifyPassword(u.password_hash, currentPassword))) throw badRequest('Current password is incorrect');
      await tx.query('UPDATE users SET password_hash = $2, password_changed_at = now() WHERE id = $1', [
        auth.userId,
        await hashPassword(newPassword),
      ]);
      // Sign out every other device.
      await tx.query(
        `UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL
         AND family_id <> (SELECT family_id FROM sessions WHERE id = $2)`,
        [auth.userId, auth.sessionId],
      );
      await audit(tx, auth, { action: 'auth.password_changed', entity: 'user', entityId: auth.userId });
    });
  }

  // ---- Two-factor authentication (TOTP) ----
  async setupMfa(auth: SchoolAuth) {
    const secret = authenticator.generateSecret();
    await this.db.tenant(auth.schoolId, (tx) =>
      tx.query('UPDATE users SET mfa_secret_enc = $2 WHERE id = $1 AND NOT mfa_enabled', [
        auth.userId,
        encryptField(`${auth.schoolId}:mfa`, secret),
      ]),
    );
    return { secret, otpauthUrl: authenticator.keyuri(auth.email, 'Takhti', secret) };
  }

  async enableMfa(auth: SchoolAuth, code: unknown) {
    if (typeof code !== 'string' || !/^\d{6}$/.test(code)) throw badRequest('Enter the 6-digit code');
    await this.db.tenant(auth.schoolId, async (tx) => {
      const u = await tx.one('SELECT mfa_secret_enc, mfa_enabled FROM users WHERE id = $1', [auth.userId]);
      if (u.mfa_enabled) throw badRequest('Two-factor authentication is already on');
      const secret = decryptField(`${auth.schoolId}:mfa`, u.mfa_secret_enc);
      if (!secret || !authenticator.verify({ token: code, secret })) throw badRequest('Invalid code');
      await tx.query('UPDATE users SET mfa_enabled = true WHERE id = $1', [auth.userId]);
      await audit(tx, auth, { action: 'auth.mfa_enabled', entity: 'user', entityId: auth.userId });
    });
  }

  async disableMfa(auth: SchoolAuth, password: unknown) {
    await this.db.tenant(auth.schoolId, async (tx) => {
      const u = await tx.one('SELECT password_hash FROM users WHERE id = $1', [auth.userId]);
      if (typeof password !== 'string' || !(await verifyPassword(u.password_hash, password))) throw badRequest('Password is incorrect');
      await tx.query('UPDATE users SET mfa_enabled = false, mfa_secret_enc = NULL WHERE id = $1', [auth.userId]);
      await audit(tx, auth, { action: 'auth.mfa_disabled', entity: 'user', entityId: auth.userId });
    });
  }

  async listSessions(auth: SchoolAuth) {
    return this.db.tenant(auth.schoolId, (tx) =>
      tx.query(
        `SELECT DISTINCT ON (family_id) family_id AS id, ip, user_agent, created_at,
                (family_id = (SELECT family_id FROM sessions WHERE id = $2)) AS current
         FROM sessions WHERE user_id = $1 AND revoked_at IS NULL AND expires_at > now()
         ORDER BY family_id, created_at DESC`,
        [auth.userId, auth.sessionId],
      ),
    );
  }

  async revokeSession(auth: SchoolAuth, familyId: string) {
    await this.db.tenant(auth.schoolId, async (tx) => {
      await tx.query('UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND family_id = $2 AND revoked_at IS NULL', [
        auth.userId,
        familyId,
      ]);
      await audit(tx, auth, { action: 'auth.session_revoked', entity: 'session', entityId: familyId });
    });
  }
}
