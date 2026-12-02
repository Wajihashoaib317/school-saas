import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DbService } from '../src/db/db.service';
import { migrate } from '../src/db/migrate';
import { bootApp, createSchool, loginToken } from './helpers';

let app: INestApplication;
const http = () => request(app.getHttpServer());
const RS = (r: number) => r * 100; // rupees → paisa

type Ctx = { auth: Record<string, string>; schoolId: string; slug: string; ownerEmail: string };
let A: Ctx;
let B: Ctx;
let yearId: string;
let class8: string;
let sec8A: string;
let tuition: string;
let admission: string;
let annual: string;
const students: Record<string, string> = {};

async function school(slug: string): Promise<Ctx> {
  const s = await createSchool(app, slug);
  const t = await loginToken(app, slug, s.ownerEmail);
  return { auth: { Authorization: `Bearer ${t.accessToken}` }, schoolId: s.id, slug, ownerEmail: s.ownerEmail };
}

async function addStudent(name: string, admissionDate: string, phone: string) {
  const r = await http()
    .post('/api/v1/students')
    .set(A.auth)
    .send({
      admissionNo: `F-${name}`,
      firstName: name,
      gender: 'male',
      dateOfBirth: '2013-01-01',
      admissionDate,
      sectionId: sec8A,
      guardians: [{ name: `${name} Father`, relationship: 'father', phone }],
    })
    .expect(201);
  students[name] = r.body.id;
  return r.body.id as string;
}

async function userWithRole(ctx: Ctx, roleKey: string, email: string) {
  const roles = await http().get('/api/v1/roles').set(ctx.auth);
  const role = roles.body.find((r: any) => r.key === roleKey);
  await http().post('/api/v1/users').set(ctx.auth).send({ name: roleKey, email, password: 'RolePassword1', roleIds: [role.id] }).expect(201);
  const t = await loginToken(app, ctx.slug, email, 'RolePassword1');
  return { Authorization: `Bearer ${t.accessToken}` };
}

const studentFees = async (id: string) => (await http().get(`/api/v1/students/${id}/fees`).set(A.auth).expect(200)).body;

beforeAll(async () => {
  app = await bootApp();
  A = await school('fee-alpha');
  B = await school('fee-beta');
  yearId = (await http().post('/api/v1/academic-years').set(A.auth).send({ name: '2026-27', startDate: '2026-04-01', endDate: '2027-03-31' }).expect(201)).body.id;
  class8 = (await http().post('/api/v1/classes').set(A.auth).send({ name: 'Class 8', sortOrder: 8 }).expect(201)).body.id;
  sec8A = (await http().post('/api/v1/sections').set(A.auth).send({ classId: class8, name: 'A' }).expect(201)).body.id;
  await addStudent('Ahmed', '2026-04-03', '03001111111'); // new admission this year
  await addStudent('Bilal', '2026-04-03', '03002222222');
  await addStudent('Omar', '2026-04-03', '03003333333');
});
afterAll(async () => app.close());

describe('Fee setup', () => {
  it('creates fee heads and a class fee structure', async () => {
    tuition = (await http().post('/api/v1/fee-heads').set(A.auth).send({ name: 'Tuition fee', frequency: 'monthly', sortOrder: 1 }).expect(201)).body.id;
    admission = (await http().post('/api/v1/fee-heads').set(A.auth).send({ name: 'Admission fee', frequency: 'one_time', sortOrder: 2 }).expect(201)).body.id;
    annual = (await http().post('/api/v1/fee-heads').set(A.auth).send({ name: 'Annual fund', frequency: 'annual', sortOrder: 3 }).expect(201)).body.id;
    await http().post('/api/v1/fee-heads').set(A.auth).send({ name: 'Tuition fee', frequency: 'monthly' }).expect(409);
    await http().post('/api/v1/fee-heads').set(A.auth).send({ name: 'X', frequency: 'weekly' }).expect(422);
    await http()
      .put('/api/v1/fee-structures')
      .set(A.auth)
      .send({ academicYearId: yearId, items: [
        { classId: class8, feeHeadId: tuition, amount: RS(5000) },
        { classId: class8, feeHeadId: admission, amount: RS(10000) },
        { classId: class8, feeHeadId: annual, amount: RS(3000) },
      ] })
      .expect(200);
    const s = await http().get(`/api/v1/fee-structures?academicYearId=${yearId}`).set(A.auth).expect(200);
    expect(s.body.items).toHaveLength(3);
  });

  it('saves fee settings with validation', async () => {
    await http().put('/api/v1/fees/settings').set(A.auth).send({ dueDay: 40, lateFee: 0, receiptFormat: 'a5' }).expect(422);
    const r = await http().put('/api/v1/fees/settings').set(A.auth).send({ dueDay: 10, lateFee: RS(500), receiptFormat: 'thermal', voucherNote: 'Pay at the school counter' }).expect(200);
    expect(r.body).toMatchObject({ dueDay: 10, lateFee: RS(500), receiptFormat: 'thermal' });
  });

  it('a 50% tuition scholarship is recorded for Omar', async () => {
    await http().post(`/api/v1/students/${students.Omar}/concessions`).set(A.auth)
      .send({ feeHeadId: tuition, kind: 'scholarship', mode: 'percent', value: 5000, reason: 'Merit', validFrom: '2026-04-01' }).expect(201);
    await http().post(`/api/v1/students/${students.Omar}/concessions`).set(A.auth)
      .send({ kind: 'discount', mode: 'percent', value: 20000, reason: 'x', validFrom: '2026-04-01' }).expect(422);
  });
});

describe('Monthly vouchers', () => {
  it('dry run previews without creating anything', async () => {
    const r = await http().post('/api/v1/invoices/generate').set(A.auth).send({ period: '2026-04', dryRun: true }).expect(200);
    expect(r.body.created).toBe(3);
    expect(r.body.preview.find((p: any) => p.name === 'Ahmed').total).toBe(RS(5000 + 10000 + 3000));
    expect(r.body.preview.find((p: any) => p.name === 'Omar').total).toBe(RS(2500 + 10000 + 3000));
    const list = await http().get('/api/v1/invoices?period=2026-04').set(A.auth);
    expect(list.body.total).toBe(0);
  });

  it('April charges tuition + admission + annual; it is safe to run twice', async () => {
    const r = await http().post('/api/v1/invoices/generate').set(A.auth).send({ period: '2026-04' }).expect(200);
    expect(r.body).toMatchObject({ created: 3, skippedExisting: 0, dueDate: '2026-04-10' });
    const again = await http().post('/api/v1/invoices/generate').set(A.auth).send({ period: '2026-04' }).expect(200);
    expect(again.body).toMatchObject({ created: 0, skippedExisting: 3 });
  });

  it('May charges tuition only (admission was one-time, annual is April only)', async () => {
    await http().post('/api/v1/invoices/generate').set(A.auth).send({ period: '2026-05' }).expect(200);
    const f = await studentFees(students.Ahmed);
    const may = f.invoices.find((i: any) => i.period === '2026-05');
    expect(may.total).toBe(RS(5000));
    expect(f.outstanding).toBe(RS(18000 + 5000));
    expect(f.status).toBe('overdue'); // due dates in April/May are in the past
  });

  it('never charges a one-time fee retroactively to students admitted long before', async () => {
    const id = await addStudent('Hamza', '2026-04-05', '03004444444');
    const r = await http().post('/api/v1/invoices/generate').set(A.auth).send({ period: '2026-06', studentIds: [id] }).expect(200);
    expect(r.body.created).toBe(1);
    const f = await studentFees(id);
    expect(f.invoices[0].total).toBe(RS(5000)); // tuition only, no admission fee
    // Clean up so later totals are unaffected.
    await http().post(`/api/v1/invoices/${f.invoices[0].id}/void`).set(A.auth).send({ reason: 'test cleanup' }).expect(200);
    await http().post(`/api/v1/students/${id}/status`).set(A.auth).send({ status: 'withdrawn', reason: 'test cleanup', effectiveDate: '2026-06-30' }).expect(200);
    delete students.Hamza;
  });

  it('rejects a month outside any academic year', async () => {
    const r = await http().post('/api/v1/invoices/generate').set(A.auth).send({ period: '2025-01' });
    expect(r.status).toBe(400);
    expect(r.body.detail).toMatch(/No academic year/);
  });

  it('voucher detail includes lines, previous balance and school info for printing', async () => {
    const list = await http().get(`/api/v1/invoices?studentId=${students.Omar}`).set(A.auth).expect(200);
    const may = list.body.data.find((i: any) => i.period === '2026-05');
    const inv = await http().get(`/api/v1/invoices/${may.id}`).set(A.auth).expect(200);
    expect(inv.body.lines).toEqual([{ description: 'Tuition fee (May 2026)', amount: RS(5000), concession: RS(2500) }]);
    expect(inv.body.previousBalance).toBe(RS(15500));
    expect(inv.body.school.name).toBe('School fee-alpha');
  });
});

describe('Payments', () => {
  let firstReceipt: any;

  it('collects a partial payment, allocated to the oldest voucher first', async () => {
    const r = await http().post('/api/v1/payments').set(A.auth)
      .send({ studentId: students.Ahmed, amount: RS(20000), method: 'cash', paidOn: '2026-06-02' }).expect(201);
    firstReceipt = r.body;
    expect(r.body.receiptNo).toBe('RCT-000001');
    expect(r.body.allocations.map((a: any) => [a.period, a.amount])).toEqual([['2026-04', RS(18000)], ['2026-05', RS(2000)]]);
    expect(r.body.balanceAfter).toBe(RS(3000));
    const f = await studentFees(students.Ahmed);
    expect(f.invoices.find((i: any) => i.period === '2026-04').status).toBe('paid');
    expect(f.invoices.find((i: any) => i.period === '2026-05').status).toBe('partial');
  });

  it('rejects overpayment and payment when nothing is due', async () => {
    const over = await http().post('/api/v1/payments').set(A.auth).send({ studentId: students.Ahmed, amount: RS(3001), method: 'cash', paidOn: '2026-06-02' });
    expect(over.status).toBe(400);
    expect(over.body.detail).toMatch(/more than the outstanding Rs\. 3,000/);
    await http().post('/api/v1/payments').set(A.auth).send({ studentId: students.Ahmed, amount: RS(3000), method: 'bank', reference: 'TRX-1', paidOn: '2026-06-03' }).expect(201);
    const none = await http().post('/api/v1/payments').set(A.auth).send({ studentId: students.Ahmed, amount: RS(1), method: 'cash', paidOn: '2026-06-03' });
    expect(none.status).toBe(400);
    expect((await studentFees(students.Ahmed)).status).toBe('paid');
  });

  it('the same Idempotency-Key never records a payment twice (double click)', async () => {
    const body = { studentId: students.Bilal, amount: RS(1000), method: 'cash', paidOn: '2026-06-04' };
    const [a, b] = await Promise.all([
      http().post('/api/v1/payments').set(A.auth).set('Idempotency-Key', 'click-12345678').send(body),
      http().post('/api/v1/payments').set(A.auth).set('Idempotency-Key', 'click-12345678').send(body),
    ]);
    expect([a.status, b.status].sort()).toEqual([201, 201]);
    expect(a.body.receiptNo).toBe(b.body.receiptNo);
    const f = await studentFees(students.Bilal);
    expect(f.payments).toHaveLength(1);
    expect(f.totalPaid).toBe(RS(1000));
  });

  it('reverses a payment: vouchers reopen, ledger records it; cannot reverse twice', async () => {
    const r = await http().post(`/api/v1/payments/${firstReceipt.id}/reverse`).set(A.auth).send({ reason: 'Counterfeit note' }).expect(200);
    expect(r.body.status).toBe('reversed');
    await http().post(`/api/v1/payments/${firstReceipt.id}/reverse`).set(A.auth).send({ reason: 'again' }).expect(400);
    const f = await studentFees(students.Ahmed);
    expect(f.outstanding).toBe(RS(20000));
    expect(f.ledger[0].type).toBe('payment_reversal');
    const rec = await http().get(`/api/v1/payments/${firstReceipt.id}`).set(A.auth).expect(200);
    expect(rec.body).toMatchObject({ status: 'reversed', reverseReason: 'Counterfeit note' });
  });

  it('the ledger balance always equals the outstanding amount', async () => {
    for (const id of Object.values(students)) {
      const f = await studentFees(id);
      const ledgerBalance = f.ledger.length ? f.ledger[0].balance : 0;
      expect(ledgerBalance).toBe(f.outstanding);
    }
  });

  it('the ledger is append-only for the app database role', async () => {
    await expect(app.get(DbService).tenant(A.schoolId, (tx) => tx.query('UPDATE student_ledger SET debit = 0'))).rejects.toThrow(/permission denied/);
    await expect(app.get(DbService).tenant(A.schoolId, (tx) => tx.query('DELETE FROM student_ledger'))).rejects.toThrow(/permission denied/);
  });

  it('payments list shows totals by method', async () => {
    const r = await http().get('/api/v1/payments?from=2026-06-01&to=2026-06-30').set(A.auth).expect(200);
    expect(r.body.total).toBe(3);
    expect(r.body.sumPosted).toBe(RS(3000 + 1000));
    expect(r.body.byMethod).toEqual(expect.arrayContaining([{ method: 'bank', amount: RS(3000) }, { method: 'cash', amount: RS(1000) }]));
  });
});

describe('Void and late fee', () => {
  it('a voucher with payments cannot be voided; an unpaid one can, and can be regenerated', async () => {
    const list = await http().get(`/api/v1/invoices?studentId=${students.Bilal}`).set(A.auth);
    const apr = list.body.data.find((i: any) => i.period === '2026-04');
    const may = list.body.data.find((i: any) => i.period === '2026-05');
    await http().post(`/api/v1/invoices/${apr.id}/void`).set(A.auth).send({ reason: 'Wrong amount' }).expect(400);
    await http().post(`/api/v1/invoices/${may.id}/void`).set(A.auth).send({ reason: 'Wrong amount' }).expect(200);
    const regen = await http().post('/api/v1/invoices/generate').set(A.auth).send({ period: '2026-05', studentIds: [students.Bilal] }).expect(200);
    expect(regen.body.created).toBe(1);
  });

  it('applies the late fee once to overdue vouchers', async () => {
    const r = await http().post('/api/v1/invoices/late-fees').set(A.auth).send({ asOf: '2026-06-15' }).expect(200);
    expect(r.body.applied).toBeGreaterThan(0);
    const again = await http().post('/api/v1/invoices/late-fees').set(A.auth).send({ asOf: '2026-06-15' }).expect(200);
    expect(again.body.applied).toBe(0);
    const f = await studentFees(students.Omar);
    expect(f.invoices.every((i: any) => i.lateFee === RS(500))).toBe(true);
    expect(f.ledger[0].balance).toBe(f.outstanding);
  });
});

describe('Opening balances (previous dues)', () => {
  it('imports previous balances from CSV and pays them first', async () => {
    const csv = 'admission_no,amount,note\nF-Ahmed,"2,500",Balance from 2025-26\nF-Nobody,100,x\n';
    const dry = await http().post('/api/v1/invoices/opening-balances?dryRun=true').set(A.auth).attach('file', Buffer.from(csv), 'ob.csv').expect(200);
    expect(dry.body).toMatchObject({ rows: 2, valid: 1 });
    expect(dry.body.errors[0]).toMatchObject({ row: 3 });
    const ok = await http().post('/api/v1/invoices/opening-balances?dryRun=false').set(A.auth)
      .attach('file', Buffer.from('admission_no,amount\nF-Ahmed,2500\n'), 'ob.csv').expect(200);
    expect(ok.body.imported).toBe(1);
    const dup = await http().post('/api/v1/invoices/opening-balances?dryRun=true').set(A.auth)
      .attach('file', Buffer.from('admission_no,amount\nF-Ahmed,10\n'), 'ob.csv').expect(200);
    expect(dup.body.errors[0].message).toMatch(/already has an opening balance/);
    const pay = await http().post('/api/v1/payments').set(A.auth).send({ studentId: students.Ahmed, amount: RS(2500), method: 'cash', paidOn: '2026-06-20' }).expect(201);
    expect(pay.body.allocations[0].kind).toBe('opening');
  });
});

describe('Fee permissions & isolation', () => {
  it('accountant can collect but not reverse; teacher has no fee access', async () => {
    const acc = await userWithRole(A, 'accountant', 'acc@fee-alpha.test');
    const r = await http().post('/api/v1/payments').set(acc).send({ studentId: students.Omar, amount: RS(100), method: 'cash', paidOn: '2026-06-21' }).expect(201);
    await http().post(`/api/v1/payments/${r.body.id}/reverse`).set(acc).send({ reason: 'x' }).expect(403);
    await http().put('/api/v1/fee-structures').set(acc).send({ academicYearId: yearId, items: [] }).expect(403);
    const teacher = await userWithRole(A, 'teacher', 'teach@fee-alpha.test');
    await http().get('/api/v1/invoices').set(teacher).expect(403);
    await http().post('/api/v1/payments').set(teacher).send({ studentId: students.Omar, amount: RS(1), method: 'cash', paidOn: '2026-06-21' }).expect(403);
  });

  it("school B cannot see or pay school A's fees", async () => {
    const list = await http().get('/api/v1/invoices').set(A.auth);
    const invId = list.body.data[0].id;
    const pays = await http().get('/api/v1/payments').set(A.auth);
    const payId = pays.body.data[0].id;
    expect((await http().get('/api/v1/invoices').set(B.auth)).body.total).toBe(0);
    await http().get(`/api/v1/invoices/${invId}`).set(B.auth).expect(404);
    await http().get(`/api/v1/payments/${payId}`).set(B.auth).expect(404);
    await http().post(`/api/v1/payments/${payId}/reverse`).set(B.auth).send({ reason: 'x' }).expect(404);
    await http().post(`/api/v1/invoices/${invId}/void`).set(B.auth).send({ reason: 'x' }).expect(404);
    await http().get(`/api/v1/students/${students.Omar}/fees`).set(B.auth).expect(404);
    await http().post('/api/v1/payments').set(B.auth).send({ studentId: students.Omar, amount: RS(1), method: 'cash', paidOn: '2026-06-21' }).expect(404);
  });

  it('dashboard and the 360° profile show real fee numbers', async () => {
    const d = await http().get('/api/v1/dashboard').set(A.auth).expect(200);
    expect(d.body.fees.outstanding).toBeGreaterThan(0);
    expect(d.body.fees.overdueStudents).toBeGreaterThan(0);
    expect(d.body.fees.trend).toHaveLength(6);
    const p = await http().get(`/api/v1/students/${students.Omar}`).set(A.auth).expect(200);
    expect(p.body.summary.fees).toMatchObject({ enabled: true, status: 'overdue' });
  });

  it('new permissions are rolled out once to schools created before them', async () => {
    const db = app.get(DbService);
    // Simulate an older school: remove fees.read from its accountant role and forget the rollout.
    await db.tenant(A.schoolId, (tx) =>
      tx.query(`DELETE FROM role_permissions WHERE permission_code = 'fees.read' AND role_id = (SELECT id FROM roles WHERE key = 'accountant')`),
    );
    const { Client } = require('pg');
    const su = new Client({ connectionString: process.env.DATABASE_OWNER_URL });
    await su.connect();
    await su.query(`DELETE FROM permission_rollouts WHERE code = 'fees.read'`);
    await su.end();
    await migrate(process.env.DATABASE_OWNER_URL!, 'school_app', () => undefined);
    const has = await db.tenant(A.schoolId, (tx) =>
      tx.one(`SELECT 1 AS ok FROM role_permissions rp JOIN roles r ON r.id = rp.role_id WHERE r.key = 'accountant' AND rp.permission_code = 'fees.read'`),
    );
    expect(has?.ok).toBe(1);
  });
});
