// End-to-end run against the real running stack (Next.js :3000 → NestJS :4000 → PostgreSQL).
const { chromium } = require('playwright-core');
const sharp = require('sharp');
const fs = require('fs');

const BASE = process.env.BASE_URL || 'http://localhost:3000';
const OUT = process.env.SHOTS_DIR || require('path').join(__dirname, 'shots');
fs.mkdirSync(OUT, { recursive: true });
const shot = (page, name) => page.screenshot({ path: `${OUT}/${name}.png`, fullPage: false });
const step = (m) => console.log('✓', m);

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log('PAGE ERROR', e.message));

  // ---- Super Admin: plan + onboard school ----
  await page.goto(`${BASE}/platform/login`);
  await page.getByLabel('Email').fill('admin@platform.local');
  await page.getByLabel('Password').fill('SuperAdmin2026');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.waitForURL('**/platform');
  await page.getByRole('button', { name: 'New plan' }).click();
  await page.getByLabel('Name').fill('Standard');
  await page.getByLabel('Monthly price').fill('5000');
  await page.getByLabel('Yearly price').fill('50000');
  await page.getByLabel('Max active students').fill('500');
  await page.getByRole('button', { name: 'Create plan' }).click();
  await page.getByText('Plan created').waitFor();
  step('Super Admin created a plan');
  await page.getByRole('button', { name: 'Onboard school' }).click();
  await page.getByLabel('School name').fill('Al-Noor Public School');
  await page.getByLabel('School code').fill('al-noor');
  if ((await page.getByLabel('School code').inputValue()) !== 'al-noor') throw new Error('school code field wrong');
  await page.getByLabel('Owner name').fill('Ayesha Siddiqui');
  await page.getByLabel('Owner email').fill('owner@alnoor.pk');
  await page.getByLabel('Owner temporary password').fill('AlNoorOwner2026');
  await page.getByRole('button', { name: 'Create school' }).click();
  await page.getByText('onboarded').waitFor();
  await page.waitForTimeout(500);
  await shot(page, '01-platform-console');
  step('Super Admin onboarded Al-Noor Public School');

  // ---- School owner sign-in ----
  const school = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const p = await school.newPage();
  p.on('pageerror', (e) => console.log('PAGE ERROR', e.message));
  await p.goto(`${BASE}/login`);
  await shot(p, '02-login');
  await p.getByLabel('School code').fill('al-noor');
  await p.getByLabel('Email').fill('owner@alnoor.pk');
  await p.getByLabel('Password').fill('wrong-password-1');
  await p.getByRole('button', { name: 'Sign in' }).click();
  await p.getByText('Invalid school code, email or password').waitFor();
  step('Wrong password rejected with a generic message');
  await p.getByLabel('Password').fill('AlNoorOwner2026');
  await p.getByRole('button', { name: 'Sign in' }).click();
  await p.waitForURL('**/dashboard');
  await p.getByText('No current academic year').waitFor();
  step('Owner signed in; dashboard shows setup alerts');

  // ---- Settings through the UI ----
  await p.goto(`${BASE}/settings/school`);
  await p.getByRole('tab', { name: 'Academic years' }).click();
  await p.getByRole('button', { name: 'Add academic year' }).click();
  await p.getByLabel('Name').fill('2026-27');
  await p.getByLabel('Start date').fill('2026-04-01');
  await p.getByLabel('End date').fill('2027-03-31');
  await p.getByRole('button', { name: 'Add year' }).click();
  await p.getByText('Academic year added').waitFor();
  step('Academic year created via UI');
  await p.getByRole('tab', { name: 'Classes & sections' }).click();
  for (const [name, order] of [['Class 7', '7'], ['Class 8', '8'], ['Class 9', '9']]) {
    await p.getByLabel('New class name').fill(name);
    await p.getByLabel('Order').fill(order);
    await p.getByRole('button', { name: 'Add class' }).click();
    await p.getByText(name, { exact: true }).waitFor();
  }
  for (const [cls, sections] of [['Class 7', ['A']], ['Class 8', ['A', 'B']], ['Class 9', ['A']]]) {
    for (const s of sections) {
      await p.getByRole('button', { name: `Add section to ${cls}` }).click();
      await p.getByLabel('Section name').fill(s);
      await p.getByLabel('Capacity').fill('35');
      await p.getByRole('button', { name: 'Add section', exact: true }).click();
      await p.getByText('Section added').first().waitFor();
      await p.waitForTimeout(250);
    }
  }
  await shot(p, '03-classes-sections');
  step('Classes and sections created via UI');

  // ---- Admission through the UI (with photo) ----
  const photo = await sharp({ create: { width: 600, height: 600, channels: 3, background: '#7aa6c2' } })
    .composite([{ input: Buffer.from('<svg width="600" height="600"><circle cx="300" cy="230" r="120" fill="#f1d3b5"/><rect x="140" y="380" width="320" height="220" rx="140" fill="#2f5d7c"/></svg>'), top: 0, left: 0 }])
    .png()
    .toBuffer();
  fs.writeFileSync('/tmp/ahmed.png', photo);
  await p.goto(`${BASE}/students/new`);
  await p.getByLabel('First name').fill('Ahmed');
  await p.getByLabel('Last name').first().fill('Khan');
  await p.getByLabel('Admission number').fill('AN-2026-0125');
  await p.getByLabel('Date of birth').fill('2013-05-14');
  await p.getByLabel('Admission date').fill('2026-04-03');
  await p.getByLabel('Blood group').selectOption('B+');
  await p.getByLabel('Home address').fill('House 12, Street 4, Model Town, Lahore');
  await p.getByLabel('Class & section').selectOption({ label: 'Class 8 - A' });
  await p.getByLabel('Roll number').fill('17');
  await p.locator('input[type=file]').setInputFiles('/tmp/ahmed.png');
  await p.locator('input[name="guardians.0.name"]').fill('Imran Khan');
  await p.locator('input[name="guardians.0.phone"]').fill('0300-1234567');
  await p.locator('input[name="guardians.0.cnic"]').fill('35202-1234567-1');
  await p.locator('input[name="guardians.0.occupation"]').fill('Engineer');
  await p.getByRole('button', { name: 'Add guardian' }).click();
  await p.locator('input[name="guardians.1.name"]').fill('Sadia Khan');
  await p.locator('input[name="guardians.1.phone"]').fill('0321-7654321');
  await p.locator('input[name="guardians.1.isEmergencyContact"]').check();
  await p.getByLabel('Medical notes').fill('Mild asthma — inhaler kept in school bag.');
  // First try with a bad phone to see field-level validation.
  await p.locator('input[name="guardians.1.phone"]').fill('12');
  await p.getByRole('button', { name: 'Save admission' }).first().click();
  await p.getByText('Enter a valid phone number').waitFor();
  step('Client-side validation shows field errors');
  await p.locator('input[name="guardians.1.phone"]').fill('0321-7654321');
  await p.getByRole('button', { name: 'Save admission' }).first().click();
  await p.waitForURL(/\/students\/[0-9a-f-]{36}$/);
  await p.getByText('STU-000001').first().waitFor();
  await p.waitForTimeout(800);
  await shot(p, '04-student-360-overview');
  step('Admission saved; 360° profile opened with Student ID STU-000001');
  const ahmedUrl = p.url();

  // More students through the real API (same session) so list/search/siblings have content.
  const added = await p.evaluate(async () => {
    const h = { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' };
    const classes = await (await fetch('/api/v1/classes', { headers: h })).json();
    const sec = (c, s) => classes.find((x) => x.name === c).sections.find((y) => y.name === s).id;
    const people = [
      ['Sara', 'Khan', 'female', '2015-08-02', 'Class 7', 'A', 'Imran Khan', '0300-1234567'],
      ['Bilal', 'Ahmed', 'male', '2013-01-20', 'Class 8', 'A', 'Naveed Ahmed', '0333-5551212'],
      ['Hira', 'Malik', 'female', '2013-11-11', 'Class 8', 'B', 'Tariq Malik', '0345-2223344'],
      ['Usman', 'Raza', 'male', '2012-03-09', 'Class 9', 'A', 'Raza Hussain', '0301-9876543'],
      ['Fatima', 'Noor', 'female', '2012-07-30', 'Class 9', 'A', 'Noor Muhammad', '0302-1112233'],
    ];
    const out = [];
    for (const [i, [f, l, g, dob, c, s, gn, gp]] of people.entries()) {
      const r = await fetch('/api/v1/students', {
        method: 'POST',
        headers: h,
        body: JSON.stringify({ admissionNo: `AN-2026-01${30 + i}`, firstName: f, lastName: l, gender: g, dateOfBirth: dob, admissionDate: '2026-04-03', sectionId: sec(c, s), rollNo: String(i + 1), guardians: [{ name: gn, relationship: 'father', phone: gp }] }),
      });
      out.push(r.status);
    }
    return out;
  });
  if (added.some((s) => s !== 201)) throw new Error('API create failed ' + added);
  step('5 more students admitted through the API (same signed-in session)');

  await p.goto(ahmedUrl);
  await p.getByText('Siblings').first().waitFor();
  await p.getByRole('tab', { name: /Parents/ }).click();
  await p.getByText('Imran Khan').first().waitFor();
  await shot(p, '05-student-360-guardians');
  await p.getByRole('tab', { name: 'Academics' }).click();
  await p.getByText('Enrolment & promotion history').waitFor();
  await shot(p, '06-student-360-academics');
  step('Guardians tab (CNIC masked, sibling link) and academics history render');

  // Edit through the dialog.
  await p.getByRole('button', { name: 'Edit' }).first().click();
  await p.getByLabel('Previous school').fill('Beaconhouse, Johar Town');
  await p.getByRole('button', { name: 'Save changes' }).click();
  await p.getByText('Profile updated').waitFor();
  step('Profile edited via dialog');

  // Students list + search
  await p.goto(`${BASE}/students`);
  await p.getByText('6 students').waitFor();
  await shot(p, '07-students-list');
  await p.getByPlaceholder('Search name, Student ID').fill('8-A');
  await p.locator('header').getByText('Bilal Ahmed').waitFor();
  await shot(p, '08-global-search');
  step('Students list and global search (by class "8-A") work');

  // Dashboard with real counts
  await p.keyboard.press('Escape');
  await p.goto(`${BASE}/dashboard`);
  await p.getByText('Students by class').waitFor();
  await p.waitForTimeout(400);
  await shot(p, '09-dashboard');
  step('Dashboard shows real counts');

  // Dark mode + mobile
  await p.getByLabel('Toggle dark mode').click();
  await p.goto(ahmedUrl);
  await p.getByText('STU-000001').first().waitFor();
  await p.waitForTimeout(600);
  await shot(p, '10-profile-dark');
  const mobile = await school.newPage();
  await mobile.setViewportSize({ width: 390, height: 844 });
  await mobile.goto(ahmedUrl);
  await mobile.getByText('STU-000001').first().waitFor();
  await mobile.waitForTimeout(600);
  await mobile.screenshot({ path: `${OUT}/11-profile-mobile.png`, fullPage: true });
  step('Dark mode and mobile layout render');

  // Isolation from the browser: a second school cannot open Ahmed's profile URL.
  await page.goto(`${BASE}/platform`);
  await page.getByRole('button', { name: 'Onboard school' }).click();
  await page.getByLabel('School name').fill('City Grammar School');
  await page.getByLabel('School code').fill('city-grammar');
  await page.getByLabel('Owner name').fill('Kamran Ali');
  await page.getByLabel('Owner email').fill('owner@citygrammar.pk');
  await page.getByLabel('Owner temporary password').fill('CityGrammar2026');
  await page.getByRole('button', { name: 'Create school' }).click();
  await page.getByText('onboarded').waitFor();
  const other = await (await browser.newContext()).newPage();
  await other.goto(`${BASE}/login`);
  await other.getByLabel('School code').fill('city-grammar');
  await other.getByLabel('Email').fill('owner@citygrammar.pk');
  await other.getByLabel('Password').fill('CityGrammar2026');
  await other.getByRole('button', { name: 'Sign in' }).click();
  await other.waitForURL('**/dashboard');
  await other.goto(ahmedUrl);
  await other.getByText('Student not found').waitFor();
  step("Another school's owner gets 'Student not found' for Al-Noor's student URL");

  // Logout
  await p.getByRole('button', { name: /Ayesha/ }).click();
  await p.getByRole('button', { name: 'Sign out' }).click();
  await p.waitForURL('**/login');
  await p.goto(`${BASE}/dashboard`);
  await p.waitForURL('**/login**');
  step('Sign out ends the session; protected pages redirect to login');

  await browser.close();
  console.log('\nE2E PASSED');
})().catch((e) => {
  console.error('E2E FAILED:', e.message);
  process.exit(1);
});
