// Attendance E2E: runs after run.js (students) and staff.js (staff). School al-noor.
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
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => console.log('PAGE ERROR', e.message));
  await p.goto(`${BASE}/login`);
  await p.getByLabel('School code').fill('al-noor');
  await p.getByLabel('Email').fill('owner@alnoor.pk');
  await p.getByLabel('Password').fill('AlNoorOwner2026');
  await p.getByRole('button', { name: 'Sign in' }).click();
  await p.waitForURL('**/dashboard');

  await p.getByRole('link', { name: 'Mark attendance' }).first().click();
  await p.waitForURL('**/attendance');
  await see(p, 'Not marked');
  await p.screenshot({ path: `${OUT}/70-attendance-overview.png` });
  step('Attendance overview lists classes, none marked yet');

  // Open the first class and mark one student absent and one late.
  await p.locator('a[href^="/attendance/"]').filter({ hasText: /(^|\D)([2-9]|\d{2,}) students/ }).first().click();
  await p.waitForURL(/\/attendance\/[0-9a-f-]{36}/);
  const groups = p.getByRole('radiogroup');
  await groups.first().waitFor();
  const n = await groups.count();
  if (n < 2) throw new Error('E2E needs a class with 2+ students');
  const firstName = (await groups.nth(0).getAttribute('aria-label')).replace('Attendance for ', '');
  const secondName = (await groups.nth(1).getAttribute('aria-label')).replace('Attendance for ', '');
  await p.getByRole('radio', { name: `Absent ${firstName}` }).click();
  await p.getByRole('radio', { name: `Late ${secondName}` }).click();
  await see(p, 'Absent: 1');
  await p.getByRole('button', { name: 'Save attendance' }).click();
  await see(p, 'Attendance saved');
  await see(p, 'Inform parents of absent students');
  const wa = await p.getByRole('link', { name: 'WhatsApp' }).first().getAttribute('href');
  if (!wa.startsWith('https://wa.me/92') || !decodeURIComponent(wa).includes(firstName)) throw new Error(`Bad WhatsApp link ${wa}`);
  await p.screenshot({ path: `${OUT}/71-attendance-marked.png` });
  step(`Marked ${firstName} absent and ${secondName} late; WhatsApp message ready for the parent`);

  // Monthly register
  await p.getByRole('tab', { name: 'Monthly register' }).click();
  await p.locator('table span', { hasText: /^A$/ }).first().waitFor();
  await p.screenshot({ path: `${OUT}/72-attendance-register.png` });
  step('Monthly register shows the absence');

  // Back to overview: class marked
  await p.goto(`${BASE}/attendance`);
  await see(p, 'Marked');
  await see(p, '1 absent');
  step('Overview shows the class as marked');

  // Student profile tab
  await p.goto(`${BASE}/students`);
  await p.getByText(firstName).first().click();
  await p.waitForURL(/\/students\/[0-9a-f-]{36}$/);
  await see(p, '1 absent');
  await p.getByRole('tab', { name: 'Attendance' }).click();
  await see(p, 'Recent absences');
  await p.screenshot({ path: `${OUT}/73-student-attendance.png` });
  step('Student 360° profile shows attendance % and a calendar');

  // Staff attendance
  await p.goto(`${BASE}/attendance/staff`);
  const staffGroups = p.getByRole('radiogroup');
  await staffGroups.first().waitFor();
  const staffName = (await staffGroups.first().getAttribute('aria-label')).replace('Attendance for ', '');
  await p.getByRole('radio', { name: `Half day ${staffName}` }).click();
  await p.getByRole('button', { name: 'Save staff attendance' }).click();
  await see(p, 'Staff attendance saved');
  await p.getByRole('tab', { name: 'Monthly summary' }).click();
  await see(p, staffName);
  step('Staff attendance saved with a half day; monthly summary shown');

  // Dashboard
  await p.goto(`${BASE}/dashboard`);
  await see(p, 'Attendance today');
  await see(p, 'classes marked');
  await p.screenshot({ path: `${OUT}/74-dashboard-attendance.png` });
  step('Dashboard shows today’s attendance');

  // Mobile marking screen
  await p.setViewportSize({ width: 390, height: 844 });
  await p.goto(`${BASE}/attendance`);
  await p.locator('a[href^="/attendance/"]').filter({ hasText: 'Marked' }).first().click();
  await p.getByRole('radiogroup').first().waitFor();
  await p.screenshot({ path: `${OUT}/75-attendance-mobile.png` });
  step('Marking screen works on a phone');

  await browser.close();
  console.log('\nATTENDANCE E2E PASSED');
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
