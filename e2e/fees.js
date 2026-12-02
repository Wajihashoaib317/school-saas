// Fee module E2E: runs after run.js (Al-Noor with 6 students in Classes 7-9).
const { chromium } = require('playwright-core');
const BASE = process.env.BASE_URL || 'http://localhost:3000';
const OUT = process.env.SHOTS_DIR || require('path').join(__dirname, 'shots');
require('fs').mkdirSync(OUT, { recursive: true });
const step = (m) => console.log('✓', m);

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

  // ---- Fee heads ----
  await p.goto(`${BASE}/fees/setup`);
  for (const [name, freq] of [['Tuition fee', 'monthly'], ['Admission fee', 'one_time'], ['Exam fee', 'annual']]) {
    await p.getByRole('button', { name: 'Add fee head' }).click();
    await p.getByLabel('Name').fill(name);
    await p.getByLabel('Charged').selectOption(freq);
    await p.getByRole('button', { name: 'Save', exact: true }).click();
    await p.getByText('Fee head saved').first().waitFor();
    await p.waitForTimeout(300);
  }
  step('Fee heads created via UI');

  // ---- Class fee structure ----
  await p.getByRole('tab', { name: 'Class fee structure' }).click();
  await p.waitForFunction(() => !document.querySelector('input[aria-label="Class 7 Tuition fee"]')?.disabled);
  const fees = { 'Class 7': ['3500', '8000', '1500'], 'Class 8': ['4500', '10000', '2000'], 'Class 9': ['5000', '10000', '2000'] };
  for (const [cls, [t, a, e]] of Object.entries(fees)) {
    await p.getByLabel(`${cls} Tuition fee`).fill(t);
    await p.getByLabel(`${cls} Admission fee`).fill(a);
    await p.getByLabel(`${cls} Exam fee`).fill(e);
  }
  await p.getByRole('button', { name: 'Save fee structure' }).click();
  await p.getByText('Fee structure saved').waitFor();
  await p.screenshot({ path: `${OUT}/30-fee-structure.png` });
  step('Class fee structure saved');

  // ---- Settings ----
  await p.getByRole('tab', { name: 'Settings' }).click();
  await p.getByLabel('Late fee (Rs.)').fill('300');
  await p.getByLabel('Note printed on vouchers').fill('Pay at the school counter (9am–1pm) or HBL A/C 1234-5678-9012');
  await p.getByRole('button', { name: 'Save settings' }).click();
  await p.getByText('Fee settings saved').waitFor();
  step('Fee settings saved');

  // ---- Sibling discount for Sara (profile → Fees tab) ----
  await p.goto(`${BASE}/students`);
  await p.getByText('Sara Khan').first().click();
  await p.waitForURL(/\/students\/[0-9a-f-]{36}$/);
  await p.getByRole('tab', { name: 'Fees' }).click();
  await p.getByRole('button', { name: 'Add', exact: true }).click();
  await p.getByLabel('Type').selectOption('sibling');
  await p.getByRole('textbox', { name: 'Percent' }).fill('25');
  await p.getByLabel('Reason').fill('Sibling of Ahmed Khan');
  await p.getByLabel('From').fill('2026-04-01');
  await p.getByRole('button', { name: 'Add', exact: true }).last().click();
  await p.getByText('Concession added').waitFor();
  step('Sibling discount added from the student profile');

  // ---- Generate vouchers ----
  await p.goto(`${BASE}/fees/invoices`);
  await p.getByRole('button', { name: 'Generate vouchers' }).first().click();
  await p.getByLabel('Fee month').last().fill('2026-12');
  await p.getByRole('button', { name: 'Preview' }).click();
  await p.getByText('New vouchers').waitFor();
  await p.waitForTimeout(400);
  await p.screenshot({ path: `${OUT}/31-generate-preview.png` });
  await p.getByRole('button', { name: /Create 6 vouchers/ }).click();
  await p.getByText('6 vouchers created').waitFor();
  await p.waitForTimeout(600);
  await p.screenshot({ path: `${OUT}/32-vouchers-list.png` });
  step('6 vouchers generated (preview, then create)');

  // ---- Fee counter ----
  await p.goto(`${BASE}/fees/collect`);
  await p.getByLabel('Find student').fill('Ahmed');
  await p.getByRole('button', { name: /Ahmed Khan/ }).click();
  await p.getByText('Total outstanding').waitFor();
  const amount = p.getByLabel('Amount (Rs.)');
  await amount.fill('99999');
  await p.getByText('More than outstanding').waitFor();
  await amount.fill('3000');
  await p.waitForTimeout(300);
  await p.screenshot({ path: `${OUT}/33-fee-counter.png` });
  await p.getByRole('button', { name: /Receive Rs\. 3,000/ }).click();
  await p.getByText('Rs. 3,000 received').waitFor();
  step('Fee counter: overpayment blocked, Rs. 3,000 received');

  const [receiptTab] = await Promise.all([ctx.waitForEvent('page'), p.getByRole('button', { name: 'Print receipt' }).click()]);
  await receiptTab.getByText('Fee receipt').waitFor();
  await receiptTab.getByText('Three Thousand Rupees Only').waitFor();
  await receiptTab.waitForTimeout(400);
  await receiptTab.screenshot({ path: `${OUT}/34-receipt.png`, fullPage: true });
  step('Printable receipt with amount in words');

  // ---- Student fees tab ----
  await p.goto(`${BASE}/students`);
  await p.getByText('Ahmed Khan').first().click();
  await p.waitForURL(/\/students\/[0-9a-f-]{36}$/);
  await p.getByText('Fee status').waitFor();
  await p.getByRole('tab', { name: 'Fees' }).click();
  await p.getByText('Total paid').waitFor();
  await p.waitForTimeout(500);
  await p.screenshot({ path: `${OUT}/35-student-fees-tab.png` });
  await p.getByRole('button', { name: 'Ledger' }).click();
  await p.getByText(/Payment RCT-000001/).waitFor();
  step('Student 360° Fees tab: status, vouchers, payments, ledger');

  const [voucherTab] = await Promise.all([ctx.waitForEvent('page'), p.getByRole('button', { name: 'Vouchers (1)' }).click().then(() => p.getByRole('button', { name: 'Print voucher' }).first().click())]);
  await voucherTab.getByText('Fee voucher · Parent copy').waitFor();
  await voucherTab.waitForTimeout(400);
  await voucherTab.screenshot({ path: `${OUT}/36-voucher.png`, fullPage: true });
  step('Printable voucher (parent + school copy)');

  // ---- Dashboard ----
  await p.goto(`${BASE}/dashboard`);
  await p.getByText("Today's collection").waitFor();
  await p.getByText('Rs. 3,000').first().waitFor();
  await p.waitForTimeout(500);
  await p.screenshot({ path: `${OUT}/37-dashboard-fees.png`, fullPage: true });
  step('Dashboard shows real fee collection');

  // ---- Payments list + reverse ----
  await p.goto(`${BASE}/fees/payments`);
  await p.getByText('RCT-000001').waitFor();
  await p.getByRole('button', { name: 'Reverse' }).click();
  await p.getByLabel('Reason').fill('Entered for wrong student');
  await p.getByRole('button', { name: 'Reverse payment' }).click();
  await p.getByText('RCT-000001 reversed').waitFor();
  step('Payment reversed from the payments list');

  await browser.close();
  console.log('\nFEES E2E PASSED');
})().catch((e) => {
  console.error('FEES E2E FAILED:', e.message);
  process.exit(1);
});
