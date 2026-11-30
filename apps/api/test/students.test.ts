import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import sharp from 'sharp';
import { DbService } from '../src/db/db.service';
import { bootApp, createSchool, loginToken } from './helpers';

let app: INestApplication;
let A: { auth: Record<string, string>; schoolId: string };
let B: { auth: Record<string, string>; schoolId: string };
let sec8A: string;
let sec8B: string;
let sec9A: string;
let year2026: string;
const http = () => request(app.getHttpServer());

const guardian = (over: Record<string, unknown> = {}) => ({
  name: 'Imran Khan',
  relationship: 'father',
  phone: '0300-1234567',
  cnic: '35202-1234567-1',
  ...over,
});
const student = (over: Record<string, unknown> = {}) => ({
  admissionNo: `ADM-${Math.random().toString(36).slice(2, 8)}`,
  firstName: 'Ahmed',
  lastName: 'Khan',
  gender: 'male',
  dateOfBirth: '2013-04-10',
  admissionDate: '2026-04-01',
  sectionId: sec8A,
  guardians: [guardian()],
  ...over,
});

async function setupSchool(slug: string) {
  const s = await createSchool(app, slug);
  const t = await loginToken(app, slug, s.ownerEmail);
  return { auth: { Authorization: `Bearer ${t.accessToken}` }, schoolId: s.id };
}

beforeAll(async () => {
  app = await bootApp();
  A = await setupSchool('stu-alpha');
  B = await setupSchool('stu-beta');
  const y = await http().post('/api/v1/academic-years').set(A.auth).send({ name: '2026-27', startDate: '2026-04-01', endDate: '2027-03-31' }).expect(201);
  year2026 = y.body.id;
  expect(y.body.isCurrent).toBe(true); // first year becomes current automatically
  const c8 = await http().post('/api/v1/classes').set(A.auth).send({ name: 'Class 8', sortOrder: 8 }).expect(201);
  const c9 = await http().post('/api/v1/classes').set(A.auth).send({ name: 'Class 9', sortOrder: 9 }).expect(201);
  sec8A = (await http().post('/api/v1/sections').set(A.auth).send({ classId: c8.body.id, name: 'A', capacity: 40 }).expect(201)).body.id;
  sec8B = (await http().post('/api/v1/sections').set(A.auth).send({ classId: c8.body.id, name: 'B', capacity: 1 }).expect(201)).body.id;
  sec9A = (await http().post('/api/v1/sections').set(A.auth).send({ classId: c9.body.id, name: 'A' }).expect(201)).body.id;
});
afterAll(async () => app.close());

describe('School setup', () => {
  it('rejects duplicate sections and invalid academic years', async () => {
    const classes = await http().get('/api/v1/classes').set(A.auth).expect(200);
    const c8 = classes.body.find((c: any) => c.name === 'Class 8');
    expect(c8.sections.map((s: any) => s.name)).toEqual(['A', 'B']);
    await http().post('/api/v1/sections').set(A.auth).send({ classId: c8.id, name: 'A' }).expect(409);
    const bad = await http().post('/api/v1/academic-years').set(A.auth).send({ name: 'x', startDate: '2026-04-01', endDate: '2026-01-01' });
    expect(bad.status).toBe(422);
  });
});

describe('Students: admission', () => {
  let ahmedId: string;

  it('creates a student with a generated Student ID, enrollment and guardian', async () => {
    const r = await http().post('/api/v1/students').set(A.auth).send(student({ admissionNo: 'ADM-001', rollNo: '12' }));
    expect(r.status).toBe(201);
    expect(r.body.studentCode).toBe('STU-000001');
    ahmedId = r.body.id;
    const r2 = await http().post('/api/v1/students').set(A.auth).send(student({ admissionNo: 'ADM-002', firstName: 'Sara', gender: 'female' }));
    expect(r2.body.studentCode).toBe('STU-000002');
  });

  it('validates input with field-level errors', async () => {
    const r = await http().post('/api/v1/students').set(A.auth).send(student({ firstName: '', dateOfBirth: '2030-01-01', guardians: [] }));
    expect(r.status).toBe(422);
    const paths = r.body.errors.map((e: any) => e.path);
    expect(paths).toEqual(expect.arrayContaining(['firstName', 'guardians']));
    const phone = await http().post('/api/v1/students').set(A.auth).send(student({ guardians: [guardian({ phone: 'abc' })] }));
    expect(phone.status).toBe(422);
  });

  it('rejects duplicate admission numbers and duplicate roll numbers in a section', async () => {
    const dup = await http().post('/api/v1/students').set(A.auth).send(student({ admissionNo: 'ADM-001' }));
    expect(dup.status).toBe(409);
    expect(dup.body.detail).toMatch(/admission number/);
    const roll = await http().post('/api/v1/students').set(A.auth).send(student({ rollNo: '12' }));
    expect(roll.status).toBe(409);
  });

  it('enforces section capacity', async () => {
    await http().post('/api/v1/students').set(A.auth).send(student({ sectionId: sec8B, guardians: [guardian({ name: 'Other Parent', phone: '03111111111' })] })).expect(201);
    const full = await http().post('/api/v1/students').set(A.auth).send(student({ sectionId: sec8B }));
    expect(full.status).toBe(409);
    expect(full.body.detail).toMatch(/full/);
  });

  it('links siblings through a shared guardian (same name + phone)', async () => {
    const r = await http().post('/api/v1/students').set(A.auth).send(student({ admissionNo: 'ADM-SIB', firstName: 'Bilal', guardians: [guardian()] }));
    const p = await http().get(`/api/v1/students/${r.body.id}`).set(A.auth).expect(200);
    expect(p.body.siblings.map((s: any) => s.fullName)).toEqual(expect.arrayContaining(['Ahmed Khan', 'Sara Khan']));
    expect(p.body.guardians[0].childrenCount).toBeGreaterThanOrEqual(3);
  });

  it('stores CNIC and medical notes encrypted, shows CNIC masked', async () => {
    const r = await http().post('/api/v1/students').set(A.auth).send(student({ medicalNotes: 'Asthma - inhaler in bag', guardians: [guardian({ name: 'Enc Parent', phone: '03222222222', cnic: '35202-7654321-9' })] }));
    const raw = await app.get(DbService).tenant(A.schoolId, (tx) =>
      tx.one(`SELECT s.medical_notes_enc, g.cnic_enc FROM students s JOIN student_guardians sg ON sg.student_id = s.id JOIN guardians g ON g.id = sg.guardian_id WHERE s.id = $1`, [r.body.id]),
    );
    expect(raw!.medical_notes_enc).toMatch(/^v1\./);
    expect(raw!.medical_notes_enc).not.toContain('Asthma');
    expect(raw!.cnic_enc).not.toContain('7654321');
    const p = await http().get(`/api/v1/students/${r.body.id}`).set(A.auth);
    expect(p.body.student.medicalNotes).toBe('Asthma - inhaler in bag');
    expect(p.body.guardians[0].cnicMasked).toBe('*****-****321-9');
    expect(JSON.stringify(p.body)).not.toContain('35202');
  });

  it('returns the full 360° profile', async () => {
    const p = await http().get(`/api/v1/students/${ahmedId}`).set(A.auth).expect(200);
    expect(p.body.student).toMatchObject({ studentCode: 'STU-000001', fullName: 'Ahmed Khan', status: 'active' });
    expect(p.body.currentEnrollment).toMatchObject({ className: 'Class 8', sectionName: 'A', rollNo: '12', academicYear: '2026-27' });
    expect(p.body.statusHistory[0].toStatus).toBe('active');
    expect(p.body.summary.fees).toEqual({ enabled: false, module: 'Fee management' });
    expect(p.body.timeline[0].action).toBe('student.create');
  });

  it('updates profile fields with audit trail', async () => {
    await http().patch(`/api/v1/students/${ahmedId}`).set(A.auth).send({ address: 'House 5, Street 2, Lahore', bloodGroup: 'B+' }).expect(200);
    const p = await http().get(`/api/v1/students/${ahmedId}`).set(A.auth);
    expect(p.body.student.address).toBe('House 5, Street 2, Lahore');
    const bad = await http().patch(`/api/v1/students/${ahmedId}`).set(A.auth).send({ dateOfBirth: '2027-01-01' });
    expect(bad.status).toBe(400);
  });
});

describe('Students: search & list', () => {
  it('searches by name, Student ID, admission number, class-section and parent phone', async () => {
    const byName = await http().get('/api/v1/students?q=ahmed').set(A.auth).expect(200);
    expect(byName.body.data[0].fullName).toBe('Ahmed Khan');
    const byCode = await http().get('/api/v1/students?q=STU-000002').set(A.auth);
    expect(byCode.body.data.map((s: any) => s.fullName)).toEqual(['Sara Khan']);
    const byAdm = await http().get('/api/v1/students?q=ADM-SIB').set(A.auth);
    expect(byAdm.body.total).toBe(1);
    const byClass = await http().get('/api/v1/students?q=8-B').set(A.auth);
    expect(byClass.body.data.every((s: any) => s.className === 'Class 8' && s.sectionName === 'B')).toBe(true);
    expect(byClass.body.total).toBe(1);
    const byPhone = await http().get('/api/v1/students?q=03001234567').set(A.auth);
    expect(byPhone.body.total).toBeGreaterThanOrEqual(3);
  });

  it('paginates and filters', async () => {
    const p1 = await http().get('/api/v1/students?pageSize=2&page=1&sort=code').set(A.auth);
    expect(p1.body.data).toHaveLength(2);
    expect(p1.body.totalPages).toBeGreaterThan(1);
    const f = await http().get('/api/v1/students?gender=female').set(A.auth);
    expect(f.body.data.every((s: any) => s.gender === 'female')).toBe(true);
    await http().get('/api/v1/students?pageSize=1000').set(A.auth).expect(422);
  });

  it('treats LIKE wildcards in search as plain text', async () => {
    const r = await http().get('/api/v1/students?q=%25').set(A.auth).expect(200);
    expect(r.body.total).toBe(0);
  });
});

describe('Students: lifecycle', () => {
  it('transfers section, then promotes to a new year keeping history', async () => {
    const s = await http().post('/api/v1/students').set(A.auth).send(student({ firstName: 'Zain', guardians: [guardian({ name: 'Z Parent', phone: '03333333333' })] }));
    const id = s.body.id;
    // Section B is full (capacity 1), so transfer must fail; to 9-A works.
    await http().post(`/api/v1/students/${id}/transfer`).set(A.auth).send({ toSectionId: sec8B }).expect(409);
    await http().post(`/api/v1/students/${id}/transfer`).set(A.auth).send({ toSectionId: sec9A }).expect(200);
    const y2 = await http().post('/api/v1/academic-years').set(A.auth).send({ name: '2027-28', startDate: '2027-04-01', endDate: '2028-03-31' }).expect(201);
    expect(y2.body.isCurrent).toBe(false);
    const pr = await http().post('/api/v1/students/promote').set(A.auth).send({ studentIds: [id], toAcademicYearId: y2.body.id, toSectionId: sec8A });
    expect(pr.status).toBe(200);
    expect(pr.body.count).toBe(1);
    const again = await http().post('/api/v1/students/promote').set(A.auth).send({ studentIds: [id], toAcademicYearId: y2.body.id, toSectionId: sec8A });
    expect(again.status).toBe(400);
    const p = await http().get(`/api/v1/students/${id}`).set(A.auth);
    expect(p.body.enrollments.map((e: any) => `${e.academicYear} ${e.className}-${e.sectionName} ${e.status}`)).toEqual([
      '2027-28 Class 8-A active',
      '2026-27 Class 9-A promoted',
      '2026-27 Class 8-A transferred',
    ]);
  });

  it('withdraws a student (closes enrollment) and re-admits with a section', async () => {
    const s = await http().post('/api/v1/students').set(A.auth).send(student({ firstName: 'Hira', gender: 'female', guardians: [guardian({ name: 'H Parent', phone: '03444444444' })] }));
    const id = s.body.id;
    await http().post(`/api/v1/students/${id}/status`).set(A.auth).send({ status: 'withdrawn', reason: 'Family moved city', effectiveDate: '2026-09-01' }).expect(200);
    let p = await http().get(`/api/v1/students/${id}`).set(A.auth);
    expect(p.body.student.status).toBe('withdrawn');
    expect(p.body.currentEnrollment).toBeNull();
    await http().post(`/api/v1/students/${id}/status`).set(A.auth).send({ status: 'active', reason: 'Returned', effectiveDate: '2026-10-01' }).expect(400);
    await http().post(`/api/v1/students/${id}/status`).set(A.auth).send({ status: 'active', reason: 'Returned', effectiveDate: '2026-10-01', sectionId: sec9A }).expect(200);
    p = await http().get(`/api/v1/students/${id}`).set(A.auth);
    expect(p.body.currentEnrollment.className).toBe('Class 9');
    expect(p.body.statusHistory.map((h: any) => h.toStatus)).toEqual(['active', 'withdrawn', 'active']);
  });

  it('manages guardians: add, update (shared across siblings), keep at least one, re-assign primary', async () => {
    const s = await http().post('/api/v1/students').set(A.auth).send(student({ firstName: 'Omar', guardians: [guardian({ name: 'Omar Father', phone: '03555555555' })] }));
    const id = s.body.id;
    await http().post(`/api/v1/students/${id}/guardians`).set(A.auth).send(guardian({ name: 'Omar Mother', phone: '03556666666', relationship: 'mother', isEmergencyContact: true })).expect(201);
    let p = await http().get(`/api/v1/students/${id}`).set(A.auth);
    expect(p.body.guardians).toHaveLength(2);
    const father = p.body.guardians.find((g: any) => g.name === 'Omar Father');
    expect(father.isPrimary).toBe(true);
    await http().put(`/api/v1/students/${id}/guardians/${father.id}`).set(A.auth).send(guardian({ name: 'Omar Father', phone: '03559999999' })).expect(200);
    await http().delete(`/api/v1/students/${id}/guardians/${father.id}`).set(A.auth).expect(204);
    p = await http().get(`/api/v1/students/${id}`).set(A.auth);
    expect(p.body.guardians).toHaveLength(1);
    expect(p.body.guardians[0].isPrimary).toBe(true);
    await http().delete(`/api/v1/students/${id}/guardians/${p.body.guardians[0].id}`).set(A.auth).expect(400);
  });

  it('uploads a photo (re-encoded to WebP) and documents; rejects non-images', async () => {
    const s = await http().post('/api/v1/students').set(A.auth).send(student({ firstName: 'Photo', guardians: [guardian({ name: 'P Parent', phone: '03666666666' })] }));
    const id = s.body.id;
    const png = await sharp({ create: { width: 800, height: 600, channels: 3, background: '#3366cc' } }).png().toBuffer();
    await http().post(`/api/v1/students/${id}/photo`).set(A.auth).attach('file', png, { filename: 'p.png', contentType: 'image/png' }).expect(200);
    const img = await http().get(`/api/v1/students/${id}/photo`).set(A.auth).buffer(true).parse((res, cb) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => cb(null, Buffer.concat(chunks)));
    });
    expect(img.status).toBe(200);
    const meta = await sharp(img.body).metadata();
    expect(meta.format).toBe('webp');
    expect(meta.width).toBe(480);
    await http().post(`/api/v1/students/${id}/photo`).set(A.auth).attach('file', Buffer.from('not an image'), { filename: 'x.png', contentType: 'image/png' }).expect(400);
    const pdf = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF');
    const doc = await http().post(`/api/v1/students/${id}/documents`).set(A.auth).field('kind', 'b_form').attach('file', pdf, { filename: 'b-form.pdf', contentType: 'application/pdf' });
    expect(doc.status).toBe(201);
    await http().post(`/api/v1/students/${id}/documents`).set(A.auth).field('kind', 'b_form').attach('file', Buffer.from('MZ evil'), { filename: 'x.exe', contentType: 'application/pdf' }).expect(400);
    const dl = await http().get(`/api/v1/students/${id}/documents/${doc.body.id}`).set(A.auth).expect(200);
    expect(dl.headers['content-disposition']).toContain('b-form.pdf');
    await http().delete(`/api/v1/students/${id}/documents/${doc.body.id}`).set(A.auth).expect(204);
    await http().get(`/api/v1/students/${id}/documents/${doc.body.id}`).set(A.auth).expect(404);
  });

  it('imports students from CSV: dry run reports errors, real run is all-or-nothing', async () => {
    const csv = [
      'admission_no,first_name,last_name,gender,date_of_birth,admission_date,class,section,roll_no,father_name,father_phone',
      'IMP-1,Ali,Raza,male,2014-01-01,2026-04-01,Class 9,A,1,Raza Ali,03001112223',
      'IMP-2,Ayesha,Noor,female,2014-02-02,2026-04-01,Class 9,A,2,Noor Ahmed,03001112224',
      'IMP-3,Bad,Row,male,2014-02-02,2026-04-01,Class 99,A,3,Someone,03001112225',
    ].join('\n');
    const dry = await http().post('/api/v1/students/import?dryRun=true').set(A.auth).attach('file', Buffer.from(csv), 'students.csv').expect(200);
    expect(dry.body).toMatchObject({ total: 3, valid: 2 });
    expect(dry.body.errors[0]).toMatchObject({ row: 4 });
    const blocked = await http().post('/api/v1/students/import?dryRun=false').set(A.auth).attach('file', Buffer.from(csv), 'students.csv').expect(200);
    expect(blocked.body.imported).toBe(0);
    const good = csv.split('\n').slice(0, 3).join('\n');
    const ok = await http().post('/api/v1/students/import?dryRun=false').set(A.auth).attach('file', Buffer.from(good), 'students.csv').expect(200);
    expect(ok.body.imported).toBe(2);
    const found = await http().get('/api/v1/students?q=IMP-').set(A.auth);
    expect(found.body.total).toBe(2);
  });
});

describe('Students: permissions & tenant isolation', () => {
  it("school B cannot see, search, edit or download school A's students", async () => {
    const list = await http().get('/api/v1/students').set(A.auth);
    const anyId = list.body.data[0].id;
    expect((await http().get('/api/v1/students').set(B.auth)).body.total).toBe(0);
    expect((await http().get('/api/v1/students?q=ahmed').set(B.auth)).body.total).toBe(0);
    await http().get(`/api/v1/students/${anyId}`).set(B.auth).expect(404);
    await http().patch(`/api/v1/students/${anyId}`).set(B.auth).send({ address: 'x' }).expect(404);
    await http().get(`/api/v1/students/${anyId}/photo`).set(B.auth).expect(404);
    await http().post(`/api/v1/students/${anyId}/status`).set(B.auth).send({ status: 'withdrawn', reason: 'x', effectiveDate: '2026-09-01' }).expect(404);
    // B cannot place a student into A's section either.
    await http().post('/api/v1/academic-years').set(B.auth).send({ name: '2026-27', startDate: '2026-04-01', endDate: '2027-03-31' }).expect(201);
    await http().post('/api/v1/students').set(B.auth).send(student({ sectionId: sec8A })).expect(404);
  });

  it('a teacher only sees students of assigned sections, and cannot edit', async () => {
    const roles = await http().get('/api/v1/roles').set(A.auth);
    const teacherRole = roles.body.find((r: any) => r.key === 'teacher');
    const u = await http().post('/api/v1/users').set(A.auth).send({ name: 'Ms Teacher', email: 'teacher@stu-alpha.test', password: 'TeacherPass1', roleIds: [teacherRole.id] }).expect(201);
    await http().post('/api/v1/teacher-assignments').set(A.auth).send({ userId: u.body.id, sectionId: sec9A }).expect(201);
    const t = await loginToken(app, 'stu-alpha', 'teacher@stu-alpha.test', 'TeacherPass1');
    const tAuth = { Authorization: `Bearer ${t.accessToken}` };
    const list = await http().get('/api/v1/students').set(tAuth).expect(200);
    expect(list.body.total).toBeGreaterThan(0);
    expect(list.body.data.every((s: any) => s.className === 'Class 9' && s.sectionName === 'A')).toBe(true);
    const all = await http().get('/api/v1/students?pageSize=100').set(A.auth);
    const other = all.body.data.find((s: any) => s.className === 'Class 8');
    await http().get(`/api/v1/students/${other.id}`).set(tAuth).expect(404);
    await http().post('/api/v1/students').set(tAuth).send(student()).expect(403);
    const mine = list.body.data[0];
    const prof = await http().get(`/api/v1/students/${mine.id}`).set(tAuth).expect(200);
    expect(prof.body.access.canEdit).toBe(false);
    expect(prof.body.summary.fees).toBeNull();
  });

  it('enforces the plan student limit', async () => {
    const db = app.get(DbService);
    const s = await createSchool(app, 'tiny-plan');
    await db.platform((tx) =>
      tx.query(`INSERT INTO plans (name, price_monthly, price_yearly, max_students) VALUES ('Tiny', 0, 0, 1) ON CONFLICT (name) DO NOTHING`),
    );
    await db.platform((tx) => tx.query(`UPDATE subscriptions SET plan_id = (SELECT id FROM plans WHERE name = 'Tiny') WHERE school_id = $1`, [s.id]));
    const t = await loginToken(app, 'tiny-plan', s.ownerEmail);
    const auth = { Authorization: `Bearer ${t.accessToken}` };
    await http().post('/api/v1/academic-years').set(auth).send({ name: '2026-27', startDate: '2026-04-01', endDate: '2027-03-31' });
    const c = await http().post('/api/v1/classes').set(auth).send({ name: 'Class 1' });
    const sec = await http().post('/api/v1/sections').set(auth).send({ classId: c.body.id, name: 'A' });
    await http().post('/api/v1/students').set(auth).send(student({ sectionId: sec.body.id })).expect(201);
    const over = await http().post('/api/v1/students').set(auth).send(student({ sectionId: sec.body.id, guardians: [guardian({ phone: '03777777777' })] }));
    expect(over.status).toBe(402);
  });

  it('dashboard reports real counts', async () => {
    const d = await http().get('/api/v1/dashboard').set(A.auth).expect(200);
    expect(d.body.students.total).toBeGreaterThanOrEqual(10);
    expect(d.body.students.withdrawn).toBe(0);
    expect(d.body.byClass.map((c: any) => c.className)).toEqual(['Class 8', 'Class 9']);
    expect(d.body.recentAdmissions.length).toBeGreaterThan(0);
    expect(d.body.modules.fees).toBe(false);
  });
});
