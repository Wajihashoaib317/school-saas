import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { bootApp, createSchool, loginToken } from './helpers';

let app: INestApplication;
const http = () => request(app.getHttpServer());
const pk = (d: Date) => d.toLocaleDateString('en-CA', { timeZone: 'Asia/Karachi' });
const today = pk(new Date());
const shift = (days: number) => pk(new Date(Date.now() + days * 86_400_000));

let A: Record<string, string>;
let B: Record<string, string>;
let teacher: Record<string, string>;
let principal: Record<string, string>;
let secA: string;
let secB: string;
const st: Record<string, string> = {};

async function addUser(roleKey: string, email: string) {
  const roles = await http().get('/api/v1/roles').set(A);
  const r = await http().post('/api/v1/users').set(A).send({ name: roleKey, email, password: 'RolePassword1', roleIds: [roles.body.find((x: any) => x.key === roleKey).id] }).expect(201);
  const t = await loginToken(app, 'att-alpha', email, 'RolePassword1');
  return { id: r.body.id as string, auth: { Authorization: `Bearer ${t.accessToken}` } };
}

beforeAll(async () => {
  app = await bootApp();
  const sa = await createSchool(app, 'att-alpha');
  A = { Authorization: `Bearer ${(await loginToken(app, 'att-alpha', sa.ownerEmail)).accessToken}` };
  const sb = await createSchool(app, 'att-beta');
  B = { Authorization: `Bearer ${(await loginToken(app, 'att-beta', sb.ownerEmail)).accessToken}` };
  const y = new Date().getFullYear();
  await http().post('/api/v1/academic-years').set(A).send({ name: 'Year', startDate: `${y - 1}-01-01`, endDate: `${y + 1}-12-31`, isCurrent: true }).expect(201);
  const cls = (await http().post('/api/v1/classes').set(A).send({ name: 'Class 3', sortOrder: 3 }).expect(201)).body.id;
  secA = (await http().post('/api/v1/sections').set(A).send({ classId: cls, name: 'A' }).expect(201)).body.id;
  secB = (await http().post('/api/v1/sections').set(A).send({ classId: cls, name: 'B' }).expect(201)).body.id;
  for (const [name, sec, phone] of [['Ayesha', secA, '03001111111'], ['Bilal', secA, '03002222222'], ['Hamza', secA, '03003333333'], ['Noor', secB, '03004444444']]) {
    const r = await http().post('/api/v1/students').set(A).send({
      admissionNo: `AT-${name}`, firstName: name, gender: name === 'Ayesha' || name === 'Noor' ? 'female' : 'male', dateOfBirth: '2018-01-01',
      admissionDate: `${y - 1}-01-02`, sectionId: sec, guardians: [{ name: `${name} Father`, relationship: 'father', phone }],
    }).expect(201);
    st[name] = r.body.id;
  }
  const t = await addUser('teacher', 'teach@att-alpha.test');
  teacher = t.auth;
  await http().post('/api/v1/teacher-assignments').set(A).send({ userId: t.id, sectionId: secA }).expect(201);
  principal = (await addUser('principal', 'pri@att-alpha.test')).auth;
});
afterAll(async () => app.close());

const mark = (auth: Record<string, string>, sec: string, date: string, entries: [string, string][]) =>
  http().put(`/api/v1/attendance/sections/${sec}`).set(auth).send({ date, entries: entries.map(([s, status]) => ({ studentId: st[s], status })) });

describe('Student attendance', () => {
  it('a teacher sees only assigned classes', async () => {
    const o = await http().get('/api/v1/attendance').set(teacher).expect(200);
    expect(o.body.sections.map((s: any) => s.id)).toEqual([secA]);
    expect(o.body.sections[0]).toMatchObject({ students: 3, marked: false });
    await http().get(`/api/v1/attendance/sections/${secB}`).set(teacher).expect(403);
    const all = await http().get('/api/v1/attendance').set(principal).expect(200);
    expect(all.body.sections).toHaveLength(2);
  });

  it('the teacher marks today for their class', async () => {
    const r = await mark(teacher, secA, today, [['Ayesha', 'present'], ['Bilal', 'absent'], ['Hamza', 'late']]).expect(200);
    expect(r.body).toMatchObject({ present: 1, absent: 1, late: 1 });
    const s = await http().get(`/api/v1/attendance/sections/${secA}?date=${today}`).set(teacher).expect(200);
    expect(s.body.students.find((x: any) => x.id === st.Bilal)).toMatchObject({ status: 'absent', guardianPhone: '03002222222' });
    expect(s.body.session.markedBy).toBe('teacher');
    expect(s.body.canEdit).toBe(true);
    const o = await http().get('/api/v1/attendance').set(principal).expect(200);
    expect(o.body).toMatchObject({ markedSections: 1, totalSections: 2 });
    expect(o.body.totals).toMatchObject({ present: 1, absent: 1, late: 1, percent: 66.7 });
  });

  it('enforces the rules', async () => {
    await mark(teacher, secB, today, [['Noor', 'present']]).expect(403); // not assigned
    await mark(teacher, secA, shift(1), [['Ayesha', 'present']]).expect(400); // future
    await mark(teacher, secA, shift(-5), [['Ayesha', 'present']]).expect(403); // too old for a teacher
    await mark(principal, secA, shift(-5), [['Ayesha', 'present'], ['Bilal', 'present'], ['Hamza', 'present']]).expect(200);
    await mark(principal, secA, today, [['Noor', 'present']]).expect(400); // Noor is in section B
    await http().put(`/api/v1/attendance/sections/${secA}`).set(teacher).send({ date: today, entries: [{ studentId: st.Ayesha, status: 'sleeping' }] }).expect(422);
  });

  it('holidays block marking', async () => {
    await http().post('/api/v1/holidays').set(teacher).send({ date: shift(-1), name: 'Iqbal Day' }).expect(403);
    await http().post('/api/v1/holidays').set(principal).send({ date: shift(-1), name: 'Iqbal Day' }).expect(201);
    const r = await mark(teacher, secA, shift(-1), [['Ayesha', 'present']]).expect(400);
    expect(r.body.detail).toContain('Iqbal Day');
    await http().post('/api/v1/holidays').set(principal).send({ date: today, name: 'X' }).expect(400); // already marked
    await http().delete(`/api/v1/holidays/${shift(-1)}`).set(principal).expect(200);
  });

  it('monthly register and student summary', async () => {
    const month = today.slice(0, 7);
    const r = await http().get(`/api/v1/attendance/sections/${secA}/report?month=${month}`).set(teacher).expect(200);
    const bilal = r.body.students.find((s: any) => s.id === st.Bilal);
    expect(bilal.days[today]).toBe('absent');
    const s = await http().get(`/api/v1/students/${st.Hamza}/attendance`).set(principal).expect(200);
    expect(s.body.late).toBeGreaterThanOrEqual(1);
    const p = await http().get(`/api/v1/students/${st.Bilal}`).set(A).expect(200);
    expect(p.body.summary.attendance).toMatchObject({ enabled: true, absent: 1 });
    await http().get(`/api/v1/students/${st.Noor}/attendance`).set(teacher).expect(403);
  });

  it('dashboard shows today', async () => {
    const d = await http().get('/api/v1/dashboard').set(A).expect(200);
    expect(d.body.attendance).toMatchObject({ absent: 1, markedSections: 1, totalSections: 2 });
    expect(d.body.alerts.some((a: any) => a.message.includes('Attendance not marked'))).toBe(true);
  });

  it('other schools see nothing', async () => {
    await http().get(`/api/v1/attendance/sections/${secA}`).set(B).expect(404);
    const o = await http().get('/api/v1/attendance').set(B).expect(200);
    expect(o.body.sections).toHaveLength(0);
  });
});

describe('Staff attendance', () => {
  it('principal marks staff; teachers cannot', async () => {
    const s = (await http().post('/api/v1/staff').set(A).send({ fullName: 'Sana', designation: 'Teacher', joiningDate: '2024-01-01', basic: 3000000 }).expect(201)).body.id;
    await http().put('/api/v1/attendance/staff').set(teacher).send({ date: today, entries: [{ staffId: s, status: 'present' }] }).expect(403);
    await http().put('/api/v1/attendance/staff').set(principal).send({ date: today, entries: [{ staffId: s, status: 'half_day' }] }).expect(200);
    const d = await http().get(`/api/v1/attendance/staff?date=${today}`).set(principal).expect(200);
    expect(d.body.staff[0].status).toBe('half_day');
    const r = await http().get(`/api/v1/attendance/staff/report?month=${today.slice(0, 7)}`).set(principal).expect(200);
    expect(r.body.staff[0].halfDay).toBe(1);
  });
});
