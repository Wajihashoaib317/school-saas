import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { academicYearSchema, classSchema, sectionSchema, teacherAssignmentSchema } from '@school/shared';
import { DbService } from '../../db/db.service';
import { audit } from '../../common/audit';
import { SchoolAuth } from '../../common/auth';
import { badRequest, notFound, parse } from '../../common/errors';

const schoolProfileSchema = z.object({
  name: z.string().trim().min(2).max(150).optional(),
  address: z.string().trim().max(300).nullable().optional(),
  phone: z.string().trim().max(30).nullable().optional(),
  email: z.string().trim().email().nullable().optional().or(z.literal('').transform(() => null)),
});

@Injectable()
export class SetupService {
  constructor(private db: DbService) {}

  getSchool(auth: SchoolAuth) {
    return this.db.tenant(auth.schoolId, async (tx) => {
      const s = await tx.one(
        `SELECT s.id, s.name, s.slug, s.status, s.timezone, s.currency, s.address, s.phone, s.email,
                p.name AS "planName", p.max_students AS "maxStudents", sub.period_end AS "periodEnd", sub.status AS "subscriptionStatus"
         FROM schools s
         LEFT JOIN LATERAL (SELECT * FROM subscriptions WHERE school_id = s.id ORDER BY period_end DESC LIMIT 1) sub ON true
         LEFT JOIN plans p ON p.id = sub.plan_id
         WHERE s.id = $1`,
        [auth.schoolId],
      );
      const campuses = await tx.query('SELECT id, name, address, is_default AS "isDefault" FROM campuses ORDER BY is_default DESC, name');
      return { ...s, campuses };
    });
  }

  async updateSchool(auth: SchoolAuth, input: unknown) {
    const p = parse(schoolProfileSchema, input);
    return this.db.tenant(auth.schoolId, async (tx) => {
      const before = await tx.one('SELECT name, address, phone, email FROM schools WHERE id = $1', [auth.schoolId]);
      const after = await tx.one(
        `UPDATE schools SET name = COALESCE($2, name),
            address = CASE WHEN $6 THEN $3 ELSE address END,
            phone = CASE WHEN $7 THEN $4 ELSE phone END,
            email = CASE WHEN $8 THEN $5 ELSE email END
         WHERE id = $1 RETURNING name, address, phone, email`,
        [auth.schoolId, p.name ?? null, p.address ?? null, p.phone ?? null, p.email ?? null, 'address' in p, 'phone' in p, 'email' in p],
      );
      await audit(tx, auth, { action: 'school.update', entity: 'school', entityId: auth.schoolId, before, after });
      return after;
    });
  }

  // ---------- Academic years ----------
  listYears(auth: SchoolAuth) {
    return this.db.tenant(auth.schoolId, (tx) =>
      tx.query(
        `SELECT id, name, to_char(start_date,'YYYY-MM-DD') AS "startDate", to_char(end_date,'YYYY-MM-DD') AS "endDate", is_current AS "isCurrent"
         FROM academic_years ORDER BY start_date DESC`,
      ),
    );
  }

  async createYear(auth: SchoolAuth, input: unknown) {
    const p = parse(academicYearSchema, input);
    return this.db.tenant(auth.schoolId, async (tx) => {
      const hasAny = await tx.one('SELECT count(*)::int AS n FROM academic_years');
      const makeCurrent = p.isCurrent || hasAny!.n === 0;
      if (makeCurrent) await tx.query('UPDATE academic_years SET is_current = false WHERE is_current');
      const row = await tx.one(
        `INSERT INTO academic_years (school_id, name, start_date, end_date, is_current) VALUES ($1,$2,$3,$4,$5)
         RETURNING id, name, is_current AS "isCurrent"`,
        [auth.schoolId, p.name, p.startDate, p.endDate, makeCurrent],
      );
      await audit(tx, auth, { action: 'academic_year.create', entity: 'academic_year', entityId: row!.id, after: p });
      return row;
    });
  }

  async setCurrentYear(auth: SchoolAuth, id: string) {
    return this.db.tenant(auth.schoolId, async (tx) => {
      const y = await tx.one('SELECT id FROM academic_years WHERE id = $1', [id]);
      if (!y) throw notFound('Academic year');
      await tx.query('UPDATE academic_years SET is_current = false WHERE is_current');
      await tx.query('UPDATE academic_years SET is_current = true WHERE id = $1', [id]);
      await audit(tx, auth, { action: 'academic_year.set_current', entity: 'academic_year', entityId: id });
      return { id, isCurrent: true };
    });
  }

  // ---------- Classes & sections ----------
  listClasses(auth: SchoolAuth) {
    return this.db.tenant(auth.schoolId, async (tx) => {
      const rows = await tx.query(
        `SELECT c.id, c.name, c.sort_order AS "sortOrder", c.campus_id AS "campusId",
                COALESCE(json_agg(json_build_object(
                  'id', s.id, 'name', s.name, 'capacity', s.capacity,
                  'classTeacherId', s.class_teacher_id,
                  'studentCount', (SELECT count(*)::int FROM enrollments e JOIN students st ON st.id = e.student_id
                                   WHERE e.section_id = s.id AND e.status = 'active' AND st.status = 'active')
                ) ORDER BY s.name) FILTER (WHERE s.id IS NOT NULL), '[]') AS sections
         FROM classes c LEFT JOIN sections s ON s.class_id = c.id
         GROUP BY c.id ORDER BY c.sort_order, c.name`,
      );
      return rows;
    });
  }

  async createClass(auth: SchoolAuth, input: unknown) {
    const p = parse(classSchema, input);
    return this.db.tenant(auth.schoolId, async (tx) => {
      const campus = await tx.one('SELECT id FROM campuses WHERE is_default');
      const row = await tx.one(
        `INSERT INTO classes (school_id, campus_id, name, sort_order) VALUES ($1,$2,$3,$4) RETURNING id, name, sort_order AS "sortOrder"`,
        [auth.schoolId, campus!.id, p.name, p.sortOrder],
      );
      await audit(tx, auth, { action: 'class.create', entity: 'class', entityId: row!.id, after: p });
      return row;
    });
  }

  async updateClass(auth: SchoolAuth, id: string, input: unknown) {
    const p = parse(classSchema, input);
    return this.db.tenant(auth.schoolId, async (tx) => {
      const row = await tx.one('UPDATE classes SET name = $2, sort_order = $3 WHERE id = $1 RETURNING id, name', [id, p.name, p.sortOrder]);
      if (!row) throw notFound('Class');
      await audit(tx, auth, { action: 'class.update', entity: 'class', entityId: id, after: p });
      return row;
    });
  }

  async deleteClass(auth: SchoolAuth, id: string) {
    await this.db.tenant(auth.schoolId, async (tx) => {
      const used = await tx.one('SELECT count(*)::int AS n FROM enrollments WHERE class_id = $1', [id]);
      if (used!.n > 0) throw badRequest('This class has student records and cannot be deleted');
      await tx.query('DELETE FROM sections WHERE class_id = $1', [id]);
      const r = await tx.one('DELETE FROM classes WHERE id = $1 RETURNING id', [id]);
      if (!r) throw notFound('Class');
      await audit(tx, auth, { action: 'class.delete', entity: 'class', entityId: id });
    });
  }

  async createSection(auth: SchoolAuth, input: unknown) {
    const p = parse(sectionSchema, input);
    return this.db.tenant(auth.schoolId, async (tx) => {
      const cls = await tx.one('SELECT id FROM classes WHERE id = $1', [p.classId]);
      if (!cls) throw notFound('Class');
      const row = await tx.one(
        `INSERT INTO sections (school_id, class_id, name, capacity) VALUES ($1,$2,$3,$4) RETURNING id, name, capacity`,
        [auth.schoolId, p.classId, p.name, p.capacity ?? null],
      );
      await audit(tx, auth, { action: 'section.create', entity: 'section', entityId: row!.id, after: p });
      return row;
    });
  }

  async updateSection(auth: SchoolAuth, id: string, input: unknown) {
    const p = parse(sectionSchema.omit({ classId: true }).extend({ classTeacherId: z.string().uuid().nullable().optional() }), input);
    return this.db.tenant(auth.schoolId, async (tx) => {
      if (p.classTeacherId) {
        const t = await tx.one('SELECT id FROM users WHERE id = $1', [p.classTeacherId]);
        if (!t) throw notFound('Teacher');
      }
      const row = await tx.one(
        `UPDATE sections SET name = $2, capacity = $3, class_teacher_id = CASE WHEN $5 THEN $4::uuid ELSE class_teacher_id END
         WHERE id = $1 RETURNING id, name, capacity, class_teacher_id AS "classTeacherId"`,
        [id, p.name, p.capacity ?? null, p.classTeacherId ?? null, 'classTeacherId' in p],
      );
      if (!row) throw notFound('Section');
      await audit(tx, auth, { action: 'section.update', entity: 'section', entityId: id, after: p });
      return row;
    });
  }

  async deleteSection(auth: SchoolAuth, id: string) {
    await this.db.tenant(auth.schoolId, async (tx) => {
      const used = await tx.one('SELECT count(*)::int AS n FROM enrollments WHERE section_id = $1', [id]);
      if (used!.n > 0) throw badRequest('This section has student records and cannot be deleted');
      const r = await tx.one('DELETE FROM sections WHERE id = $1 RETURNING id', [id]);
      if (!r) throw notFound('Section');
      await audit(tx, auth, { action: 'section.delete', entity: 'section', entityId: id });
    });
  }

  // ---------- Teacher assignments ----------
  listAssignments(auth: SchoolAuth) {
    return this.db.tenant(auth.schoolId, (tx) =>
      tx.query(
        `SELECT ta.user_id AS "userId", u.name AS "userName", ta.section_id AS "sectionId", c.name || '-' || s.name AS "sectionLabel"
         FROM teacher_assignments ta JOIN users u ON u.id = ta.user_id JOIN sections s ON s.id = ta.section_id JOIN classes c ON c.id = s.class_id
         ORDER BY u.name, c.sort_order, s.name`,
      ),
    );
  }

  async assignTeacher(auth: SchoolAuth, input: unknown) {
    const p = parse(teacherAssignmentSchema, input);
    return this.db.tenant(auth.schoolId, async (tx) => {
      await tx.query(
        `INSERT INTO teacher_assignments (school_id, user_id, section_id) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`,
        [auth.schoolId, p.userId, p.sectionId],
      );
      await audit(tx, auth, { action: 'teacher.assign', entity: 'section', entityId: p.sectionId, after: p });
      return p;
    });
  }

  async unassignTeacher(auth: SchoolAuth, input: unknown) {
    const p = parse(teacherAssignmentSchema, input);
    await this.db.tenant(auth.schoolId, async (tx) => {
      await tx.query('DELETE FROM teacher_assignments WHERE user_id = $1 AND section_id = $2', [p.userId, p.sectionId]);
      await audit(tx, auth, { action: 'teacher.unassign', entity: 'section', entityId: p.sectionId, after: p });
    });
  }
}
