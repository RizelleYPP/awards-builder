'use strict';
// Awards Page builder and public voting pages.
//   Public:  GET /vote/<link-name>   the published vote page (the only public route)
//   Admin:   /admin                  login (.env owner + builder accounts) + page builder
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const localMode = process.argv.slice(2).includes('--local');
if (localMode && (process.env.NODE_ENV === 'production' || process.env.AWARDS_DB_NAME || process.env.AWARDS_S3_BUCKET)) {
  throw Error('Local mode requires a development environment with file storage.');
}

const records = require('./lib/records');
const objects = require('./lib/objects');
const { imageSlots, historySlots } = require('./lib/imageSlots');
const env = require('./lib/env').load(__dirname);
if (localMode) env.baseUrl = `http://127.0.0.1:${env.port}`;
const store = require('./lib/store');
const history = require('./lib/history');
const templates = require('./lib/templates');
const assets = require('./lib/assets');
const users = require('./lib/users');
const linkPreview = require('./lib/linkPreview');
const siteStyle = require('./lib/siteStyle');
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
const sessions = require('./lib/sessions');
const captcha = require('./lib/captcha');
const MAX_BODY = 25 * 1024 * 1024;
const failures = new Map(); // ip -> { count, until }
const previews = new Map(); // id -> { html, exp }

// ---------- helpers ----------
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest();
const same = (a, b) => crypto.timingSafeEqual(sha(a), sha(b));

// decodeURIComponent that gives null (not an error) for a badly encoded value like "%E0".
function decodeSafe(s) { try { return decodeURIComponent(s); } catch { return null; } }

function cookies(req) {
  const out = {};
  for (const part of (req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeSafe(part.slice(i + 1).trim()) ?? '';
  }
  return out;
}

function isSecure(req) {
  return env.cookieSecure || req.headers['x-forwarded-proto'] === 'https';
}

const OWNER = () => ({ id: 'owner', username: env.username, name: '', level: 'admin', advanced: true, owner: true });

// Simple mode accounts edit only the Fields tab. When they save, everything set elsewhere
// (design, colors, header, badges, the page's Awards history settings) is kept as it was.
// The exception is "Match a site's look", which Simple mode has too: `__look` lists what it changed
// ('colors', 'fonts', 'logo'), and only those settings are taken from the save. Without it, a save made
// from an older copy of the page can't undo design work done by someone else.
// The countdown's position and alignment, the widths of its box and the nominations, and the steps' and footer's alignment, are in Simple mode as well, so they're always taken from the save.
function keepAdvancedSettings(body, existing) {
  const out = { ...body };
  const look = Array.isArray(body.__look) ? body.__look : [];
  for (const k of ['theme', 'design', 'header', 'badges', 'historyDisplay']) out[k] = existing[k];
  // Badge pictures are drawn in the browser. A new page made from a template has badges without one yet,
  // so take the drawn picture for those; otherwise the badge would never show on the vote page.
  if (Array.isArray(body.badges)) {
    out.badges = (existing.badges || []).map((b) => {
      const drawn = !b.png && b.id && body.badges.find((x) => x?.id === b.id);
      return drawn ? { ...b, png: drawn.png, pngCompact: drawn.pngCompact } : b;
    });
  }
  if (look.includes('colors')) out.theme = { ...existing.theme, ...body.theme };
  const ownDesign = ['countdownPosition', 'countdownAlign', 'countdownWidth', 'nominationsWidth', 'stepsAlign', 'footerAlign', ...(look.includes('fonts') ? ['headingFont', 'bodyFont', 'headingCase'] : [])];
  if (ownDesign.some((k) => body.design?.[k])) {
    out.design = { ...existing.design };
    for (const k of ownDesign) if (body.design?.[k]) out.design[k] = body.design[k];
  }
  if (look.includes('logo')) out.header = { ...existing.header, ...body.header };
  if (Array.isArray(body.awards) && !look.includes('colors')) {
    out.awards = body.awards.map((a) => {
      const old = (existing.awards || []).find((x) => x.id && x.id === a?.id);
      return old ? { ...a, color: old.color, ink: old.ink } : a;
    });
  }
  return out;
}

// The signed-in account, read fresh on every request so level changes, disabling and deleting apply right away.
async function currentUser(req) {
  const token = cookies(req)[COOKIE];
  if (!token) return null;
  const sess = await sessions.find(token, env);
  if (!sess) return null;
  if (sess.uid === 'owner') return OWNER();
  const u = await users.get(sess.uid);
  if (!u || u.disabled) return null;
  return u;
}


function clientIp(req) {
  return (req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket.remoteAddress || '';
}

// The picture for a vote page's link preview (X, apps), as a full public address, for renderPage: the 1200 x 630
// version, or the original while that isn't made. `cardKey` stands for the wide version either way, so the
// builder's preview shares the same link code as the live page.
async function cardImageOf(page, base) {
  const id = store.sharePicture(page);
  const card = id && await assets.shareCard(id, page.theme.background).catch(() => null);
  if (!card) return {};
  return { cardImage: /^https?:\/\//.test(card.image) ? card.image : base + card.image, cardKey: card.key, cardWide: card.ready };
}

// Width and height of the page's how-to-vote screenshots, by address, for the steps' layout.
async function stepImageSizes(page) {
  const sizes = {};
  const shots = page.awards.filter((a) => a.showSteps !== false).flatMap((a) => a.steps.flatMap((s) => s.images.map((x) => x.src)));
  await Promise.all([...new Set(shots)].map(async (src) => {
    const m = assets.MEDIA_RE.exec(src || '');
    const a = m && await assets.get(m[1]).catch(() => null);
    if (a?.width > 0 && a.height > 0) sizes[src] = { width: a.width, height: a.height };
  }));
  return sizes;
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

const captchaHosts = 'https://hcaptcha.com https://*.hcaptcha.com';
const LOGIN_HEADERS = {
  ...ADMIN_HEADERS,
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Content-Type': 'text/html; charset=utf-8',
  'Content-Security-Policy': `default-src 'self'; script-src 'self' ${captchaHosts}; frame-src ${captchaHosts}; connect-src 'self' ${captchaHosts}; img-src 'self' data: ${captchaHosts}; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com ${captchaHosts}; font-src https://fonts.gstatic.com; frame-ancestors 'none'; form-action 'self'`,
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
    const f = await assets.file(media[1], m === 'HEAD');
    if (!f) return send(res, 404, 'Not found', { 'Content-Type': 'text/plain' });
    return send(res, 200, f.body, {
      'Content-Type': f.type, 'Content-Length': f.size, 'Cache-Control': 'public, max-age=31536000, immutable',
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
    });
  }

  // Public vote page
  const vote = /^\/vote\/([^/]+)$/.exec(p);
  if (vote && (m === 'GET' || m === 'HEAD')) {
    const page = await store.get(String(decodeSafe(vote[1]) ?? '').toLowerCase());
    if (!page || !page.published) return send(res, 404, notFoundPage(), PUBLIC_HEADERS);
    return send(res, 200, m === 'HEAD' ? '' : renderPage(page, { publicUrl: `${baseUrl(req)}/vote/${page.slug}`, history: await history.list(), ...(await cardImageOf(page, baseUrl(req))), imageSizes: await stepImageSizes(page) }), PUBLIC_HEADERS);
  }

  if (p === '/' && m === 'GET') return redirect(res, '/admin');
  if (p === '/healthz') {
    await records.ping();
    return send(res, 200, 'ok', { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' });
  }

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
    if (await currentUser(req)) return redirect(res, '/admin');
    const template = await fs.promises.readFile(path.join(ADMIN_DIR, 'login.html'), 'utf8');
    const widget = localMode ? '' : `<div class="h-captcha" data-sitekey="${captcha.siteKey}" data-size="normal" data-error-callback="captchaUnavailable"></div>
      <noscript>Enable JavaScript to complete the verification.</noscript>`;
    const script = localMode ? '' : '<script src="https://js.hcaptcha.com/1/api.js" async defer></script>';
    const html = template.replace('<!-- verification widget -->', widget).replace('<!-- verification script -->', script);
    return send(res, 200, html, localMode ? { ...ADMIN_HEADERS, 'Content-Type': 'text/html; charset=utf-8' } : LOGIN_HEADERS);
  }
  if (p === '/admin/login' && m === 'POST') {
    const ip = clientIp(req);
    const f = failures.get(ip);
    if (f && f.count >= 8 && f.until > Date.now()) return redirect(res, '/admin/login?e=locked');
    const form = new URLSearchParams(await readBody(req));
    if (!localMode) {
      const captchaError = await captcha.verify(form.get('h-captcha-response'), ip);
      if (captchaError) return redirect(res, '/admin/login?e=' + captchaError);
    }
    return records.write(async () => {
      const latest = failures.get(ip);
      if (latest && latest.count >= 8 && latest.until > Date.now()) return redirect(res, '/admin/login?e=locked');
      const name = form.get('username') || '', pw = form.get('password') || '';
      const isOwner = same(name, env.username) & same(pw, env.password);
      const account = isOwner ? null : await users.verify(name, pw);
      if (isOwner || account) {
        const session = await sessions.create(isOwner ? 'owner' : account.id, form.get('remember') === 'on', env);
        failures.delete(ip);
        const cookie = `${COOKIE}=${session.token}; Path=/admin; HttpOnly; SameSite=Lax; Max-Age=${session.maxAge}${isSecure(req) ? '; Secure' : ''}`;
        return redirect(res, '/admin', { 'Set-Cookie': cookie });
      }
      const next = latest && latest.until > Date.now() ? latest.count + 1 : 1;
      failures.set(ip, { count: next, until: Date.now() + 15 * 60 * 1000 });
      return redirect(res, '/admin/login?e=1');
    });
  }
  if (p === '/admin/logout' && m === 'POST') {
    await records.write(() => sessions.revoke(cookies(req)[COOKIE]));
    return redirect(res, '/admin/login?bye=1', { 'Set-Cookie': `${COOKIE}=; Path=/admin; HttpOnly; SameSite=Lax; Max-Age=0` });
  }

  // Everything else under /admin needs a session
  if (p === '/admin' || p.startsWith('/admin/')) {
    const me = await currentUser(req);
    if (!me) {
      if (p.startsWith('/admin/api/')) return json(res, 401, { error: 'Your session ended. Log in again.' });
      return redirect(res, '/admin/login');
    }
    if (p === '/admin' && m === 'GET') return serveAdminFile(res, 'index.html', 'text/html; charset=utf-8');
    if (p === '/admin/admin.js' && m === 'GET') return serveAdminFile(res, 'admin.js', 'text/javascript; charset=utf-8');
    if (p === '/admin/badge.js' && m === 'GET') return serveAdminFile(res, 'badge.js', 'text/javascript; charset=utf-8');
    if (p.startsWith('/admin/api/')) return api(req, res, p.slice('/admin/api'.length), m, me);
  }

  return send(res, 404, notFoundPage(), PUBLIC_HEADERS);
}

async function api(req, res, p, m, me) {
  // Writes must be JSON from this same site (blocks cross-site form posts).
  // (A cross-site DELETE can't be sent without a CORS preflight, which this server never approves.)
  if (m !== 'GET') {
    if (m !== 'DELETE' && !(req.headers['content-type'] || '').startsWith('application/json')) return json(res, 415, { error: 'Expected JSON.' });
    const origin = req.headers.origin;
    if (origin && (!URL.canParse(origin) || new URL(origin).host !== req.headers.host)) return json(res, 403, { error: 'Request blocked.' });
  }
  const body = m === 'GET' || m === 'DELETE' ? null : JSON.parse((await readBody(req)) || '{}');
  if (m !== 'GET' && m !== 'DELETE' && (!body || typeof body !== 'object')) return json(res, 400, { error: 'Expected JSON.' });
  // Reads, previews and fetching other sites change nothing stored (their library images are saved
  // under the write queue on their own), so they don't wait behind other people's saves.
  if (m === 'GET' || (m === 'POST' && ['/link-preview', '/site-style', '/preview'].includes(p))) return apiRoute(req, res, p, m, me, body);
  return records.write(async () => {
    const active = await currentUser(req);
    if (!active) return json(res, 401, { error: 'Your session ended. Log in again.' });
    return apiRoute(req, res, p, m, active, body);
  });
}

async function apiRoute(req, res, p, m, me, body) {
  const isAdmin = me.level === 'admin';
  const canAdvanced = isAdmin || !!me.advanced;
  // Each User only sees the vote pages they made. Admins see every page.
  const canSee = (pg) => !!pg && (isAdmin || (pg.owner && pg.owner === me.id));
  const adminOnly = () => json(res, 403, { error: 'Only admins can do that.' });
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
  if (p === '/pages' && m === 'GET') {
    let pages = (await store.list()).filter(canSee);
    if (isAdmin) { // show admins who owns each page, and who a page can be given to
      const owners = [{ id: 'owner', name: env.username }, ...(await users.list()).map((u) => ({ id: u.id, name: u.name || u.username }))];
      const names = new Map(owners.map((o) => [o.id, o.name]));
      pages = pages.map((pg) => ({ ...pg, ownerName: names.get(pg.owner) || '' }));
      return json(res, 200, { pages, owners });
    }
    return json(res, 200, { pages });
  }
  // Ready-made starting points for "+ New page", each with its full sample page (for the picker's previews).
  if (p === '/templates' && m === 'GET') return json(res, 200, { templates: templates.list().map((t) => ({ ...t, page: templates.build(t.id, t.id) })) });

  // Asset library: one place for every uploaded image, reused across pages and the awards history.
  if (p === '/assets' && m === 'GET') {
    const pages = (await store.all()).map((pg) => ({ ...pg, name: pageName(pg) }));
    const entries = await history.list();
    const used = assets.usage(pages, entries);
    if (!isAdmin) { // don't show Users the names of other people's pages
      const mine = new Set(pages.filter(canSee).map((pg) => pg.slug));
      for (const id of Object.keys(used)) used[id] = used[id].filter((w) => w.kind !== 'page' || mine.has(w.slug));
    }
    const pending = countInlineImages(pages, entries);
    return json(res, 200, { assets: (await assets.list()).map((a) => ({ ...a, usedBy: used[a.id] || [] })), folders: assets.FOLDERS, inline: pending });
  }
  if (p === '/assets' && m === 'POST') {
    const r = await assets.add(body, me.username);
    return json(res, r.existing ? 200 : 201, r);
  }
  if (p === '/assets/collect' && m === 'POST') {
    if (!isAdmin) return adminOnly();
    return json(res, 200, await collectInlineImages(me.username));
  }
  const am = /^\/assets\/([a-f0-9]{16})$/.exec(p);
  if (am && m === 'PUT') return json(res, 200, { asset: await assets.update(am[1], body) });
  if (am && m === 'DELETE') {
    if (!isAdmin) return adminOnly();
    const pages = (await store.all()).map((pg) => ({ ...pg, name: pageName(pg) }));
    const where = assets.usage(pages, await history.list())[am[1]] || [];
    if (where.length) return json(res, 409, { error: `That image is still used by ${where.map((w) => w.name).join(', ')}. Remove it there first.`, usedBy: where });
    await assets.remove(am[1]);
    return json(res, 200, { ok: true });
  }

  // The signed-in account
  if (p === '/me' && m === 'GET') return json(res, 200, { me });
  if (p === '/me/password' && m === 'PUT') {
    if (me.owner) return json(res, 400, { error: 'The owner login is set in the .env file. Change it there and restart the server.' });
    await users.changeOwnPassword(me.id, body.current, body.password);
    await sessions.revokeUser(me.id, cookies(req)[COOKIE]); // sign out its other browsers
    return json(res, 200, { ok: true });
  }

  // Accounts (admins only)
  if (p === '/users' || p.startsWith('/users/')) {
    if (!isAdmin) return adminOnly();
    const owner = { ...OWNER(), createdAt: null, lastLogin: null, disabled: false };
    if (p === '/users' && m === 'GET') return json(res, 200, { users: [owner, ...(await users.list())], levels: users.LEVELS, minPassword: users.MIN_PASSWORD });
    if (p === '/users' && m === 'POST') return json(res, 201, { user: await users.create(body, env.username) });
    const um = /^\/users\/([a-f0-9]{12})$/.exec(p);
    if (um) {
      const id = um[1];
      if (m === 'PUT') {
        if (id === me.id && (body.level === 'user' || body.disabled)) return json(res, 400, { error: 'You can\u2019t lower or disable your own account. Ask another admin.' });
        const changes = {};
        for (const k of ['username', 'name', 'level', 'advanced', 'disabled', 'password']) if (k in body) changes[k] = body[k];
        const user = await users.update(id, changes, env.username);
        if (changes.disabled || changes.password) await sessions.revokeUser(id, id === me.id ? cookies(req)[COOKIE] : null);
        return json(res, 200, { user });
      }
      if (m === 'DELETE') {
        if (id === me.id) return json(res, 400, { error: 'You can\u2019t delete your own account.' });
        await users.remove(id);
        await sessions.revokeUser(id);
        return json(res, 200, { ok: true });
      }
    }
    return json(res, 404, { error: 'Not found.' });
  }

  // Shared awards history (one list for the whole builder)
  // The history is one list everyone shares. Each save says which version it started from; if someone
  // else saved in between, it's refused instead of quietly wiping their changes.
  if (p === '/history' && m === 'GET') { const entries = await history.list(); return json(res, 200, { entries, version: history.version(entries) }); }
  if (p === '/history' && m === 'PUT') {
    if (body.version && body.version !== history.version(await history.list())) {
      return json(res, 409, { error: 'Someone else saved the awards history since you opened it. Copy anything you added, then reload the page to see their changes.' });
    }
    const entries = await history.save(body.entries);
    return json(res, 200, { entries, version: history.version(entries) });
  }
  if (p === '/history/import' && m === 'POST') { const r = await history.importEntries(body.entries); return json(res, 200, { ...r, version: history.version(r.entries) }); }

  if (p === '/pages' && m === 'POST') {
    // Tidy the requested link name (e.g. "my-page-copy", "my-page-Jane."), then add -2, -3… until it's free.
    // The number is fitted inside the 64-character limit, so this always ends.
    const tidy = String(body.slug || '').toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/-{2,}/g, '-').slice(0, 64).replace(/^-+|-+$/g, '');
    const base = SLUG_RE.test(tidy) ? tidy : 'new-award';
    let slug = base;
    for (let n = 2; await store.exists(slug); n++) slug = `${base.slice(0, 63 - String(n).length).replace(/-+$/, '')}-${n}`;
    let page;
    if (body.template) {
      page = templates.build(String(body.template), slug);
      if (!page) return json(res, 400, { error: 'Unknown template.' });
    } else if (body.copyFrom) {
      const src = await store.get(body.copyFrom);
      if (!canSee(src)) return json(res, 404, { error: 'Page to copy not found.' });
      page = { ...src, slug, published: false };
    } else {
      page = defaults(slug);
    }
    // Admins can make the new page (usually a copy) for another account: that account owns it.
    let owner = me.id;
    if (body.forUser !== undefined && body.forUser !== me.id) {
      if (!isAdmin) return adminOnly();
      owner = String(body.forUser || '');
      if (owner !== 'owner' && !(await users.list()).some((u) => u.id === owner)) return json(res, 400, { error: 'That account no longer exists.' });
    }
    return json(res, 201, { page: await store.save(page, null, owner) });
  }

  // Share strip: read a link's share title and description (Open Graph tags) so the editor can use them.
  // Also saves the site's share picture (og:image) to the library, for the vote page's own share card.
  if (p === '/link-preview' && m === 'POST') {
    const preview = await linkPreview.fetchPreview(body.url);
    let imageUrl = null;
    if (preview.image) {
      try {
        const r = await linkPreview.fetchSafe(preview.image, { kind: 'image', maxBytes: assets.MAX_BYTES });
        imageUrl = (await records.write(() => assets.add({ data: `data:${r.type};base64,${r.body.toString('base64')}`, name: `${preview.siteName || new URL(preview.url).hostname} share picture`, folder: 'thumbnails' }, me.username))).asset.url;
      } catch { imageUrl = null; } // no picture is fine; the text still fills in
    }
    return json(res, 200, { preview: { ...preview, imageUrl } });
  }

  // "Match a site's look" (Fields tab in Simple mode, Design tab in Advanced): colors, fonts and a logo read from another site.
  if (p === '/site-style' && m === 'POST') {
    const style = await siteStyle.readSiteStyle(body.url, { icon: !!body.icon });
    let logo = null, icon = null;
    if (style.logo) {
      try { logo = (await records.write(() => assets.add({ data: style.logo.data, name: `${style.siteName} logo`, folder: 'logos' }, me.username))).asset.url; } catch { logo = null; }
    }
    if (style.icon) {
      try { icon = (await records.write(() => assets.add({ data: style.icon.data, name: `${style.siteName} icon`, folder: 'logos' }, me.username))).asset.url; } catch { icon = null; }
    }
    return json(res, 200, { style: { ...style, logo, icon } });
  }

  if (p === '/preview' && m === 'POST') {
    let page;
    try { page = validate({ ...body, slug: SLUG_RE.test(body.slug) ? body.slug : 'preview' }); }
    catch (e) { return json(res, 200, { error: e.message }); }
    // Served from its own short-lived URL so it runs under the public page's rules, not the admin's.
    const id = crypto.randomBytes(18).toString('hex');
    previews.set(id, { html: renderPage(page, { publicUrl: voteBase + page.slug, preview: true, history: await history.list(), forceClosed: !!body.__previewClosed, ...(await cardImageOf(page, baseUrl(req))), imageSizes: await stepImageSizes(page) }), exp: Date.now() + 10 * 60 * 1000 });
    if (previews.size > 200) previews.delete(previews.keys().next().value);
    return json(res, 200, { url: `/admin/preview/${id}` });
  }

  const one = /^\/pages\/([^/]+)$/.exec(p);
  if (one) {
    const slug = decodeSafe(one[1]) ?? '';
    const existing = await store.get(slug);
    if (!canSee(existing)) return json(res, 404, { error: 'Page not found.' });
    // store.get() already brings older pages up to date (awards list, design defaults).
    if (m === 'GET') return json(res, 200, { page: existing });
    // Each page carries when it was last saved. If someone else saved it since this copy was opened, the save
    // is refused instead of quietly wiping their changes; the builder then asks whether to replace them.
    if (m === 'PUT' && body.updatedAt && existing.updatedAt && body.updatedAt !== existing.updatedAt && !body.__replace) {
      return json(res, 409, { stale: true, error: 'Someone else saved this page since you opened it.' });
    }
    if (m === 'PUT') return json(res, 200, { page: await store.save(canAdvanced ? body : keepAdvancedSettings(body, existing), slug) });
    if (m === 'DELETE') {
      if (!isAdmin) return adminOnly(); // users can make and edit pages, but only admins delete them
      await store.remove(slug);
      return json(res, 200, { ok: true });
    }
  }
  return json(res, 404, { error: 'Not found.' });
}

// ---------- images still stored inside pages (from before the asset library) ----------
// Each place a page or history entry holds an image: [object, key, suggested name, library folder].
function countInlineImages(pages, entries) {
  return pages.reduce((n, pg) => n + imageSlots(pg).length, 0) + historySlots(entries).length;
}
// Moves every image stored inside a page or history entry into the library, and points it there instead.
async function collectInlineImages(by) {
  let moved = 0, pagesChanged = 0, failed = 0;
  for (const { slug } of await store.list()) {
    const pg = await store.get(slug);
    if (!pg) continue;
    const slots = imageSlots(pg);
    if (!slots.length) continue;
    for (const [o, k, name, folder] of slots) {
      try { o[k] = (await assets.add({ data: o[k], name, folder }, by)).asset.url; moved++; } catch { failed++; }
    }
    await store.save(pg, slug);
    pagesChanged++;
  }
  const entries = await history.list();
  const hs = historySlots(entries);
  if (hs.length) {
    for (const [o, k, name, folder] of hs) {
      try { o[k] = (await assets.add({ data: o[k], name, folder }, by)).asset.url; moved++; } catch { failed++; }
    }
    await history.save(entries);
  }
  return { moved, pagesChanged, historyChanged: hs.length > 0, failed };
}

const server = http.createServer((req, res) => {
  handle(req, res).catch((err) => {
    const status = err.status || (err instanceof SyntaxError ? 400 : 500);
    if (status === 500) console.error('Request failed:', err.code || err.name);
    if (res.headersSent) return res.end();
    const msg = status === 500 ? 'Something went wrong on the server.' : err.message;
    if ((req.url || '').startsWith('/admin/api/')) json(res, status, { error: msg });
    else send(res, status, msg, { 'Content-Type': 'text/plain; charset=utf-8' });
  });
});

// Drop expired sessions now and then.
setInterval(() => {
  const now = Date.now();
  records.write(sessions.prune).catch(err => console.error('Session cleanup failed:', err.code || err.name));
  for (const [id, v] of previews) if (v.exp < now) previews.delete(id);
}, 5 * 60 * 1000).unref();

async function start() {
  if (process.env.AWARDS_DB_NAME && !captcha.siteKey) throw Error('Configure the awards hCaptcha key pair');
  await records.initialize(objects);
  await assets.recover();
  await require('./lib/seed').seedIfEmpty();
  // Pages published before wide share pictures existed get theirs now, one at a time, without holding up the start.
  server.once('listening', async () => {
    try { for (const page of await store.all()) await records.write(() => store.prepareShareCard(page)); }
    catch (error) { console.error('Share pictures check failed:', error.code || error.name); }
  });
  if (localMode) {
    server.listen(env.port, '127.0.0.1', () => console.log('Local builder: ' + env.baseUrl + '/admin'));
    return;
  }
  server.listen(env.port, () => {
    console.log(`\n  Awards Page running`);
    console.log(`  Admin:  http://localhost:${env.port}/admin`);
    console.log(`  Pages:  ${env.baseUrl || `http://localhost:${env.port}`}/vote/<link-name>\n`);
  });
}
start().catch(error => { console.error('Startup failed:', error.code || error.name, error.message); process.exit(1); });
