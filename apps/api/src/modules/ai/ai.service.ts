import { Injectable, Logger } from '@nestjs/common';
import { z } from 'zod';
import { DbService } from '../../db/db.service';
import { audit } from '../../common/audit';
import { SchoolAuth, can } from '../../common/auth';
import { AppError, badRequest, parse } from '../../common/errors';
import { config } from '../../config';
import { AttendanceService } from '../attendance/attendance.service';
import { FeesService } from '../fees/fees.service';
import { FinanceService } from '../finance/finance.service';
import { PayrollService } from '../staff/payroll.service';
import { StudentsService } from '../students/students.service';

const rs = (paisa: number | null | undefined) => (paisa == null ? null : Math.round(Number(paisa)) / 100);
const isDate = (s: unknown) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
const MAX_TOOL_ROUNDS = 6;

const chatSchema = z.object({
  messages: z
    .array(z.object({ role: z.enum(['user', 'assistant']), content: z.string().trim().min(1).max(4000) }))
    .min(1)
    .max(20)
    .refine((m) => m.length > 0 && m[m.length - 1].role === 'user', 'The last message must be from the user'),
});

type Tool = {
  name: string;
  description: string;
  input_schema: Record<string, unknown>;
  perms: string[]; // any of
  run: (auth: SchoolAuth, input: any) => Promise<unknown>;
};

/**
 * Takhti assistant: Claude answers questions using read-only tools that run with the asking user's
 * own permissions and tenant. It cannot change data. Money in tool results is in rupees.
 */
@Injectable()
export class AiService {
  private readonly logger = new Logger('AI');
  private tools: Tool[];

  constructor(
    private db: DbService,
    private students: StudentsService,
    private fees: FeesService,
    private attendance: AttendanceService,
    private finance: FinanceService,
    private payroll: PayrollService,
  ) {
    this.tools = [
      {
        name: 'school_overview',
        description: "Today's key numbers: student counts, fee collection (today, this month, outstanding, overdue), attendance today, payroll this month.",
        input_schema: { type: 'object', properties: {} },
        perms: ['dashboard.read'],
        run: (auth) =>
          this.db.tenant(auth.schoolId, async (tx) => {
            const c = await tx.one(
              `SELECT count(*) FILTER (WHERE status='active') active, count(*) FILTER (WHERE status='inactive') inactive, count(*) total FROM students`,
            );
            const out: any = { students: { active: Number(c!.active), inactive: Number(c!.inactive), total: Number(c!.total) } };
            if (can(auth, 'fees.read')) {
              const f = await this.fees.dashboard(tx);
              out.fees = { collectedToday: rs(f.today), collectedThisMonth: rs(f.month), outstanding: rs(f.outstanding), studentsOverdue: f.overdueStudents };
            }
            if (can(auth, 'attendance.read') || can(auth, 'attendance.manage')) {
              const a = await this.attendance.dashboard(tx);
              out.attendanceToday = { date: a.date, holiday: a.holiday, present: a.present + a.late, absent: a.absent, onLeave: a.leave, percent: a.percent, classesMarked: `${a.markedSections}/${a.totalSections}` };
            }
            if (can(auth, 'payroll.prepare') || can(auth, 'payroll.approve')) {
              const m = await tx.one(`SELECT to_char(now() AT TIME ZONE (SELECT timezone FROM schools WHERE id = app_current_school()), 'YYYY-MM') AS p`);
              const p = await this.payroll.dashboard(tx, m!.p);
              out.payroll = { month: p.period, status: p.current?.status ?? 'not prepared', netPay: rs(p.current?.net), activeStaff: p.activeStaff, advancesToRecover: rs(p.advancesDue) };
            }
            return out;
          }),
      },
      {
        name: 'find_students',
        description: 'Search students by name, Student ID (STU-…), admission number or parent phone. Returns up to 10 matches with their id.',
        input_schema: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] },
        perms: ['students.read', 'students.read_assigned'],
        run: async (auth, i) => {
          const r: any = await this.students.list(auth, { q: String(i.query ?? '').slice(0, 100), pageSize: 10 });
          return r.data.map((s: any) => ({ id: s.id, name: s.fullName, studentId: s.studentCode, class: s.className ? `${s.className}-${s.sectionName}` : null, status: s.status, parent: s.guardianName, parentPhone: s.guardianPhone }));
        },
      },
      {
        name: 'student_details',
        description: 'Profile summary of one student (use the id from find_students): class, parents, fee balance, attendance this year, latest exam result.',
        input_schema: { type: 'object', properties: { studentId: { type: 'string' } }, required: ['studentId'] },
        perms: ['students.read', 'students.read_assigned'],
        run: async (auth, i) => {
          if (!/^[0-9a-f-]{36}$/i.test(String(i.studentId))) return { error: 'Use the id from find_students' };
          const p: any = await this.students.profile(auth, i.studentId);
          const cur = p.enrollments?.find((e: any) => e.status === 'active');
          return {
            name: p.student.fullName, studentId: p.student.studentCode, status: p.student.status, admissionDate: p.student.admissionDate,
            class: cur ? `${cur.className}-${cur.sectionName}` : null,
            parents: p.guardians.map((g: any) => ({ name: g.name, relation: g.relationship, phone: g.phone })),
            fees: p.summary.fees ? { status: p.summary.fees.status, outstanding: rs(p.summary.fees.outstanding), overdue: rs(p.summary.fees.overdue) } : 'no access',
            attendance: p.summary.attendance,
            latestResult: p.summary.academics?.latest ?? null,
          };
        },
      },
      {
        name: 'fee_defaulters',
        description: 'Students with unpaid fees (overdue only by default), highest first, with parent phone.',
        input_schema: { type: 'object', properties: { includeNotYetDue: { type: 'boolean' }, limit: { type: 'number' } } },
        perms: ['fees.read', 'payments.collect'],
        run: async (auth, i) => {
          const r: any = await this.finance.defaulters(auth, { overdue: i.includeNotYetDue ? 'false' : 'true' });
          const limit = Math.min(Math.max(Number(i.limit) || 20, 1), 50);
          return {
            count: r.items.length, totalUnpaid: rs(r.total),
            students: r.items.slice(0, limit).map((s: any) => ({ name: s.fullName, studentId: s.studentCode, class: s.className ? `${s.className}-${s.sectionName}` : null, parent: s.guardianName, phone: s.guardianPhone, unpaid: rs(s.outstanding), overdue: rs(s.overdue), oldestDue: s.oldestDue })),
          };
        },
      },
      {
        name: 'income_and_expenses',
        description: 'Money in (fees) and out (expenses, salaries) by month for a date range, with saving or loss. Dates as YYYY-MM-DD.',
        input_schema: { type: 'object', properties: { from: { type: 'string' }, to: { type: 'string' } }, required: ['from', 'to'] },
        perms: ['reports.finance'],
        run: async (auth, i) => {
          if (!isDate(i.from) || !isDate(i.to)) return { error: 'Dates must be YYYY-MM-DD' };
          const r: any = await this.finance.financeReport(auth, { from: i.from, to: i.to });
          return {
            months: r.months.map((m: any) => ({ month: m.month, fees: rs(m.fees), expenses: rs(m.expenses), salaries: rs(m.salaries), balance: rs(m.net) })),
            totals: { fees: rs(r.totals.fees), expenses: rs(r.totals.expenses), salaries: rs(r.totals.salaries), balance: rs(r.totals.net) },
            expensesByCategory: r.expensesByCategory.map((x: any) => ({ category: x.category, amount: rs(x.amount) })),
            feesStillToCollect: rs(r.outstandingFees),
          };
        },
      },
      {
        name: 'fee_collection_by_class',
        description: 'For monthly vouchers in a date range: billed, collected and outstanding per class. Dates as YYYY-MM-DD.',
        input_schema: { type: 'object', properties: { from: { type: 'string' }, to: { type: 'string' } }, required: ['from', 'to'] },
        perms: ['reports.finance', 'fees.read'],
        run: async (auth, i) => {
          if (!isDate(i.from) || !isDate(i.to)) return { error: 'Dates must be YYYY-MM-DD' };
          const r: any = await this.finance.feeCollectionReport(auth, { from: i.from, to: i.to });
          return { classes: r.items.map((x: any) => ({ class: x.className, students: x.students, billed: rs(x.billed), collected: rs(x.collected), outstanding: rs(x.outstanding), collectedPercent: x.percent })), totals: { billed: rs(r.totals.billed), collected: rs(r.totals.collected), outstanding: rs(r.totals.outstanding), collectedPercent: r.totals.percent } };
        },
      },
      {
        name: 'attendance_on_date',
        description: 'Attendance of each class on a date (default today), YYYY-MM-DD.',
        input_schema: { type: 'object', properties: { date: { type: 'string' } } },
        perms: ['attendance.read', 'attendance.manage', 'attendance.mark'],
        run: async (auth, i) => {
          const r: any = await this.attendance.overview(auth, isDate(i.date) ? i.date : undefined);
          return {
            date: r.date, holiday: r.holiday, totals: r.totals, classesMarked: `${r.markedSections}/${r.totalSections}`,
            classes: r.sections.map((s: any) => ({ class: `${s.className}-${s.sectionName}`, students: s.students, marked: s.marked, present: s.present + s.late, absent: s.absent, leave: s.leave })),
          };
        },
      },
    ];
  }

  /** The AI assistant is a plan feature: only schools whose current plan includes it can use it. */
  async inPlan(schoolId: string) {
    const r = await this.db.platform((tx) =>
      tx.one(
        `SELECT COALESCE((p.features->>'ai')::boolean, false) AS ai FROM subscriptions s JOIN plans p ON p.id = s.plan_id
         WHERE s.school_id = $1 ORDER BY s.period_end DESC, s.created_at DESC LIMIT 1`,
        [schoolId],
      ),
    );
    return !!r?.ai;
  }

  async status(auth: SchoolAuth) {
    return { enabled: !!config.ANTHROPIC_API_KEY, inPlan: await this.inPlan(auth.schoolId), model: config.ANTHROPIC_API_KEY ? config.AI_MODEL : null, canUse: can(auth, 'ai.use') };
  }

  private toolsFor(auth: SchoolAuth) {
    return this.tools.filter((t) => t.perms.some((p) => can(auth, p)));
  }

  /** Turns an Anthropic API error into a message a school admin can act on (never includes the key). */
  static explain(status: number, body: string) {
    let type = '';
    let msg = '';
    try {
      const j = JSON.parse(body);
      type = j?.error?.type ?? '';
      msg = String(j?.error?.message ?? '');
    } catch {
      /* not JSON */
    }
    if (status === 401 || type === 'authentication_error') return 'The AI key is wrong. Check ANTHROPIC_API_KEY in the server settings.';
    if (/credit balance|billing|purchase credits/i.test(msg)) return 'The Anthropic account has no credit. Add credit at console.anthropic.com (Billing).';
    if (status === 403 || type === 'permission_error') return 'This AI key is not allowed to use the model. Check the key in console.anthropic.com.';
    if (status === 404 || type === 'not_found_error') return `AI model "${config.AI_MODEL}" was not found. Check AI_MODEL in the server settings.`;
    if (status === 429 || type === 'rate_limit_error') return 'Too many AI questions right now. Please wait a minute and try again.';
    if (status === 529 || type === 'overloaded_error' || status >= 500) return 'The AI service is busy. Please try again in a minute.';
    return `The AI service refused the request${msg ? `: ${msg.slice(0, 200)}` : ''}.`;
  }

  private async callClaude(body: unknown) {
    let r: Response;
    try {
      r = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: { 'x-api-key': config.ANTHROPIC_API_KEY!, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(90_000),
      });
    } catch (e: any) {
      this.logger.error(`Anthropic unreachable: ${e?.message ?? e}`);
      throw new AppError(502, 'Assistant unavailable', 'Could not reach the AI service. Please try again in a minute.');
    }
    if (!r.ok) {
      const text = await r.text();
      this.logger.error(`Anthropic ${r.status}: ${text.slice(0, 300)}`);
      throw new AppError(502, 'Assistant unavailable', AiService.explain(r.status, text));
    }
    return r.json() as Promise<{ content: any[]; stop_reason: string }>;
  }

  /** One small request to check the key, credit and model. Used by the Super Admin console. */
  async selfTest() {
    if (!config.ANTHROPIC_API_KEY) return { ok: false, message: 'ANTHROPIC_API_KEY is not set on the server.' };
    try {
      const res = await this.callClaude({ model: config.AI_MODEL, max_tokens: 1000, output_config: { effort: 'low' }, messages: [{ role: 'user', content: 'Reply with the single word OK.' }] });
      const text = res.content.filter((b) => b.type === 'text').map((b) => b.text).join(' ').trim();
      return { ok: true, model: config.AI_MODEL, message: `AI is working (${config.AI_MODEL}). Reply: ${text.slice(0, 40) || '(empty)'}` };
    } catch (e: any) {
      return { ok: false, model: config.AI_MODEL, message: e?.getResponse?.()?.detail ?? 'AI test failed' };
    }
  }

  async chat(auth: SchoolAuth, input: unknown) {
    if (!config.ANTHROPIC_API_KEY) throw badRequest('The AI assistant is not set up yet. The platform admin needs to add ANTHROPIC_API_KEY.');
    if (!(await this.inPlan(auth.schoolId))) throw new AppError(403, 'Not in your plan', 'The AI assistant is not included in your school’s plan. Ask Takhti to upgrade your plan.');
    const p = parse(chatSchema, input);
    const school = await this.db.tenant(auth.schoolId, (tx) =>
      tx.one(`SELECT name, to_char((now() AT TIME ZONE timezone)::date,'YYYY-MM-DD') AS today FROM schools WHERE id = app_current_school()`),
    );
    const tools = this.toolsFor(auth);
    const system = [
      `You are the Takhti assistant for ${school!.name}, a school in Pakistan. Today is ${school!.today}. The user is ${auth.name}.`,
      'Answer in the language the user writes in (English, Urdu or Roman Urdu). Keep answers short and practical, with numbers as "Rs. 12,500".',
      'Only state facts that come from the tools. If a tool is missing or returns no access, say you cannot see that data for this user. Never guess numbers.',
      'You can only read data. If the user asks you to change something (collect a fee, mark attendance, edit a record), explain where in Takhti they can do it.',
      'Money in tool results is already in rupees. The Pakistani school year usually starts in April.',
    ].join('\n');
    const messages: any[] = p.messages.map((m) => ({ role: m.role, content: m.content }));
    const used: string[] = [];
    for (let round = 0; round <= MAX_TOOL_ROUNDS; round++) {
      const res = await this.callClaude({
        model: config.AI_MODEL,
        // Thinking shares this budget, so leave plenty of room for the answer.
        max_tokens: 8000,
        output_config: { effort: 'medium' },
        system,
        messages,
        tools: round < MAX_TOOL_ROUNDS ? tools.map(({ name, description, input_schema }) => ({ name, description, input_schema })) : undefined,
      });
      const calls = res.content.filter((b) => b.type === 'tool_use');
      if (res.stop_reason === 'refusal') {
        return { reply: 'Sorry, I cannot help with that question. Please ask about fees, attendance, results or accounts.', toolsUsed: used };
      }
      if (res.stop_reason !== 'tool_use' || !calls.length) {
        const reply = res.content.filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim();
        if (!reply && res.stop_reason === 'max_tokens') {
          return { reply: 'That answer was too long. Please ask a shorter or more specific question.', toolsUsed: used };
        }
        await this.db.tenant(auth.schoolId, (tx) => audit(tx, auth, { action: 'ai.chat', entity: 'ai', after: { tools: used, questionLength: p.messages[p.messages.length - 1].content.length } }));
        return { reply: reply || 'Sorry, I could not answer that.', toolsUsed: used };
      }
      messages.push({ role: 'assistant', content: res.content });
      const results = [];
      for (const c of calls) {
        const tool = tools.find((t) => t.name === c.name);
        let content: unknown;
        try {
          content = tool ? await tool.run(auth, c.input ?? {}) : { error: 'This information is not available for your role' };
        } catch (e: any) {
          content = { error: e?.getResponse?.()?.detail ?? 'Could not read this data' };
        }
        used.push(c.name);
        results.push({ type: 'tool_result', tool_use_id: c.id, content: JSON.stringify(content).slice(0, 20_000) });
      }
      messages.push({ role: 'user', content: results });
    }
    return { reply: 'Sorry, that question needed too many steps. Please ask something more specific.', toolsUsed: used };
  }
}
