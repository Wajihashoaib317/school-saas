// Expenses & reports E2E: runs after fees.js / staff.js (school al-noor has payments and payroll).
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
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => console.log('PAGE ERROR', e.message));
  await p.goto(`${BASE}/login`);
  await p.getByLabel('School code').fill('al-noor');
  await p.getByLabel('Email').fill('owner@alnoor.pk');
  await p.getByLabel('Password').fill('AlNoorOwner2026');
  await p.getByRole('button', { name: 'Sign in' }).click();
  await p.waitForURL('**/dashboard');

  await p.getByRole('link', { name: 'Expenses' }).click();
  await p.waitForURL('**/expenses');
  await p.getByRole('button', { name: 'Add expense' }).first().click();
  const d = p.getByRole('dialog');
  await d.getByRole('button', { name: 'Save expense' }).click();
  await d.getByText('Required').first().waitFor();
  await d.getByLabel('Category', { exact: true }).selectOption({ label: 'Utilities (electricity, gas, water)' });
  await d.getByLabel('Amount (Rs.)').fill('12,500');
  await d.getByLabel('Paid to').fill('LESCO');
  await d.getByLabel('Paid by').selectOption('bank');
  await d.getByLabel('Details').fill('Electricity bill November');
  await d.getByRole('button', { name: 'Save expense' }).click();
  await see(p, 'Expense saved (EXP-000001)');
  await see(p, 'Rs. 12,500');
  await p.getByRole('button', { name: 'Add expense' }).first().click();
  await p.getByRole('dialog').getByLabel('New category').fill('Security guard');
  await p.getByRole('dialog').getByRole('button', { name: 'Add', exact: true }).click();
  await p.getByRole('dialog').getByLabel('Category', { exact: true }).locator('option', { hasText: 'Security guard' }).waitFor({ state: 'attached' });
  await p.getByRole('dialog').getByLabel('Amount (Rs.)').fill('3000');
  await p.getByRole('dialog').getByLabel('Details').fill('Wrong entry');
  await p.getByRole('dialog').getByRole('button', { name: 'Save expense' }).click();
  await see(p, 'EXP-000002');
  await p.getByRole('row', { name: /EXP-000002/ }).getByRole('button', { name: 'Cancel' }).click();
  await p.getByRole('dialog').getByLabel('Reason').fill('Entered twice');
  await p.getByRole('dialog').getByRole('button', { name: 'Cancel expense' }).click();
  await see(p, 'Expense cancelled');
  const [dl] = await Promise.all([p.waitForEvent('download'), p.getByRole('button', { name: 'Excel' }).click()]);
  const csv = fs.readFileSync(await dl.path(), 'utf8');
  if (!csv.includes('LESCO') || !csv.includes('12500')) throw new Error('CSV export missing data');
  await p.screenshot({ path: `${OUT}/90-expenses.png` });
  step('Expenses: validation, new category, cancel entry, Excel export');

  await p.getByRole('link', { name: 'Reports' }).click();
  await p.waitForURL('**/reports');
  await see(p, 'Fees received');
  await see(p, 'Salaries paid');
  await p.screenshot({ path: `${OUT}/91-report-finance.png` });
  step('Income & expenses report (fees, expenses, salaries, balance)');

  await p.getByRole('tab', { name: 'Fee collection by class' }).click();
  await see(p, 'Collected %');
  step('Fee collection by class report');

  await p.getByRole('tab', { name: 'Fee defaulters & reminders' }).click();
  await p.getByLabel('Which students').selectOption('all');
  const link = p.getByRole('link', { name: /WhatsApp reminder to/ }).first();
  await link.waitFor();
  const href = decodeURIComponent(await link.getAttribute('href'));
  if (!href.startsWith('https://wa.me/92') || !href.includes('baqaya') || !href.includes('Meezan')) throw new Error(`Bad reminder ${href}`);
  await p.screenshot({ path: `${OUT}/92-defaulters.png` });
  step('Defaulters list with ready WhatsApp fee reminders (incl. school bank)');

  await p.goto(`${BASE}/dashboard`);
  await see(p, 'Expenses this month');
  step('Dashboard shows this month’s expenses');

  await browser.close();
  console.log('\nFINANCE E2E PASSED');
})().catch((e) => { console.error(e); process.exit(1); });
