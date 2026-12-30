'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { createServer } = require('node:net');
const path = require('node:path');
const os = require('node:os');

test('a Simple mode account can save a matched look, and nothing else from the Design tab', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'awards-look-'));
  const app = path.resolve(__dirname, '..');
  const probe = createServer().listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const port = probe.address().port;
  await new Promise((r) => probe.close(r));
  const base = 'http://127.0.0.1:' + port;
  await fs.copyFile(path.join(app, 'server.js'), path.join(root, 'server.js'));
  for (const d of ['admin', 'lib']) await fs.cp(path.join(app, d), path.join(root, d), { recursive: true });
  await fs.symlink(path.join(app, 'node_modules'), path.join(root, 'node_modules'));
  const child = spawn(process.execPath, ['server.js', '--local'], { cwd: root, stdio: 'ignore',
    env: { PATH: process.env.PATH, PORT: String(port), ADMIN_USERNAME: 'staff', ADMIN_PASSWORD: 'sample-password' } });
  try {
    for (let i = 0; ; i++) {
      try { if ((await fetch(base + '/healthz')).ok) break; } catch {}
      if (i > 120 || child.exitCode !== null) throw Error('Test server did not start');
      await new Promise((r) => setTimeout(r, 50));
    }
    const signIn = async (username, password) => {
      const r = await fetch(base + '/admin/login', { method: 'POST', body: new URLSearchParams({ username, password }), redirect: 'manual' });
      const cookie = r.headers.get('set-cookie').split(';')[0];
      return async (method, p, body) => {
        const res = await fetch(base + '/admin/api' + p, { method, headers: { cookie, 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
        return { status: res.status, ...(await res.json()) };
      };
    };
    const admin = await signIn('staff', 'sample-password');
    assert.equal((await admin('POST', '/users', { username: 'simple', password: 'simple-password', level: 'user', advanced: false })).status, 201);
    const user = await signIn('simple', 'simple-password');
    const { page } = await user('POST', '/pages', { slug: 'mine' });
    const wanted = structuredClone(page);
    Object.assign(wanted.theme, { background: '#101010', accent: '#E60000' });
    Object.assign(wanted.design, { headingFont: 'Oswald', align: page.design.align === 'left' ? 'center' : 'left' });
    Object.assign(wanted.header, { show: true, logoLink: 'https://example.com/' });
    wanted.awards[0].color = '#E60000';
    const put = async (extra) => (await user('PUT', '/pages/mine', { ...wanted, updatedAt: null, ...extra })).page;

    const plain = await put({}); // no match used: all of it stays as it was
    for (const k of ['theme', 'design', 'header']) assert.deepEqual(plain[k], page[k]);
    assert.equal(plain.awards[0].color, page.awards[0].color);

    const colors = await put({ __look: ['colors'] });
    assert.equal(colors.theme.accent, '#E60000');
    assert.equal(colors.awards[0].color, '#E60000');
    assert.deepEqual(colors.design, page.design);
    assert.deepEqual(colors.header, page.header);

    const all = await put({ __look: ['colors', 'fonts', 'logo'] });
    assert.equal(all.design.headingFont, 'Oswald');
    assert.equal(all.design.align, page.design.align); // layout isn't part of a match
    assert.equal(all.header.logoLink, 'https://example.com/');
    assert.equal(all.__look, undefined);

    // The countdown's place and alignment are in Simple mode too; the rest of the layout still isn't.
    const moved = await put({ design: { ...wanted.design, countdownPosition: 'top', countdownAlign: 'center', width: 'wide' } });
    assert.deepEqual(moved.design, { ...all.design, countdownPosition: 'top', countdownAlign: 'center' });
    assert.deepEqual((await put({ design: undefined })).design, moved.design); // a save without them changes nothing
    const aligned = await put({ design: { stepsAlign: 'right', footerAlign: 'center', countdownWidth: 'medium', nominationsWidth: 'wide', width: 'wide' } });
    assert.deepEqual(aligned.design, { ...moved.design, stepsAlign: 'right', footerAlign: 'center', countdownWidth: 'medium', nominationsWidth: 'wide' });
    assert.equal((await put({ design: { countdownPosition: 'nope' } })).design.countdownPosition, 'right');

    // A template's badge gets its drawn picture saved, but its settings can't be changed, and a saved picture stays.
    const { page: tpl } = await user('POST', '/pages', { slug: 'tpl', template: 'red-carpet' });
    assert.equal(tpl.badges[0].png, null);
    const png = (n) => 'data:image/png;base64,' + Buffer.concat([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64'), Buffer.alloc(n)]).toString('base64');
    const draw = async (n) => (await user('PUT', '/pages/tpl', { ...tpl, updatedAt: null, badges: tpl.badges.map((b) => ({ ...b, name: 'Changed', png: png(n), pngCompact: png(n) })) })).page.badges[0];
    const drawn = await draw(0);
    assert.match(drawn.png, /^\/media\/.+\.png$/);
    assert.equal(drawn.name, tpl.badges[0].name);
    assert.equal((await draw(1)).png, drawn.png);

    // Two people editing the same page: the later save is refused, unless it's told to replace the other one.
    const { page: mine } = await user('GET', '/pages/mine');
    assert.equal((await admin('PUT', '/pages/mine', { ...mine, hero: { ...mine.hero, title: 'From the admin' } })).status, 200);
    const late = { ...mine, hero: { ...mine.hero, title: 'From the user' } };
    const refused = await user('PUT', '/pages/mine', late);
    assert.deepEqual([refused.status, refused.stale], [409, true]);
    assert.equal((await user('GET', '/pages/mine')).page.hero.title, 'From the admin');
    const replaced = await user('PUT', '/pages/mine', { ...late, __replace: true });
    assert.equal(replaced.page.hero.title, 'From the user');
    assert.equal(replaced.page.__replace, undefined);
    assert.equal((await user('PUT', '/pages/mine', replaced.page)).status, 200); // saving again carries on as normal

    // Allowed to use the tool: a bad address is refused for the address, not for the account.
    assert.equal((await user('POST', '/site-style', { url: 'http://localhost/' })).status, 400);
  } finally {
    if (child.exitCode === null) { const gone = once(child, 'exit'); child.kill(); await gone; }
    await fs.rm(root, { recursive: true, force: true });
  }
});
