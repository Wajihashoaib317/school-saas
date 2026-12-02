import { Injectable } from '@nestjs/common';
import { holidaySchema, markAttendanceSchema, markStaffAttendanceSchema } from '@school/shared';
import { DbService, Tx } from '../../db/db.service';
import { audit } from '../../common/audit';
import { SchoolAuth, can } from '../../common/auth';
import { badRequest, forbidden, notFound, parse } from '../../common/errors';

const n = (v: unknown) => Number(v ?? 0);
const isDate = (s?: string) => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));
const isMonth = (s?: string) => !!s && /^\d{4}-(0[1-9]|1[0-2])$/.test(s);
const monthRange = (m: string) => {
  const [y, mo] = m.split('-').map(Number);
  return { first: `${m}-01`, last: new Date(Date.UTC(y, mo, 0)).toISOString().slice(0, 10) };
};
const daysAgo = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);
/** Teachers may fill in or correct attendance for today and the previous 2 days; older changes need attendance.manage. */
const TEACHER_WINDOW_DAYS = 2;

export async function schoolToday(tx: Tx) {
  const r = await tx.one(
    `SELECT to_char((now() AT TIME ZONE (SELECT timezone FROM schools WHERE id = app_current_school()))::date, 'YYYY-MM-DD') AS d`,
  );
  return r!.d as string;
}

const pct = (present: number, late: number, total: number) => (total ? Math.round(((present + late) / total) * 1000) / 10 : null);

@Injectable()
export class AttendanceService {
  constructor(private db: DbService) {}

  private seesAll(auth: SchoolAuth) {
    return can(auth, 'attendance.manage') || can(auth, 'attendance.read');
  }

  private async assigned(tx: Tx, auth: SchoolAuth, sectionId: string) {
    const r = await tx.one(`SELECT 1 FROM teacher_assignments WHERE user_id = $1 AND section_id = $2`, [auth.userId, sectionId]);
    return !!r;
  }

  private async resolveDate(tx: Tx, date?: string) {
    const today = await schoolToday(tx);
    if (date && !isDate(date)) throw badRequest('Invalid date');
    return { date: date ?? today, today };
  }

  async overview(auth: SchoolAuth, dateParam?: string) {
    return this.db.tenant(auth.schoolId, async (tx) => {
      const { date, today } = await this.resolveDate(tx, dateParam);
      const params: unknown[] = [date];
      let scope = '';
      if (!this.seesAll(auth)) {
        if (!can(auth, 'attendance.mark')) throw forbidden();
        params.push(auth.userId);
        scope = `AND EXISTS (SELECT 1 FROM teacher_assignments ta WHERE ta.section_id = sec.id AND ta.user_id = $2)`;
      }
      const rows = await tx.query(
        `SELECT sec.id, c.name AS "className", sec.name AS "sectionName",
                (SELECT count(*) FROM enrollments e JOIN students s ON s.id = e.student_id
                  WHERE e.section_id = sec.id AND e.status = 'active' AND s.status = 'active') AS students,
                ses.marked_at AS "markedAt", u.name AS "markedBy",
                count(a.*) FILTER (WHERE a.status = 'present') AS present, count(a.*) FILTER (WHERE a.status = 'absent') AS absent,
                count(a.*) FILTER (WHERE a.status = 'late') AS late, count(a.*) FILTER (WHERE a.status = 'leave') AS leave
         FROM sections sec JOIN classes c ON c.id = sec.class_id
         LEFT JOIN attendance_sessions ses ON ses.section_id = sec.id AND ses.date = $1
         LEFT JOIN users u ON u.id = ses.marked_by
         LEFT JOIN student_attendance a ON a.section_id = sec.id AND a.date = $1
         WHERE true ${scope}
         GROUP BY sec.id, c.name, c.sort_order, sec.name, ses.marked_at, u.name
         ORDER BY c.sort_order, c.name, sec.name`,
        params,
      );
      const holiday = await tx.one(`SELECT name FROM holidays WHERE date = $1`, [date]);
      const sections = rows.map((r) => ({
        ...r, students: n(r.students), present: n(r.present), absent: n(r.absent), late: n(r.late), leave: n(r.leave), marked: !!r.markedAt,
      }));
      const marked = sections.filter((s) => s.marked);
      const totals = marked.reduce((a, s) => ({ present: a.present + s.present, absent: a.absent + s.absent, late: a.late + s.late, leave: a.leave + s.leave }), { present: 0, absent: 0, late: 0, leave: 0 });
      const total = totals.present + totals.absent + totals.late + totals.leave;
      return {
        date, today, holiday: holiday?.name ?? null,
        sections, markedSections: marked.length, totalSections: sections.length,
        totals: { ...totals, percent: pct(totals.present, totals.late, total) },
        access: { manage: can(auth, 'attendance.manage') },
      };
    });
  }

  async section(auth: SchoolAuth, sectionId: string, dateParam?: string) {
    return this.db.tenant(auth.schoolId, async (tx) => {
      const { date, today } = await this.resolveDate(tx, dateParam);
      const sec = await tx.one(
        `SELECT sec.id, sec.name AS "sectionName", c.name AS "className" FROM sections sec JOIN classes c ON c.id = sec.class_id WHERE sec.id = $1`,
        [sectionId],
      );
      if (!sec) throw notFound('Section not found');
      const mine = await this.assigned(tx, auth, sectionId);
      if (!this.seesAll(auth) && !(can(auth, 'attendance.mark') && mine)) throw forbidden('This class is not assigned to you');
      const students = await tx.query(
        `SELECT s.id, s.full_name AS "fullName", s.student_code AS "studentCode", s.gender, e.roll_no AS "rollNo",
                s.photo_key IS NOT NULL AS "hasPhoto", a.status, a.note,
                g.name AS "guardianName", g.phone AS "guardianPhone"
         FROM enrollments e JOIN students s ON s.id = e.student_id
         LEFT JOIN student_attendance a ON a.student_id = s.id AND a.date = $2
         LEFT JOIN LATERAL (SELECT gg.name, gg.phone FROM student_guardians sg JOIN guardians gg ON gg.id = sg.guardian_id
                            WHERE sg.student_id = s.id ORDER BY sg.is_primary DESC LIMIT 1) g ON true
         WHERE e.section_id = $1 AND e.status = 'active' AND s.status = 'active'
         ORDER BY NULLIF(regexp_replace(e.roll_no, '\\D', '', 'g'), '')::int NULLS LAST, s.full_name`,
        [sectionId, date],
      );
      const session = await tx.one(
        `SELECT ses.marked_at AS "markedAt", u.name AS "markedBy" FROM attendance_sessions ses LEFT JOIN users u ON u.id = ses.marked_by
         WHERE ses.section_id = $1 AND ses.date = $2`,
        [sectionId, date],
      );
      const holiday = await tx.one(`SELECT name FROM holidays WHERE date = $1`, [date]);
      const school = await tx.one(`SELECT name FROM schools WHERE id = app_current_school()`);
      const manage = can(auth, 'attendance.manage');
      const withinWindow = date <= today && daysAgo(date, today) <= TEACHER_WINDOW_DAYS;
      const canEdit = !holiday && date <= today && (manage || (can(auth, 'attendance.mark') && mine && withinWindow));
      return {
        section: sec, date, today, holiday: holiday?.name ?? null, students, session, schoolName: school!.name,
        canEdit,
        lockedReason: canEdit ? null : holiday ? `Holiday: ${holiday.name}` : date > today ? 'Attendance cannot be marked for a future date' : 'Only the principal can change older attendance',
      };
    });
  }

  async mark(auth: SchoolAuth, sectionId: string, input: unknown) {
    const p = parse(markAttendanceSchema, input);
    return this.db.tenant(auth.schoolId, async (tx) => {
      const today = await schoolToday(tx);
      if (p.date > today) throw badRequest('Attendance cannot be marked for a future date');
      const holiday = await tx.one(`SELECT name FROM holidays WHERE date = $1`, [p.date]);
      if (holiday) throw badRequest(`${p.date} is a holiday (${holiday.name})`);
      const sec = await tx.one(`SELECT id FROM sections WHERE id = $1`, [sectionId]);
      if (!sec) throw notFound('Section not found');
      if (!can(auth, 'attendance.manage')) {
        if (!can(auth, 'attendance.mark') || !(await this.assigned(tx, auth, sectionId))) throw forbidden('This class is not assigned to you');
        if (daysAgo(p.date, today) > TEACHER_WINDOW_DAYS) throw forbidden('Only the principal can change attendance older than 2 days');
      }
      const enrolled = await tx.query(`SELECT student_id FROM enrollments WHERE section_id = $1 AND status = 'active'`, [sectionId]);
      const allowed = new Set(enrolled.map((e) => e.student_id));
      const bad = p.entries.find((e) => !allowed.has(e.studentId));
      if (bad) throw badRequest('Some students are not in this class');
      const before = await tx.query(`SELECT student_id, status FROM student_attendance WHERE section_id = $1 AND date = $2`, [sectionId, p.date]);
      for (const e of p.entries) {
        await tx.query(
          `INSERT INTO student_attendance (school_id, student_id, section_id, date, status, note, marked_by)
           VALUES (app_current_school(), $1,$2,$3,$4,$5,$6)
           ON CONFLICT (student_id, date) DO UPDATE SET section_id = EXCLUDED.section_id, status = EXCLUDED.status, note = EXCLUDED.note,
             marked_by = EXCLUDED.marked_by, marked_at = now()`,
          [e.studentId, sectionId, p.date, e.status, e.note, auth.userId],
        );
      }
      await tx.query(
        `INSERT INTO attendance_sessions (school_id, section_id, date, marked_by) VALUES (app_current_school(), $1,$2,$3)
         ON CONFLICT (section_id, date) DO UPDATE SET marked_by = EXCLUDED.marked_by, marked_at = now()`,
        [sectionId, p.date, auth.userId],
      );
      const counts = p.entries.reduce((a: Record<string, number>, e) => ({ ...a, [e.status]: (a[e.status] ?? 0) + 1 }), {});
      await audit(tx, auth, {
        action: before.length ? 'attendance.update' : 'attendance.mark', entity: 'section', entityId: sectionId,
        before: before.length ? { count: before.length } : undefined, after: { date: p.date, ...counts },
      });
      return { ok: true, ...counts };
    });
  }

  async report(auth: SchoolAuth, sectionId: string, month: string) {
    if (!isMonth(month)) throw badRequest('Use YYYY-MM');
    return this.db.tenant(auth.schoolId, async (tx) => {
      if (!this.seesAll(auth) && !(can(auth, 'attendance.mark') && (await this.assigned(tx, auth, sectionId)))) throw forbidden();
      const sec = await tx.one(`SELECT sec.name AS "sectionName", c.name AS "className" FROM sections sec JOIN classes c ON c.id = sec.class_id WHERE sec.id = $1`, [sectionId]);
      if (!sec) throw notFound('Section not found');
      const { first, last } = monthRange(month);
      const days = (await tx.query(`SELECT to_char(date,'YYYY-MM-DD') AS d FROM attendance_sessions WHERE section_id = $1 AND date BETWEEN $2 AND $3 ORDER BY date`, [sectionId, first, last])).map((r) => r.d);
      const students = await tx.query(
        `SELECT s.id, s.full_name AS "fullName", s.student_code AS "studentCode", e.roll_no AS "rollNo"
         FROM enrollments e JOIN students s ON s.id = e.student_id WHERE e.section_id = $1 AND e.status = 'active'
         ORDER BY NULLIF(regexp_replace(e.roll_no, '\\D', '', 'g'), '')::int NULLS LAST, s.full_name`,
        [sectionId],
      );
      const marks = await tx.query(
        `SELECT student_id, to_char(date,'YYYY-MM-DD') AS d, status FROM student_attendance WHERE section_id = $1 AND date BETWEEN $2 AND $3`,
        [sectionId, first, last],
      );
      const byStudent = new Map<string, Record<string, string>>();
      for (const m of marks) {
        if (!byStudent.has(m.student_id)) byStudent.set(m.student_id, {});
        byStudent.get(m.student_id)![m.d] = m.status;
      }
      const holidays = await tx.query(`SELECT to_char(date,'YYYY-MM-DD') AS date, name FROM holidays WHERE date BETWEEN $1 AND $2 ORDER BY date`, [first, last]);
      return {
        section: sec, month, days, holidays,
        students: students.map((s) => {
          const d = byStudent.get(s.id) ?? {};
          const c = { present: 0, absent: 0, late: 0, leave: 0 } as Record<string, number>;
          for (const v of Object.values(d)) c[v]++;
          const total = c.present + c.absent + c.late + c.leave;
          return { ...s, days: d, ...c, total, percent: pct(c.present, c.late, total) };
        }),
      };
    });
  }

  async student(auth: SchoolAuth, studentId: string, month?: string) {
    return this.db.tenant(auth.schoolId, async (tx) => {
      const st = await tx.one(`SELECT id FROM students WHERE id = $1`, [studentId]);
      if (!st) throw notFound('Student not found');
      if (!this.seesAll(auth)) {
        const mine = await tx.one(
          `SELECT 1 FROM enrollments e JOIN teacher_assignments ta ON ta.section_id = e.section_id WHERE e.student_id = $1 AND e.status = 'active' AND ta.user_id = $2`,
          [studentId, auth.userId],
        );
        if (!mine || !can(auth, 'attendance.mark')) throw forbidden();
      }
      return this.studentSummary(tx, studentId, month);
    });
  }

  /** Attendance for the current academic year (or this year's records if none is set) + the chosen month. */
  async studentSummary(tx: Tx, studentId: string, month?: string) {
    const year = await tx.one(`SELECT to_char(start_date,'YYYY-MM-DD') AS start_date, to_char(end_date,'YYYY-MM-DD') AS end_date FROM academic_years WHERE is_current LIMIT 1`);
    const today = await schoolToday(tx);
    const from = year ? year.start_date : `${today.slice(0, 4)}-01-01`;
    const to = year ? year.end_date : today;
    const c = await tx.one(
      `SELECT count(*) FILTER (WHERE status='present') p, count(*) FILTER (WHERE status='absent') a, count(*) FILTER (WHERE status='late') l, count(*) FILTER (WHERE status='leave') v
       FROM student_attendance WHERE student_id = $1 AND date BETWEEN $2 AND $3`,
      [studentId, from, to],
    );
    const m = month && isMonth(month) ? month : today.slice(0, 7);
    const { first, last } = monthRange(m);
    const daysRows = await tx.query(
      `SELECT to_char(date,'YYYY-MM-DD') AS date, status, note FROM student_attendance WHERE student_id = $1 AND date BETWEEN $2 AND $3 ORDER BY date`,
      [studentId, first, last],
    );
    const recentAbsences = await tx.query(
      `SELECT to_char(date,'YYYY-MM-DD') AS date, status, note FROM student_attendance WHERE student_id = $1 AND status IN ('absent','late','leave') ORDER BY date DESC LIMIT 10`,
      [studentId],
    );
    const present = n(c!.p), absent = n(c!.a), late = n(c!.l), leave = n(c!.v);
    const total = present + absent + late + leave;
    return { present, absent, late, leave, total, percent: pct(present, late, total), month: m, days: daysRows, recentAbsences };
  }

  // ---------- Staff ----------
  async staffDay(auth: SchoolAuth, dateParam?: string) {
    if (!can(auth, 'attendance.manage') && !can(auth, 'attendance.read')) throw forbidden();
    return this.db.tenant(auth.schoolId, async (tx) => {
      const { date, today } = await this.resolveDate(tx, dateParam);
      const rows = await tx.query(
        `SELECT s.id, s.full_name AS "fullName", s.employee_code AS "employeeCode", s.designation, s.phone, a.status, a.note
         FROM staff s LEFT JOIN staff_attendance a ON a.staff_id = s.id AND a.date = $1
         WHERE s.joining_date <= $1 AND (s.leaving_date IS NULL OR s.leaving_date >= $1) AND s.status <> 'left'
         ORDER BY s.full_name`,
        [date],
      );
      const holiday = await tx.one(`SELECT name FROM holidays WHERE date = $1`, [date]);
      return { date, today, holiday: holiday?.name ?? null, staff: rows, canEdit: can(auth, 'attendance.manage') && !holiday && date <= today };
    });
  }

  async markStaff(auth: SchoolAuth, input: unknown) {
    if (!can(auth, 'attendance.manage')) throw forbidden();
    const p = parse(markStaffAttendanceSchema, input);
    return this.db.tenant(auth.schoolId, async (tx) => {
      const today = await schoolToday(tx);
      if (p.date > today) throw badRequest('Attendance cannot be marked for a future date');
      const holiday = await tx.one(`SELECT name FROM holidays WHERE date = $1`, [p.date]);
      if (holiday) throw badRequest(`${p.date} is a holiday (${holiday.name})`);
      const ids = (await tx.query(`SELECT id FROM staff WHERE id = ANY($1::uuid[])`, [p.entries.map((e) => e.staffId)])).map((r) => r.id);
      if (ids.length !== new Set(p.entries.map((e) => e.staffId)).size) throw badRequest('Some staff were not found');
      for (const e of p.entries) {
        await tx.query(
          `INSERT INTO staff_attendance (school_id, staff_id, date, status, note, marked_by) VALUES (app_current_school(), $1,$2,$3,$4,$5)
           ON CONFLICT (staff_id, date) DO UPDATE SET status = EXCLUDED.status, note = EXCLUDED.note, marked_by = EXCLUDED.marked_by, marked_at = now()`,
          [e.staffId, p.date, e.status, e.note, auth.userId],
        );
      }
      await audit(tx, auth, { action: 'attendance.staff', entity: 'staff_attendance', after: { date: p.date, count: p.entries.length } });
      return { ok: true };
    });
  }

  async staffReport(auth: SchoolAuth, month: string) {
    if (!can(auth, 'attendance.manage') && !can(auth, 'attendance.read') && !can(auth, 'payroll.prepare')) throw forbidden();
    if (!isMonth(month)) throw badRequest('Use YYYY-MM');
    return this.db.tenant(auth.schoolId, async (tx) => {
      const { first, last } = monthRange(month);
      const rows = await tx.query(
        `SELECT s.id, s.full_name AS "fullName", s.employee_code AS "employeeCode", s.designation,
                count(a.*) FILTER (WHERE a.status='present') present, count(a.*) FILTER (WHERE a.status='absent') absent,
                count(a.*) FILTER (WHERE a.status='late') late, count(a.*) FILTER (WHERE a.status='leave') leave,
                count(a.*) FILTER (WHERE a.status='half_day') "halfDay"
         FROM staff s LEFT JOIN staff_attendance a ON a.staff_id = s.id AND a.date BETWEEN $1 AND $2
         WHERE s.joining_date <= $2 AND (s.leaving_date IS NULL OR s.leaving_date >= $1)
         GROUP BY s.id ORDER BY s.full_name`,
        [first, last],
      );
      return {
        month,
        staff: rows.map((r) => ({ ...r, present: n(r.present), absent: n(r.absent), late: n(r.late), leave: n(r.leave), halfDay: n(r.halfDay) })),
      };
    });
  }

  // ---------- Holidays ----------
  listHolidays(auth: SchoolAuth) {
    return this.db.tenant(auth.schoolId, (tx) => tx.query(`SELECT to_char(date,'YYYY-MM-DD') AS date, name FROM holidays ORDER BY date DESC LIMIT 200`));
  }

  async addHoliday(auth: SchoolAuth, input: unknown) {
    const p = parse(holidaySchema, input);
    return this.db.tenant(auth.schoolId, async (tx) => {
      const used = await tx.one(`SELECT 1 FROM student_attendance WHERE date = $1 LIMIT 1`, [p.date]);
      if (used) throw badRequest('Attendance is already marked on this date');
      await tx.query(
        `INSERT INTO holidays (school_id, date, name) VALUES (app_current_school(), $1, $2) ON CONFLICT (school_id, date) DO UPDATE SET name = EXCLUDED.name`,
        [p.date, p.name],
      );
      await audit(tx, auth, { action: 'holiday.add', entity: 'holiday', after: p });
      return { ok: true };
    });
  }

  async removeHoliday(auth: SchoolAuth, date: string) {
    if (!isDate(date)) throw badRequest('Invalid date');
    return this.db.tenant(auth.schoolId, async (tx) => {
      await tx.query(`DELETE FROM holidays WHERE date = $1`, [date]);
      await audit(tx, auth, { action: 'holiday.remove', entity: 'holiday', after: { date } });
      return { ok: true };
    });
  }

  async dashboard(tx: Tx) {
    const today = await schoolToday(tx);
    const s = await tx.one(
      `SELECT count(*) FILTER (WHERE status='present') p, count(*) FILTER (WHERE status='absent') a, count(*) FILTER (WHERE status='late') l,
              count(*) FILTER (WHERE status='leave') v FROM student_attendance WHERE date = $1`,
      [today],
    );
    const secs = await tx.one(
      `SELECT count(*) AS total, count(ses.*) AS marked FROM sections sec LEFT JOIN attendance_sessions ses ON ses.section_id = sec.id AND ses.date = $1
       WHERE EXISTS (SELECT 1 FROM enrollments e WHERE e.section_id = sec.id AND e.status = 'active')`,
      [today],
    );
    const st = await tx.one(`SELECT count(*) FILTER (WHERE status IN ('present','late','half_day')) p, count(*) AS t FROM staff_attendance WHERE date = $1`, [today]);
    const holiday = await tx.one(`SELECT name FROM holidays WHERE date = $1`, [today]);
    const present = n(s!.p), absent = n(s!.a), late = n(s!.l), leave = n(s!.v);
    return {
      date: today, holiday: holiday?.name ?? null,
      present, absent, late, leave, percent: pct(present, late, present + absent + late + leave),
      markedSections: n(secs!.marked), totalSections: n(secs!.total),
      staffPresent: n(st!.p), staffMarked: n(st!.t),
    };
  }
}
