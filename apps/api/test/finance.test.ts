import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { bootApp, createSchool, loginToken } from './helpers';

let app: INestApplication;
const http = () => request(app.getHttpServer());
const RS = (r: number) => r * 100;
let A: Record<string, string>;
let B: Record<string, string>;
let accountant: Record<string, string>;
let teacher: Record<string, string>;
let cat: string;
const st: Record<string, string> = {};

async function role(key: string, email: string) {
  const roles = await http().get('/api/v1/roles').set(A);
  await http().post('/api/v1/users').set(A).send({ name: key, email, password: 'RolePassword1', roleIds: [roles.body.find((r: any) => r.key === key).id] }).expect(201);
  return { Authorization: `Bearer ${(await loginToken(app, 'fin-alpha', email, 'RolePassword1')).accessToken}` };
}

beforeAll(async () => {
  app = await bootApp();
  const sa = await createSchool(app, 'fin-alpha');
  A = { Authorization: `Bearer ${(await loginToken(app, 'fin-alpha', sa.ownerEmail)).accessToken}` };
  const sb = await createSchool(app, 'fin-beta');
  B = { Authorization: `Bearer ${(await loginToken(app, 'fin-beta', sb.ownerEmail)).accessToken}` };
  accountant = await role('accountant', 'acc@fin-alpha.test');
  teacher = await role('teacher', 'tea@fin-alpha.test');

  const year = (await http().post('/api/v1/academic-years').set(A).send({ name: '2026-27', startDate: '2026-04-01', endDate: '2027-03-31' }).expect(201)).body.id;
  const cls = (await http().post('/api/v1/classes').set(A).send({ name: 'Class 4', sortOrder: 4 }).expect(201)).body.id;
  const sec = (await http().post('/api/v1/sections').set(A).send({ classId: cls, name: 'A' }).expect(201)).body.id;
  for (const [name, phone] of [['Sami', '03001112223'], ['Rida', '03004445556']]) {
    st[name] = (await http().post('/api/v1/students').set(A).send({
      admissionNo: `FN-${name}`, firstName: name, gender: 'male', dateOfBirth: '2017-01-01', admissionDate: '2026-04-01', sectionId: sec,
      guardians: [{ name: `${name} Father`, relationship: 'father', phone }],
    }).expect(201)).body.id;
  }
  const head = (await http().post('/api/v1/fee-heads').set(A).send({ name: 'Tuition fee', frequency: 'monthly' }).expect(201)).body.id;
  await http().put('/api/v1/fee-structures').set(A).send({ academicYearId: year, items: [{ classId: cls, feeHeadId: head, amount: RS(3000) }] }).expect(200);
  await http().post('/api/v1/invoices/generate').set(A).send({ period: '2026-05' }).expect(200);
  await http().post('/api/v1/payments').set(A).send({ studentId: st.Sami, amount: RS(3000), method: 'cash', paidOn: '2026-05-08' }).expect(201);
});
afterAll(async () => app.close());

describe('Expenses', () => {
  it('starts with default categories', async () => {
    const r = await http().get('/api/v1/expense-categories').set(accountant).expect(200);
    expect(r.body.length).toBeGreaterThan(5);
    cat = r.body.find((c: any) => c.name.startsWith('Utilities')).id;
    await http().get('/api/v1/expense-categories').set(teacher).expect(403);
  });

  it('records an expense with a voucher number; validates', async () => {
    const r = await http().post('/api/v1/expenses').set(accountant).send({ categoryId: cat, spentOn: '2026-05-10', amount: RS(8500), paidTo: 'LESCO', method: 'bank', description: 'Electricity bill May' }).expect(201);
    expect(r.body.voucherNo).toBe('EXP-000001');
    await http().post('/api/v1/expenses').set(accountant).send({ categoryId: cat, spentOn: '2026-05-10', amount: 0, method: 'cash', description: 'x' }).expect(422);
    await http().post('/api/v1/expenses').set(teacher).send({ categoryId: cat, spentOn: '2026-05-10', amount: 100, method: 'cash', description: 'x' }).expect(403);
    const bad = await http().post('/api/v1/expenses').set(accountant).send({ categoryId: cat, spentOn: '2026-05-11', amount: RS(999), method: 'cash', description: 'Typo entry' }).expect(201);
    await http().post(`/api/v1/expenses/${bad.body.id}/void`).set(accountant).send({ reason: 'Entered by mistake' }).expect(200);
    await http().post(`/api/v1/expenses/${bad.body.id}/void`).set(accountant).send({ reason: 'again' }).expect(400);
    const l = await http().get('/api/v1/expenses?from=2026-05-01&to=2026-05-31').set(accountant).expect(200);
    expect(l.body.items).toHaveLength(2);
    expect(l.body.total).toBe(RS(8500)); // voided one not counted
    expect(l.body.byCategory[0]).toMatchObject({ amount: RS(8500) });
  });

  it('other schools cannot see expenses', async () => {
    const l = await http().get('/api/v1/expenses?from=2026-01-01&to=2026-12-31').set(B).expect(200);
    expect(l.body.items).toHaveLength(0);
  });
});

describe('Reports', () => {
  it('income vs expenses by month', async () => {
    const r = await http().get('/api/v1/reports/finance?from=2026-04-01&to=2026-06-30').set(accountant).expect(200);
    expect(r.body.months).toEqual([{ month: '2026-05', fees: RS(3000), expenses: RS(8500), salaries: 0, net: RS(3000 - 8500) }]);
    expect(r.body.outstandingFees).toBe(RS(3000));
    await http().get('/api/v1/reports/finance?from=2026-06-01&to=2026-05-01').set(accountant).expect(422);
    await http().get('/api/v1/reports/finance?from=2026-04-01&to=2026-06-30').set(teacher).expect(403);
  });

  it('fee collection by class', async () => {
    const r = await http().get('/api/v1/reports/fee-collection?from=2026-05-01&to=2026-05-31').set(accountant).expect(200);
    expect(r.body.items[0]).toMatchObject({ className: 'Class 4', students: 2, billed: RS(6000), collected: RS(3000), outstanding: RS(3000), percent: 50 });
  });

  it('defaulters list with parent phone for reminders', async () => {
    const r = await http().get('/api/v1/reports/defaulters').set(accountant).expect(200);
    expect(r.body.items).toHaveLength(1);
    expect(r.body.items[0]).toMatchObject({ fullName: 'Rida', guardianPhone: '03004445556', outstanding: RS(3000), overdue: RS(3000) });
  });
});
