import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { config } from '../src/config';
import { DbService } from '../src/db/db.service';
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
      return new Response(JSON.stringify(script.shift()), { status: 200, headers: { 'content-type': 'application/json' } });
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

  it('validates the conversation', async () => {
    await http().post('/api/v1/ai/chat').set(A).send({ messages: [{ role: 'assistant', content: 'hi' }] }).expect(422);
    await http().post('/api/v1/ai/chat').set(A).send({ messages: [] }).expect(422);
  });
});
