// Super Admin editing E2E: runs after run.js (school al-noor exists).
const { chromium } = require('playwright-core');
const fs = require('fs');
const path = require('path');
const BASE = process.env.BASE_URL || 'http://localhost:3000';
const OUT = process.env.SHOTS_DIR || path.join(__dirname, 'shots');
fs.mkdirSync(OUT, { recursive: true });
const step = (m) => console.log('✓', m);
const see = (p, t) => p.getByText(t, { exact: false }).first().waitFor({ timeout: 10000 });

async function signIn(p, password) {
  await p.goto(`${BASE}/platform/login`);
  await p.getByLabel('Email').fill('admin@platform.local');
  await p.getByLabel('Password').fill(password);
  await p.getByRole('button', { name: /Sign in/ }).click();
  await p.waitForURL(/\/platform$/);
}

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => console.log('PAGE ERROR', e.message));
  await signIn(p, 'SuperAdmin2026');

  // Edit a plan
  await p.getByRole('button', { name: /^Edit plan / }).first().click();
  const d = p.getByRole('dialog');
  await d.getByLabel('Monthly price (Rs.)').fill('4500');
  await d.getByLabel('Max active students').fill('750');
  await d.getByRole('button', { name: 'Save plan' }).click();
  await see(p, 'Plan saved');
  await see(p, 'Rs. 4,500');
  step('Plan price and student limit edited');

  // Manage school: details
  await p.getByRole('button', { name: /Manage Al-Noor/ }).click();
  const m = p.getByRole('dialog');
  await m.getByLabel('School name').fill('Al-Noor Public School & College');
  await m.getByLabel('Phone').fill('0423-5551234');
  await m.getByRole('button', { name: 'Save details' }).click();
  await see(p, 'School details saved');
  step('School name and phone edited');

  // Subscription: paid yearly
  await m.getByRole('tab', { name: 'Subscription' }).click();
  await m.getByLabel('Billing').selectOption('yearly');
  await m.getByLabel('Status').selectOption('active');
  await m.getByLabel('From').fill('2026-12-01');
  const until = await m.getByLabel('Until').inputValue();
  if (until !== '2027-11-30') throw new Error(`Yearly end date wrong: ${until}`);
  await m.getByRole('button', { name: 'Save subscription' }).click();
  await see(p, 'Subscription saved · school is active');
  await m.getByText('History').waitFor();
  await p.screenshot({ path: `${OUT}/b0-platform-subscription.png` });
  step('Subscription set to yearly, active until 30 Nov 2027 (history kept)');

  // Owner password reset
  await m.getByRole('tab', { name: 'Owner login' }).click();
  await m.getByLabel('New password for owner@alnoor.pk').fill('AlNoorOwner2027');
  await m.getByRole('button', { name: 'Set password' }).click();
  await see(p, 'Password changed');
  await m.getByRole('button', { name: /close/i }).first().click().catch(() => p.keyboard.press('Escape'));
  await see(p, 'Al-Noor Public School & College');
  step('Owner password reset by Super Admin');

  // Owner signs in with the new password, then puts the old one back for other E2E files
  const o = await (await browser.newContext()).newPage();
  await o.goto(`${BASE}/login`);
  await o.getByLabel('School code').fill('al-noor');
  await o.getByLabel('Email').fill('owner@alnoor.pk');
  await o.getByLabel('Password').fill('AlNoorOwner2027');
  await o.getByRole('button', { name: 'Sign in' }).click();
  await o.waitForURL('**/dashboard');
  step('Owner signs in with the new password');
  await p.keyboard.press('Escape');
  await p.getByRole('button', { name: /Manage Al-Noor/ }).click();
  await p.getByRole('dialog').getByRole('tab', { name: 'Owner login' }).click();
  await p.getByRole('dialog').getByLabel('New password for owner@alnoor.pk').fill('AlNoorOwner2026');
  await p.getByRole('dialog').getByRole('button', { name: 'Set password' }).click();
  await see(p, 'Password changed');
  await p.keyboard.press('Escape');

  // Own password
  await p.getByRole('button', { name: 'Password' }).click();
  const pd = p.getByRole('dialog');
  await pd.getByLabel('Current password').fill('SuperAdmin2026');
  await pd.locator('input[autocomplete="new-password"]').first().fill('SuperAdmin2027');
  await pd.getByLabel('Confirm new password').fill('SuperAdmin2027x');
  await see(p, 'not the same');
  await pd.getByLabel('Confirm new password').fill('SuperAdmin2027');
  await pd.getByRole('button', { name: 'Change password' }).click();
  await see(p, 'Password changed');
  await p.getByRole('button', { name: 'Sign out' }).click();
  await signIn(p, 'SuperAdmin2027');
  step('Super Admin changes own password and signs in with it');
  // restore
  await p.getByRole('button', { name: 'Password' }).click();
  await p.getByRole('dialog').getByLabel('Current password').fill('SuperAdmin2027');
  await p.getByRole('dialog').locator('input[autocomplete="new-password"]').first().fill('SuperAdmin2026');
  await p.getByRole('dialog').getByLabel('Confirm new password').fill('SuperAdmin2026');
  await p.getByRole('dialog').getByRole('button', { name: 'Change password' }).click();
  await see(p, 'Password changed');

  await browser.close();
  console.log('\nPLATFORM EDIT E2E PASSED');
})().catch((e) => { console.error(e); process.exit(1); });
