// Relay backend: one small Node server with no extra packages.
//
// It serves the built app (dist/) and adds accounts: create an account, sign in,
// stay signed in across reloads, sign out. Passwords are hashed with scrypt; the
// session lives in an HttpOnly cookie. Accounts are saved to server/accounts.json.
//
// Run it with `npm start` (build + serve) or `npm run server` (serve an existing build).
import { createHash, randomBytes, scrypt as scryptCb, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { readFile, rename, stat, writeFile } from 'node:fs/promises';
import { networkInterfaces } from 'node:os';
import { dirname, extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const scrypt = promisify(scryptCb);

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DIST = join(ROOT, 'dist');
const DATA_FILE = process.env.RELAY_DATA || join(ROOT, 'server', 'accounts.json');
const PORT = Number(process.env.PORT) || 8787;
const MAX_BODY = 16 * 1024;
const COOKIE = 'relay_session';
const SESSION_DAYS = 30;
const MAX_FAILED_LOGINS = 10; // per address and email, per 10 minutes

// ---- Accounts and sessions --------------------------------------------------------------

/** users: [{ id, name, email, password, createdAt }], sessions: { sha256(token): { userId, expires } } */
let db = { users: [], sessions: {} };
try {
  const saved = JSON.parse(readFileSync(DATA_FILE, 'utf8'));
  if (Array.isArray(saved?.users) && saved.sessions && typeof saved.sessions === 'object') db = saved;
} catch {
  // No accounts yet.
}

let saving = Promise.resolve();
function save() {
  const snapshot = JSON.stringify(db, null, 2);
  saving = saving
    .then(async () => {
      await writeFile(`${DATA_FILE}.tmp`, snapshot, { mode: 0o600 });
      await rename(`${DATA_FILE}.tmp`, DATA_FILE);
    })
    .catch((e) => console.error(`  Could not save ${DATA_FILE}: ${e.message}`));
}

async function hashPassword(password, salt = randomBytes(16)) {
  const key = await scrypt(password, salt, 64);
  return `scrypt$${salt.toString('base64')}$${key.toString('base64')}`;
}

async function checkPassword(password, stored) {
  const [, salt, key] = stored.split('$');
  const actual = await scrypt(password, Buffer.from(salt, 'base64'), 64);
  return timingSafeEqual(actual, Buffer.from(key, 'base64'));
}
// Used when the email is unknown, so a wrong email takes as long as a wrong password.
const DUMMY_HASH = await hashPassword('relay-dummy-password');

const tokenKey = (token) => createHash('sha256').update(token).digest('hex');

function initials(name) {
  const parts = name.split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? '') + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase() || '?';
}

const publicUser = (u) => ({ id: u.id, name: u.name, email: u.email, initials: initials(u.name) });

function startSession(res, user) {
  const token = randomBytes(32).toString('base64url');
  db.sessions[tokenKey(token)] = { userId: user.id, expires: Date.now() + SESSION_DAYS * 864e5 };
  save();
  res.setHeader('set-cookie', `${COOKIE}=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_DAYS * 86400}`);
}

function readToken(req) {
  const match = (req.headers.cookie || '').match(new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]+)`));
  return match?.[1] ?? null;
}

function currentUser(req) {
  const token = readToken(req);
  if (!token) return null;
  const session = db.sessions[tokenKey(token)];
  if (!session || session.expires < Date.now()) return null;
  return db.users.find((u) => u.id === session.userId) ?? null;
}

const failed = new Map(); // `${ip}|${email}` -> timestamps of failed sign-ins
function tooManyFailures(key) {
  const recent = (failed.get(key) ?? []).filter((t) => t > Date.now() - 10 * 60e3);
  failed.set(key, recent);
  return recent.length >= MAX_FAILED_LOGINS;
}

// ---- Validation (mirrors the messages in src/components/AuthSheet.tsx) --------------------

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function validate({ name, email, password }, creating) {
  const errors = {};
  if (creating && (typeof name !== 'string' || !name.trim() || name.trim().length > 60)) errors.name = 'Enter your name.';
  if (typeof email !== 'string' || email.length > 254 || !EMAIL.test(email.trim())) errors.email = 'Enter a valid email address.';
  if (typeof password !== 'string' || !password) errors.password = 'Enter your password.';
  else if (creating && password.length < 8) errors.password = 'Use at least 8 characters.';
  else if (password.length > 200) errors.password = 'Use at most 200 characters.';
  return errors;
}

// ---- HTTP -------------------------------------------------------------------------------

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};

function sendJson(res, status, body) {
  res.writeHead(status, { 'content-type': TYPES['.json'], 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
}

function readJson(req) {
  return new Promise((ok, fail) => {
    // Only JSON is accepted, so another website cannot post a plain form here.
    if (!String(req.headers['content-type'] || '').startsWith('application/json')) {
      return fail(Object.assign(new Error('Send JSON'), { status: 415 }));
    }
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) {
        fail(Object.assign(new Error('Too large'), { status: 413 }));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => {
      try {
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if (!body || typeof body !== 'object') throw new Error();
        ok(body);
      } catch {
        fail(Object.assign(new Error('Bad JSON'), { status: 400 }));
      }
    });
    req.on('error', fail);
  });
}

async function handleApi(req, res, url) {
  const route = `${req.method} ${url.pathname}`;

  // Signed out is a normal answer here, not an error.
  if (route === 'GET /api/me') {
    const user = currentUser(req);
    return sendJson(res, 200, { user: user ? publicUser(user) : null });
  }

  if (route === 'POST /api/register') {
    const body = await readJson(req);
    const errors = validate(body, true);
    if (Object.keys(errors).length) return sendJson(res, 400, { error: Object.values(errors)[0], errors });
    const email = body.email.trim().toLowerCase();
    if (db.users.some((u) => u.email === email)) {
      return sendJson(res, 409, { error: 'An account with this email already exists. Sign in instead.', errors: { email: 'Already registered.' } });
    }
    const user = {
      id: `u-${randomBytes(6).toString('hex')}`,
      name: body.name.trim().replace(/\s+/g, ' '),
      email,
      password: await hashPassword(body.password),
      createdAt: new Date().toISOString(),
    };
    db.users.push(user);
    startSession(res, user);
    console.log(`  New account: ${user.name}`);
    return sendJson(res, 201, { user: publicUser(user) });
  }

  if (route === 'POST /api/login') {
    const body = await readJson(req);
    const errors = validate(body, false);
    if (Object.keys(errors).length) return sendJson(res, 400, { error: Object.values(errors)[0], errors });
    const email = body.email.trim().toLowerCase();
    const key = `${req.socket.remoteAddress}|${email}`;
    if (tooManyFailures(key)) return sendJson(res, 429, { error: 'Too many tries. Wait a few minutes and try again.' });
    const user = db.users.find((u) => u.email === email);
    const ok = await checkPassword(body.password, user?.password ?? DUMMY_HASH);
    if (!user || !ok) {
      failed.get(key).push(Date.now());
      return sendJson(res, 401, { error: 'Email or password is incorrect.' });
    }
    failed.delete(key);
    startSession(res, user);
    return sendJson(res, 200, { user: publicUser(user) });
  }

  if (route === 'POST /api/logout') {
    await readJson(req);
    const token = readToken(req);
    if (token && db.sessions[tokenKey(token)]) {
      delete db.sessions[tokenKey(token)];
      save();
    }
    res.setHeader('set-cookie', `${COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`);
    return sendJson(res, 200, { user: null });
  }

  return sendJson(res, 404, { error: 'Not found' });
}

// The app looks for this tag to know accounts are available. Without it (GitHub Pages,
// `npm run dev`, `npm run preview`) the app keeps its demo profile, as before.
const API_TAG = '<meta name="relay-api" content="api/" />';

async function handleStatic(req, res, url) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return sendJson(res, 405, { error: 'Method not allowed' });
  let rel;
  try {
    rel = normalize(decodeURIComponent(url.pathname)).replace(/^[/\\]+/, '');
  } catch {
    return sendJson(res, 400, { error: 'Bad path' });
  }
  let file = join(DIST, rel);
  if (file !== DIST && !file.startsWith(DIST + sep)) return sendJson(res, 403, { error: 'Forbidden' });

  const isFile = await stat(file).then((s) => s.isFile(), () => false);
  if (!isFile) file = join(DIST, 'index.html'); // the app has a single page

  let body;
  try {
    body = await readFile(file);
  } catch {
    res.writeHead(503, { 'content-type': TYPES['.txt'] });
    return res.end('The app is not built yet. Run `npm start` (or `npm run build` first).');
  }

  const ext = extname(file);
  if (ext === '.html') body = body.toString('utf8').replace('<head>', `<head>\n    ${API_TAG}`);
  res.writeHead(200, {
    'content-type': TYPES[ext] || 'application/octet-stream',
    // Built assets have hashed names, so they can be cached; the page itself must not be.
    'cache-control': rel.startsWith('assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
  });
  res.end(req.method === 'HEAD' ? undefined : body);
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://relay.local');
    if (url.pathname.startsWith('/api/')) await handleApi(req, res, url);
    else await handleStatic(req, res, url);
  } catch (e) {
    if (e.status) return sendJson(res, e.status, { error: e.message });
    console.error(e);
    if (!res.headersSent) sendJson(res, 500, { error: 'Something went wrong. Try again.' });
    else res.end();
  }
});

server.on('error', (e) => {
  if (e.code === 'EADDRINUSE') console.error(`\n  Port ${PORT} is already in use. Close the other server, or run with PORT=8788.\n`);
  else console.error(e);
  process.exit(1);
});

server.listen(PORT, '0.0.0.0', async () => {
  const lan = Object.values(networkInterfaces())
    .flat()
    .filter((i) => i && i.family === 'IPv4' && !i.internal)
    .map((i) => `http://${i.address}:${PORT}`);
  console.log('\n  Relay is running, with accounts.\n');
  console.log(`  On this computer:  http://localhost:${PORT}`);
  for (const u of lan) console.log(`  On the same Wi-Fi: ${u}`);
  console.log(`\n  Accounts file: ${DATA_FILE} (${db.users.length} account${db.users.length === 1 ? '' : 's'})`);
  if (lan[0] && !process.env.RELAY_NO_QR) {
    try {
      const { default: QRCode } = await import('qrcode');
      console.log(`\n  Scan to open ${lan[0]} on a phone:\n`);
      console.log(await QRCode.toString(lan[0], { type: 'terminal', small: true }));
    } catch {
      // qrcode is a dev dependency; skip the QR code if it is not installed.
    }
  }
});

const stop = () => saving.finally(() => process.exit(0));
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
