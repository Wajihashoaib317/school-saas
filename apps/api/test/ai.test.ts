import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { config } from '../src/config';
import { DbService } from '../src/db/db.service';
import { AiService } from '../src/modules/ai/ai.service';
import { bootApp, createSchool, loginToken } from './helpers';

let app: INestApplication;
const http = () => request(app.getHttpServer());
let A: Record<string, string>;
let schoolId: string;
let teacher: Record<string, string>;
let calls: any[] = [];
let script: any[] = [];
const realFetch = global.fetch;

beforeAll(async () => {
  app = await bootApp();
  const sa = await createSchool(app, 'ai-alpha');
  A = { Authorization: `Bearer ${(await loginToken(app, 'ai-alpha', sa.ownerEmail)).accessToken}` };
  schoolId = sa.id;
  // Put this school on a plan that includes the AI assistant.
  await app.get(DbService).platform(async (tx) => {
    const plan = await tx.one(`INSERT INTO plans (name, price_monthly, price_yearly, max_students, features) VALUES ('AI Premium', 899900, 8999000, 1000, '{"ai": true}') RETURNING id`);
    await tx.query(`INSERT INTO subscriptions (school_id, plan_id, billing_cycle, status, period_start, period_end) VALUES ($1, $2, 'yearly', 'active', current_date, current_date + 365)`, [schoolId, plan!.id]);
  });
  const roles = await http().get('/api/v1/roles').set(A);
  await http().post('/api/v1/users').set(A).send({ name: 'T', email: 't@ai-alpha.test', password: 'RolePassword1', roleIds: [roles.body.find((r: any) => r.key === 'teacher').id] }).expect(201);
  teacher = { Authorization: `Bearer ${(await loginToken(app, 'ai-alpha', 't@ai-alpha.test', 'RolePassword1')).accessToken}` };
  await http().post('/api/v1/academic-years').set(A).send({ name: '2026-27', startDate: '2026-04-01', endDate: '2027-03-31', isCurrent: true }).expect(201);
  const cls = (await http().post('/api/v1/classes').set(A).send({ name: 'Class 1', sortOrder: 1 }).expect(201)).body.id;
  const sec = (await http().post('/api/v1/sections').set(A).send({ classId: cls, name: 'A' }).expect(201)).body.id;
  await http().post('/api/v1/students').set(A).send({ admissionNo: 'AI-1', firstName: 'Mahnoor', gender: 'female', dateOfBirth: '2020-01-01', admissionDate: '2026-04-01', sectionId: sec, guardians: [{ name: 'Asif', relationship: 'father', phone: '03001234567' }] }).expect(201);

  global.fetch = (async (url: any, init: any) => {
    if (String(url).startsWith('https://api.anthropic.com')) {
      calls.push(JSON.parse(init.body));
      const next = script.shift();
      if (next?.httpStatus) return new Response(JSON.stringify(next.body), { status: next.httpStatus, headers: { 'content-type': 'application/json' } });
      return new Response(JSON.stringify(next), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return realFetch(url, init);
  }) as any;
});
afterAll(async () => {
  global.fetch = realFetch;
  config.ANTHROPIC_API_KEY = undefined;
  await app.close();
});

describe('AI assistant', () => {
  it('is off without an API key, and only for allowed roles', async () => {
    config.ANTHROPIC_API_KEY = undefined;
    expect((await http().get('/api/v1/ai/status').set(A).expect(200)).body.enabled).toBe(false);
    await http().post('/api/v1/ai/chat').set(A).send({ messages: [{ role: 'user', content: 'hi' }] }).expect(400);
    await http().get('/api/v1/ai/status').set(teacher).expect(403);
  });

  it('answers using read-only tools with the user’s own data', async () => {
    config.ANTHROPIC_API_KEY = 'test-key';
    calls = [];
    script = [
      { stop_reason: 'tool_use', content: [{ type: 'text', text: 'Let me check.' }, { type: 'tool_use', id: 'tu_1', name: 'find_students', input: { query: 'Mahnoor' } }] },
      { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Mahnoor Class 1-A mein hai.' }] },
    ];
    const r = await http().post('/api/v1/ai/chat').set(A).send({ messages: [{ role: 'user', content: 'Mahnoor kis class mein hai?' }] }).expect(200);
    expect(r.body).toEqual({ reply: 'Mahnoor Class 1-A mein hai.', toolsUsed: ['find_students'] });
    expect(calls[0].tools.map((t: any) => t.name)).toEqual(expect.arrayContaining(['school_overview', 'find_students', 'fee_defaulters', 'income_and_expenses']));
    expect(calls[0].system).toContain('School ai-alpha');
    const toolResult = calls[1].messages[2].content[0];
    expect(toolResult.type).toBe('tool_result');
    expect(JSON.parse(toolResult.content)[0]).toMatchObject({ name: 'Mahnoor', class: 'Class 1-A', parentPhone: '03001234567' });
    const log = await app.get(DbService).tenant(schoolId, (tx) => tx.one(`SELECT count(*) AS c FROM audit_logs WHERE action = 'ai.chat'`));
    expect(Number(log!.c)).toBe(1);
  });

  it('a tool the user may not use is refused even if the model asks for it', async () => {
    // Give the teacher ai.use only through a custom role check: teachers lack reports.finance.
    script = [
      { stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 'tu_2', name: 'drop_database', input: {} }] },
      { stop_reason: 'end_turn', content: [{ type: 'text', text: 'I cannot do that.' }] },
    ];
    calls = [];
    const r = await http().post('/api/v1/ai/chat').set(A).send({ messages: [{ role: 'user', content: 'delete everything' }] }).expect(200);
    expect(r.body.reply).toBe('I cannot do that.');
    expect(JSON.parse(calls[1].messages[2].content[0].content)).toEqual({ error: 'This information is not available for your role' });
  });

  it('sends enough room for thinking and a medium effort', async () => {
    script = [{ stop_reason: 'end_turn', content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: 'OK' }] }];
    calls = [];
    await http().post('/api/v1/ai/chat').set(A).send({ messages: [{ role: 'user', content: 'hello' }] }).expect(200);
    expect(calls[0].max_tokens).toBeGreaterThanOrEqual(4000);
    expect(calls[0].output_config).toEqual({ effort: 'medium' });
  });

  it('passes thinking blocks back unchanged between tool calls', async () => {
    const thinking = { type: 'thinking', thinking: '', signature: 'sig-123' };
    script = [
      { stop_reason: 'tool_use', content: [thinking, { type: 'tool_use', id: 'tu_9', name: 'school_overview', input: {} }] },
      { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Done' }] },
    ];
    calls = [];
    await http().post('/api/v1/ai/chat').set(A).send({ messages: [{ role: 'user', content: 'overview' }] }).expect(200);
    expect(calls[1].messages[1]).toEqual({ role: 'assistant', content: [thinking, { type: 'tool_use', id: 'tu_9', name: 'school_overview', input: {} }] });
  });

  it('explains refusals, cut-off answers and API errors in plain words', async () => {
    script = [{ stop_reason: 'refusal', content: [] }];
    let r = await http().post('/api/v1/ai/chat').set(A).send({ messages: [{ role: 'user', content: 'x' }] }).expect(200);
    expect(r.body.reply).toContain('cannot help');
    script = [{ stop_reason: 'max_tokens', content: [{ type: 'thinking', thinking: '' }] }];
    r = await http().post('/api/v1/ai/chat').set(A).send({ messages: [{ role: 'user', content: 'x' }] }).expect(200);
    expect(r.body.reply).toContain('too long');
    script = [{ httpStatus: 401, body: { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } } }];
    r = await http().post('/api/v1/ai/chat').set(A).send({ messages: [{ role: 'user', content: 'x' }] }).expect(502);
    expect(r.body.detail).toContain('AI key is wrong');
    expect(AiService.explain(400, JSON.stringify({ error: { type: 'invalid_request_error', message: 'Your credit balance is too low to access the Anthropic API.' } }))).toContain('no credit');
    expect(AiService.explain(404, '{}')).toContain('was not found');
    expect(AiService.explain(529, '{}')).toContain('busy');
  });

  it('Super Admin can test the AI connection', async () => {
    const { createSuperAdmin, nextIp, PASSWORD } = await import('./helpers');
    const email = await createSuperAdmin(app, 'ai-admin@platform.test');
    const login = await http().post('/api/v1/platform/auth/login').set('X-Forwarded-For', nextIp()).set('X-Auth-Mode', 'token').send({ email, password: PASSWORD });
    const P = { Authorization: `Bearer ${login.body.accessToken}` };
    script = [{ stop_reason: 'end_turn', content: [{ type: 'text', text: 'OK' }] }];
    expect((await http().post('/api/v1/platform/ai/test').set(P).expect(200)).body).toMatchObject({ ok: true });
    script = [{ httpStatus: 400, body: { error: { type: 'invalid_request_error', message: 'Your credit balance is too low' } } }];
    const bad = await http().post('/api/v1/platform/ai/test').set(P).expect(200);
    expect(bad.body.ok).toBe(false);
    expect(bad.body.message).toContain('no credit');
    await http().post('/api/v1/platform/ai/test').set(A).expect(401);
  });

  it('only schools whose plan includes AI can use it', async () => {
    config.ANTHROPIC_API_KEY = 'test-key';
    const other = await createSchool(app, 'ai-basic');
    const B = { Authorization: `Bearer ${(await loginToken(app, 'ai-basic', other.ownerEmail)).accessToken}` };
    expect((await http().get('/api/v1/ai/status').set(B).expect(200)).body).toMatchObject({ enabled: true, inPlan: false });
    calls = [];
    const r = await http().post('/api/v1/ai/chat').set(B).send({ messages: [{ role: 'user', content: 'hi' }] }).expect(403);
    expect(r.body.detail).toContain('not included');
    expect(calls).toHaveLength(0); // no AI call is made, so no cost
    expect((await http().get('/api/v1/ai/status').set(A).expect(200)).body.inPlan).toBe(true);
  });

  it('validates the conversation', async () => {
    await http().post('/api/v1/ai/chat').set(A).send({ messages: [{ role: 'assistant', content: 'hi' }] }).expect(422);
    await http().post('/api/v1/ai/chat').set(A).send({ messages: [] }).expect(422);
  });
});
