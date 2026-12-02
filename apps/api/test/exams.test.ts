import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { gradeFor, DEFAULT_BANDS } from '../src/modules/exams/exams.service';
import { bootApp, createSchool, loginToken } from './helpers';

let app: INestApplication;
const http = () => request(app.getHttpServer());
let A: Record<string, string>;
let B: Record<string, string>;
let teacher: Record<string, string>;
let yearId: string;
let classId: string;
let secA: string;
let secB: string;
let examId: string;
const sub: Record<string, string> = {};
const st: Record<string, string> = {};

beforeAll(async () => {
  app = await bootApp();
  const sa = await createSchool(app, 'exam-alpha');
  A = { Authorization: `Bearer ${(await loginToken(app, 'exam-alpha', sa.ownerEmail)).accessToken}` };
  const sb = await createSchool(app, 'exam-beta');
  B = { Authorization: `Bearer ${(await loginToken(app, 'exam-beta', sb.ownerEmail)).accessToken}` };
  yearId = (await http().post('/api/v1/academic-years').set(A).send({ name: '2026-27', startDate: '2026-04-01', endDate: '2027-03-31', isCurrent: true }).expect(201)).body.id;
  classId = (await http().post('/api/v1/classes').set(A).send({ name: 'Class 6', sortOrder: 6 }).expect(201)).body.id;
  secA = (await http().post('/api/v1/sections').set(A).send({ classId, name: 'A' }).expect(201)).body.id;
  secB = (await http().post('/api/v1/sections').set(A).send({ classId, name: 'B' }).expect(201)).body.id;
  for (const [name, sec] of [['Areeba', secA], ['Danish', secA], ['Fatima', secA], ['Omer', secB]]) {
    st[name] = (await http().post('/api/v1/students').set(A).send({
      admissionNo: `EX-${name}`, firstName: name, gender: 'female', dateOfBirth: '2014-01-01', admissionDate: '2026-04-01', sectionId: sec,
      guardians: [{ name: `${name} Father`, relationship: 'father', phone: '03001234567' }],
    }).expect(201)).body.id;
  }
  const roles = await http().get('/api/v1/roles').set(A);
  const u = await http().post('/api/v1/users').set(A).send({ name: 'Miss Hina', email: 't@exam-alpha.test', password: 'RolePassword1', roleIds: [roles.body.find((r: any) => r.key === 'teacher').id] }).expect(201);
  await http().post('/api/v1/teacher-assignments').set(A).send({ userId: u.body.id, sectionId: secA }).expect(201);
  teacher = { Authorization: `Bearer ${(await loginToken(app, 'exam-alpha', 't@exam-alpha.test', 'RolePassword1')).accessToken}` };
});
afterAll(async () => app.close());

describe('Grading', () => {
  it('uses the default scale', () => {
    expect(gradeFor(91, DEFAULT_BANDS)!.grade).toBe('A+');
    expect(gradeFor(80, DEFAULT_BANDS)!.grade).toBe('A');
    expect(gradeFor(39.9, DEFAULT_BANDS)!.grade).toBe('F');
    expect(gradeFor(null, DEFAULT_BANDS)).toBeNull();
  });

  it('a school can set its own scale (validated)', async () => {
    await http().put('/api/v1/grade-scale').set(A).send({ bands: [{ grade: 'A', minPercent: 50 }, { grade: 'B', minPercent: 40 }] }).expect(422); // no 0% band
    await http().put('/api/v1/grade-scale').set(teacher).send({ bands: [] }).expect(403);
    const r = await http().get('/api/v1/grade-scale').set(A).expect(200);
    expect(r.body.bands[0].grade).toBe('A+');
  });
});

describe('Subjects and exams', () => {
  it('creates subjects and assigns them to a class', async () => {
    for (const [name, i] of [['English', 1], ['Urdu', 2], ['Mathematics', 3]] as const) {
      sub[name] = (await http().post('/api/v1/subjects').set(A).send({ name, sortOrder: i }).expect(201)).body.id;
    }
    await http().post('/api/v1/subjects').set(A).send({ name: 'English' }).expect(409);
    await http().put(`/api/v1/classes/${classId}/subjects`).set(A).send({ subjectIds: Object.values(sub) }).expect(200);
  });

  it('creating an exam copies class subjects with 100 / 33 marks', async () => {
    examId = (await http().post('/api/v1/exams').set(A).send({ name: 'Mid Term', academicYearId: yearId, startDate: '2026-10-01', endDate: '2026-10-10' }).expect(201)).body.id;
    const e = await http().get(`/api/v1/exams/${examId}`).set(A).expect(200);
    const c6 = e.body.classes.find((c: any) => c.id === classId);
    expect(c6.subjects).toHaveLength(3);
    expect(c6.subjects[0]).toMatchObject({ maxMarks: 100, passMarks: 33 });
    // Maths out of 50, pass 17
    await http().put(`/api/v1/exams/${examId}/classes/${classId}`).set(A).send({ subjects: [
      { subjectId: sub.English, maxMarks: 100, passMarks: 33 }, { subjectId: sub.Urdu, maxMarks: 100, passMarks: 33 }, { subjectId: sub.Mathematics, maxMarks: 50, passMarks: 17 },
    ] }).expect(200);
    await http().put(`/api/v1/exams/${examId}/classes/${classId}`).set(A).send({ subjects: [{ subjectId: sub.English, maxMarks: 50, passMarks: 60 }] }).expect(422);
  });

  it('teacher sees only their section', async () => {
    const e = await http().get(`/api/v1/exams/${examId}`).set(teacher).expect(200);
    expect(e.body.sections.map((s: any) => s.id)).toEqual([secA]);
    await http().get(`/api/v1/exams/${examId}/sections/${secB}`).set(teacher).expect(403);
  });
});

describe('Marks and results', () => {
  const enter = (auth: Record<string, string>, subject: string, entries: [string, number | null, boolean?][], sec = secA) =>
    http().put(`/api/v1/exams/${examId}/sections/${sec}/marks`).set(auth).send({ subjectId: sub[subject], entries: entries.map(([s, m, absent]) => ({ studentId: st[s], marks: m, absent: !!absent })) });

  it('teacher enters marks with validation', async () => {
    await enter(teacher, 'Mathematics', [['Areeba', 51]]).expect(400); // max 50
    await enter(teacher, 'English', [['Omer', 50]]).expect(400); // not in section A
    await enter(teacher, 'English', [['Omer', 50]], secB).expect(403);
    await enter(teacher, 'English', [['Areeba', 95], ['Danish', 70], ['Fatima', 30]]).expect(200);
    await enter(teacher, 'Urdu', [['Areeba', 88], ['Danish', 70], ['Fatima', 60]]).expect(200);
    await enter(teacher, 'Mathematics', [['Areeba', 48.5], ['Danish', 40], ['Fatima', null, true]]).expect(200);
  });

  it('computes totals, grades, pass/fail and positions', async () => {
    const r = await http().get(`/api/v1/exams/${examId}/sections/${secA}`).set(teacher).expect(200);
    const by = Object.fromEntries(r.body.students.map((s: any) => [s.fullName.split(' ')[0], s]));
    expect(r.body.maxTotal).toBe(250);
    expect(by.Areeba).toMatchObject({ obtained: 231.5, percent: 92.6, grade: 'A+', result: 'pass', position: 1 });
    expect(by.Danish).toMatchObject({ obtained: 180, percent: 72, grade: 'B', result: 'pass', position: 2 });
    expect(by.Fatima).toMatchObject({ obtained: 90, result: 'fail', failedSubjects: 2, position: 3 }); // English 30 < 33, absent in Maths
    expect(by.Fatima.marks[sub.Mathematics]).toMatchObject({ absent: true, passed: false });
    expect(r.body.summary).toMatchObject({ students: 3, complete: 3, passed: 2, failed: 1 });
    expect(r.body.canEnter).toBe(true);
  });

  it('report card includes attendance, class average and remark', async () => {
    await http().put(`/api/v1/exams/${examId}/sections/${secA}/remarks`).set(teacher).send({ studentId: st.Areeba, remark: 'Excellent work, keep it up!' }).expect(200);
    const rc = await http().get(`/api/v1/exams/${examId}/students/${st.Areeba}/report-card`).set(A).expect(200);
    expect(rc.body.student).toMatchObject({ position: 1, grade: 'A+', remark: 'Excellent work, keep it up!', guardianName: 'Areeba Father' });
    expect(rc.body.classSize).toBe(3);
    expect(rc.body.school.name).toBe('School exam-alpha');
    expect(rc.body).toHaveProperty('attendance');
  });

  it('publishing locks marks; results appear on the profile', async () => {
    await http().post(`/api/v1/exams/${examId}/publish`).set(teacher).expect(403);
    await http().post(`/api/v1/exams/${examId}/publish`).set(A).expect(200);
    await enter(teacher, 'English', [['Areeba', 96]]).expect(400);
    const p = await http().get(`/api/v1/students/${st.Areeba}`).set(A).expect(200);
    expect(p.body.summary.academics.latest).toMatchObject({ name: 'Mid Term', grade: 'A+', position: 1, status: 'published' });
    const res = await http().get(`/api/v1/students/${st.Danish}/results`).set(teacher).expect(200);
    expect(res.body.results[0]).toMatchObject({ percent: 72, grade: 'B' });
    const d = await http().get('/api/v1/dashboard').set(A).expect(200);
    expect(d.body.exam).toMatchObject({ name: 'Mid Term', status: 'published', entered: 9, expected: 12 });
    await http().post(`/api/v1/exams/${examId}/unpublish`).set(A).expect(200);
    await enter(teacher, 'English', [['Areeba', 96]]).expect(200);
  });

  it('other schools cannot see anything', async () => {
    await http().get(`/api/v1/exams/${examId}`).set(B).expect(404);
    await http().get(`/api/v1/exams/${examId}/students/${st.Areeba}/report-card`).set(B).expect(404);
    expect((await http().get('/api/v1/exams').set(B).expect(200)).body.items).toHaveLength(0);
  });
});
