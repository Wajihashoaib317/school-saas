import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PASSWORD, bootApp, createSchool, createSuperAdmin, loginToken, nextIp } from './helpers';

let app: INestApplication;
const http = () => request(app.getHttpServer());
let P: Record<string, string>;
let schoolId: string;
let ownerEmail: string;
const login = (email: string, password: string) =>
  http().post('/api/v1/platform/auth/login').set('X-Forwarded-For', nextIp()).set('X-Auth-Mode', 'token').send({ email, password });

beforeAll(async () => {
  app = await bootApp();
  const email = await createSuperAdmin(app, 'editor@platform.test');
  P = { Authorization: `Bearer ${(await login(email, PASSWORD)).body.accessToken}` };
  const s = await createSchool(app, 'edit-alpha');
  schoolId = s.id;
  ownerEmail = s.ownerEmail;
});
afterAll(async () => app.close());

describe('Super Admin editing', () => {
  it('edits a plan (price, limit, active)', async () => {
    const plan = (await http().post('/api/v1/platform/plans').set(P).send({ name: 'Basic Edit', priceMonthly: 300000, priceYearly: 3000000, maxStudents: 200 }).expect(201)).body;
    expect(plan.features).toEqual({ ai: false });
    await http().put(`/api/v1/platform/plans/${plan.id}`).set(P).send({ name: 'Basic', priceMonthly: 350000, priceYearly: 3500000, maxStudents: null, isActive: false, features: { ai: true } }).expect(200);
    const p = (await http().get('/api/v1/platform/plans').set(P)).body.find((x: any) => x.id === plan.id);
    expect(p).toMatchObject({ name: 'Basic', maxStudents: null, isActive: false, features: { ai: true } });
    expect(Number(p.priceMonthly)).toBe(350000);
    await http().put(`/api/v1/platform/plans/${plan.id}`).set(P).send({ name: '', priceMonthly: -1, priceYearly: 0, maxStudents: null, isActive: true }).expect(422);
  });

  it('edits school details and shows owners', async () => {
    await http().put(`/api/v1/platform/schools/${schoolId}`).set(P).send({ name: 'Edit Alpha Public School', phone: '0423-5551234', email: 'info@editalpha.pk', address: 'Lahore', timezone: 'Asia/Karachi' }).expect(200);
    const d = await http().get(`/api/v1/platform/schools/${schoolId}`).set(P).expect(200);
    expect(d.body.school).toMatchObject({ name: 'Edit Alpha Public School', email: 'info@editalpha.pk', slug: 'edit-alpha' });
    expect(d.body.owners[0]).toMatchObject({ email: ownerEmail });
    expect(d.body.subscription.status).toBe('trial');
  });

  it('changes the subscription (keeps history) and syncs the school status', async () => {
    const plan = (await http().post('/api/v1/platform/plans').set(P).send({ name: 'Pro Edit', priceMonthly: 900000, priceYearly: 9000000, maxStudents: 1000 }).expect(201)).body;
    await http().put(`/api/v1/platform/schools/${schoolId}/subscription`).set(P).send({ planId: plan.id, billingCycle: 'yearly', status: 'active', periodStart: '2026-12-01', periodEnd: '2026-11-30' }).expect(422);
    const r = await http().put(`/api/v1/platform/schools/${schoolId}/subscription`).set(P).send({ planId: plan.id, billingCycle: 'yearly', status: 'active', periodStart: '2026-12-01', periodEnd: '2027-11-30' }).expect(200);
    expect(r.body.schoolStatus).toBe('active');
    const d = await http().get(`/api/v1/platform/schools/${schoolId}`).set(P);
    expect(d.body.subscription).toMatchObject({ planName: 'Pro Edit', billingCycle: 'yearly', status: 'active', periodEnd: '2027-11-30' });
    expect(d.body.subscriptions.length).toBe(2);
    // A suspended school stays suspended when its plan changes.
    await http().patch(`/api/v1/platform/schools/${schoolId}/status`).set(P).send({ status: 'suspended' }).expect(200);
    const r2 = await http().put(`/api/v1/platform/schools/${schoolId}/subscription`).set(P).send({ planId: plan.id, billingCycle: 'monthly', status: 'active', periodStart: '2026-12-01', periodEnd: '2026-12-31' }).expect(200);
    expect(r2.body.schoolStatus).toBe('suspended');
    await http().patch(`/api/v1/platform/schools/${schoolId}/status`).set(P).send({ status: 'active' }).expect(200);
  });

  it('resets a locked-out owner password and signs them out', async () => {
    const t = await loginToken(app, 'edit-alpha', ownerEmail);
    const owner = { Authorization: `Bearer ${t.accessToken}` };
    const d = await http().get(`/api/v1/platform/schools/${schoolId}`).set(P);
    await http().post(`/api/v1/platform/schools/${schoolId}/owner-password`).set(P).send({ userId: d.body.owners[0].id, password: 'short' }).expect(422);
    await http().post(`/api/v1/platform/schools/${schoolId}/owner-password`).set(P).send({ userId: d.body.owners[0].id, password: 'NewOwnerPass2026' }).expect(200);
    await loginToken(app, 'edit-alpha', ownerEmail, 'NewOwnerPass2026');
    await http().post(`/api/v1/platform/schools/${schoolId}/owner-password`).set(owner).send({ userId: d.body.owners[0].id, password: 'Hacked123456' }).expect(401);
  });

  it('super admin changes their own password', async () => {
    await http().put('/api/v1/platform/me/password').set(P).send({ currentPassword: 'wrong', newPassword: 'BrandNewPass2026' }).expect(400);
    await http().put('/api/v1/platform/me/password').set(P).send({ currentPassword: PASSWORD, newPassword: 'BrandNewPass2026' }).expect(200);
    expect((await login('editor@platform.test', PASSWORD)).status).toBe(401);
    expect((await login('editor@platform.test', 'BrandNewPass2026')).status).toBe(200);
  });
});
