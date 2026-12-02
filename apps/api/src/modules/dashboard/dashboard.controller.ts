import { Controller, Get } from '@nestjs/common';
import { Auth, Perm, SchoolAuth, can } from '../../common/auth';
import { DbService } from '../../db/db.service';
import { FeesService } from '../fees/fees.service';
import { PayrollService } from '../staff/payroll.service';
import { AttendanceService } from '../attendance/attendance.service';
import { ExamsService } from '../exams/exams.service';
import { FinanceService } from '../finance/finance.service';

@Controller('dashboard')
export class DashboardController {
  constructor(private db: DbService, private fees: FeesService, private payroll: PayrollService, private attendance: AttendanceService, private exams: ExamsService, private finance: FinanceService) {}

  @Get()
  @Perm('dashboard.read')
  async summary(@Auth() auth: SchoolAuth) {
    const showStudents = can(auth, 'students.read');
    return this.db.tenant(auth.schoolId, async (tx) => {
      const counts = await tx.one(
        `SELECT count(*)::int AS total,
                count(*) FILTER (WHERE status = 'active')::int AS active,
                count(*) FILTER (WHERE status = 'inactive')::int AS inactive,
                count(*) FILTER (WHERE status = 'withdrawn')::int AS withdrawn,
                count(*) FILTER (WHERE status = 'graduated')::int AS graduated,
                count(*) FILTER (WHERE admission_date >= date_trunc('month', (now() AT TIME ZONE (SELECT timezone FROM schools WHERE id = app_current_school()))::date))::int AS "newThisMonth",
                count(*) FILTER (WHERE status = 'active' AND gender = 'male')::int AS male,
                count(*) FILTER (WHERE status = 'active' AND gender = 'female')::int AS female
         FROM students`,
      );
      const byClass = await tx.query(
        `SELECT c.name AS "className", count(e.id)::int AS students
         FROM classes c LEFT JOIN enrollments e ON e.class_id = c.id AND e.status = 'active'
         LEFT JOIN students s ON s.id = e.student_id AND s.status = 'active'
         GROUP BY c.id ORDER BY c.sort_order, c.name`,
      );
      const staff = await tx.one(`SELECT count(*) FILTER (WHERE status = 'active')::int AS active FROM users`);
      const plan = await tx.one(
        `SELECT p.name, p.max_students AS "maxStudents", sub.status, to_char(sub.period_end,'YYYY-MM-DD') AS "periodEnd"
         FROM subscriptions sub JOIN plans p ON p.id = sub.plan_id WHERE sub.school_id = app_current_school()
         ORDER BY sub.period_end DESC LIMIT 1`,
      );
      const setup = await tx.one(
        `SELECT (SELECT count(*)::int FROM academic_years WHERE is_current) AS "currentYear",
                (SELECT count(*)::int FROM classes) AS classes, (SELECT count(*)::int FROM sections) AS sections`,
      );
      const recent = showStudents
        ? await tx.query(
            `SELECT s.id, s.full_name AS "fullName", s.student_code AS "studentCode", to_char(s.admission_date,'YYYY-MM-DD') AS "admissionDate",
                    c.name AS "className", sec.name AS "sectionName"
             FROM students s LEFT JOIN enrollments e ON e.student_id = s.id AND e.status = 'active'
             LEFT JOIN classes c ON c.id = e.class_id LEFT JOIN sections sec ON sec.id = e.section_id
             ORDER BY s.created_at DESC LIMIT 6`,
          )
        : [];
      const alerts: { level: 'warning' | 'info'; message: string }[] = [];
      if (!setup!.currentYear) alerts.push({ level: 'warning', message: 'No current academic year is set. Add one in Settings → Academic years.' });
      if (!setup!.sections) alerts.push({ level: 'warning', message: 'No classes/sections yet. Add them in Settings → Classes & sections.' });
      if (plan?.maxStudents && counts!.active >= plan.maxStudents * 0.9) {
        alerts.push({ level: 'warning', message: `You are using ${counts!.active} of ${plan.maxStudents} student seats on your plan.` });
      }
      if (plan?.status === 'trial') alerts.push({ level: 'info', message: `Trial ends on ${plan.periodEnd}.` });
      const fees = can(auth, 'fees.read') ? await this.fees.dashboard(tx) : null;
      if (fees && fees.overdueStudents > 0) alerts.unshift({ level: 'warning', message: `${fees.overdueStudents} student(s) have overdue fees.` });
      let payroll = null;
      if (can(auth, 'payroll.prepare') || can(auth, 'payroll.approve')) {
        const m = await tx.one(`SELECT to_char(now() AT TIME ZONE (SELECT timezone FROM schools WHERE id = app_current_school()), 'YYYY-MM') AS p`);
        payroll = await this.payroll.dashboard(tx, m!.p);
        if (payroll.current?.status === 'draft' && can(auth, 'payroll.approve')) {
          alerts.push({ level: 'info', message: `Payroll for ${m!.p} is waiting for approval.` });
        }
      }
      const attendance = can(auth, 'attendance.read') || can(auth, 'attendance.manage') ? await this.attendance.dashboard(tx) : null;
      if (attendance && !attendance.holiday && attendance.totalSections > attendance.markedSections) {
        alerts.push({ level: 'info', message: `Attendance not marked yet for ${attendance.totalSections - attendance.markedSections} class(es) today.` });
      }
      const exam = can(auth, 'exams.read') || can(auth, 'exams.manage') ? await this.exams.dashboard(tx) : null;
      const expenses = can(auth, 'expenses.read') || can(auth, 'expenses.manage') ? await this.finance.dashboard(tx) : null;
      return {
        students: showStudents ? counts : null,
        fees,
        payroll,
        attendance,
        exam,
        expenses,
        byClass: showStudents ? byClass : [],
        staffActive: staff!.active,
        plan,
        recentAdmissions: recent,
        alerts,
        // Modules not built yet are reported as such; the dashboard never shows invented numbers.
        modules: { fees: true, payroll: true, attendance: true },
      };
    });
  }
}
