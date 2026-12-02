// AI assistant page E2E (without an AI key the page explains how to switch it on).
const { chromium } = require('playwright-core');
const BASE = process.env.BASE_URL || 'http://localhost:3000';
(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const p = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  p.on('pageerror', (e) => console.log('PAGE ERROR', e.message));
  await p.goto(`${BASE}/login`);
  await p.getByLabel('School code').fill('al-noor');
  await p.getByLabel('Email').fill('owner@alnoor.pk');
  await p.getByLabel('Password').fill('AlNoorOwner2026');
  await p.getByRole('button', { name: 'Sign in' }).click();
  await p.waitForURL('**/dashboard');
  await p.getByRole('link', { name: 'AI assistant' }).click();
  await p.getByText('not switched on yet').waitFor();
  console.log('✓ AI assistant menu item and "not switched on" state');
  await browser.close();
  console.log('\nAI PAGE E2E PASSED');
})().catch((e) => { console.error(e); process.exit(1); });
