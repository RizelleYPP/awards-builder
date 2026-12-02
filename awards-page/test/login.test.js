'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { createServer } = require('node:net');
const path = require('node:path');
const os = require('node:os');

test('login requires verification, remembers the device across restarts, and revokes on logout', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'awards-login-'));
  const app = path.resolve(__dirname, '..');
  const probe = createServer();
  probe.listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const port = probe.address().port;
  await new Promise(resolve => probe.close(resolve));
  const base = 'http://127.0.0.1:' + port;
  let child;
  async function stop() {
    if (child && child.exitCode === null && child.signalCode === null) {
      const stopped = once(child, 'exit');
      child.kill();
      await stopped;
    }
  }
  async function start(local = false) {
    const verification = local ? {} : {
      AWARDS_HCAPTCHA_SITE_KEY: '10000000-ffff-ffff-ffff-000000000001', AWARDS_HCAPTCHA_SECRET: 'test-only',
    };
    child = spawn(process.execPath, ['--require', './mock-provider.cjs', 'server.js', ...(local ? ['--local'] : [])], {
      cwd: root, stdio: 'ignore', env: {
        PATH: process.env.PATH, PORT: String(port), ADMIN_USERNAME: 'staff', ADMIN_PASSWORD: 'sample-password',
        ...verification,
      },
    });
    for (let i = 0; i < 120; i++) {
      if (child.exitCode !== null) throw Error('Test server exited');
      try { if ((await fetch(base + '/healthz')).ok) return; } catch {}
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    throw Error('Test server did not start');
  }
  function login(response, remember, password = 'sample-password') {
    const body = new URLSearchParams({username:'staff', password});
    if (response) body.set('h-captcha-response', response);
    if (remember) body.set('remember', 'on');
    return fetch(base + '/admin/login', {method:'POST', body, redirect:'manual'});
  }
  try {
    await fs.copyFile(path.join(app, 'server.js'), path.join(root, 'server.js'));
    await fs.cp(path.join(app, 'admin'), path.join(root, 'admin'), {recursive:true});
    await fs.cp(path.join(app, 'lib'), path.join(root, 'lib'), {recursive:true});
    await fs.symlink(path.join(app, 'node_modules'), path.join(root, 'node_modules'));
    await fs.writeFile(path.join(root, 'mock-provider.cjs'), `
      global.fetch = async (url, options) => {
        const data = options.body;
        const success = url === 'https://api.hcaptcha.com/siteverify' && options.method === 'POST' &&
          data.get('secret') === 'test-only' && data.get('sitekey') === process.env.AWARDS_HCAPTCHA_SITE_KEY &&
          data.get('response') === 'verified';
        return {ok:true, json:async () => ({success})};
      };
    `);
    await start();
    for (const response of ['', 'rejected']) {
      const denied = await login(response, true);
      assert.equal(denied.headers.get('location'), '/admin/login?e=captcha');
      assert.equal(denied.headers.get('set-cookie'), null);
    }
    const hostedForm = await (await fetch(base + '/admin/login')).text();
    assert.match(hostedForm, /js\.hcaptcha\.com/);
    const ordinary = await login('verified', false);
    assert.match(ordinary.headers.get('set-cookie'), /Max-Age=43200/);
    const remembered = await login('verified', true);
    const cookie = remembered.headers.get('set-cookie');
    assert.match(cookie, /HttpOnly/);
    assert.match(cookie, /Max-Age=2592000/);
    const headers = {Cookie:cookie.split(';')[0]};
    assert(!(await fs.readFile(path.join(root, 'data/sessions.json'), 'utf8')).includes(headers.Cookie.split('=')[1]));
    await stop();
    await start();
    assert.equal((await fetch(base + '/admin/api/me', {headers})).status, 200);
    await fetch(base + '/admin/logout', {method:'POST', headers, redirect:'manual'});
    assert.equal((await fetch(base + '/admin/api/me', {headers})).status, 401);
    await stop();
    await start(true);
    const localForm = await (await fetch(base + '/admin/login')).text();
    assert.doesNotMatch(localForm, /h-captcha|js\.hcaptcha\.com/);
    const badPassword = await login('', false, 'wrong');
    assert.equal(badPassword.headers.get('set-cookie'), null);
    assert.equal(badPassword.headers.get('location'), '/admin/login?e=1');
    const localLogin = await login('', true);
    assert.equal(localLogin.headers.get('location'), '/admin');
    const localHeaders = {Cookie:localLogin.headers.get('set-cookie').split(';')[0], 'Content-Type':'application/json'};
    const bytes = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>');
    const upload = await fetch(base + '/admin/api/assets', {method:'POST', headers:localHeaders,
      body:JSON.stringify({data:'data:image/svg+xml;base64,' + bytes.toString('base64'), name:'Local test'})});
    assert.equal(upload.status, 201);
    const {asset} = await upload.json();
    assert.deepEqual(await fs.readFile(path.join(root, 'data/assets/files', asset.id + '.svg')), bytes);
  } finally { await stop(); await fs.rm(root, {recursive:true, force:true}); }
});
