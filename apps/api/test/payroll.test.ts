import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DbService } from '../src/db/db.service';
import { bootApp, createSchool, loginToken } from './helpers';

let app: INestApplication;
const http = () => request(app.getHttpServer());
const RS = (r: number) => r * 100;

type Ctx = { auth: Record<string, string>; schoolId: string; slug: string };
let A: Ctx;
let B: Ctx;
let accountant: Record<string, string>;
let principal: Record<string, string>;
let teacher: Record<string, string>;
const staff: Record<string, string> = {};

async function school(slug: string): Promise<Ctx> {
  const s = await createSchool(app, slug);
  const t = await loginToken(app, slug, s.ownerEmail);
  return { auth: { Authorization: `Bearer ${t.accessToken}` }, schoolId: s.id, slug };
}

async function userWithRole(ctx: Ctx, roleKey: string, email: string) {
  const roles = await http().get('/api/v1/roles').set(ctx.auth);
  const role = roles.body.find((r: any) => r.key === roleKey);
  await http().post('/api/v1/users').set(ctx.auth).send({ name: roleKey, email, password: 'RolePassword1', roleIds: [role.id] }).expect(201);
  const t = await loginToken(app, ctx.slug, email, 'RolePassword1');
  return { Authorization: `Bearer ${t.accessToken}` };
}

const addStaff = (ctx: Ctx, body: Record<string, unknown>) =>
  http().post('/api/v1/staff').set(ctx.auth).send({ designation: 'Teacher', joiningDate: '2025-01-01', ...body });

beforeAll(async () => {
  app = await bootApp();
  A = await school('pay-alpha');
  B = await school('pay-beta');
  accountant = await userWithRole(A, 'accountant', 'acc@pay-alpha.test');
  principal = await userWithRole(A, 'principal', 'pri@pay-alpha.test');
  teacher = await userWithRole(A, 'teacher', 'tea@pay-alpha.test');
});
afterAll(async () => app.close());

describe('Staff', () => {
  it('creates staff with an employee code, encrypted CNIC and bank account', async () => {
    const r = await addStaff(A, { fullName: 'Sana Iqbal', cnic: '35202-1234567-1', bankName: 'HBL', bankAccount: 'PK36 HABB 0000 1234 5678 9012', basic: RS(50000) }).expect(201);
    expect(r.body.employeeCode).toBe('EMP-0001');
    staff.sana = r.body.id;
    const raw = await app.get(DbService).tenant(A.schoolId, (tx) => tx.one(`SELECT cnic_enc, bank_account_enc, cnic_last4, bank_last4 FROM staff WHERE id = $1`, [staff.sana]));
    expect(raw!.cnic_enc).not.toContain('3520212345671');
    expect(raw!.bank_last4).toBe('9012');
    const p = await http().get(`/api/v1/staff/${staff.sana}`).set(A.auth).expect(200);
    expect(p.body.staff.cnic).toBe('3520212345671');
    expect(p.body.salary.basic).toBe(RS(50000));

    staff.kamran = (await addStaff(A, { fullName: 'Kamran Ali', designation: 'Clerk', basic: RS(30000) }).expect(201)).body.id;
    // Joined mid-month: November 2026 has 30 days, joined on the 16th → 15 days payable.
    staff.hina = (await addStaff(A, { fullName: 'Hina Shah', joiningDate: '2026-11-16', basic: RS(30000) }).expect(201)).body.id;
  });

  it('validates input', async () => {
    const r = await addStaff(A, { fullName: '', cnic: '123', basic: -1 }).expect(422);
    expect(JSON.stringify(r.body)).toContain('CNIC');
  });

  it('hides salary and full CNIC from roles without payroll access', async () => {
    const list = await http().get('/api/v1/staff').set(teacher).expect(403);
    expect(list.status).toBe(403); // teachers have no staff permission at all
    const acc = await http().get(`/api/v1/staff/${staff.sana}`).set(accountant).expect(200);
    expect(acc.body.staff.cnic).toBeNull();
    expect(acc.body.staff.cnicLast4).toBe('5671');
    expect(acc.body.salary.basic).toBe(RS(50000)); // accountant prepares payroll so sees salary
    await http().post('/api/v1/staff').set(accountant).send({ fullName: 'X', designation: 'Y', joiningDate: '2026-01-01', basic: 100 }).expect(403);
  });

  it('keeps schools isolated', async () => {
    await http().get(`/api/v1/staff/${staff.sana}`).set(B.auth).expect(404);
    const list = await http().get('/api/v1/staff').set(B.auth).expect(200);
    expect(list.body.items).toHaveLength(0);
  });

  it('saves allowances, deductions and an advance', async () => {
    await http()
      .put(`/api/v1/staff/${staff.sana}/components`)
      .set(A.auth)
      .send({ components: [{ kind: 'allowance', name: 'House rent', amount: RS(10000) }, { kind: 'deduction', name: 'EOBI', amount: RS(370) }] })
      .expect(200);
    await http().post(`/api/v1/staff/${staff.sana}/advances`).set(A.auth).send({ amount: RS(12000), monthlyRecovery: RS(5000), issuedOn: '2026-10-05', reason: 'Medical' }).expect(201);
    await http().post(`/api/v1/staff/${staff.sana}/advances`).set(A.auth).send({ amount: RS(1000), monthlyRecovery: RS(5000), issuedOn: '2026-10-05', reason: 'x' }).expect(422);
  });

  it('imports staff from CSV with a dry run first', async () => {
    const csv = 'full_name,designation,department,phone,joining_date,basic_salary\nAsma Noor,Teacher,Science,03001234567,2026-03-01,"40,000"\nBad Row,,,,2026-03-01,abc\n';
    const dry = await http().post('/api/v1/staff/import').set(A.auth).attach('file', Buffer.from(csv), 'staff.csv').expect(200);
    expect(dry.body.valid).toBe(1);
    expect(dry.body.errors).toHaveLength(1);
    const ok = await http()
      .post('/api/v1/staff/import?dryRun=false')
      .set(A.auth)
      .attach('file', Buffer.from(csv.split('\n').slice(0, 2).join('\n')), 'staff.csv')
      .expect(200);
    expect(ok.body.imported).toBe(1);
  });
});

describe('Payroll', () => {
  let runId: string;
  const slipOf = async (who: string) => {
    const r = await http().get(`/api/v1/payroll-runs/${runId}`).set(accountant).expect(200);
    return { run: r.body, slip: r.body.payslips.find((p: any) => p.staffId === staff[who]) };
  };

  it('prepares a payroll with pro-rated pay, allowances, deductions and advance recovery', async () => {
    runId = (await http().post('/api/v1/payroll-runs').set(accountant).send({ period: '2026-11' }).expect(201)).body.id;
    const { slip, run } = await slipOf('sana');
    expect(slip.basic).toBe(RS(50000));
    expect(slip.allowances).toBe(RS(10000));
    expect(slip.deductions).toBe(RS(370));
    expect(slip.advanceRecovery).toBe(RS(5000));
    expect(slip.net).toBe(RS(50000 + 10000 - 370 - 5000));
    const hina = run.payslips.find((p: any) => p.staffId === staff.hina);
    expect(hina.daysPayable).toBe(15);
    expect(hina.basic).toBe(RS(15000));
    expect(run.payslips).toHaveLength(4);
    await http().post('/api/v1/payroll-runs').set(accountant).send({ period: '2026-11' }).expect(409);
  });

  it('lets the preparer adjust a payslip (bonus, unpaid days)', async () => {
    const { slip } = await slipOf('kamran');
    await http().put(`/api/v1/payroll-runs/${runId}/payslips/${slip.id}`).set(accountant).send({ bonus: RS(2000), daysPayable: 27, note: 'Late' }).expect(200);
    const after = (await slipOf('kamran')).slip;
    expect(after.basic).toBe(RS(27000));
    expect(after.net).toBe(RS(29000));
    // Refresh keeps the manual changes.
    await http().post(`/api/v1/payroll-runs/${runId}/refresh`).set(accountant).expect(200);
    expect((await slipOf('kamran')).slip.net).toBe(RS(29000));
    await http().put(`/api/v1/payroll-runs/${runId}/payslips/${slip.id}`).set(accountant).send({ extraDeduction: RS(999999) }).expect(400);
  });

  it('requires a different person to approve, and an approval before payment', async () => {
    await http().post(`/api/v1/payroll-runs/${runId}/approve`).set(accountant).expect(403); // no permission
    await http().post(`/api/v1/payroll-runs/${runId}/paid`).set(principal).send({ paidOn: '2026-12-01', method: 'bank' }).expect(400);
    // A principal who prepared it cannot approve their own payroll.
    const own = (await http().post('/api/v1/payroll-runs').set(principal).send({ period: '2026-10' }).expect(201)).body.id;
    const r = await http().post(`/api/v1/payroll-runs/${own}/approve`).set(principal).expect(403);
    expect(r.body.detail).toContain('someone else');
    await http().post(`/api/v1/payroll-runs/${own}/cancel`).set(principal).send({ reason: 'Test' }).expect(200);

    await http().post(`/api/v1/payroll-runs/${runId}/approve`).set(principal).expect(200);
    const adv = (await http().get(`/api/v1/staff/${staff.sana}`).set(A.auth).expect(200)).body.salary.advances[0];
    expect(adv.remaining).toBe(RS(7000));
    // Approved payroll is locked.
    const { slip } = await slipOf('kamran');
    await http().put(`/api/v1/payroll-runs/${runId}/payslips/${slip.id}`).set(accountant).send({ bonus: 1 }).expect(400);
    await http().post(`/api/v1/payroll-runs/${runId}/paid`).set(principal).send({ paidOn: '2026-12-01', method: 'bank' }).expect(200);
    await http().post(`/api/v1/payroll-runs/${runId}/cancel`).set(principal).send({ reason: 'x' }).expect(400);
  });

  it('cancelling an approved payroll gives the advance back', async () => {
    const dec = (await http().post('/api/v1/payroll-runs').set(accountant).send({ period: '2026-12' }).expect(201)).body.id;
    await http().post(`/api/v1/payroll-runs/${dec}/approve`).set(A.auth).expect(200); // owner may approve
    let adv = (await http().get(`/api/v1/staff/${staff.sana}`).set(A.auth)).body.salary.advances[0];
    expect(adv.remaining).toBe(RS(2000));
    await http().post(`/api/v1/payroll-runs/${dec}/cancel`).set(principal).send({ reason: 'Wrong month' }).expect(200);
    adv = (await http().get(`/api/v1/staff/${staff.sana}`).set(A.auth)).body.salary.advances[0];
    expect(adv.remaining).toBe(RS(7000));
    expect(adv.status).toBe('open');
  });

  it('salary revisions cannot go back into approved months', async () => {
    await http().post(`/api/v1/staff/${staff.sana}/salary`).set(A.auth).send({ basic: RS(55000), effectiveFrom: '2026-11-01', reason: 'Raise' }).expect(400);
    await http().post(`/api/v1/staff/${staff.sana}/salary`).set(A.auth).send({ basic: RS(55000), effectiveFrom: '2026-12-01', reason: 'Raise' }).expect(200);
  });

  it('serves the payslip and dashboard numbers; other schools cannot see them', async () => {
    const { slip } = await slipOf('sana');
    const p = await http().get(`/api/v1/payslips/${slip.id}`).set(accountant).expect(200);
    expect(p.body.payslip.net).toBe(RS(54630));
    expect(p.body.payslip.lines.some((l: any) => l.name === 'Advance recovery')).toBe(true);
    await http().get(`/api/v1/payslips/${slip.id}`).set(B.auth).expect(404);
    await http().get(`/api/v1/payroll-runs/${runId}`).set(B.auth).expect(404);
    await http().get(`/api/v1/payslips/${slip.id}`).set(teacher).expect(403);
    const d = await http().get('/api/v1/dashboard').set(A.auth).expect(200);
    expect(d.body.payroll.activeStaff).toBe(4);
    expect(d.body.payroll.lastPaid.period).toBe('2026-11');
  });

  it('marks staff as left (needs a leaving date)', async () => {
    await http().put(`/api/v1/staff/${staff.hina}`).set(A.auth).send({ status: 'left' }).expect(400);
    await http().put(`/api/v1/staff/${staff.hina}`).set(A.auth).send({ status: 'left', leavingDate: '2026-12-15' }).expect(200);
    const list = await http().get('/api/v1/staff').set(A.auth).expect(200);
    expect(list.body.items.find((s: any) => s.id === staff.hina)).toBeUndefined();
    expect(list.body.counts.left).toBe(1);
  });
});
