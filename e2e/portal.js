// Parent portal E2E: runs after run.js, attendance.js and exams.js (Bilal Ahmed has attendance and a published result).
const { chromium } = require('playwright-core');
const fs = require('fs');
const path = require('path');
const BASE = process.env.BASE_URL || 'http://localhost:3000';
const OUT = process.env.SHOTS_DIR || path.join(__dirname, 'shots');
fs.mkdirSync(OUT, { recursive: true });
const step = (m) => console.log('✓', m);
const see = (p, t) => p.getByText(t, { exact: false }).first().waitFor({ timeout: 10000 });

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const staff = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const p = await staff.newPage();
  p.on('pageerror', (e) => console.log('PAGE ERROR', e.message));
  await p.goto(`${BASE}/login`);
  await p.getByLabel('School code').fill('al-noor');
  await p.getByLabel('Email').fill('owner@alnoor.pk');
  await p.getByLabel('Password').fill('AlNoorOwner2026');
  await p.getByRole('button', { name: 'Sign in' }).click();
  await p.waitForURL('**/dashboard');
  await p.goto(`${BASE}/students`);
  await p.getByText('Bilal Ahmed').first().click();
  await p.waitForURL(/\/students\/[0-9a-f-]{36}$/);
  await p.getByRole('tab', { name: /Guardians/ }).click();
  await p.getByRole('button', { name: /Parent portal for/ }).first().click();
  await p.getByRole('button', { name: 'Give portal access' }).click();
  const code = (await p.getByTestId('portal-code').textContent()).trim();
  const phone = (await p.getByRole('dialog').locator('dd.font-mono').nth(1).textContent()).trim();
  const wa = decodeURIComponent(await p.getByRole('link', { name: 'Send on WhatsApp' }).getAttribute('href'));
  if (!wa.includes(code) || !wa.includes('/parent/login')) throw new Error('WhatsApp invite missing code or link');
  await p.screenshot({ path: `${OUT}/a0-portal-invite.png` });
  step(`School gives the parent a code (${phone}) and a ready WhatsApp message`);

  // Parent on a phone
  const mob = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const m = await mob.newPage();
  m.on('pageerror', (e) => console.log('PAGE ERROR (parent)', e.message));
  await m.goto(`${BASE}/parent`);
  await m.waitForURL('**/parent/login**').catch(() => undefined);
  await m.goto(`${BASE}/parent/login`);
  await m.getByRole('tab', { name: 'First time? Use code' }).click();
  await m.getByLabel('School code').fill('al-noor');
  await m.getByLabel('Mobile number').fill(phone);
  await m.getByLabel('Code from school').fill('WRONGCOD');
  await m.getByLabel('New password').fill('Parent2026pass');
  await m.getByLabel('Confirm password').fill('Parent2026pass');
  await m.getByRole('button', { name: 'Set password and open' }).click();
  await see(m, 'code is wrong or has expired');
  await m.getByLabel('Code from school').fill(code);
  await m.getByRole('button', { name: 'Set password and open' }).click();
  await m.waitForURL(/\/parent$/);
  await see(m, 'Bilal Ahmed');
  await see(m, 'Fees due');
  await m.screenshot({ path: `${OUT}/a1-parent-home.png` });
  step('Parent sets a password with the code and sees the child');

  await m.getByRole('tab', { name: 'Attendance' }).click();
  await see(m, 'Recent absences');
  await m.getByRole('tab', { name: 'Results' }).click();
  await see(m, 'Mid Term');
  await m.screenshot({ path: `${OUT}/a2-parent-results.png` });
  const [rc] = await Promise.all([mob.waitForEvent('page'), m.getByRole('button', { name: 'Report card' }).first().click()]);
  await rc.getByText('Report card · Mid Term').waitFor();
  await rc.close();
  step('Parent sees attendance, published result and the report card');

  // Sign out and back in with the password
  await m.getByRole('button', { name: 'Sign out' }).click();
  await m.waitForURL('**/parent/login');
  await m.getByLabel('Password').fill('Parent2026pass');
  await m.getByRole('button', { name: 'Sign in' }).click();
  await m.waitForURL(/\/parent$/);
  await see(m, 'Bilal Ahmed');
  step('Parent signs in again with mobile number and password');

  // Parent cookie cannot open staff pages
  const r = await m.request.get(`${BASE}/api/v1/students`);
  if (r.status() !== 401) throw new Error(`Parent reached staff API: ${r.status()}`);
  step('Parent session cannot reach staff data');

  await browser.close();
  console.log('\nPARENT PORTAL E2E PASSED');
})().catch((e) => { console.error(e); process.exit(1); });
