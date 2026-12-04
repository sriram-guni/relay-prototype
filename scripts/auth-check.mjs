// End-to-end check of accounts (Firebase Authentication) without touching a real project:
// starts the Firebase Auth emulator and a Vite dev server in "emulator" mode (.env.emulator),
// then drives the app in headless Microsoft Edge (or Chrome).
// Covers: create account → verify email → continue, sign in, wrong password, sign out,
// staying signed in, and the sign-in step before Reserve and Publish.
// Run with: npm run test:auth
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { createServer } from 'vite';
import { chromium } from 'playwright-core';

const SHOTS = process.env.QA_SHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const EMU = 'http://127.0.0.1:9099';
const PROJECT = 'demo-relay';

// ---- Firebase Auth emulator ---------------------------------------------------------------
const emulator = spawn('npx', ['-y', 'firebase-tools@15.38.1', 'emulators:start', '--only', 'auth', '--project', PROJECT], {
  stdio: ['ignore', 'pipe', 'pipe'],
  detached: true,
});
let emuLog = '';
emulator.stdout.on('data', (d) => (emuLog += d));
emulator.stderr.on('data', (d) => (emuLog += d));
const stopEmulator = () => {
  try {
    process.kill(-emulator.pid, 'SIGINT');
  } catch {}
};
process.on('exit', stopEmulator);
for (let i = 0; ; i++) {
  try {
    if ((await fetch(`${EMU}/emulator/v1/projects/${PROJECT}/config`)).ok) break;
  } catch {}
  if (i > 600) {
    console.error('The Firebase Auth emulator did not start:\n' + emuLog.slice(-2000));
    process.exit(1);
  }
  await new Promise((r) => setTimeout(r, 200));
}
await fetch(`${EMU}/emulator/v1/projects/${PROJECT}/accounts`, { method: 'DELETE' });

/** Opens the newest verification link the emulator "emailed" to this address. */
async function clickEmailLink(email) {
  const { oobCodes = [] } = await (await fetch(`${EMU}/emulator/v1/projects/${PROJECT}/oobCodes`)).json();
  const code = oobCodes.filter((c) => c.email === email && c.requestType === 'VERIFY_EMAIL').pop();
  if (!code) throw new Error(`no verification email for ${email}`);
  const r = await fetch(code.oobLink);
  if (!r.ok) throw new Error(`verification link failed: ${r.status}`);
}

/** The code from the newest verification email, for links that open Relay itself. */
async function emailCode(email) {
  const { oobCodes = [] } = await (await fetch(`${EMU}/emulator/v1/projects/${PROJECT}/oobCodes`)).json();
  const code = oobCodes.filter((c) => c.email === email && c.requestType === 'VERIFY_EMAIL').pop();
  if (!code) throw new Error(`no verification email for ${email}`);
  return code.oobCode;
}

// ---- App in emulator mode -----------------------------------------------------------------
const server = await createServer({ mode: 'emulator', server: { port: 5198, strictPort: false }, logLevel: 'error' });
await server.listen();
const url = server.resolvedUrls.local[0];

let browser;
try {
  browser = await chromium.launch({ channel: 'msedge' });
} catch {
  browser = await chromium.launch({ channel: 'chrome' });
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

const errors = [];
// The browser logs expected 4xx answers (wrong password, taken email) as console errors.
const watch = (p) => {
  p.on('pageerror', (e) => errors.push(e.message));
  p.on('console', (m) => m.type() === 'error' && !/status of 40\d/.test(m.text()) && errors.push(m.text()));
};

const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
const page = await ctx.newPage();
watch(page);
await page.goto(url, { waitUntil: 'networkidle' });
const disc = page.locator('#screen-discover');
const avatar = page.getByRole('button', { name: 'Profile and demo options' });
const dialog = page.getByRole('dialog');
const shot = async (n, p = page) => SHOTS && p.screenshot({ path: `${SHOTS}/${n}.png` });
const signedInAs = (p, initials) =>
  p.waitForFunction((i) => document.querySelector('[aria-label="Profile and demo options"]')?.textContent?.trim() === i, initials, { timeout: 8000 });

console.log('\nCreate account + verify email');
await check('guest avatar; menu offers Sign in and Create account', async () => {
  await avatar.click();
  await page.getByText('Browsing as a guest').waitFor();
  await page.getByRole('menuitem', { name: 'Sign in' }).waitFor();
  await page.getByRole('menuitem', { name: 'Create account' }).waitFor();
  await page.keyboard.press('Escape');
});
await check('Reserve asks a guest to sign in first', async () => {
  await disc.locator('[data-listing="l-fridge-townsend"]').click();
  await page.getByRole('button', { name: 'Reserve for move-in day' }).click();
  await dialog.getByText('Sign in to reserve this item.').waitFor();
});
await check('create account: empty and short password are caught', async () => {
  await dialog.getByRole('tab', { name: 'Create account' }).click();
  await dialog.getByRole('button', { name: 'Create account', exact: true }).click();
  for (const s of ['Enter your name.', 'Enter a valid email address.', 'Enter your password.']) await dialog.getByText(s).waitFor();
  await dialog.getByLabel('Your name').fill('Jordan Lee');
  await dialog.getByLabel('Email').fill('jordan@illinois.edu');
  await dialog.getByLabel('Password', { exact: true }).fill('short');
  await dialog.getByText('Use at least 8 characters.').waitFor();
});
await check('creating the account asks you to open the emailed link', async () => {
  await dialog.getByLabel('Password', { exact: true }).fill('relay-demo-123');
  await dialog.getByRole('button', { name: 'Create account', exact: true }).click();
  await dialog.getByText('Check your email').waitFor();
  await dialog.getByText('jordan@illinois.edu').waitFor();
  expect(await dialog.getByRole('button', { name: /^Resend email in/ }).isDisabled(), 'resend should wait');
  await shot('auth-01-check-email');
});
await check('"I’ve opened the link" before opening it says not yet', async () => {
  await dialog.getByRole('button', { name: 'I’ve opened the link' }).click();
  await dialog.getByText('Not verified yet.', { exact: false }).waitFor();
});
await check('unverified: menu says so, and Reserve goes back to the email step', async () => {
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Back to Discover' }).click();
  await signedInAs(page, 'JL');
  await avatar.click();
  await page.getByText('Email not verified yet').waitFor();
  await page.getByRole('menuitem', { name: 'Verify email' }).waitFor();
  await page.keyboard.press('Escape');
  await disc.locator('[data-listing="l-fridge-townsend"]').click();
  await page.getByRole('button', { name: 'Reserve for move-in day' }).click();
  await dialog.getByText('Check your email').waitFor();
});
await check('opening the link continues straight into the reservation', async () => {
  await clickEmailLink('jordan@illinois.edu');
  await page.getByText('Pick your move-in day').waitFor({ timeout: 10000 });
  await page.getByRole('radio', { name: 'Friday, Aug 20, 2027' }).click();
  await page.getByRole('button', { name: 'Confirm for Fri, Aug 20' }).click();
  await page.getByText("It's yours!").waitFor();
  await page.getByRole('dialog').getByRole('button', { name: 'Keep browsing' }).click();
});
await check('menu shows the verified account', async () => {
  await avatar.click();
  await page.getByText('jordan@illinois.edu').waitFor();
  expect((await page.getByRole('menuitem', { name: 'Verify email' }).count()) === 0, 'still asks to verify');
  await shot('auth-02-signed-in-menu');
  await page.keyboard.press('Escape');
});
await check('still signed in after a reload', async () => {
  await page.reload({ waitUntil: 'networkidle' });
  await signedInAs(page, 'JL');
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

console.log('\nSign out + sign in');
await check('sign out → guest, and stays signed out after reload', async () => {
  await avatar.click();
  await page.getByRole('menuitem', { name: 'Sign out' }).click();
  await page.getByText('Signed out').waitFor();
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForTimeout(500);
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
  await shot('auth-03-wrong-password');
  await dialog.getByLabel('Password', { exact: true }).fill('relay-demo-123');
  await dialog.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.getByText('Signed in', { exact: true }).waitFor();
  await signedInAs(page, 'JL');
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
    await dl.getByText('You’re live.').waitFor({ timeout: 8000 });
  });
  await ctx2.close();
}

{
  // A visitor who never opened the link signs in later on another device.
  const ctx3 = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const p = await ctx3.newPage();
  watch(p);
  await p.goto(url, { waitUntil: 'networkidle' });
  const dlg = p.getByRole('dialog');
  const av = p.getByRole('button', { name: 'Profile and demo options' });
  await check('"Wrong email? Start over" signs out and returns to Create account', async () => {
    await av.click();
    await p.getByRole('menuitem', { name: 'Create account' }).click();
    await dlg.getByLabel('Your name').fill('Casey Kim');
    await dlg.getByLabel('Email').fill('casey@illinois.edu');
    await dlg.getByLabel('Password', { exact: true }).fill('casey-pass-99');
    await dlg.getByRole('button', { name: 'Create account', exact: true }).click();
    await dlg.getByText('Check your email').waitFor();
    await shot('auth-04-phone-check-email', p);
    const over = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(over <= 0, `overflow ${over}px`);
    await dlg.getByRole('button', { name: 'Wrong email? Start over' }).click();
    await dlg.getByRole('tab', { name: 'Create account', selected: true }).waitFor();
    await p.keyboard.press('Escape');
  });
  await check('signing in before verifying goes to the email step; verifying then continues', async () => {
    await p.locator('#screen-discover [data-listing="l-fridge-townsend"]').click();
    await p.getByRole('button', { name: 'Reserve for move-in day' }).click();
    await dlg.getByLabel('Email').fill('casey@illinois.edu');
    await dlg.getByLabel('Password', { exact: true }).fill('casey-pass-99');
    await dlg.getByRole('button', { name: 'Sign in', exact: true }).click();
    await dlg.getByText('Check your email').waitFor();
    await clickEmailLink('casey@illinois.edu');
    await dlg.getByRole('button', { name: 'I’ve opened the link' }).click();
    await p.getByText('Pick your move-in day').waitFor({ timeout: 8000 });
  });
  await ctx3.close();
}

{
  // The emailed link opens Relay itself (?mode=verifyEmail&oobCode=…), as set in
  // Firebase → Authentication → Templates → action URL.
  console.log('\nVerification link that opens Relay');
  const register = async (p, name, email, password) => {
    await p.getByRole('button', { name: 'Profile and demo options' }).click();
    await p.getByRole('menuitem', { name: 'Create account' }).click();
    const dlg = p.getByRole('dialog');
    await dlg.getByLabel('Your name').fill(name);
    await dlg.getByLabel('Email').fill(email);
    await dlg.getByLabel('Password', { exact: true }).fill(password);
    await dlg.getByRole('button', { name: 'Create account', exact: true }).click();
    await dlg.getByText('Check your email').waitFor();
  };
  const linkFor = async (email) => `${url}?mode=verifyEmail&oobCode=${await emailCode(email)}&apiKey=&lang=en`;

  const ctx4 = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const a = await ctx4.newPage();
  watch(a);
  await a.goto(url, { waitUntil: 'networkidle' });
  let used;
  await check('link opened in the same browser verifies and tidies the address', async () => {
    await register(a, 'Dana Fox', 'dana@illinois.edu', 'dana-pass-123');
    used = await linkFor('dana@illinois.edu');
    const b = await ctx4.newPage();
    watch(b);
    await b.goto(used, { waitUntil: 'networkidle' });
    await b.getByText('Email verified. You’re all set.').waitFor({ timeout: 8000 });
    expect(!b.url().includes('oobCode'), `address still has the code: ${b.url()}`);
    await signedInAs(b, 'DF');
    await shot('auth-05-link-verified', b);
    await b.close();
  });
  await check('the tab that was waiting moves on by itself', async () => {
    await a.getByRole('heading', { name: 'Check your email' }).waitFor({ state: 'detached', timeout: 10000 });
    await a.getByRole('button', { name: 'Profile and demo options' }).click();
    await a.getByText('dana@illinois.edu').waitFor();
    await a.keyboard.press('Escape');
  });
  await ctx4.close();

  const ctx5 = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const c = await ctx5.newPage();
  watch(c);
  await check('a used link says so and offers sign-in', async () => {
    await c.goto(used, { waitUntil: 'networkidle' });
    await c.getByRole('dialog').getByText('That link has expired or was already used.', { exact: false }).waitFor({ timeout: 8000 });
    await c.keyboard.press('Escape');
  });
  await check('link opened on another device (signed out) verifies, then sign-in needs no extra step', async () => {
    const ctx6 = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const reg = await ctx6.newPage();
    watch(reg);
    await reg.goto(url, { waitUntil: 'networkidle' });
    await register(reg, 'Eli Park', 'eli@illinois.edu', 'eli-pass-1234');
    await c.goto(await linkFor('eli@illinois.edu'), { waitUntil: 'networkidle' });
    const dlg = c.getByRole('dialog');
    await dlg.getByText('Your email is verified. Sign in to continue.').waitFor({ timeout: 8000 });
    await dlg.getByLabel('Email').fill('eli@illinois.edu');
    await dlg.getByLabel('Password', { exact: true }).fill('eli-pass-1234');
    await dlg.getByRole('button', { name: 'Sign in', exact: true }).click();
    await c.getByText('Signed in', { exact: true }).waitFor();
    expect((await c.getByText('Check your email').count()) === 0, 'asked to verify again');
    await ctx6.close();
  });
  await ctx5.close();
}

await check('Reset demo keeps you signed in', async () => {
  await avatar.click();
  await page.getByRole('menuitem', { name: /Reset demo/ }).click();
  await page.waitForTimeout(200);
  expect((await avatar.innerText()).trim() === 'JL', 'signed out by reset');
});
await check('no runtime errors in console', async () => expect(errors.length === 0, errors.join(' | ')));

await browser.close();
await server.close();
stopEmulator();
console.log(`\n${passed} passed, ${failures.length} failed`);
process.exit(failures.length ? 1 : 0);
