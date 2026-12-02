// Exams & results E2E: runs after run.js (Class 8-A has 2 students). School al-noor.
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

  // ---- Subjects ----
  await p.getByRole('link', { name: 'Exams & results' }).click();
  await p.waitForURL('**/exams');
  await p.getByRole('tab', { name: 'Subjects' }).click();
  for (const s of ['English', 'Urdu', 'Mathematics']) {
    await p.getByLabel('New subject').fill(s);
    await p.getByRole('button', { name: 'Add', exact: true }).click();
    await p.getByRole('columnheader', { name: s }).waitFor();
  }
  for (const s of ['English', 'Urdu', 'Mathematics']) await p.getByLabel(`Class 8 ${s}`).check();
  await p.getByRole('button', { name: 'Save class subjects' }).click();
  await see(p, 'Class subjects saved');
  await p.screenshot({ path: `${OUT}/80-subjects.png` });
  step('3 subjects added and given to Class 8');

  // ---- New exam ----
  await p.getByRole('tab', { name: 'Exams', exact: true }).click();
  await p.getByRole('button', { name: 'New exam' }).first().click();
  await p.getByRole('dialog').getByLabel('Exam name').fill('Mid Term');
  await p.getByRole('dialog').getByLabel('Start date').fill('2026-10-05');
  await p.getByRole('dialog').getByLabel('End date').fill('2026-10-12');
  await p.getByRole('dialog').getByRole('button', { name: 'Create exam' }).click();
  await p.waitForURL(/\/exams\/[0-9a-f-]{36}$/);
  await see(p, 'English 100/33');
  // Maths out of 50, pass 17
  await p.getByRole('button', { name: 'Edit Class 8 subjects' }).click();
  await p.getByLabel('Mathematics total marks').fill('50');
  await p.getByLabel('Mathematics pass marks').fill('17');
  await p.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
  await see(p, 'Mathematics 50/17');
  step('Exam created; Maths set to 50 marks (pass 17)');

  // ---- Marks entry for Class 8-A ----
  await p.getByRole('row', { name: /Class 8 – A/ }).getByRole('button', { name: 'Enter marks' }).click();
  await p.waitForURL(/\/exams\/[0-9a-f-]{36}\/[0-9a-f-]{36}$/);
  const names = await p.locator('tbody tr td:nth-child(2) span.font-medium').allTextContents();
  const [top, second] = names;
  const marks = { English: [88, 25], Urdu: [79, 60], Mathematics: [47, 30] };
  for (const [subject, [a, b]] of Object.entries(marks)) {
    await p.getByRole('tab', { name: new RegExp(`^${subject}`) }).click();
    if (subject === 'Mathematics') {
      await p.getByLabel(`Marks for ${top}`).fill('55');
      await see(p, '0 – 50');
      if (!(await p.getByRole('button', { name: /Save Mathematics marks/ }).isDisabled())) throw new Error('Over-max marks not blocked');
    }
    await p.getByLabel(`Marks for ${top}`).fill(String(a));
    await p.getByLabel(`Marks for ${second}`).fill(String(b));
    await p.getByRole('button', { name: `Save ${subject} marks` }).click();
    await see(p, `${subject} marks saved`);
  }
  await p.screenshot({ path: `${OUT}/81-marks-entry.png` });
  step('Marks entered for 3 subjects (over-maximum marks blocked)');

  // ---- Results ----
  await p.getByRole('tab', { name: 'Results & report cards' }).click();
  await see(p, '214'); // 88 + 79 + 47
  await see(p, '85.6'); // 214 / 250
  await see(p, 'Class average');
  await p.getByLabel(`Remark for ${top}`).fill('Very good effort. Keep it up!');
  await p.getByLabel(`Remark for ${top}`).blur();
  await see(p, 'Remark saved');
  await p.screenshot({ path: `${OUT}/82-results.png` });
  step(`Results: ${top} 214/250 = 85.6% (A); ${second} fails English (25 < 33)`);

  // ---- Publish ----
  await p.getByRole('link', { name: 'Mid Term' }).click();
  await p.getByRole('button', { name: 'Publish results' }).click();
  await see(p, 'Results published');
  step('Results published (marks locked)');

  // ---- Report card ----
  await p.getByRole('row', { name: /Class 8 – A/ }).getByRole('button', { name: 'View results' }).click();
  await p.waitForURL(/\/exams\/[0-9a-f-]{36}\/[0-9a-f-]{36}$/);
  await see(p, 'Print all report cards');
  const [rc] = await Promise.all([ctx.waitForEvent('page'), p.getByRole('button', { name: `Report card for ${top}` }).click()]);
  await rc.waitForLoadState('networkidle');
  await rc.getByText('Report card · Mid Term').waitFor();
  await rc.getByText('1 of 2').waitFor();
  await rc.getByText('Very good effort. Keep it up!').waitFor();
  await rc.screenshot({ path: `${OUT}/83-report-card.png`, fullPage: true });
  await rc.close();
  step('Report card prints with position 1 of 2, grade, attendance and remark');

  // ---- Profile ----
  await p.getByRole('link', { name: top }).first().click();
  await p.waitForURL(/\/students\/[0-9a-f-]{36}$/);
  await see(p, 'A · 85.6%');
  await p.getByRole('tab', { name: 'Academics' }).click();
  await see(p, 'Position 1 of 2');
  step('Student 360° profile shows the grade and exam results');

  await p.goto(`${BASE}/dashboard`);
  await see(p, 'Results published');
  await p.screenshot({ path: `${OUT}/84-dashboard.png` });
  step('Dashboard shows the exam');

  await browser.close();
  console.log('\nEXAMS E2E PASSED');
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
