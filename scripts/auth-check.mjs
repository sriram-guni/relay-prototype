// End-to-end check of accounts: create account, sign in, stay signed in, sign out,
// and the sign-in step before reserving or publishing.
// Starts a throwaway Relay server on a fresh accounts file, then drives it in headless
// Microsoft Edge (or Chrome). Run with: npm run test:auth (after npm run build).
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';

if (!existsSync('dist/index.html')) {
  console.error('Build the app first: npm run build');
  process.exit(1);
}

const SHOTS = process.env.QA_SHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const PORT = 8799;
const url = `http://localhost:${PORT}`;
const dir = mkdtempSync(join(tmpdir(), 'relay-auth-'));
const dataFile = join(dir, 'accounts.json');

let server;
async function startServer() {
  server = spawn(process.execPath, ['server/index.mjs'], {
    env: { ...process.env, PORT: String(PORT), RELAY_DATA: dataFile, RELAY_NO_QR: '1' },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  for (let i = 0; i < 50; i++) {
    try {
      if ((await fetch(`${url}/api/me`)).ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('server did not start');
}
async function stopServer() {
  const done = new Promise((r) => server.once('exit', r));
  server.kill('SIGTERM');
  await done;
}

let passed = 0;
const failures = [];
async function check(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (e) {
    failures.push(name);
    console.log(`  ✗ ${name}\n      ${String(e.message || e).split('\n').slice(0, 6).join('\n      ')}`);
  }
}
const expect = (cond, msg) => {
  if (!cond) throw new Error(msg);
};
const post = (path, body, headers = { 'content-type': 'application/json' }) =>
  fetch(`${url}/api/${path}`, { method: 'POST', headers, body: JSON.stringify(body) });

await startServer();

console.log('\nServer API');
let cookie;
await check('signed out by default', async () => {
  const r = await (await fetch(`${url}/api/me`)).json();
  expect(r.user === null, JSON.stringify(r));
});
await check('only JSON is accepted', async () => {
  const r = await post('register', { name: 'A', email: 'a@b.co', password: '12345678' }, { 'content-type': 'text/plain' });
  expect(r.status === 415, `got ${r.status}`);
});
await check('registration is validated', async () => {
  const r = await post('register', { name: '', email: 'nope', password: 'short' });
  const b = await r.json();
  expect(r.status === 400 && b.errors.name && b.errors.email && b.errors.password, JSON.stringify(b));
});
await check('register → 201 with an HttpOnly session cookie', async () => {
  const r = await post('register', { name: '  Sam   Park ', email: 'Sam@Illinois.edu', password: 'correct-horse' });
  const b = await r.json();
  expect(r.status === 201, `got ${r.status}`);
  expect(b.user.name === 'Sam Park' && b.user.email === 'sam@illinois.edu' && b.user.initials === 'SP', JSON.stringify(b.user));
  const set = r.headers.get('set-cookie');
  expect(/HttpOnly/.test(set) && /SameSite=Lax/.test(set), set);
  cookie = set.split(';')[0];
  const me = await (await fetch(`${url}/api/me`, { headers: { cookie } })).json();
  expect(me.user?.email === 'sam@illinois.edu', JSON.stringify(me));
});
await check('same email cannot register twice (any capitalization)', async () => {
  const r = await post('register', { name: 'Other', email: 'SAM@illinois.edu', password: 'another-pass' });
  expect(r.status === 409, `got ${r.status}`);
});
await check('wrong password → 401; right password → 200', async () => {
  expect((await post('login', { email: 'sam@illinois.edu', password: 'wrong-horse' })).status === 401, 'wrong accepted');
  expect((await post('login', { email: 'nobody@illinois.edu', password: 'wrong-horse' })).status === 401, 'unknown accepted');
  expect((await post('login', { email: 'SAM@illinois.edu', password: 'correct-horse' })).status === 200, 'right refused');
});
await check('passwords are hashed and session tokens are not stored', async () => {
  await new Promise((r) => setTimeout(r, 200));
  const raw = readFileSync(dataFile, 'utf8');
  expect(!raw.includes('correct-horse'), 'plain password in file');
  expect(raw.includes('scrypt$'), 'no scrypt hash');
  expect(!raw.includes(cookie.split('=')[1]), 'raw token in file');
});
await check('sign out ends the session', async () => {
  await post('logout', {}, { 'content-type': 'application/json', cookie });
  const me = await (await fetch(`${url}/api/me`, { headers: { cookie } })).json();
  expect(me.user === null, 'still signed in');
});
await check('files outside the app are not served', async () => {
  const r = await fetch(`${url}/..%2Fpackage.json`);
  expect(!(await r.text()).includes('"devDependencies"'), 'package.json leaked');
});
await check('too many wrong passwords are slowed down', async () => {
  let last;
  for (let i = 0; i < 11; i++) last = await post('login', { email: 'sam@illinois.edu', password: 'guess-' + i });
  expect(last.status === 429, `got ${last.status}`);
});

console.log('\nIn the app');
let browser;
try {
  browser = await chromium.launch({ channel: 'msedge' });
} catch {
  browser = await chromium.launch({ channel: 'chrome' });
}
const errors = [];
// The browser logs expected 4xx answers (wrong password, taken email) as console errors.
const watch = (p) => {
  p.on('pageerror', (e) => errors.push(e.message));
  p.on('console', (m) => m.type() === 'error' && !/status of 40[019]/.test(m.text()) && errors.push(m.text()));
};

const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
const page = await ctx.newPage();
watch(page);
await page.goto(url, { waitUntil: 'networkidle' });
const disc = page.locator('#screen-discover');
const avatar = page.getByRole('button', { name: 'Profile and demo options' });
const dialog = page.getByRole('dialog');
const shot = async (n, p = page) => SHOTS && p.screenshot({ path: `${SHOTS}/${n}.png` });

await check('page from the server has accounts on; guest avatar', async () => {
  expect((await page.locator('meta[name="relay-api"]').count()) === 1, 'no meta tag');
  await avatar.click();
  await page.getByText('Browsing as a guest').waitFor();
  await page.getByRole('menuitem', { name: 'Sign in' }).waitFor();
  await page.getByRole('menuitem', { name: 'Create account' }).waitFor();
  await shot('auth-01-guest-menu');
  await page.keyboard.press('Escape');
});
await check('Reserve asks a guest to sign in first', async () => {
  await disc.locator('[data-listing="l-fridge-townsend"]').click();
  await page.getByRole('button', { name: 'Reserve for move-in day' }).click();
  await dialog.getByText('Sign in to reserve this item.').waitFor();
  await shot('auth-02-gate');
});
await check('create account: empty and short password are caught', async () => {
  await dialog.getByRole('tab', { name: 'Create account' }).click();
  await dialog.getByRole('button', { name: 'Create account', exact: true }).click();
  for (const s of ['Enter your name.', 'Enter a valid email address.', 'Enter your password.']) await dialog.getByText(s).waitFor();
  await dialog.getByLabel('Your name').fill('Jordan Lee');
  await dialog.getByLabel('Email').fill('jordan@illinois.edu');
  await dialog.getByLabel('Password', { exact: true }).fill('short');
  await dialog.getByText('Use at least 8 characters.').waitFor();
  await shot('auth-03-register-errors');
});
await check('show/hide password works', async () => {
  const input = dialog.getByLabel('Password', { exact: true });
  await dialog.getByRole('button', { name: 'Show password' }).click();
  expect((await input.getAttribute('type')) === 'text', 'not shown');
  await dialog.getByRole('button', { name: 'Hide password' }).click();
  expect((await input.getAttribute('type')) === 'password', 'not hidden');
});
await check('creating the account continues straight into the reservation', async () => {
  await dialog.getByLabel('Password', { exact: true }).fill('relay-demo-123');
  await dialog.getByRole('button', { name: 'Create account', exact: true }).click();
  await page.getByText('Pick your move-in day').waitFor();
  await page.getByRole('radio', { name: 'Friday, Aug 20, 2027' }).click();
  await page.getByRole('button', { name: 'Confirm for Fri, Aug 20' }).click();
  await page.getByText("It's yours!").waitFor();
  await page.getByRole('dialog').getByRole('button', { name: 'Keep browsing' }).click();
});
await check('avatar and menu show the new account', async () => {
  expect((await avatar.innerText()).trim() === 'JL', `avatar ${await avatar.innerText()}`);
  await avatar.click();
  await page.getByText('jordan@illinois.edu').waitFor();
  await shot('auth-04-signed-in-menu');
  await page.keyboard.press('Escape');
});
await check('still signed in after a reload', async () => {
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForFunction(() => document.querySelector('[aria-label="Profile and demo options"]')?.textContent?.trim() === 'JL', null, { timeout: 3000 });
});
await check('a listing published while signed in shows your name', async () => {
  await page.getByRole('navigation').getByRole('button', { name: /^List an item/ }).click();
  const list = page.locator('#screen-list');
  await list.getByRole('button', { name: 'Try sample' }).click();
  for (const s of ['Dusted, shade included', 'Cord checked for damage', 'Bulb working', 'Switch tested']) await list.getByText(s, { exact: true }).click();
  await list.getByRole('button', { name: 'Publish listing' }).click();
  await list.getByText('You’re live.').waitFor();
  await list.getByRole('button', { name: 'View listing' }).click();
  await page.getByText('Jordan Lee (you)').waitFor();
  await page.getByRole('button', { name: 'Back to Discover' }).click();
});
await check('sign out → guest, and stays signed out after reload', async () => {
  await avatar.click();
  await page.getByRole('menuitem', { name: 'Sign out' }).click();
  await page.getByText('Signed out').waitFor();
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForTimeout(300);
  await avatar.click();
  await page.getByText('Browsing as a guest').waitFor();
  await page.keyboard.press('Escape');
});
await check('wrong password shows a clear message; right password signs in', async () => {
  await avatar.click();
  await page.getByRole('menuitem', { name: 'Sign in' }).click();
  await dialog.getByLabel('Email').fill('Jordan@illinois.edu');
  await dialog.getByLabel('Password', { exact: true }).fill('not-my-password');
  await dialog.getByRole('button', { name: 'Sign in', exact: true }).click();
  await dialog.getByText('Email or password is incorrect.').waitFor();
  await shot('auth-05-wrong-password');
  await dialog.getByLabel('Password', { exact: true }).fill('relay-demo-123');
  await dialog.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.getByText('Signed in', { exact: true }).waitFor();
  expect((await avatar.innerText()).trim() === 'JL', 'not signed in');
});
await check('sign-in survives a server restart', async () => {
  await stopServer();
  await startServer();
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForFunction(() => document.querySelector('[aria-label="Profile and demo options"]')?.textContent?.trim() === 'JL', null, { timeout: 3000 });
});

{
  // A second visitor, on a desktop browser.
  const ctx2 = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const d = await ctx2.newPage();
  watch(d);
  await d.goto(`${url}?view=desktop`, { waitUntil: 'networkidle' });
  const dlg = d.getByRole('dialog');
  await check('desktop: a taken email is refused with a clear message', async () => {
    await d.getByRole('button', { name: 'Profile and demo options' }).click();
    await d.getByRole('menuitem', { name: 'Create account' }).click();
    await dlg.getByLabel('Your name').fill('Someone Else');
    await dlg.getByLabel('Email').fill('jordan@illinois.edu');
    await dlg.getByLabel('Password', { exact: true }).fill('another-pass-1');
    await dlg.getByRole('button', { name: 'Create account', exact: true }).click();
    await dlg.getByText('An account with this email already exists. Sign in instead.').waitFor();
    await shot('auth-06-desktop-taken', d);
    await d.keyboard.press('Escape');
  });
  await check('desktop: Publish asks a guest to sign in, then publishes', async () => {
    await d.getByRole('navigation').getByRole('button', { name: /^List an item/ }).click();
    const dl = d.locator('#screen-list');
    await dl.getByRole('button', { name: 'Try sample' }).click();
    for (const s of ['Dusted, shade included', 'Cord checked for damage', 'Bulb working', 'Switch tested']) await dl.getByText(s, { exact: true }).click();
    await dl.getByRole('button', { name: 'Publish listing' }).click();
    await dlg.getByText('Sign in to publish your listing.').waitFor();
    await dlg.getByLabel('Email').fill('jordan@illinois.edu');
    await dlg.getByLabel('Password', { exact: true }).fill('relay-demo-123');
    await dlg.getByRole('button', { name: 'Sign in', exact: true }).click();
    await dl.getByText('You’re live.').waitFor({ timeout: 5000 });
  });
  await ctx2.close();
}

await check('phone: sign-in sheet fits with no sideways scroll', async () => {
  await avatar.click();
  await page.getByRole('menuitem', { name: 'Sign out' }).click();
  await page.waitForTimeout(200);
  await avatar.click();
  await page.getByRole('menuitem', { name: 'Create account' }).click();
  await dialog.waitFor();
  const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(over <= 0, `overflow ${over}px`);
  const box = await dialog.boundingBox();
  expect(box.width <= 390 && box.y >= 0, JSON.stringify(box));
  await shot('auth-07-phone-register');
});
await check('Reset demo keeps you signed in', async () => {
  await page.keyboard.press('Escape');
  await avatar.click();
  await page.getByRole('menuitem', { name: 'Sign in' }).click();
  await dialog.getByLabel('Email').fill('jordan@illinois.edu');
  await dialog.getByLabel('Password', { exact: true }).fill('relay-demo-123');
  await dialog.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.getByText('Signed in', { exact: true }).waitFor();
  await avatar.click();
  await page.getByRole('menuitem', { name: /Reset demo/ }).click();
  await page.waitForTimeout(200);
  expect((await avatar.innerText()).trim() === 'JL', 'signed out by reset');
});
await check('no runtime errors in console', async () => expect(errors.length === 0, errors.join(' | ')));

await browser.close();
await stopServer();
rmSync(dir, { recursive: true, force: true });
console.log(`\n${passed} passed, ${failures.length} failed`);
process.exit(failures.length ? 1 : 0);
