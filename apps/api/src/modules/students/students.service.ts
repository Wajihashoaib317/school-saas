import { Injectable } from '@nestjs/common';
import sharp from 'sharp';
import { parse as parseCsv } from 'csv-parse/sync';
import { z } from 'zod';
import {
  CreateStudentInput,
  DOCUMENT_KINDS,
  GuardianInput,
  createStudentSchema,
  guardianSchema,
  noteSchema,
  promoteSchema,
  studentListQuerySchema,
  studentStatusSchema,
  transferSectionSchema,
  updateStudentSchema,
} from '@school/shared';
import { DbService, Tx } from '../../db/db.service';
import { audit } from '../../common/audit';
import { SchoolAuth, can } from '../../common/auth';
import { decryptField, encryptField } from '../../common/crypto';
import { AppError, badRequest, conflict, forbidden, notFound, parse } from '../../common/errors';
import { StorageService } from '../../common/storage.service';
import { AttendanceService } from '../attendance/attendance.service';
import { ExamsService } from '../exams/exams.service';
import { FeesService } from '../fees/fees.service';

export type UploadedFile = { buffer: Buffer; mimetype: string; originalname: string; size: number };

const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => '\\' + c);
const medKey = (schoolId: string) => `${schoolId}:student-medical`;
const cnicKey = (schoolId: string) => `${schoolId}:guardian-cnic`;

const SORTS: Record<string, string> = {
  name: 's.full_name ASC',
  '-name': 's.full_name DESC',
  admission_date: 's.admission_date ASC, s.full_name',
  '-admission_date': 's.admission_date DESC, s.full_name',
  code: 's.student_code ASC',
  '-code': 's.student_code DESC',
};

@Injectable()
export class StudentsService {
  constructor(private db: DbService, private storage: StorageService, private fees: FeesService, private attendance: AttendanceService, private exams: ExamsService) {}

  /** Teachers (students.read_assigned) only see students actively enrolled in their sections. */
  private scope(auth: SchoolAuth, params: unknown[], alias = 's') {
    if (can(auth, 'students.read')) return '';
    if (can(auth, 'students.read_assigned')) {
      params.push(auth.userId);
      return ` AND EXISTS (SELECT 1 FROM enrollments se JOIN teacher_assignments ta ON ta.section_id = se.section_id
                 WHERE se.student_id = ${alias}.id AND se.status = 'active' AND ta.user_id = $${params.length})`;
    }
    throw forbidden();
  }

  private async assertVisible(tx: Tx, auth: SchoolAuth, id: string) {
    const params: unknown[] = [id];
    const extra = this.scope(auth, params);
    const row = await tx.one(`SELECT s.id FROM students s WHERE s.id = $1${extra}`, params);
    if (!row) throw notFound('Student');
  }

  // ---------------- List & search ----------------
  async list(auth: SchoolAuth, rawQuery: unknown) {
    const q = parse(studentListQuerySchema, rawQuery);
    const params: unknown[] = [];
    const where: string[] = ['TRUE'];
    let rank = '';
    if (q.q) {
      const term = q.q.trim();
      const classMatch = term.match(/^(?:class\s+)?(.+?)\s*-\s*([A-Za-z0-9]{1,5})$/i);
      const digits = term.replace(/[\s-]/g, '');
      const ors: string[] = [];
      params.push(`%${escapeLike(term.toLowerCase())}%`);
      const likeIdx = params.length;
      ors.push(`lower(s.full_name) LIKE $${likeIdx}`, `lower(s.student_code) LIKE $${likeIdx}`, `lower(s.admission_no) LIKE $${likeIdx}`);
      if (classMatch) {
        params.push(classMatch[1].toLowerCase(), classMatch[2].toLowerCase());
        ors.push(`((lower(c.name) = $${params.length - 1} OR lower(c.name) LIKE '% ' || $${params.length - 1}) AND lower(sec.name) = $${params.length})`);
      }
      if (/^\+?\d{4,}$/.test(digits)) {
        params.push(`%${digits}%`);
        ors.push(`EXISTS (SELECT 1 FROM student_guardians sg2 JOIN guardians g2 ON g2.id = sg2.guardian_id
                  WHERE sg2.student_id = s.id AND (g2.phone LIKE $${params.length} OR g2.alt_phone LIKE $${params.length}))`);
      }
      where.push(`(${ors.join(' OR ')})`);
      params.push(term.toLowerCase());
      rank = `similarity(lower(s.full_name), $${params.length}) DESC, `;
    }
    if (q.status) {
      params.push(q.status);
      where.push(`s.status = $${params.length}`);
    }
    if (q.gender) {
      params.push(q.gender);
      where.push(`s.gender = $${params.length}`);
    }
    if (q.classId) {
      params.push(q.classId);
      where.push(`e.class_id = $${params.length}`);
    }
    if (q.sectionId) {
      params.push(q.sectionId);
      where.push(`e.section_id = $${params.length}`);
    }
    const scope = this.scope(auth, params);
    params.push(q.pageSize, (q.page - 1) * q.pageSize);
    const sql = `
      SELECT s.id, s.student_code AS "studentCode", s.admission_no AS "admissionNo", s.full_name AS "fullName",
             s.gender, s.status, to_char(s.admission_date,'YYYY-MM-DD') AS "admissionDate", (s.photo_key IS NOT NULL) AS "hasPhoto",
             e.roll_no AS "rollNo", c.id AS "classId", c.name AS "className", sec.id AS "sectionId", sec.name AS "sectionName",
             g.name AS "guardianName", g.phone AS "guardianPhone",
             count(*) OVER() AS total
      FROM students s
      LEFT JOIN LATERAL (
        SELECT * FROM enrollments en WHERE en.student_id = s.id
        ORDER BY (en.status = 'active') DESC, en.start_date DESC, en.created_at DESC LIMIT 1
      ) e ON true
      LEFT JOIN classes c ON c.id = e.class_id
      LEFT JOIN sections sec ON sec.id = e.section_id
      LEFT JOIN LATERAL (
        SELECT gg.name, gg.phone FROM student_guardians sg JOIN guardians gg ON gg.id = sg.guardian_id
        WHERE sg.student_id = s.id ORDER BY sg.is_primary DESC LIMIT 1
      ) g ON true
      WHERE ${where.join(' AND ')}${scope}
      ORDER BY ${rank}${SORTS[q.sort]}
      LIMIT $${params.length - 1} OFFSET $${params.length}`;
    const rows = await this.db.tenant(auth.schoolId, (tx) => tx.query(sql, params));
    const total = rows.length ? Number(rows[0].total) : 0;
    return {
      data: rows.map(({ total: _t, ...r }) => r),
      page: q.page,
      pageSize: q.pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / q.pageSize)),
    };
  }

  // ---------------- Create ----------------
  /** autoPrimary: on admission, the first guardian becomes primary unless one is marked. */
  private async linkGuardians(tx: Tx, auth: SchoolAuth, studentId: string, guardians: GuardianInput[], autoPrimary = true) {
    let primarySet = false;
    const hasPrimary = guardians.some((g) => g.isPrimary);
    for (const [i, g] of guardians.entries()) {
      const isPrimary = !primarySet && (hasPrimary || !autoPrimary ? g.isPrimary : i === 0);
      if (isPrimary) primarySet = true;
      // Same name + phone in this school = same person (siblings share guardians).
      let guardian = await tx.one('SELECT id FROM guardians WHERE phone = $1 AND lower(name) = lower($2) LIMIT 1', [g.phone, g.name]);
      if (!guardian) {
        guardian = await tx.one(
          `INSERT INTO guardians (school_id, name, phone, alt_phone, email, cnic_enc, cnic_last4, occupation, address)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
          [
            auth.schoolId,
            g.name,
            g.phone,
            g.altPhone,
            g.email,
            encryptField(cnicKey(auth.schoolId), g.cnic),
            g.cnic ? g.cnic.slice(-4) : null,
            g.occupation,
            g.address,
          ],
        );
      }
      await tx.query(
        `INSERT INTO student_guardians (school_id, student_id, guardian_id, relationship, is_primary, is_emergency_contact)
         VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (student_id, guardian_id) DO NOTHING`,
        [auth.schoolId, studentId, guardian!.id, g.relationship, isPrimary, g.isEmergencyContact],
      );
    }
  }

  private async resolveSection(tx: Tx, sectionId: string) {
    const sec = await tx.one(
      `SELECT s.id, s.capacity, c.id AS class_id, c.campus_id, c.name || '-' || s.name AS label,
              (SELECT count(*)::int FROM enrollments e WHERE e.section_id = s.id AND e.status = 'active') AS enrolled
       FROM sections s JOIN classes c ON c.id = s.class_id WHERE s.id = $1`,
      [sectionId],
    );
    if (!sec) throw notFound('Section');
    return sec;
  }

  private async currentYear(tx: Tx) {
    const y = await tx.one(`SELECT id, start_date FROM academic_years WHERE is_current`);
    if (!y) throw conflict('Set a current academic year in Settings before adding students');
    return y;
  }

  private async assertPlanCapacity(tx: Tx, adding: number) {
    const r = await tx.one(
      `SELECT p.max_students AS max, (SELECT count(*)::int FROM students WHERE status = 'active') AS active
       FROM subscriptions sub JOIN plans p ON p.id = sub.plan_id
       WHERE sub.school_id = app_current_school() ORDER BY sub.period_end DESC LIMIT 1`,
    );
    if (r?.max && r.active + adding > r.max) {
      throw new AppError(402, 'Plan limit reached', `Your plan allows ${r.max} active students. Upgrade the plan to add more.`);
    }
  }

  private async createInTx(tx: Tx, auth: SchoolAuth, p: CreateStudentInput) {
    const sec = await this.resolveSection(tx, p.sectionId);
    if (sec.capacity && sec.enrolled >= sec.capacity) throw conflict(`Section ${sec.label} is full (capacity ${sec.capacity})`);
    const year = await this.currentYear(tx);
    const seq = await tx.one(
      `UPDATE number_sequences SET next_value = next_value + 1 WHERE key = 'student'
       RETURNING prefix, pad, next_value - 1 AS value`,
    );
    const code = `${seq!.prefix}${String(seq!.value).padStart(seq!.pad, '0')}`;
    const s = await tx.one(
      `INSERT INTO students (school_id, campus_id, student_code, admission_no, first_name, last_name, gender, date_of_birth,
                             admission_date, blood_group, address, previous_school, medical_notes_enc, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING id, student_code, full_name`,
      [
        auth.schoolId,
        sec.campus_id,
        code,
        p.admissionNo,
        p.firstName,
        p.lastName,
        p.gender,
        p.dateOfBirth,
        p.admissionDate,
        p.bloodGroup,
        p.address,
        p.previousSchool,
        encryptField(medKey(auth.schoolId), p.medicalNotes),
        auth.userId,
      ],
    );
    await tx.query(
      `INSERT INTO enrollments (school_id, student_id, academic_year_id, class_id, section_id, roll_no, start_date)
       VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [auth.schoolId, s!.id, year.id, sec.class_id, sec.id, p.rollNo, p.admissionDate],
    );
    await this.linkGuardians(tx, auth, s!.id, p.guardians);
    await tx.query(
      `INSERT INTO student_status_history (school_id, student_id, from_status, to_status, reason, effective_date, changed_by)
       VALUES ($1,$2,NULL,'active','Admission',$3,$4)`,
      [auth.schoolId, s!.id, p.admissionDate, auth.userId],
    );
    await audit(tx, auth, {
      action: 'student.create',
      entity: 'student',
      entityId: s!.id,
      after: { studentCode: code, admissionNo: p.admissionNo, name: s!.full_name, section: sec.label },
    });
    return { id: s!.id as string, studentCode: code };
  }

  async create(auth: SchoolAuth, input: unknown) {
    const p = parse(createStudentSchema, input);
    return this.db.tenant(auth.schoolId, async (tx) => {
      await this.assertPlanCapacity(tx, 1);
      return this.createInTx(tx, auth, p);
    });
  }

  // ---------------- 360° profile ----------------
  async profile(auth: SchoolAuth, id: string) {
    return this.db.tenant(auth.schoolId, async (tx) => {
      await this.assertVisible(tx, auth, id);
      const s = await tx.one(
        `SELECT id, student_code AS "studentCode", admission_no AS "admissionNo", first_name AS "firstName", last_name AS "lastName",
                full_name AS "fullName", gender, to_char(date_of_birth,'YYYY-MM-DD') AS "dateOfBirth",
                to_char(admission_date,'YYYY-MM-DD') AS "admissionDate", blood_group AS "bloodGroup", address,
                previous_school AS "previousSchool", medical_notes_enc, (photo_key IS NOT NULL) AS "hasPhoto", status,
                status_reason AS "statusReason", status_changed_at AS "statusChangedAt", created_at AS "createdAt", updated_at AS "updatedAt"
         FROM students WHERE id = $1`,
        [id],
      );
      const enrollments = await tx.query(
        `SELECT e.id, e.status, e.roll_no AS "rollNo", to_char(e.start_date,'YYYY-MM-DD') AS "startDate",
                to_char(e.end_date,'YYYY-MM-DD') AS "endDate", ay.name AS "academicYear", ay.id AS "academicYearId",
                c.id AS "classId", c.name AS "className", sec.id AS "sectionId", sec.name AS "sectionName", u.name AS "classTeacher"
         FROM enrollments e JOIN academic_years ay ON ay.id = e.academic_year_id JOIN classes c ON c.id = e.class_id
         JOIN sections sec ON sec.id = e.section_id LEFT JOIN users u ON u.id = sec.class_teacher_id
         WHERE e.student_id = $1 ORDER BY e.start_date DESC, e.created_at DESC`,
        [id],
      );
      const guardians = await tx.query(
        `SELECT g.id, g.name, g.phone, g.alt_phone AS "altPhone", g.email, g.cnic_last4, g.occupation, g.address,
                sg.relationship, sg.is_primary AS "isPrimary", sg.is_emergency_contact AS "isEmergencyContact",
                (SELECT count(*)::int FROM student_guardians x WHERE x.guardian_id = g.id) AS "childrenCount"
         FROM student_guardians sg JOIN guardians g ON g.id = sg.guardian_id WHERE sg.student_id = $1
         ORDER BY sg.is_primary DESC, g.name`,
        [id],
      );
      const siblings = await tx.query(
        `SELECT DISTINCT s2.id, s2.full_name AS "fullName", s2.student_code AS "studentCode", s2.status,
                c.name AS "className", sec.name AS "sectionName"
         FROM student_guardians a JOIN student_guardians b ON b.guardian_id = a.guardian_id AND b.student_id <> a.student_id
         JOIN students s2 ON s2.id = b.student_id
         LEFT JOIN enrollments e ON e.student_id = s2.id AND e.status = 'active'
         LEFT JOIN classes c ON c.id = e.class_id LEFT JOIN sections sec ON sec.id = e.section_id
         WHERE a.student_id = $1 ORDER BY 2`,
        [id],
      );
      const statusHistory = await tx.query(
        `SELECT h.from_status AS "fromStatus", h.to_status AS "toStatus", h.reason, to_char(h.effective_date,'YYYY-MM-DD') AS "effectiveDate",
                h.at, u.name AS "changedBy"
         FROM student_status_history h LEFT JOIN users u ON u.id = h.changed_by WHERE h.student_id = $1 ORDER BY h.at DESC`,
        [id],
      );
      const notes = await tx.query(
        `SELECT n.id, n.type, n.body, n.created_at AS "createdAt", u.name AS "createdBy"
         FROM student_notes n LEFT JOIN users u ON u.id = n.created_by WHERE n.student_id = $1 ORDER BY n.created_at DESC LIMIT 100`,
        [id],
      );
      const documents = await tx.query(
        `SELECT d.id, d.kind, d.file_name AS "fileName", d.mime, d.size_bytes AS "sizeBytes", d.created_at AS "createdAt", u.name AS "uploadedBy"
         FROM documents d LEFT JOIN users u ON u.id = d.uploaded_by
         WHERE d.owner_type = 'student' AND d.owner_id = $1 AND d.deleted_at IS NULL ORDER BY d.created_at DESC`,
        [id],
      );
      const timeline = await tx.query(
        `SELECT a.action, a.at, u.name AS "actorName" FROM audit_logs a LEFT JOIN users u ON u.id = a.actor_id
         WHERE a.entity = 'student' AND a.entity_id = $1 ORDER BY a.at DESC LIMIT 20`,
        [id],
      );
      const { medical_notes_enc, ...student } = s!;
      const current = enrollments.find((e) => e.status === 'active') ?? null;
      const canSeeFees = can(auth, 'students.read_fees') || can(auth, 'fees.read');
      const feeSummary = canSeeFees ? await this.fees.studentSummary(tx, id) : null;
      const att = await this.attendance.studentSummary(tx, id);
      const canResults = can(auth, 'exams.read') || can(auth, 'exams.manage') || can(auth, 'exams.marks');
      const latest = canResults ? (await this.exams.studentResults(tx, auth, id)).find((r) => r.percent != null) : undefined;
      return {
        student: { ...student, medicalNotes: decryptField(medKey(auth.schoolId), medical_notes_enc) },
        currentEnrollment: current,
        enrollments,
        guardians: guardians.map(({ cnic_last4, ...g }) => ({
          ...g,
          cnicMasked: cnic_last4 && can(auth, 'students.write') ? `*****-****${cnic_last4.slice(0, 3)}-${cnic_last4.slice(-1)}` : null,
        })),
        siblings,
        statusHistory,
        notes,
        documents,
        timeline,
        // Modules not built yet report themselves as not enabled; the UI shows that state honestly.
        summary: {
          fees: feeSummary,
          attendance: { enabled: true, percent: att.percent, present: att.present, absent: att.absent, late: att.late, leave: att.leave, total: att.total },
          academics: { enabled: canResults, latest: latest ? { examId: latest.examId, name: latest.name, percent: latest.percent, grade: latest.grade, result: latest.result, position: latest.position, status: latest.status } : null },
          transport: { enabled: false, module: 'Transport' },
        },
        access: {
          canEdit: can(auth, 'students.write'),
          canChangeStatus: can(auth, 'students.status'),
          canPromote: can(auth, 'students.promote'),
          canAddNote: can(auth, 'students.write') || can(auth, 'students.read_assigned'),
          canCollectFee: can(auth, 'payments.collect'),
          canConcession: can(auth, 'fees.concession'),
          canSeeFees,
        },
      };
    });
  }

  // ---------------- Update ----------------
  async update(auth: SchoolAuth, id: string, input: unknown) {
    const p = parse(updateStudentSchema, input);
    const map: Record<string, string> = {
      admissionNo: 'admission_no',
      firstName: 'first_name',
      lastName: 'last_name',
      gender: 'gender',
      dateOfBirth: 'date_of_birth',
      admissionDate: 'admission_date',
      bloodGroup: 'blood_group',
      address: 'address',
      previousSchool: 'previous_school',
    };
    return this.db.tenant(auth.schoolId, async (tx) => {
      const before = await tx.one(
        `SELECT admission_no, first_name, last_name, gender, to_char(date_of_birth,'YYYY-MM-DD') AS date_of_birth,
                to_char(admission_date,'YYYY-MM-DD') AS admission_date, blood_group, address, previous_school
         FROM students WHERE id = $1 FOR UPDATE`,
        [id],
      );
      if (!before) throw notFound('Student');
      const sets: string[] = [];
      const params: unknown[] = [id];
      for (const [k, col] of Object.entries(map)) {
        if (k in p) {
          params.push((p as any)[k]);
          sets.push(`${col} = $${params.length}`);
        }
      }
      if ('medicalNotes' in p) {
        params.push(encryptField(medKey(auth.schoolId), p.medicalNotes));
        sets.push(`medical_notes_enc = $${params.length}`);
      }
      if (!sets.length) throw badRequest('Nothing to update');
      const dob = p.dateOfBirth ?? before.date_of_birth;
      const adm = p.admissionDate ?? before.admission_date;
      if (dob >= adm) throw badRequest('Date of birth must be before admission date');
      const after = await tx.one(
        `UPDATE students SET ${sets.join(', ')} WHERE id = $1
         RETURNING admission_no, first_name, last_name, gender, to_char(date_of_birth,'YYYY-MM-DD') AS date_of_birth,
                   to_char(admission_date,'YYYY-MM-DD') AS admission_date, blood_group, address, previous_school`,
        params,
      );
      await audit(tx, auth, {
        action: 'student.update',
        entity: 'student',
        entityId: id,
        before,
        after: { ...after, ...('medicalNotes' in p ? { medical_notes: '[changed]' } : {}) },
      });
      return { id };
    });
  }

  // ---------------- Status ----------------
  async changeStatus(auth: SchoolAuth, id: string, input: unknown) {
    const p = parse(studentStatusSchema.extend({ sectionId: z.string().uuid().optional() }), input);
    return this.db.tenant(auth.schoolId, async (tx) => {
      const s = await tx.one('SELECT status FROM students WHERE id = $1 FOR UPDATE', [id]);
      if (!s) throw notFound('Student');
      if (s.status === p.status) throw badRequest(`Student is already ${p.status}`);
      const active = await tx.one(`SELECT id FROM enrollments WHERE student_id = $1 AND status = 'active'`, [id]);
      if (p.status === 'withdrawn' || p.status === 'graduated') {
        if (active) {
          await tx.query(`UPDATE enrollments SET status = $2, end_date = $3 WHERE id = $1`, [
            active.id,
            p.status === 'graduated' ? 'graduated' : 'left',
            p.effectiveDate,
          ]);
        }
      } else if (p.status === 'active' && !active) {
        if (!p.sectionId) throw badRequest('Choose a class/section to re-admit this student');
        await this.assertPlanCapacity(tx, 1);
        const sec = await this.resolveSection(tx, p.sectionId);
        const year = await this.currentYear(tx);
        await tx.query(
          `INSERT INTO enrollments (school_id, student_id, academic_year_id, class_id, section_id, start_date) VALUES ($1,$2,$3,$4,$5,$6)`,
          [auth.schoolId, id, year.id, sec.class_id, sec.id, p.effectiveDate],
        );
      } else if (p.status === 'active') {
        await this.assertPlanCapacity(tx, 1);
      }
      await tx.query(`UPDATE students SET status = $2, status_reason = $3, status_changed_at = now() WHERE id = $1`, [id, p.status, p.reason]);
      await tx.query(
        `INSERT INTO student_status_history (school_id, student_id, from_status, to_status, reason, effective_date, changed_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [auth.schoolId, id, s.status, p.status, p.reason, p.effectiveDate, auth.userId],
      );
      await audit(tx, auth, { action: 'student.status', entity: 'student', entityId: id, before: { status: s.status }, after: p });
      return { id, status: p.status };
    });
  }

  // ---------------- Guardians ----------------
  async addGuardian(auth: SchoolAuth, studentId: string, input: unknown) {
    const g = parse(guardianSchema, input);
    return this.db.tenant(auth.schoolId, async (tx) => {
      const s = await tx.one('SELECT id FROM students WHERE id = $1', [studentId]);
      if (!s) throw notFound('Student');
      const count = await tx.one('SELECT count(*)::int AS n FROM student_guardians WHERE student_id = $1', [studentId]);
      if (count!.n >= 6) throw badRequest('A student can have at most 6 guardians');
      if (g.isPrimary) await tx.query('UPDATE student_guardians SET is_primary = false WHERE student_id = $1', [studentId]);
      await this.linkGuardians(tx, auth, studentId, [{ ...g, isPrimary: g.isPrimary || count!.n === 0 }], false);
      await audit(tx, auth, { action: 'student.guardian_add', entity: 'student', entityId: studentId, after: { name: g.name, relationship: g.relationship } });
      return { ok: true };
    });
  }

  async updateGuardian(auth: SchoolAuth, studentId: string, guardianId: string, input: unknown) {
    const g = parse(guardianSchema, input);
    return this.db.tenant(auth.schoolId, async (tx) => {
      const link = await tx.one('SELECT 1 FROM student_guardians WHERE student_id = $1 AND guardian_id = $2', [studentId, guardianId]);
      if (!link) throw notFound('Guardian');
      const before = await tx.one('SELECT name, phone, alt_phone, email, occupation, address FROM guardians WHERE id = $1', [guardianId]);
      await tx.query(
        `UPDATE guardians SET name = $2, phone = $3, alt_phone = $4, email = $5, occupation = $6, address = $7,
           cnic_enc = CASE WHEN $8::text IS NOT NULL THEN $8 ELSE cnic_enc END,
           cnic_last4 = CASE WHEN $9::text IS NOT NULL THEN $9 ELSE cnic_last4 END
         WHERE id = $1`,
        [guardianId, g.name, g.phone, g.altPhone, g.email, g.occupation, g.address, encryptField(cnicKey(auth.schoolId), g.cnic), g.cnic ? g.cnic.slice(-4) : null],
      );
      if (g.isPrimary) await tx.query('UPDATE student_guardians SET is_primary = false WHERE student_id = $1', [studentId]);
      await tx.query(
        `UPDATE student_guardians SET relationship = $3, is_emergency_contact = $4, is_primary = CASE WHEN $5 THEN true ELSE is_primary END
         WHERE student_id = $1 AND guardian_id = $2`,
        [studentId, guardianId, g.relationship, g.isEmergencyContact, g.isPrimary],
      );
      await audit(tx, auth, { action: 'guardian.update', entity: 'guardian', entityId: guardianId, before, after: { ...g, cnic: g.cnic ? '[set]' : undefined } });
      return { ok: true };
    });
  }

  async removeGuardian(auth: SchoolAuth, studentId: string, guardianId: string) {
    await this.db.tenant(auth.schoolId, async (tx) => {
      const links = await tx.query('SELECT guardian_id, is_primary FROM student_guardians WHERE student_id = $1', [studentId]);
      const link = links.find((l) => l.guardian_id === guardianId);
      if (!link) throw notFound('Guardian');
      if (links.length === 1) throw badRequest('A student must have at least one parent/guardian');
      await tx.query('DELETE FROM student_guardians WHERE student_id = $1 AND guardian_id = $2', [studentId, guardianId]);
      if (link.is_primary) {
        await tx.query(
          `UPDATE student_guardians SET is_primary = true WHERE student_id = $1 AND guardian_id = (
             SELECT guardian_id FROM student_guardians WHERE student_id = $1 LIMIT 1)`,
          [studentId],
        );
      }
      // Remove the guardian record entirely if no other child uses it.
      await tx.query('DELETE FROM guardians g WHERE g.id = $1 AND NOT EXISTS (SELECT 1 FROM student_guardians x WHERE x.guardian_id = g.id)', [guardianId]);
      await audit(tx, auth, { action: 'student.guardian_remove', entity: 'student', entityId: studentId, after: { guardianId } });
    });
  }

  // ---------------- Enrollment changes ----------------
  async transfer(auth: SchoolAuth, id: string, input: unknown) {
    const p = parse(transferSectionSchema, input);
    return this.db.tenant(auth.schoolId, async (tx) => {
      const cur = await tx.one(
        `SELECT e.* FROM enrollments e JOIN students s ON s.id = e.student_id
         WHERE e.student_id = $1 AND e.status = 'active' AND s.status = 'active' FOR UPDATE OF e`,
        [id],
      );
      if (!cur) throw badRequest('Only active, enrolled students can be moved');
      if (cur.section_id === p.toSectionId) throw badRequest('Student is already in this section');
      const sec = await this.resolveSection(tx, p.toSectionId);
      if (sec.capacity && sec.enrolled >= sec.capacity) throw conflict(`Section ${sec.label} is full`);
      await tx.query(`UPDATE enrollments SET status = 'transferred', end_date = current_date WHERE id = $1`, [cur.id]);
      await tx.query(
        `INSERT INTO enrollments (school_id, student_id, academic_year_id, class_id, section_id, roll_no, start_date)
         VALUES ($1,$2,$3,$4,$5,$6,current_date)`,
        [auth.schoolId, id, cur.academic_year_id, sec.class_id, sec.id, p.rollNo],
      );
      await audit(tx, auth, { action: 'student.transfer', entity: 'student', entityId: id, before: { sectionId: cur.section_id }, after: { sectionId: sec.id, label: sec.label } });
      return { id, section: sec.label };
    });
  }

  async promote(auth: SchoolAuth, input: unknown) {
    const p = parse(promoteSchema, input);
    return this.db.tenant(auth.schoolId, async (tx) => {
      const year = await tx.one(`SELECT id, to_char(start_date,'YYYY-MM-DD') AS start_date, name FROM academic_years WHERE id = $1`, [p.toAcademicYearId]);
      if (!year) throw notFound('Academic year');
      const sec = await this.resolveSection(tx, p.toSectionId);
      const ids = [...new Set(p.studentIds)];
      if (sec.capacity && sec.enrolled + ids.length > sec.capacity) throw conflict(`Section ${sec.label} does not have room for ${ids.length} students`);
      const current = await tx.query(
        `SELECT e.id, e.student_id, e.academic_year_id FROM enrollments e JOIN students s ON s.id = e.student_id
         WHERE e.student_id = ANY($1::uuid[]) AND e.status = 'active' AND s.status = 'active' FOR UPDATE OF e`,
        [ids],
      );
      if (current.length !== ids.length) throw badRequest('Every selected student must be active and currently enrolled');
      if (current.some((c) => c.academic_year_id === year.id)) throw badRequest(`Some students are already enrolled in ${year.name}`);
      for (const c of current) {
        await tx.query(`UPDATE enrollments SET status = $2, end_date = $3::date - 1 WHERE id = $1`, [c.id, p.outcome, year.start_date]);
        await tx.query(
          `INSERT INTO enrollments (school_id, student_id, academic_year_id, class_id, section_id, start_date) VALUES ($1,$2,$3,$4,$5,$6)`,
          [auth.schoolId, c.student_id, year.id, sec.class_id, sec.id, year.start_date],
        );
        await audit(tx, auth, { action: `student.${p.outcome}`, entity: 'student', entityId: c.student_id, after: { year: year.name, section: sec.label } });
      }
      return { count: current.length, toSection: sec.label, toYear: year.name };
    });
  }

  // ---------------- Photo ----------------
  async setPhoto(auth: SchoolAuth, id: string, file: UploadedFile | undefined) {
    if (!file) throw badRequest('Choose an image file');
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.mimetype)) throw badRequest('Photo must be JPG, PNG or WebP');
    let webp: Buffer;
    try {
      // Re-encode: strips EXIF/GPS metadata and anything that is not really an image.
      webp = await sharp(file.buffer, { limitInputPixels: 40_000_000 }).rotate().resize(480, 480, { fit: 'cover' }).webp({ quality: 82 }).toBuffer();
    } catch {
      throw badRequest('The file is not a valid image');
    }
    const key = await this.storage.save(auth.schoolId, 'student-photos', webp, 'webp');
    const old = await this.db.tenant(auth.schoolId, async (tx) => {
      const s = await tx.one('SELECT photo_key FROM students WHERE id = $1 FOR UPDATE', [id]);
      if (!s) throw notFound('Student');
      await tx.query('UPDATE students SET photo_key = $2 WHERE id = $1', [id, key]);
      await audit(tx, auth, { action: 'student.photo', entity: 'student', entityId: id });
      return s.photo_key as string | null;
    }).catch(async (e) => {
      await this.storage.remove(auth.schoolId, key);
      throw e;
    });
    if (old) await this.storage.remove(auth.schoolId, old);
    return { ok: true };
  }

  async getPhoto(auth: SchoolAuth, id: string) {
    const key = await this.db.tenant(auth.schoolId, async (tx) => {
      await this.assertVisible(tx, auth, id);
      return (await tx.one('SELECT photo_key FROM students WHERE id = $1', [id]))?.photo_key;
    });
    if (!key) throw notFound('Photo');
    return await this.storage.open(auth.schoolId, key);
  }

  // ---------------- Documents ----------------
  async addDocument(auth: SchoolAuth, id: string, kind: unknown, file: UploadedFile | undefined) {
    const k = parse(z.enum(DOCUMENT_KINDS), kind);
    if (!file) throw badRequest('Choose a file');
    const isPdf = file.buffer.subarray(0, 5).toString('latin1') === '%PDF-';
    let data = file.buffer;
    let ext = 'pdf';
    let mime = 'application/pdf';
    if (!isPdf) {
      try {
        data = await sharp(file.buffer, { limitInputPixels: 60_000_000 }).rotate().jpeg({ quality: 88 }).toBuffer();
        ext = 'jpg';
        mime = 'image/jpeg';
      } catch {
        throw badRequest('Documents must be PDF or an image (JPG, PNG, WebP)');
      }
    }
    const key = await this.storage.save(auth.schoolId, 'student-documents', data, ext);
    const fileName = file.originalname.replace(/[^\w.\- ()]/g, '_').slice(0, 120) || `document.${ext}`;
    try {
      return await this.db.tenant(auth.schoolId, async (tx) => {
        const s = await tx.one('SELECT id FROM students WHERE id = $1', [id]);
        if (!s) throw notFound('Student');
        const d = await tx.one(
          `INSERT INTO documents (school_id, owner_type, owner_id, kind, file_name, storage_key, mime, size_bytes, uploaded_by)
           VALUES ($1,'student',$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
          [auth.schoolId, id, k, fileName, key, mime, data.length, auth.userId],
        );
        await audit(tx, auth, { action: 'student.document_add', entity: 'student', entityId: id, after: { kind: k, fileName } });
        return d;
      });
    } catch (e) {
      await this.storage.remove(auth.schoolId, key);
      throw e;
    }
  }

  async getDocument(auth: SchoolAuth, id: string, docId: string) {
    const d = await this.db.tenant(auth.schoolId, async (tx) => {
      await this.assertVisible(tx, auth, id);
      return tx.one(
        `SELECT storage_key, mime, file_name FROM documents WHERE id = $1 AND owner_type = 'student' AND owner_id = $2 AND deleted_at IS NULL`,
        [docId, id],
      );
    });
    if (!d) throw notFound('Document');
    return { stream: await this.storage.open(auth.schoolId, d.storage_key), mime: d.mime as string, fileName: d.file_name as string };
  }

  async removeDocument(auth: SchoolAuth, id: string, docId: string) {
    await this.db.tenant(auth.schoolId, async (tx) => {
      const r = await tx.one(
        `UPDATE documents SET deleted_at = now() WHERE id = $1 AND owner_type = 'student' AND owner_id = $2 AND deleted_at IS NULL RETURNING file_name`,
        [docId, id],
      );
      if (!r) throw notFound('Document');
      await audit(tx, auth, { action: 'student.document_remove', entity: 'student', entityId: id, after: { docId, fileName: r.file_name } });
    });
  }

  // ---------------- Notes ----------------
  async addNote(auth: SchoolAuth, id: string, input: unknown) {
    const n = parse(noteSchema, input);
    return this.db.tenant(auth.schoolId, async (tx) => {
      await this.assertVisible(tx, auth, id);
      const r = await tx.one(
        `INSERT INTO student_notes (school_id, student_id, type, body, created_by) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
        [auth.schoolId, id, n.type, n.body, auth.userId],
      );
      await audit(tx, auth, { action: 'student.note_add', entity: 'student', entityId: id, after: { type: n.type } });
      return r;
    });
  }

  // ---------------- CSV import ----------------
  static readonly IMPORT_COLUMNS = [
    'admission_no', 'first_name', 'last_name', 'gender', 'date_of_birth', 'admission_date', 'class', 'section', 'roll_no',
    'blood_group', 'address', 'father_name', 'father_phone', 'mother_name', 'mother_phone', 'guardian_name', 'guardian_phone',
    'guardian_relationship',
  ];

  async importCsv(auth: SchoolAuth, file: UploadedFile | undefined, dryRun: boolean) {
    if (!file) throw badRequest('Choose a CSV file');
    let records: Record<string, string>[];
    try {
      records = parseCsv(file.buffer, { columns: (h: string[]) => h.map((x) => x.trim().toLowerCase().replace(/\s+/g, '_')), skip_empty_lines: true, trim: true, bom: true });
    } catch {
      throw badRequest('Could not read the CSV file');
    }
    if (records.length === 0) throw badRequest('The file has no rows');
    if (records.length > 2000) throw badRequest('Import at most 2,000 rows at a time');

    return this.db.tenant(auth.schoolId, async (tx) => {
      const sections = await tx.query(`SELECT s.id, lower(c.name) AS class, lower(s.name) AS section FROM sections s JOIN classes c ON c.id = s.class_id`);
      const errors: { row: number; message: string }[] = [];
      const valid: CreateStudentInput[] = [];
      const seenAdm = new Set<string>();
      records.forEach((r, i) => {
        const row = i + 2; // header is row 1
        const sec = sections.find((s) => s.class === (r.class ?? '').toLowerCase() && s.section === (r.section ?? '').toLowerCase());
        if (!sec) return errors.push({ row, message: `Class "${r.class}" section "${r.section}" not found` });
        const guardians: any[] = [];
        if (r.father_name) guardians.push({ name: r.father_name, phone: r.father_phone, relationship: 'father' });
        if (r.mother_name) guardians.push({ name: r.mother_name, phone: r.mother_phone, relationship: 'mother' });
        if (r.guardian_name) guardians.push({ name: r.guardian_name, phone: r.guardian_phone, relationship: r.guardian_relationship || 'guardian' });
        const candidate = {
          admissionNo: r.admission_no,
          firstName: r.first_name,
          lastName: r.last_name || null,
          gender: (r.gender || '').toLowerCase(),
          dateOfBirth: r.date_of_birth,
          admissionDate: r.admission_date,
          bloodGroup: r.blood_group || null,
          address: r.address || null,
          sectionId: sec.id,
          rollNo: r.roll_no || null,
          guardians,
        };
        const res = createStudentSchema.safeParse(candidate);
        if (!res.success) {
          return errors.push({ row, message: res.error.issues.map((x) => `${x.path.join('.') || 'row'}: ${x.message}`).join('; ') });
        }
        if (seenAdm.has(res.data.admissionNo.toLowerCase())) return errors.push({ row, message: 'Duplicate admission number in file' });
        seenAdm.add(res.data.admissionNo.toLowerCase());
        valid.push(res.data);
      });
      const existing = await tx.query('SELECT lower(admission_no) AS a FROM students WHERE lower(admission_no) = ANY($1::text[])', [[...seenAdm]]);
      for (const e of existing) {
        const idx = valid.findIndex((v) => v.admissionNo.toLowerCase() === e.a);
        errors.push({ row: records.findIndex((r) => (r.admission_no ?? '').toLowerCase() === e.a) + 2, message: 'Admission number already exists' });
        if (idx > -1) valid.splice(idx, 1);
      }
      errors.sort((x, y) => x.row - y.row);
      if (dryRun || errors.length) return { dryRun, total: records.length, valid: valid.length, errors, imported: 0 };
      await this.assertPlanCapacity(tx, valid.length);
      for (const v of valid) await this.createInTx(tx, auth, v);
      await audit(tx, auth, { action: 'student.import', entity: 'student', after: { count: valid.length } });
      return { dryRun: false, total: records.length, valid: valid.length, errors: [], imported: valid.length };
    });
  }
}
