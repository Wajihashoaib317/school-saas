import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { createApp } from '../src/app.factory';
import { DbService } from '../src/db/db.service';
import { PlatformService } from '../src/modules/platform/platform.service';
import { hashPassword } from '../src/common/crypto';

export const PASSWORD = 'Str0ngPassw0rd!';
let ipCounter = 1;
/** Each simulated client gets its own IP so per-IP login rate limits don't interfere between tests. */
export const nextIp = () => `10.0.${Math.floor(ipCounter / 250)}.${(ipCounter++ % 250) + 1}`;

export async function bootApp() {
  const app = await createApp();
  await app.init();
  return app;
}

export async function ensurePlan(app: INestApplication) {
  const db = app.get(DbService);
  const row = await db.platform((tx) =>
    tx.one(
      `INSERT INTO plans (name, price_monthly, price_yearly, max_students) VALUES ('Test Plan', 0, 0, 1000)
       ON CONFLICT (name) DO UPDATE SET name = EXCLUDED.name RETURNING id`,
    ),
  );
  return row!.id as string;
}

export async function createSchool(app: INestApplication, slug: string) {
  const planId = await ensurePlan(app);
  const school = await app.get(PlatformService).createSchool(null, {
    name: `School ${slug}`,
    slug,
    planId,
    ownerName: `Owner ${slug}`,
    ownerEmail: `owner@${slug}.test`,
    ownerPassword: PASSWORD,
  });
  return { ...school, ownerEmail: `owner@${slug}.test` };
}

export async function createSuperAdmin(app: INestApplication, email = 'super@platform.test') {
  await app.get(DbService).platform(async (tx) =>
    tx.query(
      `INSERT INTO platform_users (name, email, password_hash) VALUES ('Super', $1, $2) ON CONFLICT (email) DO NOTHING`,
      [email, await hashPassword(PASSWORD)],
    ),
  );
  return email;
}

/** Logs in and returns a supertest agent that carries the auth cookies and the CSRF header. */
export async function loginAgent(app: INestApplication, school: string, email: string, password = PASSWORD) {
  const ip = nextIp();
  const agent = request.agent(app.getHttpServer());
  const res = await agent.post('/api/v1/auth/login').set('X-Forwarded-For', ip).send({ school, email, password });
  if (res.status !== 200) throw new Error(`login failed ${res.status} ${JSON.stringify(res.body)}`);
  return { agent, ip, body: res.body, cookies: res.headers['set-cookie'] as unknown as string[] };
}

/** Bearer-token client (as a mobile app would use). */
export async function loginToken(app: INestApplication, school: string, email: string, password = PASSWORD) {
  const res = await request(app.getHttpServer())
    .post('/api/v1/auth/login')
    .set('X-Forwarded-For', nextIp())
    .set('X-Auth-Mode', 'token')
    .send({ school, email, password });
  if (res.status !== 200) throw new Error(`login failed ${res.status} ${JSON.stringify(res.body)}`);
  return res.body as { accessToken: string; refreshToken: string; user: any; permissions: string[] };
}

export const XHR = { 'X-Requested-With': 'XMLHttpRequest' };
