import { Injectable } from '@nestjs/common';
import {
  classSubjectsSchema,
  examClassSchema,
  examRemarkSchema,
  examSchema,
  gradeScaleSchema,
  marksEntrySchema,
  subjectSchema,
} from '@school/shared';
import { DbService, Tx } from '../../db/db.service';
import { audit } from '../../common/audit';
import { SchoolAuth, can } from '../../common/auth';
import { badRequest, forbidden, notFound, parse } from '../../common/errors';
import { AttendanceService } from '../attendance/attendance.service';

const num = (v: unknown) => (v == null ? null : Number(v));
const round1 = (x: number) => Math.round(x * 10) / 10;

export const DEFAULT_BANDS = [
  { grade: 'A+', minPercent: 90, remark: 'Outstanding' },
  { grade: 'A', minPercent: 80, remark: 'Excellent' },
  { grade: 'B', minPercent: 70, remark: 'Very good' },
  { grade: 'C', minPercent: 60, remark: 'Good' },
  { grade: 'D', minPercent: 50, remark: 'Fair' },
  { grade: 'E', minPercent: 40, remark: 'Satisfactory' },
  { grade: 'F', minPercent: 0, remark: 'Needs improvement' },
];
type Band = { grade: string; minPercent: number; remark: string | null };
export const gradeFor = (percent: number | null, bands: Band[]) =>
  percent == null ? null : bands.find((b) => percent >= b.minPercent) ?? bands[bands.length - 1];

type SubjectCol = { subjectId: string; name: string; maxMarks: number; passMarks: number; examDate: string | null };
type Cell = { marks: number | null; absent: boolean; remarks: string | null };

@Injectable()
export class ExamsService {
  constructor(private db: DbService, private attendance: AttendanceService) {}

  private seesAll(auth: SchoolAuth) {
    return can(auth, 'exams.read') || can(auth, 'exams.manage');
  }

  private async assigned(tx: Tx, auth: SchoolAuth, sectionId: string) {
    return !!(await tx.one(`SELECT 1 FROM teacher_assignments WHERE user_id = $1 AND section_id = $2`, [auth.userId, sectionId]));
  }

  private async assertSection(tx: Tx, auth: SchoolAuth, sectionId: string) {
    if (this.seesAll(auth)) return;
    if (can(auth, 'exams.marks') && (await this.assigned(tx, auth, sectionId))) return;
    throw forbidden('This class is not assigned to you');
  }

  async bands(tx: Tx): Promise<Band[]> {
    const rows = await tx.query(`SELECT grade, min_percent, remark FROM grade_bands ORDER BY min_percent DESC`);
    return rows.length ? rows.map((r) => ({ grade: r.grade, minPercent: Number(r.min_percent), remark: r.remark })) : DEFAULT_BANDS;
  }

  // ---------- Subjects ----------
  listSubjects(auth: SchoolAuth) {
    return this.db.tenant(auth.schoolId, async (tx) => {
      const subjects = await tx.query(`SELECT id, name, code, sort_order AS "sortOrder", is_active AS "isActive" FROM subjects ORDER BY sort_order, name`);
      const links = await tx.query(`SELECT class_id AS "classId", subject_id AS "subjectId" FROM class_subjects`);
      return { subjects, classSubjects: links };
    });
  }

  async createSubject(auth: SchoolAuth, input: unknown) {
    const p = parse(subjectSchema, input);
    return this.db.tenant(auth.schoolId, async (tx) => {
      const r = await tx.one(`INSERT INTO subjects (school_id, name, code, sort_order) VALUES (app_current_school(), $1,$2,$3) RETURNING id`, [p.name, p.code, p.sortOrder]);
      await audit(tx, auth, { action: 'subject.create', entity: 'subject', entityId: r!.id, after: p });
      return r;
    });
  }

  async updateSubject(auth: SchoolAuth, id: string, input: unknown) {
    const p = parse(subjectSchema, input);
    return this.db.tenant(auth.schoolId, async (tx) => {
      const r = await tx.one(`UPDATE subjects SET name = $2, code = $3, sort_order = $4, is_active = COALESCE($5, is_active) WHERE id = $1 RETURNING id`, [id, p.name, p.code, p.sortOrder, p.isActive ?? null]);
      if (!r) throw notFound('Subject not found');
      await audit(tx, auth, { action: 'subject.update', entity: 'subject', entityId: id, after: p });
      return { ok: true };
    });
  }

  async saveClassSubjects(auth: SchoolAuth, classId: string, input: unknown) {
    const p = parse(classSubjectsSchema, input);
    return this.db.tenant(auth.schoolId, async (tx) => {
      const c = await tx.one(`SELECT 1 FROM classes WHERE id = $1`, [classId]);
      if (!c) throw notFound('Class not found');
      await tx.query(`DELETE FROM class_subjects WHERE class_id = $1`, [classId]);
      for (const s of p.subjectIds) {
        await tx.query(`INSERT INTO class_subjects (school_id, class_id, subject_id) VALUES (app_current_school(), $1, $2)`, [classId, s]);
      }
      await audit(tx, auth, { action: 'subject.class', entity: 'class', entityId: classId, after: p });
      return { ok: true };
    });
  }

  getGradeScale(auth: SchoolAuth) {
    return this.db.tenant(auth.schoolId, async (tx) => ({ bands: await this.bands(tx) }));
  }

  async saveGradeScale(auth: SchoolAuth, input: unknown) {
    const p = parse(gradeScaleSchema, input);
    return this.db.tenant(auth.schoolId, async (tx) => {
      await tx.query(`DELETE FROM grade_bands`);
      for (const b of p.bands) {
        await tx.query(`INSERT INTO grade_bands (school_id, grade, min_percent, remark) VALUES (app_current_school(), $1,$2,$3)`, [b.grade, b.minPercent, b.remark]);
      }
      await audit(tx, auth, { action: 'grades.save', entity: 'grade_bands', after: p });
      return { bands: await this.bands(tx) };
    });
  }

  // ---------- Exams ----------
  async list(auth: SchoolAuth) {
    return this.db.tenant(auth.schoolId, async (tx) => {
      const rows = await tx.query(
        `SELECT e.id, e.name, e.status, to_char(e.start_date,'YYYY-MM-DD') AS "startDate", to_char(e.end_date,'YYYY-MM-DD') AS "endDate",
                y.name AS "yearName", e.academic_year_id AS "academicYearId", e.published_at AS "publishedAt",
                (SELECT count(DISTINCT class_id) FROM exam_subjects es WHERE es.exam_id = e.id) AS classes,
                (SELECT count(*) FROM marks m WHERE m.exam_id = e.id AND (m.marks IS NOT NULL OR m.absent)) AS entered,
                (SELECT count(*) FROM exam_subjects es JOIN enrollments en ON en.class_id = es.class_id AND en.academic_year_id = e.academic_year_id AND en.status = 'active'
                   JOIN students s ON s.id = en.student_id AND s.status = 'active' WHERE es.exam_id = e.id) AS expected
         FROM exams e JOIN academic_years y ON y.id = e.academic_year_id ORDER BY e.start_date DESC NULLS LAST, e.created_at DESC`,
      );
      return { items: rows.map((r) => ({ ...r, classes: Number(r.classes), entered: Number(r.entered), expected: Number(r.expected) })) };
    });
  }

  async create(auth: SchoolAuth, input: unknown) {
    const p = parse(examSchema, input);
    return this.db.tenant(auth.schoolId, async (tx) => {
      const y = await tx.one(`SELECT 1 FROM academic_years WHERE id = $1`, [p.academicYearId]);
      if (!y) throw badRequest('Academic year not found');
      const r = await tx.one(
        `INSERT INTO exams (school_id, academic_year_id, name, start_date, end_date, created_by) VALUES (app_current_school(), $1,$2,$3,$4,$5) RETURNING id`,
        [p.academicYearId, p.name, p.startDate ?? null, p.endDate ?? null, auth.userId],
      );
      // Every class starts with its subjects (100 marks, pass 33) so the school only adjusts what differs.
      await tx.query(
        `INSERT INTO exam_subjects (school_id, exam_id, class_id, subject_id, max_marks, pass_marks, sort_order)
         SELECT app_current_school(), $1, cs.class_id, cs.subject_id, 100, 33, s.sort_order FROM class_subjects cs JOIN subjects s ON s.id = cs.subject_id WHERE s.is_active`,
        [r!.id],
      );
      await audit(tx, auth, { action: 'exam.create', entity: 'exam', entityId: r!.id, after: p });
      return r;
    });
  }

  private async lockExam(tx: Tx, id: string) {
    const e = await tx.one(`SELECT id, status, academic_year_id, name FROM exams WHERE id = $1 FOR UPDATE`, [id]);
    if (!e) throw notFound('Exam not found');
    return e;
  }

  async get(auth: SchoolAuth, id: string) {
    return this.db.tenant(auth.schoolId, async (tx) => {
      const e = await tx.one(
        `SELECT e.id, e.name, e.status, to_char(e.start_date,'YYYY-MM-DD') AS "startDate", to_char(e.end_date,'YYYY-MM-DD') AS "endDate",
                e.academic_year_id AS "academicYearId", y.name AS "yearName", e.published_at AS "publishedAt", u.name AS "publishedBy"
         FROM exams e JOIN academic_years y ON y.id = e.academic_year_id LEFT JOIN users u ON u.id = e.published_by WHERE e.id = $1`,
        [id],
      );
      if (!e) throw notFound('Exam not found');
      const subjects = await tx.query(
        `SELECT es.class_id AS "classId", es.subject_id AS "subjectId", s.name, es.max_marks AS "maxMarks", es.pass_marks AS "passMarks",
                to_char(es.exam_date,'YYYY-MM-DD') AS "examDate"
         FROM exam_subjects es JOIN subjects s ON s.id = es.subject_id WHERE es.exam_id = $1 ORDER BY es.sort_order, s.name`,
        [id],
      );
      const params: unknown[] = [id, e.academicYearId];
      let scope = '';
      if (!this.seesAll(auth)) {
        params.push(auth.userId);
        scope = `AND EXISTS (SELECT 1 FROM teacher_assignments ta WHERE ta.section_id = sec.id AND ta.user_id = $3)`;
      }
      const sections = await tx.query(
        `SELECT sec.id, sec.name AS "sectionName", c.id AS "classId", c.name AS "className",
                (SELECT count(*) FROM enrollments en JOIN students s ON s.id = en.student_id
                  WHERE en.section_id = sec.id AND en.academic_year_id = $2 AND en.status = 'active' AND s.status = 'active') AS students,
                (SELECT count(*) FROM marks m JOIN enrollments en ON en.student_id = m.student_id AND en.section_id = sec.id AND en.academic_year_id = $2 AND en.status = 'active'
                  WHERE m.exam_id = $1 AND (m.marks IS NOT NULL OR m.absent)) AS entered
         FROM sections sec JOIN classes c ON c.id = sec.class_id
         WHERE EXISTS (SELECT 1 FROM exam_subjects es WHERE es.exam_id = $1 AND es.class_id = c.id) ${scope}
         ORDER BY c.sort_order, c.name, sec.name`,
        params,
      );
      const classes = await tx.query(`SELECT id, name FROM classes ORDER BY sort_order, name`);
      const bySubjects = (classId: string) => subjects.filter((s) => s.classId === classId);
      return {
        exam: e,
        classes: classes.map((c) => ({ ...c, subjects: bySubjects(c.id).map((s) => ({ ...s, maxMarks: Number(s.maxMarks), passMarks: Number(s.passMarks) })) })),
        sections: sections.map((s) => {
          const students = Number(s.students);
          const expected = students * bySubjects(s.classId).length;
          return { ...s, students, entered: Number(s.entered), expected };
        }),
        access: { manage: can(auth, 'exams.manage') },
      };
    });
  }

  async update(auth: SchoolAuth, id: string, input: unknown) {
    const p = parse(examSchema, input);
    return this.db.tenant(auth.schoolId, async (tx) => {
      await this.lockExam(tx, id);
      await tx.query(`UPDATE exams SET name = $2, start_date = $3, end_date = $4 WHERE id = $1`, [id, p.name, p.startDate ?? null, p.endDate ?? null]);
      await audit(tx, auth, { action: 'exam.update', entity: 'exam', entityId: id, after: p });
      return { ok: true };
    });
  }

  async saveClass(auth: SchoolAuth, id: string, classId: string, input: unknown) {
    const p = parse(examClassSchema, input);
    return this.db.tenant(auth.schoolId, async (tx) => {
      const e = await this.lockExam(tx, id);
      if (e.status === 'published') throw badRequest('Results are published. Unpublish them to change subjects.');
      const keep = new Set(p.subjects.map((s) => s.subjectId));
      const existing = await tx.query(`SELECT subject_id FROM exam_subjects WHERE exam_id = $1 AND class_id = $2`, [id, classId]);
      for (const x of existing) {
        if (keep.has(x.subject_id)) continue;
        const used = await tx.one(
          `SELECT 1 FROM marks m JOIN enrollments en ON en.student_id = m.student_id AND en.class_id = $3 AND en.academic_year_id = $4
           WHERE m.exam_id = $1 AND m.subject_id = $2 LIMIT 1`,
          [id, x.subject_id, classId, e.academic_year_id],
        );
        if (used) throw badRequest('Marks are already entered for a subject you removed. Clear those marks first.');
        await tx.query(`DELETE FROM exam_subjects WHERE exam_id = $1 AND class_id = $2 AND subject_id = $3`, [id, classId, x.subject_id]);
      }
      let order = 0;
      for (const s of p.subjects) {
        const bad = await tx.one(
          `SELECT 1 FROM marks m JOIN enrollments en ON en.student_id = m.student_id AND en.class_id = $3 AND en.academic_year_id = $5
           WHERE m.exam_id = $1 AND m.subject_id = $2 AND m.marks > $4 LIMIT 1`,
          [id, s.subjectId, classId, s.maxMarks, e.academic_year_id],
        );
        if (bad) throw badRequest('Some students already have more marks than the new total');
        await tx.query(
          `INSERT INTO exam_subjects (school_id, exam_id, class_id, subject_id, max_marks, pass_marks, exam_date, sort_order)
           VALUES (app_current_school(), $1,$2,$3,$4,$5,$6,$7)
           ON CONFLICT (exam_id, class_id, subject_id) DO UPDATE SET max_marks = EXCLUDED.max_marks, pass_marks = EXCLUDED.pass_marks,
             exam_date = EXCLUDED.exam_date, sort_order = EXCLUDED.sort_order`,
          [id, classId, s.subjectId, s.maxMarks, s.passMarks, s.examDate ?? null, order++],
        );
      }
      await audit(tx, auth, { action: 'exam.class', entity: 'exam', entityId: id, after: { classId, ...p } });
      return { ok: true };
    });
  }

  async setPublished(auth: SchoolAuth, id: string, publish: boolean) {
    return this.db.tenant(auth.schoolId, async (tx) => {
      const e = await this.lockExam(tx, id);
      if (publish && e.status === 'published') return { ok: true };
      if (publish) {
        const any = await tx.one(`SELECT 1 FROM marks WHERE exam_id = $1 LIMIT 1`, [id]);
        if (!any) throw badRequest('No marks have been entered yet');
      }
      await tx.query(
        `UPDATE exams SET status = $2, published_at = CASE WHEN $2 = 'published' THEN now() END, published_by = CASE WHEN $2 = 'published' THEN $3::uuid END WHERE id = $1`,
        [id, publish ? 'published' : 'draft', auth.userId],
      );
      await audit(tx, auth, { action: publish ? 'exam.publish' : 'exam.unpublish', entity: 'exam', entityId: id });
      return { ok: true };
    });
  }

  // ---------- Marks & results ----------
  /** Marks grid and computed results for one section. */
  async computeSection(tx: Tx, examId: string, sectionId: string) {
    const e = await tx.one(`SELECT id, name, status, academic_year_id FROM exams WHERE id = $1`, [examId]);
    if (!e) throw notFound('Exam not found');
    const sec = await tx.one(`SELECT sec.id, sec.name AS "sectionName", c.id AS "classId", c.name AS "className" FROM sections sec JOIN classes c ON c.id = sec.class_id WHERE sec.id = $1`, [sectionId]);
    if (!sec) throw notFound('Section not found');
    const subjects: SubjectCol[] = (
      await tx.query(
        `SELECT es.subject_id AS "subjectId", s.name, es.max_marks AS "maxMarks", es.pass_marks AS "passMarks", to_char(es.exam_date,'YYYY-MM-DD') AS "examDate"
         FROM exam_subjects es JOIN subjects s ON s.id = es.subject_id WHERE es.exam_id = $1 AND es.class_id = $2 ORDER BY es.sort_order, s.name`,
        [examId, sec.classId],
      )
    ).map((s) => ({ ...s, maxMarks: Number(s.maxMarks), passMarks: Number(s.passMarks) }));
    const students = await tx.query(
      `SELECT s.id, s.full_name AS "fullName", s.student_code AS "studentCode", en.roll_no AS "rollNo", s.gender
       FROM enrollments en JOIN students s ON s.id = en.student_id
       WHERE en.section_id = $1 AND en.academic_year_id = $2 AND en.status IN ('active','promoted','repeated','graduated')
       ORDER BY NULLIF(regexp_replace(en.roll_no, '\\D', '', 'g'), '')::int NULLS LAST, s.full_name`,
      [sectionId, e.academic_year_id],
    );
    const rows = await tx.query(
      `SELECT student_id, subject_id, marks, absent, remarks FROM marks WHERE exam_id = $1 AND student_id = ANY($2::uuid[])`,
      [examId, students.map((s) => s.id)],
    );
    const remarks = await tx.query(`SELECT student_id, remark FROM exam_remarks WHERE exam_id = $1 AND student_id = ANY($2::uuid[])`, [examId, students.map((s) => s.id)]);
    const remarkOf = new Map(remarks.map((r) => [r.student_id, r.remark]));
    const cells = new Map<string, Cell>();
    for (const r of rows) cells.set(`${r.student_id}:${r.subject_id}`, { marks: num(r.marks), absent: r.absent, remarks: r.remarks });
    const bands = await this.bands(tx);
    const maxTotal = subjects.reduce((a, s) => a + s.maxMarks, 0);
    const results = students.map((st) => {
      let obtained = 0;
      let entered = 0;
      let failed = 0;
      const marks: Record<string, Cell & { grade: string | null; passed: boolean | null }> = {};
      for (const sub of subjects) {
        const c = cells.get(`${st.id}:${sub.subjectId}`) ?? { marks: null, absent: false, remarks: null };
        const done = c.absent || c.marks != null;
        if (done) entered++;
        const got = c.marks ?? 0;
        obtained += got;
        const passed = done ? !c.absent && got >= sub.passMarks : null;
        if (passed === false) failed++;
        marks[sub.subjectId] = { ...c, passed, grade: done ? gradeFor((got / sub.maxMarks) * 100, bands)!.grade : null };
      }
      const complete = subjects.length > 0 && entered === subjects.length;
      const percent = complete && maxTotal ? round1((obtained / maxTotal) * 100) : null;
      const g = gradeFor(percent, bands);
      return {
        ...st, marks, obtained: round1(obtained), maxTotal, entered, complete, percent,
        grade: g?.grade ?? null, gradeRemark: g?.remark ?? null,
        result: !complete ? 'incomplete' : failed ? 'fail' : 'pass', failedSubjects: failed,
        remark: remarkOf.get(st.id) ?? null, position: null as number | null,
      };
    });
    // Position: competition ranking (1, 2, 2, 4) among students with complete results.
    const ranked = results.filter((r) => r.complete).sort((a, b) => b.obtained - a.obtained);
    ranked.forEach((r, i) => (r.position = i > 0 && ranked[i - 1].obtained === r.obtained ? ranked[i - 1].position : i + 1));
    const done = results.filter((r) => r.complete);
    return {
      exam: { id: e.id, name: e.name, status: e.status, academicYearId: e.academic_year_id },
      section: sec, subjects, bands, maxTotal,
      students: results,
      summary: {
        students: results.length,
        complete: done.length,
        passed: done.filter((r) => r.result === 'pass').length,
        failed: done.filter((r) => r.result === 'fail').length,
        average: done.length ? round1(done.reduce((a, r) => a + (r.percent ?? 0), 0) / done.length) : null,
        highest: done.length ? Math.max(...done.map((r) => r.percent ?? 0)) : null,
      },
    };
  }

  async sectionSheet(auth: SchoolAuth, examId: string, sectionId: string) {
    return this.db.tenant(auth.schoolId, async (tx) => {
      await this.assertSection(tx, auth, sectionId);
      const data = await this.computeSection(tx, examId, sectionId);
      const canEnter = data.exam.status === 'draft' && (can(auth, 'exams.manage') || (can(auth, 'exams.marks') && (await this.assigned(tx, auth, sectionId))));
      return { ...data, canEnter };
    });
  }

  async enterMarks(auth: SchoolAuth, examId: string, sectionId: string, input: unknown) {
    const p = parse(marksEntrySchema, input);
    return this.db.tenant(auth.schoolId, async (tx) => {
      const e = await this.lockExam(tx, examId);
      if (e.status === 'published') throw badRequest('Results are published. Ask the principal to unpublish before changing marks.');
      if (!can(auth, 'exams.manage') && !(can(auth, 'exams.marks') && (await this.assigned(tx, auth, sectionId)))) throw forbidden('This class is not assigned to you');
      const sec = await tx.one(`SELECT class_id FROM sections WHERE id = $1`, [sectionId]);
      if (!sec) throw notFound('Section not found');
      const sub = await tx.one(`SELECT max_marks FROM exam_subjects WHERE exam_id = $1 AND class_id = $2 AND subject_id = $3`, [examId, sec.class_id, p.subjectId]);
      if (!sub) throw badRequest('This subject is not part of the exam for this class');
      const max = Number(sub.max_marks);
      const enrolled = new Set(
        (await tx.query(`SELECT student_id FROM enrollments WHERE section_id = $1 AND academic_year_id = $2`, [sectionId, e.academic_year_id])).map((r) => r.student_id),
      );
      for (const x of p.entries) {
        if (!enrolled.has(x.studentId)) throw badRequest('Some students are not in this class');
        if (x.marks != null && x.marks > max) throw badRequest(`Marks cannot be more than ${max}`);
      }
      let saved = 0;
      for (const x of p.entries) {
        if (x.marks == null && !x.absent) {
          await tx.query(`DELETE FROM marks WHERE exam_id = $1 AND student_id = $2 AND subject_id = $3`, [examId, x.studentId, p.subjectId]);
          continue;
        }
        await tx.query(
          `INSERT INTO marks (school_id, exam_id, student_id, subject_id, marks, absent, remarks, entered_by) VALUES (app_current_school(), $1,$2,$3,$4,$5,$6,$7)
           ON CONFLICT (exam_id, student_id, subject_id) DO UPDATE SET marks = EXCLUDED.marks, absent = EXCLUDED.absent, remarks = EXCLUDED.remarks,
             entered_by = EXCLUDED.entered_by, entered_at = now()`,
          [examId, x.studentId, p.subjectId, x.absent ? null : x.marks, x.absent, x.remarks, auth.userId],
        );
        saved++;
      }
      await audit(tx, auth, { action: 'marks.enter', entity: 'exam', entityId: examId, after: { sectionId, subjectId: p.subjectId, saved } });
      return { ok: true, saved };
    });
  }

  async saveRemark(auth: SchoolAuth, examId: string, sectionId: string, input: unknown) {
    const p = parse(examRemarkSchema, input);
    return this.db.tenant(auth.schoolId, async (tx) => {
      await this.lockExam(tx, examId);
      if (!can(auth, 'exams.manage') && !(can(auth, 'exams.marks') && (await this.assigned(tx, auth, sectionId)))) throw forbidden();
      const inSec = await tx.one(`SELECT 1 FROM enrollments WHERE section_id = $1 AND student_id = $2`, [sectionId, p.studentId]);
      if (!inSec) throw badRequest('Student is not in this class');
      if (!p.remark) await tx.query(`DELETE FROM exam_remarks WHERE exam_id = $1 AND student_id = $2`, [examId, p.studentId]);
      else
        await tx.query(
          `INSERT INTO exam_remarks (school_id, exam_id, student_id, remark, updated_by) VALUES (app_current_school(), $1,$2,$3,$4)
           ON CONFLICT (exam_id, student_id) DO UPDATE SET remark = EXCLUDED.remark, updated_by = EXCLUDED.updated_by`,
          [examId, p.studentId, p.remark, auth.userId],
        );
      return { ok: true };
    });
  }

  private async studentSection(tx: Tx, studentId: string, yearId: string) {
    const r = await tx.one(
      `SELECT section_id FROM enrollments WHERE student_id = $1 AND academic_year_id = $2 ORDER BY (status = 'active') DESC, created_at DESC LIMIT 1`,
      [studentId, yearId],
    );
    return r?.section_id as string | undefined;
  }

  async reportCard(auth: SchoolAuth, examId: string, studentId: string) {
    return this.db.tenant(auth.schoolId, async (tx) => {
      const e = await tx.one(`SELECT academic_year_id FROM exams WHERE id = $1`, [examId]);
      if (!e) throw notFound('Exam not found');
      const sectionId = await this.studentSection(tx, studentId, e.academic_year_id);
      if (!sectionId) throw notFound('Student was not enrolled in this exam year');
      await this.assertSection(tx, auth, sectionId);
      return this.buildReportCard(tx, examId, studentId);
    });
  }

  /** Report card data. Callers check access first (staff permissions, or a parent's own published results). */
  async buildReportCard(tx: Tx, examId: string, studentId: string) {
    const e = await tx.one(`SELECT academic_year_id FROM exams WHERE id = $1`, [examId]);
    if (!e) throw notFound('Exam not found');
    const sectionId = await this.studentSection(tx, studentId, e.academic_year_id);
    if (!sectionId) throw notFound('Student was not enrolled in this exam year');
    const data = await this.computeSection(tx, examId, sectionId);
    const st = data.students.find((s) => s.id === studentId);
    if (!st) throw notFound('Student not found');
    const info = await tx.one(
      `SELECT s.admission_no AS "admissionNo", to_char(s.date_of_birth,'YYYY-MM-DD') AS "dateOfBirth", s.photo_key IS NOT NULL AS "hasPhoto",
              (SELECT gg.name FROM student_guardians sg JOIN guardians gg ON gg.id = sg.guardian_id WHERE sg.student_id = s.id ORDER BY sg.is_primary DESC LIMIT 1) AS "guardianName"
       FROM students s WHERE s.id = $1`,
      [studentId],
    );
    const school = await tx.one(`SELECT name, address, phone FROM schools WHERE id = app_current_school()`);
    const year = await tx.one(`SELECT name FROM academic_years WHERE id = $1`, [e.academic_year_id]);
    const att = await this.attendance.studentSummary(tx, studentId);
    return {
      school, yearName: year?.name, exam: data.exam, section: data.section, subjects: data.subjects, bands: data.bands, maxTotal: data.maxTotal,
      student: { ...st, ...info }, classSize: data.summary.students, classAverage: data.summary.average,
      attendance: { percent: att.percent, present: att.present + att.late, total: att.total },
    };
  }

  /** Results of one student across exams (newest first). Unpublished exams are shown only to staff who can see results. */
  async studentResults(tx: Tx, auth: SchoolAuth | null, studentId: string, onlyPublished = false) {
    const exams = await tx.query(
      `SELECT e.id, e.name, e.status, e.academic_year_id, to_char(e.start_date,'YYYY-MM-DD') AS "startDate"
       FROM exams e WHERE EXISTS (SELECT 1 FROM enrollments en WHERE en.student_id = $1 AND en.academic_year_id = e.academic_year_id)
         ${onlyPublished ? `AND e.status = 'published'` : ''}
       ORDER BY e.start_date DESC NULLS LAST, e.created_at DESC LIMIT 12`,
      [studentId],
    );
    const out = [];
    for (const ex of exams) {
      const sectionId = await this.studentSection(tx, studentId, ex.academic_year_id);
      if (!sectionId) continue;
      const data = await this.computeSection(tx, ex.id, sectionId);
      const st = data.students.find((s) => s.id === studentId);
      if (!st || !data.subjects.length) continue;
      out.push({
        examId: ex.id, name: ex.name, status: ex.status, startDate: ex.startDate, className: `${data.section.className}-${data.section.sectionName}`,
        obtained: st.obtained, maxTotal: st.maxTotal, percent: st.percent, grade: st.grade, result: st.result, position: st.position, classSize: data.summary.students,
        subjects: data.subjects.map((s) => ({ name: s.name, maxMarks: s.maxMarks, ...st.marks[s.subjectId] })),
      });
    }
    return out;
  }

  async student(auth: SchoolAuth, studentId: string) {
    return this.db.tenant(auth.schoolId, async (tx) => {
      if (!this.seesAll(auth)) {
        const mine = await tx.one(
          `SELECT 1 FROM enrollments e JOIN teacher_assignments ta ON ta.section_id = e.section_id WHERE e.student_id = $1 AND e.status = 'active' AND ta.user_id = $2`,
          [studentId, auth.userId],
        );
        if (!mine || !can(auth, 'exams.marks')) throw forbidden();
      }
      return { results: await this.studentResults(tx, auth, studentId) };
    });
  }

  async dashboard(tx: Tx) {
    const e = await tx.one(
      `SELECT e.id, e.name, e.status, e.academic_year_id FROM exams e ORDER BY (e.status = 'draft') DESC, e.start_date DESC NULLS LAST, e.created_at DESC LIMIT 1`,
    );
    if (!e) return null;
    const c = await tx.one(
      `SELECT (SELECT count(*) FROM marks m WHERE m.exam_id = $1 AND (m.marks IS NOT NULL OR m.absent)) AS entered,
              (SELECT count(*) FROM exam_subjects es JOIN enrollments en ON en.class_id = es.class_id AND en.academic_year_id = $2 AND en.status = 'active'
                 JOIN students s ON s.id = en.student_id AND s.status = 'active' WHERE es.exam_id = $1) AS expected`,
      [e.id, e.academic_year_id],
    );
    return { id: e.id, name: e.name, status: e.status, entered: Number(c!.entered), expected: Number(c!.expected) };
  }
}
