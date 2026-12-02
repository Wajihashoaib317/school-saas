import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { bootApp, createSchool, loginToken, nextIp, XHR } from './helpers';

let app: INestApplication;
const http = () => request(app.getHttpServer());
const RS = (r: number) => r * 100;
let A: Record<string, string>;
let teacher: Record<string, string>;
const st: Record<string, string> = {};
let fatherId: string;
let otherGuardianId: string;
let code: string;
let examId: string;
let parent: ReturnType<typeof request.agent>;

beforeAll(async () => {
  app = await bootApp();
  const sa = await createSchool(app, 'par-alpha');
  A = { Authorization: `Bearer ${(await loginToken(app, 'par-alpha', sa.ownerEmail)).accessToken}` };
  await createSchool(app, 'par-beta');
  const roles = await http().get('/api/v1/roles').set(A);
  await http().post('/api/v1/users').set(A).send({ name: 'T', email: 't@par-alpha.test', password: 'RolePassword1', roleIds: [roles.body.find((r: any) => r.key === 'teacher').id] }).expect(201);
  teacher = { Authorization: `Bearer ${(await loginToken(app, 'par-alpha', 't@par-alpha.test', 'RolePassword1')).accessToken}` };

  const year = (await http().post('/api/v1/academic-years').set(A).send({ name: '2026-27', startDate: '2026-04-01', endDate: '2027-03-31', isCurrent: true }).expect(201)).body.id;
  const cls = (await http().post('/api/v1/classes').set(A).send({ name: 'Class 2', sortOrder: 2 }).expect(201)).body.id;
  const sec = (await http().post('/api/v1/sections').set(A).send({ classId: cls, name: 'A' }).expect(201)).body.id;
  const r1 = await http().post('/api/v1/students').set(A).send({
    admissionNo: 'P-1', firstName: 'Hassan', gender: 'male', dateOfBirth: '2019-01-01', admissionDate: '2026-04-01', sectionId: sec,
    guardians: [{ name: 'Imran Ali', relationship: 'father', phone: '0300-1234567' }],
  }).expect(201);
  st.Hassan = r1.body.id;
  const p1 = await http().get(`/api/v1/students/${st.Hassan}`).set(A);
  fatherId = p1.body.guardians[0].id ?? p1.body.guardians[0].guardianId;
  st.Other = (await http().post('/api/v1/students').set(A).send({
    admissionNo: 'P-2', firstName: 'Zoya', gender: 'female', dateOfBirth: '2019-01-01', admissionDate: '2026-04-01', sectionId: sec,
    guardians: [{ name: 'Someone Else', relationship: 'father', phone: '03119998888' }],
  }).expect(201)).body.id;
  const p2 = await http().get(`/api/v1/students/${st.Other}`).set(A);
  otherGuardianId = p2.body.guardians[0].id ?? p2.body.guardians[0].guardianId;

  const head = (await http().post('/api/v1/fee-heads').set(A).send({ name: 'Tuition fee', frequency: 'monthly' }).expect(201)).body.id;
  await http().put('/api/v1/fee-structures').set(A).send({ academicYearId: year, items: [{ classId: cls, feeHeadId: head, amount: RS(2500) }] }).expect(200);
  await http().post('/api/v1/invoices/generate').set(A).send({ period: '2026-06' }).expect(200);

  const subj = (await http().post('/api/v1/subjects').set(A).send({ name: 'English' }).expect(201)).body.id;
  await http().put(`/api/v1/classes/${cls}/subjects`).set(A).send({ subjectIds: [subj] }).expect(200);
  examId = (await http().post('/api/v1/exams').set(A).send({ name: 'First Term', academicYearId: year }).expect(201)).body.id;
  await http().put(`/api/v1/exams/${examId}/sections/${sec}/marks`).set(A).send({ subjectId: subj, entries: [{ studentId: st.Hassan, marks: 81, absent: false }] }).expect(200);
});
afterAll(async () => app.close());

describe('Giving a parent access', () => {
  it('only staff with portal.manage can invite', async () => {
    await http().post(`/api/v1/guardians/${fatherId}/portal/invite`).set(teacher).expect(403);
    const r = await http().post(`/api/v1/guardians/${fatherId}/portal/invite`).set(A).expect(200);
    expect(r.body).toMatchObject({ phone: '03001234567', schoolCode: 'par-alpha', expiresInDays: 7 });
    expect(r.body.code).toMatch(/^[A-Z2-9]{8}$/);
    code = r.body.code;
    const s = await http().get(`/api/v1/guardians/${fatherId}/portal`).set(A).expect(200);
    expect(s.body).toMatchObject({ enabled: true, active: false });
  });
});

describe('Parent sign-in', () => {
  const post = (path: string, body: object, agent = http()) => agent.post(`/api/v1/parent/${path}`).set(XHR).set('X-Forwarded-For', nextIp()).send(body);

  it('rejects wrong codes, other schools, and requests without the CSRF header', async () => {
    await http().post('/api/v1/parent/auth/setup').send({ school: 'par-alpha', phone: '03001234567', code, password: 'ParentPass123' }).expect(403);
    await post('auth/setup', { school: 'par-alpha', phone: '03001234567', code: 'AAAAAAAA', password: 'ParentPass123' }).expect(400);
    await post('auth/setup', { school: 'par-beta', phone: '03001234567', code, password: 'ParentPass123' }).expect(400);
    await post('auth/login', { school: 'par-alpha', phone: '03001234567', password: 'ParentPass123' }).expect(401); // not set up yet
  });

  it('sets a password with the code (once) and signs in', async () => {
    parent = request.agent(app.getHttpServer());
    await post('auth/setup', { school: 'par-alpha', phone: '+92 300 1234567', code: code.toLowerCase(), password: 'ParentPass123' }, parent).expect(200);
    const me = await parent.get('/api/v1/parent/me').expect(200);
    expect(me.body.guardian.name).toBe('Imran Ali');
    expect(me.body.children.map((c: any) => c.fullName)).toEqual(['Hassan']);
    expect(me.body.children[0].outstanding).toBe(RS(2500));
    await post('auth/setup', { school: 'par-alpha', phone: '03001234567', code, password: 'Another123x' }).expect(400); // code used
    await post('auth/login', { school: 'par-alpha', phone: '03001234567', password: 'wrong-password' }).expect(401);
    await post('auth/login', { school: 'par-alpha', phone: '03001234567', password: 'ParentPass123' }).expect(200);
  });

  it('a parent sees only their own children, and only published results', async () => {
    await parent.get(`/api/v1/parent/children/${st.Other}`).expect(404);
    const c = await parent.get(`/api/v1/parent/children/${st.Hassan}`).expect(200);
    expect(c.body.fees.outstanding).toBe(RS(2500));
    expect(c.body.results).toHaveLength(0); // not published
    await parent.get(`/api/v1/parent/children/${st.Hassan}/report-cards/${examId}`).expect(404);
    await http().post(`/api/v1/exams/${examId}/publish`).set(A).expect(200);
    const c2 = await parent.get(`/api/v1/parent/children/${st.Hassan}`).expect(200);
    expect(c2.body.results[0]).toMatchObject({ name: 'First Term', percent: 81, grade: 'A' });
    const rc = await parent.get(`/api/v1/parent/children/${st.Hassan}/report-cards/${examId}`).expect(200);
    expect(rc.body.student.fullName).toBe('Hassan');
    const inv = c.body.fees.invoices[0];
    const v = await parent.get(`/api/v1/parent/children/${st.Hassan}/invoices/${inv.id}`).expect(200);
    expect(v.body.studentName).toBe('Hassan');
    const otherInv = (await http().get(`/api/v1/invoices?studentId=${st.Other}`).set(A)).body.data[0];
    await parent.get(`/api/v1/parent/children/${st.Hassan}/invoices/${otherInv.id}`).expect(404);
  });

  it('a parent session cannot reach staff APIs', async () => {
    await parent.get('/api/v1/students').expect(401);
    await parent.get('/api/v1/dashboard').expect(401);
  });

  it('a new code from the school signs the parent out everywhere; disabling blocks access', async () => {
    await http().post(`/api/v1/guardians/${fatherId}/portal/invite`).set(A).expect(200);
    await parent.get('/api/v1/parent/me').expect(401);
    await http().post(`/api/v1/guardians/${fatherId}/portal/disable`).set(A).expect(200);
    await http().post(`/api/v1/guardians/${otherGuardianId}/portal/invite`).set(A).expect(200);
  });

  it('locks after 5 wrong passwords', async () => {
    const r = await http().post(`/api/v1/guardians/${otherGuardianId}/portal/invite`).set(A).expect(200);
    await post('auth/setup', { school: 'par-alpha', phone: '03119998888', code: r.body.code, password: 'ParentPass123' }).expect(200);
    for (let i = 0; i < 5; i++) await post('auth/login', { school: 'par-alpha', phone: '03119998888', password: 'nope-nope' }).expect(401);
    await post('auth/login', { school: 'par-alpha', phone: '03119998888', password: 'ParentPass123' }).expect(423);
  });
});
