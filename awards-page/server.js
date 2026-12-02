'use strict';
// Awards Page: one Node server, no npm packages.
//   Public:  GET /vote/<link-name>   the published vote page (the only public route)
//   Admin:   /admin                  login (.env owner + accounts in data/users.json) + page builder
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const env = require('./lib/env').load(__dirname);
const store = require('./lib/store');
const history = require('./lib/history');
const templates = require('./lib/templates');
const assets = require('./lib/assets');
const users = require('./lib/users');
const { defaults, defaultAward, defaultBadge, validate, pageName, FONTS, HEADING_FONTS, BODY_FONTS, MAX_AWARDS, MAX_BADGES, SLUG_RE } = require('./lib/page');
const { renderPage, notFoundPage } = require('./lib/render');

if (!env.username || !env.password) {
  console.error(
    '\n  Missing admin login.\n' +
    (env.envFileFound ? '  Fill in username= and password= in .env\n' : '  Copy .env.example to .env and fill in username= and password=\n')
  );
  process.exit(1);
}

const ADMIN_DIR = path.join(__dirname, 'admin');
const COOKIE = 'apb_session';
const SESSION_MS = 12 * 60 * 60 * 1000;
const MAX_BODY = 25 * 1024 * 1024;
const sessions = new Map(); // token -> { exp, uid }  (uid 'owner' = the .env login)
const failures = new Map(); // ip -> { count, until }
const previews = new Map(); // id -> { html, exp }

// ---------- helpers ----------
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest();
const same = (a, b) => crypto.timingSafeEqual(sha(a), sha(b));

function cookies(req) {
  const out = {};
  for (const part of (req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function isSecure(req) {
  return env.cookieSecure || req.headers['x-forwarded-proto'] === 'https';
}

const OWNER = () => ({ id: 'owner', username: env.username, name: '', level: 'admin', owner: true });

// The signed-in account, read fresh on every request so level changes, disabling and deleting apply right away.
function currentUser(req) {
  const token = cookies(req)[COOKIE];
  if (!token) return null;
  const sess = sessions.get(token);
  if (!sess || sess.exp < Date.now()) { sessions.delete(token); return null; }
  if (sess.uid === 'owner') return OWNER();
  const u = users.get(sess.uid);
  if (!u || u.disabled) { sessions.delete(token); return null; }
  return u;
}
const loggedIn = (req) => !!currentUser(req);

// Sign an account out everywhere (after it's disabled, deleted or its password is reset).
function endSessions(uid, keepToken) {
  for (const [t, s] of sessions) if (s.uid === uid && t !== keepToken) sessions.delete(t);
}

function clientIp(req) {
  return (req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket.remoteAddress || '';
}

function baseUrl(req) {
  if (env.baseUrl) return env.baseUrl;
  const proto = req.headers['x-forwarded-proto'] || (req.socket.encrypted ? 'https' : 'http');
  return `${proto}://${req.headers.host}`;
}

function send(res, status, body, headers = {}) {
  res.writeHead(status, { 'X-Content-Type-Options': 'nosniff', ...headers });
  res.end(body);
}
const json = (res, status, data) => send(res, status, JSON.stringify(data), {
  'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store',
});
const redirect = (res, to, headers = {}) => send(res, 303, '', { Location: to, ...headers });

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) { reject(Object.assign(new Error('That page is too large to save. Use smaller images.'), { status: 413 })); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

const ADMIN_HEADERS = {
  'Cache-Control': 'no-store',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'same-origin',
  'Content-Security-Policy': "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; script-src 'self'; frame-src 'self'; frame-ancestors 'none'; form-action 'self'",
};

// Public vote pages may be embedded by your other apps, so no frame restriction here.
const PUBLIC_HEADERS = {
  'Content-Type': 'text/html; charset=utf-8',
  // Always ask the server: publishing, unpublishing and edits show up right away (no stale copies).
  'Cache-Control': 'no-cache',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Content-Security-Policy': "default-src 'none'; img-src 'self' data: https:; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'",
};

function serveAdminFile(res, name, type) {
  const file = path.join(ADMIN_DIR, name);
  fs.readFile(file, (err, buf) => {
    if (err) return send(res, 404, 'Not found');
    send(res, 200, buf, { ...ADMIN_HEADERS, 'Content-Type': type });
  });
}

// ---------- routes ----------
async function handle(req, res) {
  const url = new URL(req.url, 'http://x');
  const p = url.pathname.replace(/\/+$/, '') || '/';
  const m = req.method;

  // Images from the asset library (public, like the vote pages that use them). A file never changes
  // under its address, so browsers may keep it for a long time.
  const media = /^\/media\/([^/]+)$/.exec(p);
  if (media && (m === 'GET' || m === 'HEAD')) {
    const f = assets.file(media[1]);
    if (!f) return send(res, 404, 'Not found', { 'Content-Type': 'text/plain' });
    return fs.readFile(f.path, (err, buf) => {
      if (err) return send(res, 404, 'Not found', { 'Content-Type': 'text/plain' });
      send(res, 200, m === 'HEAD' ? '' : buf, {
        'Content-Type': f.type, 'Cache-Control': 'public, max-age=31536000, immutable',
        // an SVG opened on its own can't run scripts or load anything
        'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
      });
    });
  }

  // Public vote page
  const vote = /^\/vote\/([^/]+)$/.exec(p);
  if (vote && (m === 'GET' || m === 'HEAD')) {
    const page = store.get(decodeURIComponent(vote[1]).toLowerCase());
    if (!page || !page.published) return send(res, 404, notFoundPage(), PUBLIC_HEADERS);
    return send(res, 200, m === 'HEAD' ? '' : renderPage(page, { publicUrl: `${baseUrl(req)}/vote/${page.slug}`, history: history.list() }), PUBLIC_HEADERS);
  }

  if (p === '/' && m === 'GET') return redirect(res, '/admin');
  if (p === '/healthz') return send(res, 200, 'ok', { 'Content-Type': 'text/plain' });

  // Admin static files (no secrets in them)
  if (p === '/admin/admin.css' && m === 'GET') return serveAdminFile(res, 'admin.css', 'text/css; charset=utf-8');
  if (p === '/admin/login.js' && m === 'GET') return serveAdminFile(res, 'login.js', 'text/javascript; charset=utf-8');
  if (p === '/admin/theme.js' && m === 'GET') return serveAdminFile(res, 'theme.js', 'text/javascript; charset=utf-8');
  if (p === '/admin/icon.svg' && m === 'GET') return serveAdminFile(res, 'icon.svg', 'image/svg+xml');

  // Builder preview (random one-time-ish id, expires after 10 minutes)
  const pv = /^\/admin\/preview\/([a-f0-9]{36})$/.exec(p);
  if (pv && m === 'GET') {
    const entry = previews.get(pv[1]);
    if (!entry || entry.exp < Date.now()) return send(res, 404, notFoundPage(), PUBLIC_HEADERS);
    return send(res, 200, entry.html, { ...PUBLIC_HEADERS, 'Cache-Control': 'no-store' });
  }

  // Login
  if (p === '/admin/login' && m === 'GET') {
    if (loggedIn(req)) return redirect(res, '/admin');
    return serveAdminFile(res, 'login.html', 'text/html; charset=utf-8');
  }
  if (p === '/admin/login' && m === 'POST') {
    const ip = clientIp(req);
    const f = failures.get(ip);
    if (f && f.count >= 8 && f.until > Date.now()) return redirect(res, '/admin/login?e=locked');
    const form = new URLSearchParams(await readBody(req));
    const name = form.get('username') || '', pw = form.get('password') || '';
    const isOwner = same(name, env.username) & same(pw, env.password);
    const account = isOwner ? null : users.verify(name, pw);
    if (isOwner || account) {
      failures.delete(ip);
      const token = crypto.randomBytes(32).toString('hex');
      sessions.set(token, { exp: Date.now() + SESSION_MS, uid: isOwner ? 'owner' : account.id });
      const cookie = `${COOKIE}=${token}; Path=/admin; HttpOnly; SameSite=Strict; Max-Age=${SESSION_MS / 1000}${isSecure(req) ? '; Secure' : ''}`;
      return redirect(res, '/admin', { 'Set-Cookie': cookie });
    }
    const next = f && f.until > Date.now() ? f.count + 1 : 1;
    failures.set(ip, { count: next, until: Date.now() + 15 * 60 * 1000 });
    return redirect(res, '/admin/login?e=1');
  }
  if (p === '/admin/logout' && m === 'POST') {
    sessions.delete(cookies(req)[COOKIE]);
    return redirect(res, '/admin/login?bye=1', { 'Set-Cookie': `${COOKIE}=; Path=/admin; HttpOnly; SameSite=Strict; Max-Age=0` });
  }

  // Everything else under /admin needs a session
  if (p === '/admin' || p.startsWith('/admin/')) {
    if (!loggedIn(req)) {
      if (p.startsWith('/admin/api/')) return json(res, 401, { error: 'Your session ended. Log in again.' });
      return redirect(res, '/admin/login');
    }
    if (p === '/admin' && m === 'GET') return serveAdminFile(res, 'index.html', 'text/html; charset=utf-8');
    if (p === '/admin/admin.js' && m === 'GET') return serveAdminFile(res, 'admin.js', 'text/javascript; charset=utf-8');
    if (p === '/admin/badge.js' && m === 'GET') return serveAdminFile(res, 'badge.js', 'text/javascript; charset=utf-8');
    if (p.startsWith('/admin/api/')) return api(req, res, p.slice('/admin/api'.length), m, currentUser(req));
  }

  return send(res, 404, notFoundPage(), PUBLIC_HEADERS);
}

async function api(req, res, p, m, me) {
  const isAdmin = me.level === 'admin';
  const adminOnly = () => json(res, 403, { error: 'Only admins can do that.' });
  // Writes must be JSON from this same site (blocks cross-site form posts).
  // (A cross-site DELETE can't be sent without a CORS preflight, which this server never approves.)
  if (m !== 'GET') {
    if (m !== 'DELETE' && !(req.headers['content-type'] || '').startsWith('application/json')) return json(res, 415, { error: 'Expected JSON.' });
    const origin = req.headers.origin;
    if (origin && new URL(origin).host !== req.headers.host) return json(res, 403, { error: 'Request blocked.' });
  }
  const body = m === 'GET' || m === 'DELETE' ? null : JSON.parse((await readBody(req)) || '{}');
  const voteBase = `${baseUrl(req)}/vote/`;

  if (p === '/config' && m === 'GET') {
    return json(res, 200, {
      voteBase,
      fonts: { heading: HEADING_FONTS, body: BODY_FONTS, info: FONTS },
      newAward: defaultAward(),
      maxAwards: MAX_AWARDS,
      newBadge: defaultBadge(),
      maxBadges: MAX_BADGES,
      newHistoryEntry: history.defaultEntry(),
      maxHistory: history.MAX_ENTRIES,
    });
  }
  if (p === '/pages' && m === 'GET') return json(res, 200, { pages: store.list() });
  // Ready-made starting points for "+ New page", each with its full sample page (for the picker's previews).
  if (p === '/templates' && m === 'GET') return json(res, 200, { templates: templates.list().map((t) => ({ ...t, page: templates.build(t.id, t.id) })) });

  // Asset library: one place for every uploaded image, reused across pages and the awards history.
  if (p === '/assets' && m === 'GET') {
    const pages = store.list().map((x) => store.get(x.slug)).filter(Boolean).map((pg) => ({ ...pg, name: pageName(pg) }));
    const used = assets.usage(pages, history.list());
    const pending = countInlineImages(pages, history.list());
    return json(res, 200, { assets: assets.list().map((a) => ({ ...a, usedBy: used[a.id] || [] })), folders: assets.FOLDERS, inline: pending });
  }
  if (p === '/assets' && m === 'POST') {
    const r = assets.add(body, me.username);
    return json(res, r.existing ? 200 : 201, r);
  }
  if (p === '/assets/collect' && m === 'POST') {
    if (!isAdmin) return adminOnly();
    return json(res, 200, collectInlineImages(me.username));
  }
  const am = /^\/assets\/([a-f0-9]{16})$/.exec(p);
  if (am && m === 'PUT') return json(res, 200, { asset: assets.update(am[1], body) });
  if (am && m === 'DELETE') {
    if (!isAdmin) return adminOnly();
    const pages = store.list().map((x) => store.get(x.slug)).filter(Boolean).map((pg) => ({ ...pg, name: pageName(pg) }));
    const where = assets.usage(pages, history.list())[am[1]] || [];
    if (where.length) return json(res, 409, { error: `That image is still used by ${where.map((w) => w.name).join(', ')}. Remove it there first.`, usedBy: where });
    assets.remove(am[1]);
    return json(res, 200, { ok: true });
  }

  // The signed-in account
  if (p === '/me' && m === 'GET') return json(res, 200, { me });
  if (p === '/me/password' && m === 'PUT') {
    if (me.owner) return json(res, 400, { error: 'The owner login is set in the .env file. Change it there and restart the server.' });
    users.changeOwnPassword(me.id, body.current, body.password);
    endSessions(me.id, cookies(req)[COOKIE]); // sign out its other browsers
    return json(res, 200, { ok: true });
  }

  // Accounts (admins only)
  if (p === '/users' || p.startsWith('/users/')) {
    if (!isAdmin) return adminOnly();
    const owner = { ...OWNER(), createdAt: null, lastLogin: null, disabled: false };
    if (p === '/users' && m === 'GET') return json(res, 200, { users: [owner, ...users.list()], levels: users.LEVELS, minPassword: users.MIN_PASSWORD });
    if (p === '/users' && m === 'POST') return json(res, 201, { user: users.create(body, env.username) });
    const um = /^\/users\/([a-f0-9]{12})$/.exec(p);
    if (um) {
      const id = um[1];
      if (m === 'PUT') {
        if (id === me.id && (body.level === 'user' || body.disabled)) return json(res, 400, { error: 'You can\u2019t lower or disable your own account. Ask another admin.' });
        const changes = {};
        for (const k of ['username', 'name', 'level', 'disabled', 'password']) if (k in body) changes[k] = body[k];
        const user = users.update(id, changes, env.username);
        if (changes.disabled || changes.password) endSessions(id, id === me.id ? cookies(req)[COOKIE] : null);
        return json(res, 200, { user });
      }
      if (m === 'DELETE') {
        if (id === me.id) return json(res, 400, { error: 'You can\u2019t delete your own account.' });
        users.remove(id);
        endSessions(id);
        return json(res, 200, { ok: true });
      }
    }
    return json(res, 404, { error: 'Not found.' });
  }

  // Shared awards history (one list for the whole builder)
  if (p === '/history' && m === 'GET') return json(res, 200, { entries: history.list() });
  if (p === '/history' && m === 'PUT') return json(res, 200, { entries: history.save(body.entries) });
  if (p === '/history/import' && m === 'POST') return json(res, 200, history.importEntries(body.entries));

  if (p === '/pages' && m === 'POST') {
    let slug = String(body.slug || 'new-award').toLowerCase();
    const base = SLUG_RE.test(slug) ? slug : 'new-award';
    for (let n = 2; store.exists(slug) || !SLUG_RE.test(slug); n++) slug = `${base}-${n}`;
    let page;
    if (body.template) {
      page = templates.build(String(body.template), slug);
      if (!page) return json(res, 400, { error: 'Unknown template.' });
    } else if (body.copyFrom) {
      const src = store.get(body.copyFrom);
      if (!src) return json(res, 404, { error: 'Page to copy not found.' });
      page = { ...src, slug, published: false };
    } else {
      page = defaults(slug);
    }
    return json(res, 201, { page: store.save(page, null) });
  }

  if (p === '/preview' && m === 'POST') {
    let page;
    try { page = validate({ ...body, slug: SLUG_RE.test(body.slug) ? body.slug : 'preview' }); }
    catch (e) { return json(res, 200, { error: e.message }); }
    // Served from its own short-lived URL so it runs under the public page's rules, not the admin's.
    const id = crypto.randomBytes(18).toString('hex');
    previews.set(id, { html: renderPage(page, { publicUrl: voteBase + page.slug, preview: true, history: history.list(), forceClosed: !!body.__previewClosed }), exp: Date.now() + 10 * 60 * 1000 });
    if (previews.size > 200) previews.delete(previews.keys().next().value);
    return json(res, 200, { url: `/admin/preview/${id}` });
  }

  const one = /^\/pages\/([^/]+)$/.exec(p);
  if (one) {
    const slug = decodeURIComponent(one[1]);
    const existing = store.get(slug);
    if (!existing) return json(res, 404, { error: 'Page not found.' });
    // store.get() already brings older pages up to date (awards list, design defaults).
    if (m === 'GET') return json(res, 200, { page: existing });
    if (m === 'PUT') return json(res, 200, { page: store.save(body, slug) });
    if (m === 'DELETE') {
      if (!isAdmin) return adminOnly(); // users can make and edit pages, but only admins delete them
      store.remove(slug);
      return json(res, 200, { ok: true });
    }
  }
  return json(res, 404, { error: 'Not found.' });
}

// ---------- images still stored inside pages (from before the asset library) ----------
// Each place a page or history entry holds an image: [object, key, suggested name, library folder].
function imageSlots(page) {
  const out = [];
  const label = page.awards.length > 1;
  page.awards.forEach((a) => {
    const n = a.fullName || a.name || 'Award';
    out.push([a, 'emblem', `${n} logo`, 'logos'], [a, 'buttonLogo', `${n} button logo`, 'logos']);
    (a.steps || []).forEach((s, j) => out.push([s, 'image', `${label ? a.name + ' ' : ''}How to vote step ${j + 1}`, 'screenshots']));
  });
  out.push([page.header, 'logo', 'Site logo', 'logos']);
  (page.badges || []).forEach((b) => out.push([b, 'logo', `${b.name} medal logo`, 'logos'], [b, 'image', `${b.name} emblem`, 'badges']));
  return out.filter(([o, k]) => o && typeof o[k] === 'string' && o[k].startsWith('data:'));
}
function historySlots(entries) {
  const out = [];
  for (const e of entries) {
    const n = e.title || e.category || 'Entry';
    out.push([e, 'badge', `${n} badge`, 'badges'], [e, 'thumb', `${n} thumbnail`, 'thumbnails']);
  }
  return out.filter(([o, k]) => typeof o[k] === 'string' && o[k].startsWith('data:'));
}
function countInlineImages(pages, entries) {
  return pages.reduce((n, pg) => n + imageSlots(pg).length, 0) + historySlots(entries).length;
}
// Moves every image stored inside a page or history entry into the library, and points it there instead.
function collectInlineImages(by) {
  let moved = 0, pagesChanged = 0, failed = 0;
  for (const { slug } of store.list()) {
    const pg = store.get(slug);
    if (!pg) continue;
    const slots = imageSlots(pg);
    if (!slots.length) continue;
    for (const [o, k, name, folder] of slots) {
      try { o[k] = assets.add({ data: o[k], name, folder }, by).asset.url; moved++; } catch { failed++; }
    }
    store.save(pg, slug);
    pagesChanged++;
  }
  const entries = history.list();
  const hs = historySlots(entries);
  if (hs.length) {
    for (const [o, k, name, folder] of hs) {
      try { o[k] = assets.add({ data: o[k], name, folder }, by).asset.url; moved++; } catch { failed++; }
    }
    history.save(entries);
  }
  return { moved, pagesChanged, historyChanged: hs.length > 0, failed };
}

const server = http.createServer((req, res) => {
  handle(req, res).catch((err) => {
    const status = err.status || (err instanceof SyntaxError ? 400 : 500);
    if (status === 500) console.error(err);
    if (res.headersSent) return res.end();
    const msg = status === 500 ? 'Something went wrong on the server.' : err.message;
    if ((req.url || '').startsWith('/admin/api/')) json(res, status, { error: msg });
    else send(res, status, msg, { 'Content-Type': 'text/plain; charset=utf-8' });
  });
});

// Drop expired sessions now and then.
setInterval(() => {
  const now = Date.now();
  for (const [t, s] of sessions) if (s.exp < now) sessions.delete(t);
  for (const [id, v] of previews) if (v.exp < now) previews.delete(id);
}, 5 * 60 * 1000).unref();

require('./lib/seed').seedIfEmpty();

server.listen(env.port, () => {
  console.log(`\n  Awards Page running`);
  console.log(`  Admin:  http://localhost:${env.port}/admin`);
  console.log(`  Pages:  ${env.baseUrl || `http://localhost:${env.port}`}/vote/<link-name>\n`);
});
