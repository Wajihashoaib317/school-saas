import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { authenticator } from 'otplib';
import { DbService } from '../src/db/db.service';
import { MailerService } from '../src/common/mailer.service';
import {
  PASSWORD,
  XHR,
  bootApp,
  createSchool,
  createSuperAdmin,
  ensurePlan,
  loginAgent,
  loginToken,
  nextIp,
} from './helpers';

let app: INestApplication;
let a: Awaited<ReturnType<typeof createSchool>>;
let b: Awaited<ReturnType<typeof createSchool>>;
const http = () => request(app.getHttpServer());

beforeAll(async () => {
  app = await bootApp();
  a = await createSchool(app, 'alpha-school');
  b = await createSchool(app, 'beta-school');
});
afterAll(async () => app.close());

describe('Module 0: foundation', () => {
  it('health check talks to the database', async () => {
    const r = await http().get('/api/v1/health');
    expect(r.status).toBe(200);
    expect(r.body.status).toBe('ok');
    expect(r.headers['x-request-id']).toBeDefined();
  });

  it('sends security headers', async () => {
    const r = await http().get('/api/v1/health');
    expect(r.headers['x-content-type-options']).toBe('nosniff');
    expect(r.headers['x-powered-by']).toBeUndefined();
  });

  it('RLS: the app DB role sees nothing without a tenant, and only its tenant with one', async () => {
    const db = app.get(DbService);
    const none = await db.platform((tx) => tx.query('SELECT id FROM users'));
    expect(none).toHaveLength(0);
    const inA = await db.tenant(a.id, (tx) => tx.query('SELECT email FROM users'));
    expect(inA.map((u) => u.email)).toEqual([a.ownerEmail]);
  });

  it('RLS: inserting a row for another school is rejected by the database', async () => {
    const db = app.get(DbService);
    await expect(
      db.tenant(a.id, (tx) =>
        tx.query(`INSERT INTO campuses (school_id, name) VALUES ($1, 'Sneaky')`, [b.id]),
      ),
    ).rejects.toThrow(/row-level security/);
  });

  it('errors are problem+json with validation details', async () => {
    const r = await http().post('/api/v1/auth/login').set('X-Forwarded-For', nextIp()).send({ school: 'x' });
    expect(r.status).toBe(422);
    expect(r.headers['content-type']).toMatch(/application\/problem\+json/);
    expect(r.body.errors.length).toBeGreaterThan(0);
  });
});

describe('Module 1: school authentication', () => {
  it('logs in with httpOnly cookies and returns profile + permissions', async () => {
    const { body, cookies } = await loginAgent(app, 'alpha-school', a.ownerEmail);
    expect(body.user.email).toBe(a.ownerEmail);
    expect(body.school.slug).toBe('alpha-school');
    expect(body.permissions).toContain('students.write');
    expect(body.accessToken).toBeUndefined();
    expect(cookies.join(';')).toMatch(/access_token=.*HttpOnly/);
    expect(cookies.join(';')).toMatch(/refresh_token=.*Path=\/api\/v1\/auth/);
  });

  it('rejects wrong password, unknown user and unknown school with the same message', async () => {
    const ip = nextIp();
    const bad = [
      { school: 'alpha-school', email: a.ownerEmail, password: 'wrong-password1' },
      { school: 'alpha-school', email: 'nobody@alpha.test', password: PASSWORD },
      { school: 'no-such-school', email: a.ownerEmail, password: PASSWORD },
    ];
    const details = new Set<string>();
    for (const body of bad) {
      const r = await http().post('/api/v1/auth/login').set('X-Forwarded-For', ip).send(body);
      expect(r.status).toBe(401);
      details.add(r.body.detail);
    }
    expect(details.size).toBe(1);
  });

  it("a school's owner cannot log in through another school's code", async () => {
    const r = await http()
      .post('/api/v1/auth/login')
      .set('X-Forwarded-For', nextIp())
      .send({ school: 'beta-school', email: a.ownerEmail, password: PASSWORD });
    expect(r.status).toBe(401);
  });

  it('locks the account after 5 failed attempts', async () => {
    const s = await createSchool(app, 'lock-school');
    const ip = nextIp();
    for (let i = 0; i < 5; i++) {
      await http().post('/api/v1/auth/login').set('X-Forwarded-For', ip).send({ school: 'lock-school', email: s.ownerEmail, password: 'wrongpass12' });
    }
    const r = await http().post('/api/v1/auth/login').set('X-Forwarded-For', nextIp()).send({ school: 'lock-school', email: s.ownerEmail, password: PASSWORD });
    expect(r.status).toBe(423);
  });

  it('rate-limits login attempts per IP', async () => {
    const ip = nextIp();
    let last = 0;
    for (let i = 0; i < 11; i++) {
      const r = await http().post('/api/v1/auth/login').set('X-Forwarded-For', ip).send({ school: 'alpha-school', email: 'x@y.test', password: 'whatever1' });
      last = r.status;
    }
    expect(last).toBe(429);
  });

  it('requires auth for protected routes', async () => {
    expect((await http().get('/api/v1/auth/me')).status).toBe(401);
    expect((await http().get('/api/v1/auth/me').set('Authorization', 'Bearer not-a-jwt')).status).toBe(401);
  });

  it('blocks cookie-authenticated writes without the CSRF header', async () => {
    const { agent } = await loginAgent(app, 'alpha-school', a.ownerEmail);
    const r = await agent.post('/api/v1/auth/change-password').send({ currentPassword: PASSWORD, newPassword: 'AnotherPass123' });
    expect(r.status).toBe(403);
  });

  it('rotates refresh tokens and detects reuse (revokes the whole family)', async () => {
    const t = await loginToken(app, 'alpha-school', a.ownerEmail);
    const r1 = await http().post('/api/v1/auth/refresh').set('X-Auth-Mode', 'token').send({ refreshToken: t.refreshToken });
    expect(r1.status).toBe(200);
    expect(r1.body.refreshToken).not.toBe(t.refreshToken);
    // Reusing the old token = theft signal.
    const reuse = await http().post('/api/v1/auth/refresh').set('X-Auth-Mode', 'token').send({ refreshToken: t.refreshToken });
    expect(reuse.status).toBe(401);
    // The new token is now dead too, and so is the access token from that family.
    const r2 = await http().post('/api/v1/auth/refresh').set('X-Auth-Mode', 'token').send({ refreshToken: r1.body.refreshToken });
    expect(r2.status).toBe(401);
    const me = await http().get('/api/v1/auth/me').set('Authorization', `Bearer ${r1.body.accessToken}`);
    expect(me.status).toBe(401);
  });

  it('logout revokes the session immediately', async () => {
    const t = await loginToken(app, 'alpha-school', a.ownerEmail);
    expect((await http().get('/api/v1/auth/me').set('Authorization', `Bearer ${t.accessToken}`)).status).toBe(200);
    await http().post('/api/v1/auth/logout').send({ refreshToken: t.refreshToken }).expect(204);
    expect((await http().get('/api/v1/auth/me').set('Authorization', `Bearer ${t.accessToken}`)).status).toBe(401);
  });

  it('password reset: email link works once and signs out all sessions', async () => {
    const s = await createSchool(app, 'reset-school');
    const t = await loginToken(app, 'reset-school', s.ownerEmail);
    const mailer = app.get(MailerService);
    const r = await http().post('/api/v1/auth/forgot-password').set('X-Forwarded-For', nextIp()).send({ school: 'reset-school', email: s.ownerEmail });
    expect(r.status).toBe(202);
    const mail = mailer.sent.find((m) => m.to === s.ownerEmail)!;
    const token = decodeURIComponent(mail.text.match(/token=([^\s]+)/)![1]);
    await http().post('/api/v1/auth/reset-password').send({ token, password: 'BrandNewPass99' }).expect(204);
    expect((await http().post('/api/v1/auth/reset-password').send({ token, password: 'BrandNewPass98' })).status).toBe(400);
    expect((await http().get('/api/v1/auth/me').set('Authorization', `Bearer ${t.accessToken}`)).status).toBe(401);
    await loginToken(app, 'reset-school', s.ownerEmail, 'BrandNewPass99');
  });

  it('forgot-password does not reveal whether an email exists', async () => {
    const r = await http().post('/api/v1/auth/forgot-password').set('X-Forwarded-For', nextIp()).send({ school: 'alpha-school', email: 'ghost@alpha.test' });
    expect(r.status).toBe(202);
  });

  it('two-factor authentication: setup, enable, then required at login', async () => {
    const s = await createSchool(app, 'mfa-school');
    const t = await loginToken(app, 'mfa-school', s.ownerEmail);
    const auth = { Authorization: `Bearer ${t.accessToken}` };
    const setup = await http().post('/api/v1/auth/2fa/setup').set(auth);
    expect(setup.status).toBe(201);
    await http().post('/api/v1/auth/2fa/enable').set(auth).send({ code: '000000' }).expect(400);
    await http().post('/api/v1/auth/2fa/enable').set(auth).send({ code: authenticator.generate(setup.body.secret) }).expect(204);
    const noCode = await http().post('/api/v1/auth/login').set('X-Forwarded-For', nextIp()).send({ school: 'mfa-school', email: s.ownerEmail, password: PASSWORD });
    expect(noCode.status).toBe(401);
    expect(noCode.body.mfaRequired).toBe(true);
    const withCode = await http()
      .post('/api/v1/auth/login')
      .set('X-Forwarded-For', nextIp())
      .send({ school: 'mfa-school', email: s.ownerEmail, password: PASSWORD, totp: authenticator.generate(setup.body.secret) });
    expect(withCode.status).toBe(200);
  });

  it('writes audit logs for logins', async () => {
    const rows = await app.get(DbService).tenant(a.id, (tx) => tx.query(`SELECT action FROM audit_logs WHERE action LIKE 'auth.%'`));
    expect(rows.map((r) => r.action)).toEqual(expect.arrayContaining(['auth.login', 'auth.login_failed', 'auth.refresh_reuse_detected']));
  });
});

describe('Module 1: roles & permissions', () => {
  it('owner creates a teacher; teacher cannot manage users', async () => {
    const owner = await loginToken(app, 'alpha-school', a.ownerEmail);
    const auth = { Authorization: `Bearer ${owner.accessToken}` };
    const roles = await http().get('/api/v1/roles').set(auth).expect(200);
    const teacherRole = roles.body.find((r: any) => r.key === 'teacher');
    const created = await http()
      .post('/api/v1/users')
      .set(auth)
      .send({ name: 'Teacher One', email: 'teacher1@alpha.test', password: 'TeacherPass1', roleIds: [teacherRole.id] });
    expect(created.status).toBe(201);
    const teacher = await loginToken(app, 'alpha-school', 'teacher1@alpha.test', 'TeacherPass1');
    expect(teacher.permissions).not.toContain('users.manage');
    const denied = await http().get('/api/v1/users').set('Authorization', `Bearer ${teacher.accessToken}`);
    expect(denied.status).toBe(403);
  });

  it('a user cannot grant permissions they do not hold', async () => {
    const owner = await loginToken(app, 'alpha-school', a.ownerEmail);
    const auth = { Authorization: `Bearer ${owner.accessToken}` };
    const roles = await http().get('/api/v1/roles').set(auth);
    const principal = roles.body.find((r: any) => r.key === 'principal');
    const ownerRole = roles.body.find((r: any) => r.key === 'owner');
    await http().post('/api/v1/users').set(auth).send({ name: 'Principal', email: 'principal@alpha.test', password: 'PrincipalPass1', roleIds: [principal.id] }).expect(201);
    const p = await loginToken(app, 'alpha-school', 'principal@alpha.test', 'PrincipalPass1');
    const r = await http()
      .post('/api/v1/users')
      .set('Authorization', `Bearer ${p.accessToken}`)
      .send({ name: 'Escalate', email: 'esc@alpha.test', password: 'EscalatePass1', roleIds: [ownerRole.id] });
    expect(r.status).toBe(403);
  });

  it('custom roles take effect immediately (permissions are not baked into the token)', async () => {
    const owner = await loginToken(app, 'alpha-school', a.ownerEmail);
    const auth = { Authorization: `Bearer ${owner.accessToken}` };
    const role = await http().post('/api/v1/roles').set(auth).send({ name: 'Front Desk', permissions: ['users.read'] }).expect(201);
    const u = await http().post('/api/v1/users').set(auth).send({ name: 'Desk', email: 'desk@alpha.test', password: 'DeskPassword1', roleIds: [role.body.id] }).expect(201);
    const desk = await loginToken(app, 'alpha-school', 'desk@alpha.test', 'DeskPassword1');
    const deskAuth = { Authorization: `Bearer ${desk.accessToken}` };
    await http().get('/api/v1/users').set(deskAuth).expect(200);
    await http().put(`/api/v1/roles/${role.body.id}`).set(auth).send({ name: 'Front Desk', permissions: [] }).expect(200);
    await http().get('/api/v1/users').set(deskAuth).expect(403);
    // Disabling a user ends their sessions.
    await http().patch(`/api/v1/users/${u.body.id}`).set(auth).send({ status: 'disabled' }).expect(200);
    await http().get('/api/v1/auth/me').set(deskAuth).expect(401);
  });

  it('the last owner cannot be disabled', async () => {
    const owner = await loginToken(app, 'beta-school', b.ownerEmail);
    const r = await http().patch(`/api/v1/users/${b.ownerUserId}`).set('Authorization', `Bearer ${owner.accessToken}`).send({ status: 'disabled' });
    expect(r.status).toBe(400);
  });
});

describe('Tenant isolation through the API', () => {
  it("school B cannot read or modify school A's users", async () => {
    const owner = await loginToken(app, 'beta-school', b.ownerEmail);
    const auth = { Authorization: `Bearer ${owner.accessToken}` };
    const list = await http().get('/api/v1/users').set(auth).expect(200);
    expect(list.body.every((u: any) => !u.email.endsWith('@alpha.test') && !u.email.includes('alpha-school'))).toBe(true);
    const r = await http().patch(`/api/v1/users/${a.ownerUserId}`).set(auth).send({ name: 'Hacked' });
    expect(r.status).toBe(404);
  });

  it('subdomain must match the school in the token (when configured)', async () => {
    // TENANT_BASE_DOMAIN is not set in tests, so this verifies the token school is used, not the Host header.
    const owner = await loginToken(app, 'beta-school', b.ownerEmail);
    const me = await http().get('/api/v1/auth/me').set('Host', 'alpha-school.example.com').set('Authorization', `Bearer ${owner.accessToken}`);
    expect(me.body.school.slug).toBe('beta-school');
  });
});

describe('Platform (Super Admin)', () => {
  it('super admin logs in, creates a plan and onboards a school; school users cannot use platform routes', async () => {
    const email = await createSuperAdmin(app);
    const login = await http().post('/api/v1/platform/auth/login').set('X-Forwarded-For', nextIp()).set('X-Auth-Mode', 'token').send({ email, password: PASSWORD });
    expect(login.status).toBe(200);
    const auth = { Authorization: `Bearer ${login.body.accessToken}` };
    const plan = await http().post('/api/v1/platform/plans').set(auth).send({ name: 'Standard', priceMonthly: 500000, priceYearly: 5000000, maxStudents: 1000 });
    expect(plan.status).toBe(201);
    const school = await http().post('/api/v1/platform/schools').set(auth).send({
      name: 'Gamma School', slug: 'gamma', planId: plan.body.id, ownerName: 'G Owner', ownerEmail: 'owner@gamma.test', ownerPassword: PASSWORD,
    });
    expect(school.status).toBe(201);
    const list = await http().get('/api/v1/platform/schools').set(auth).expect(200);
    expect(list.body.find((s: any) => s.slug === 'gamma').activeUsers).toBe(1);
    // A school token is not valid for platform routes.
    const owner = await loginToken(app, 'gamma', 'owner@gamma.test');
    expect((await http().get('/api/v1/platform/schools').set('Authorization', `Bearer ${owner.accessToken}`)).status).toBe(401);
    // Suspending a school ends its sessions and blocks login.
    const gid = school.body.id;
    await http().patch(`/api/v1/platform/schools/${gid}/status`).set(auth).send({ status: 'suspended' }).expect(200);
    expect((await http().get('/api/v1/auth/me').set('Authorization', `Bearer ${owner.accessToken}`)).status).toBe(401);
    const blocked = await http().post('/api/v1/auth/login').set('X-Forwarded-For', nextIp()).send({ school: 'gamma', email: 'owner@gamma.test', password: PASSWORD });
    expect(blocked.status).toBe(403);
  });

  it('duplicate school code is rejected with a clear message', async () => {
    const planId = await ensurePlan(app);
    const email = await createSuperAdmin(app);
    const login = await http().post('/api/v1/platform/auth/login').set('X-Forwarded-For', nextIp()).set('X-Auth-Mode', 'token').send({ email, password: PASSWORD });
    const r = await http().post('/api/v1/platform/schools').set('Authorization', `Bearer ${login.body.accessToken}`).send({
      name: 'Dup', slug: 'alpha-school', planId, ownerName: 'X', ownerEmail: 'x@dup.test', ownerPassword: PASSWORD,
    });
    expect(r.status).toBe(409);
    expect(r.body.detail).toMatch(/school code/);
  });
});

export { XHR };
