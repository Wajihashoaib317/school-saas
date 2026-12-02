// Bank statement import E2E: runs after run.js and fees.js (school al-noor has open vouchers).
const { chromium } = require('playwright-core');
const fs = require('fs');
const path = require('path');
const BASE = process.env.BASE_URL || 'http://localhost:3000';
const OUT = process.env.SHOTS_DIR || path.join(__dirname, 'shots');
fs.mkdirSync(OUT, { recursive: true });
const step = (m) => console.log('✓', m);
const see = (p, t) => p.getByText(t, { exact: false }).first().waitFor({ timeout: 10000 });
const fmt = (paisa) => (paisa / 100).toLocaleString('en-PK');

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

  // ---- Choose the school bank in Fee setup ----
  await p.goto(`${BASE}/fees/setup`);
  await p.getByRole('tab', { name: 'Settings' }).click();
  await p.getByLabel('Bank / wallet').selectOption('meezan');
  await p.getByLabel('Account title').fill('Al-Noor Public School');
  await p.getByLabel('Account no. / IBAN / wallet no.').fill('0101-0105678901');
  await p.getByRole('button', { name: 'Save settings' }).click();
  await see(p, 'Fee settings saved');
  step('School bank (Meezan) saved in fee settings');

  // Open vouchers to "pay" — read through the same signed-in session.
  const open = await (await ctx.request.get(`${BASE}/api/v1/invoices?status=open&pageSize=50`)).json();
  const due = open.data.filter((i) => i.total - i.paid > 0);
  const byStudent = new Map();
  for (const i of due) if (!byStudent.has(i.studentId)) byStudent.set(i.studentId, i);
  const [a, b, c] = [...byStudent.values()];
  if (!a || !b || !c) throw new Error('E2E needs 3 students with open vouchers');
  const amt = (i) => (i.total - i.paid) / 100;

  // ---- A statement like an internet-banking export: account details on top, then the table ----
  const csv = [
    'MEEZAN BANK LIMITED,,,,,',
    'Account Statement,,,,,',
    'Account Title:,AL-NOOR PUBLIC SCHOOL,,,,',
    ',,,,,',
    'Transaction Date,Value Date,Description,Cheque/Ref No,Debit,Credit,Balance',
    `01-Dec-2026,01-Dec-2026,IBFT FROM M ASLAM REF ${a.studentCode.replace('-', ' ')},FT26001,,"${amt(a).toLocaleString('en-US')}.00",100000`,
    `02-Dec-2026,02-Dec-2026,RAAST P2P fee voucher ${b.invoiceNo},FT26002,,${amt(b)},110000`,
    '02-Dec-2026,02-Dec-2026,IBFT FROM SOMEONE,FT26003,,1500,111500',
    '03-Dec-2026,03-Dec-2026,K-ELECTRIC BILL PAYMENT,FT26004,"25,000.00",,86500',
  ].join('\n');
  const file = path.join(OUT, 'meezan-dec.csv');
  fs.writeFileSync(file, csv);

  await p.getByRole('link', { name: 'Bank statement' }).click();
  await p.waitForURL('**/fees/bank');
  // The school bank is pre-selected.
  await p.waitForFunction(() => document.querySelector('select[aria-label="Bank"]')?.value === 'meezan', null, { timeout: 8000 });
  await p.getByLabel('Statement file').setInputFiles(file);
  await p.getByRole('button', { name: 'Read statement' }).click();
  await p.waitForURL(/\/fees\/bank\/[0-9a-f-]{36}$/);
  await see(p, '2 matched to students');
  await see(p, `Add 2 payments (Rs. ${fmt(a.total - a.paid + b.total - b.paid)})`);
  await see(p, 'by Student ID');
  await see(p, 'by voucher no.');
  await p.screenshot({ path: `${OUT}/60-bank-review.png` });
  step('Statement read: header rows skipped, withdrawal skipped, 2 deposits matched (Student ID, voucher no.)');

  // ---- The unknown deposit: choose the student by hand ----
  await p.getByRole('button', { name: 'Choose student for FT26003' }).click();
  await p.getByRole('dialog').getByLabel('Find student').fill(c.studentName.split(' ')[0]);
  await p.getByRole('dialog').getByRole('button', { name: new RegExp(c.studentName) }).first().click();
  await see(p, 'ready to post');
  step('Unrecognised deposit assigned to a student by hand');

  // ---- Post ----
  await p.getByRole('button', { name: /Add 3 payments/ }).click();
  await see(p, '3 payment(s) added');
  await p.getByRole('tab', { name: /Posted/ }).click();
  await see(p, 'RCT-');
  await p.screenshot({ path: `${OUT}/61-bank-posted.png` });
  step('3 deposits added as payments with receipt numbers');

  // ---- Payments list shows them with the bank reference ----
  await p.goto(`${BASE}/fees/payments`);
  await p.getByRole('button', { name: 'This month' }).click();
  await see(p, 'FT26001');
  await see(p, 'FT26003');
  step('Payments list shows the bank deposits with their bank reference');

  // ---- Upload the same statement again: nothing is added twice ----
  await p.goto(`${BASE}/fees/bank`);
  await p.getByLabel('Statement file').setInputFiles(file);
  await p.getByRole('button', { name: 'Read statement' }).click();
  await p.waitForURL(/\/fees\/bank\/[0-9a-f-]{36}$/);
  await p.getByRole('tab', { name: /Ignored \/ duplicate/ }).click();
  await see(p, 'Already posted from an earlier statement');
  if (await p.getByRole('button', { name: /Add \d+ payment/ }).count()) throw new Error('Duplicate statement offered payments again');
  step('Same statement uploaded again: deposits recognised as already posted');

  // ---- Voucher shows bank details and the reference to write ----
  const inv = due.find((i) => ![a.studentId, b.studentId, c.studentId].includes(i.studentId)) ?? a;
  await p.goto(`${BASE}/print/invoice/${inv.id}`);
  await see(p, 'Pay online / bank');
  await see(p, '0101-0105678901');
  await p.screenshot({ path: `${OUT}/62-voucher-bank.png`, fullPage: true });
  step('Voucher prints the school bank account and asks parents to write the Student ID');

  await browser.close();
  console.log('\nBANK IMPORT E2E PASSED');
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
