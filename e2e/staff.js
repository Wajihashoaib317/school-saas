// Staff + payroll E2E: runs after run.js and fees.js (school al-noor).
const { chromium } = require('playwright-core');
const fs = require('fs');
const path = require('path');
const BASE = process.env.BASE_URL || 'http://localhost:3000';
const OUT = process.env.SHOTS_DIR || path.join(__dirname, 'shots');
fs.mkdirSync(OUT, { recursive: true });
const step = (m) => console.log('✓', m);
const expectText = async (p, text) => p.getByText(text, { exact: false }).first().waitFor({ timeout: 10000 });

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

  // ---- Add staff through the form (with validation) ----
  await p.getByRole('link', { name: 'All staff' }).click();
  await p.waitForURL('**/staff');
  await p.getByRole('button', { name: 'Add staff' }).first().click();
  await p.getByRole('button', { name: 'Add staff' }).last().click();
  await expectText(p, 'Please fix the highlighted fields');
  step('Empty staff form shows validation errors');
  const dlg = p.getByRole('dialog');
  await dlg.getByLabel('Full name').fill('Sana Iqbal');
  await dlg.getByLabel('Designation').fill('Senior Teacher');
  await dlg.getByLabel('Department').fill('Science');
  await dlg.getByLabel('Joining date').fill('2024-04-01');
  await dlg.getByLabel('Basic salary').fill('45000');
  await dlg.getByLabel('Phone').fill('03001234567');
  await dlg.getByLabel('CNIC').fill('35202-1234567-1');
  await dlg.getByLabel('Bank name').fill('HBL');
  await dlg.getByLabel('Account no. / IBAN').fill('PK36HABB0000123456789012');
  await dlg.getByRole('button', { name: 'Add staff' }).click();
  await p.waitForURL(/\/staff\/[0-9a-f-]{36}$/);
  await expectText(p, 'EMP-0001');
  step('Staff member added (EMP-0001) and profile opened');

  // ---- Allowances, deductions, advance ----
  await p.getByRole('tab', { name: 'Salary & advances' }).click();
  await p.getByRole('button', { name: 'Edit', exact: true }).last().click();
  let d = p.getByRole('dialog');
  await d.getByRole('button', { name: 'Add' }).first().click();
  await d.getByLabel('Allowances name').fill('House rent');
  await d.getByLabel('Allowances amount').fill('8000');
  await d.getByRole('button', { name: 'Add' }).last().click();
  await d.getByLabel('Deductions name').fill('EOBI');
  await d.getByLabel('Deductions amount').fill('370');
  await d.getByRole('button', { name: 'Save' }).click();
  await expectText(p, 'Applies to payrolls prepared from now on');
  await p.getByRole('button', { name: 'Give advance' }).click();
  d = p.getByRole('dialog');
  await d.getByLabel('Amount (Rs.)').fill('10000');
  await d.getByLabel('Recover per month').fill('2500');
  await d.getByLabel('Reason').fill('Medical');
  await expectText(p, 'About 4 month(s)');
  await d.getByRole('button', { name: 'Save advance' }).click();
  await expectText(p, 'Advance recorded');
  await p.waitForTimeout(500);
  await p.screenshot({ path: `${OUT}/50-staff-profile.png` });
  step('Allowance, deduction and advance saved');

  // ---- Import staff from CSV ----
  const csv = path.join(OUT, 'staff.csv');
  fs.writeFileSync(csv, 'full_name,designation,department,phone,joining_date,basic_salary\nKamran Ali,Clerk,Admin,03111111111,2023-08-01,"28,000"\nHina Shah,Teacher,English,03222222222,2026-12-16,32000\n');
  await p.goto(`${BASE}/staff/import`);
  await p.getByLabel('CSV file').setInputFiles(csv);
  await p.getByRole('button', { name: 'Check file' }).click();
  await expectText(p, '2 valid');
  await p.getByRole('button', { name: /Import 2 staff/ }).click();
  await expectText(p, 'Imported 2 staff');
  await p.goto(`${BASE}/staff`);
  await expectText(p, 'Kamran Ali');
  await p.screenshot({ path: `${OUT}/51-staff-list.png` });
  step('2 staff imported from CSV; list shows 3 staff');

  // ---- Prepare payroll ----
  await p.getByRole('link', { name: 'Payroll' }).click();
  await p.waitForURL('**/payroll');
  await p.getByRole('button', { name: 'Prepare payroll' }).first().click();
  await p.getByRole('dialog').locator('input[type=month]').fill('2026-12');
  await p.getByRole('dialog').getByRole('button', { name: 'Prepare' }).click();
  await p.waitForURL(/\/payroll\/[0-9a-f-]{36}$/);
  // Sana: 45000 + 8000 − 370 − 2500 = 50130; Kamran 28000; Hina joined 16 Dec → 16/31 days of 32000 = 16516.
  await expectText(p, 'Rs. 50,130');
  await expectText(p, '16/31');
  await expectText(p, 'Rs. 16,516');
  step('Payroll prepared: pro-rated new joiner, allowance, EOBI, advance recovery');

  // ---- Adjust: bonus for Kamran ----
  await p.getByRole('button', { name: 'Adjust Kamran Ali' }).click();
  await p.getByRole('dialog').getByLabel('Bonus').fill('2000');
  await p.getByRole('dialog').getByLabel('Note').fill('Exam duty');
  await p.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
  await expectText(p, 'Payslip updated');
  await expectText(p, 'Rs. 30,000');
  await expectText(p, 'Rs. 96,646'); // 50130 + 30000 + 16516
  await p.screenshot({ path: `${OUT}/52-payroll-draft.png` });
  step('Bonus added; totals updated to Rs. 96,646');

  // ---- Approve, then mark paid ----
  await p.getByRole('button', { name: 'Approve' }).click();
  await expectText(p, 'Payroll approved');
  await expectText(p, 'Approved – not paid');
  await p.getByRole('button', { name: 'Mark paid' }).click();
  await p.getByRole('dialog').getByRole('button', { name: 'Mark paid' }).click();
  await expectText(p, 'Payroll marked as paid');
  await p.getByRole('button', { name: 'Recalculate' }).waitFor({ state: 'detached' });
  step('Payroll approved and marked paid; editing locked');

  // ---- Payslip print ----
  const [slip] = await Promise.all([ctx.waitForEvent('page'), p.getByRole('button', { name: 'Print payslip for Sana Iqbal' }).click()]);
  await slip.waitForLoadState('networkidle');
  await slip.getByText('Net pay').first().waitFor();
  await slip.getByText('Advance recovery').first().waitFor();
  await slip.getByText('Advance still to recover: Rs. 7,500').waitFor();
  await slip.screenshot({ path: `${OUT}/53-payslip.png`, fullPage: true });
  await slip.close();
  step('Payslip prints with earnings, deductions and remaining advance');

  // ---- Staff profile reflects recovery; dashboard card ----
  await p.getByRole('link', { name: 'Sana Iqbal' }).click();
  await p.getByRole('tab', { name: 'Salary & advances' }).click();
  await expectText(p, 'Rs. 7,500');
  await p.getByRole('tab', { name: /Payslips/ }).click();
  await expectText(p, 'Dec 2026');
  step('Advance remaining reduced to Rs. 7,500; payslip in staff history');
  await p.goto(`${BASE}/dashboard`);
  await expectText(p, 'Payroll · Dec 2026');
  await expectText(p, 'Rs. 96,646');
  await p.screenshot({ path: `${OUT}/54-dashboard-payroll.png` });
  step('Dashboard shows this month payroll');

  // ---- Mobile view of payroll ----
  await p.setViewportSize({ width: 390, height: 844 });
  await p.goto(`${BASE}/staff`);
  await expectText(p, 'Kamran Ali');
  await p.screenshot({ path: `${OUT}/55-staff-mobile.png` });
  step('Staff list renders on mobile');

  await browser.close();
  console.log('\nSTAFF & PAYROLL E2E PASSED');
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
