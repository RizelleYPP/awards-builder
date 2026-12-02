'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtemp, cp, symlink, rm } = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { createRequire } = require('node:module');

test('durable builder operations preserve media links, accounts, and history', async (t) => {
  const saved = {};
  for (const key of ['AWARDS_DB_NAME', 'AWARDS_S3_BUCKET']) {
    saved[key] = process.env[key];
    delete process.env[key];
  }
  t.after(() => { for (const [key, value] of Object.entries(saved)) if (value !== undefined) process.env[key] = value; });
  const dir = await mkdtemp(path.join(os.tmpdir(), 'awards-test-'));
  try {
    const app = path.join(__dirname, '..');
    await cp(path.join(app, 'lib'), path.join(dir, 'lib'), { recursive: true });
    await symlink(path.join(app, 'node_modules'), path.join(dir, 'node_modules'));
    const load = createRequire(path.join(dir, 'app.js'));
    const store = load('./lib/store'), assets = load('./lib/assets');
    const users = load('./lib/users'), history = load('./lib/history');
    const {defaults} = load('./lib/page');
    const data = 'data:image/svg+xml;base64,' + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>').toString('base64');
    const page = defaults('first');
    page.header.logo = data;
    const first = await store.save(page, null);
    assert.match(first.header.logo, /^\/media\//);
    const dup = await assets.add({name:'copy', data});
    assert.equal(dup.existing, true);
    assert.equal(dup.asset.shareUrl, first.header.logo);
    assert.equal((await assets.file(first.header.logo.slice(7))).body.toString(), Buffer.from(data.split(',')[1], 'base64').toString());
    await store.save({...first, slug:'second'}, 'first');
    assert.equal(await store.get('first'), null);
    assert.equal((await store.get('second')).createdAt, first.createdAt);
    await history.save([{year:'2026',show:'Example',category:'Category',badge:data}]);
    assert.equal((await history.list())[0].badge, first.header.logo);
    const account = await users.create({username:'tester',password:'testing-password'}, 'owner');
    assert.equal((await users.verify('tester','testing-password')).id, account.id);
    await users.update(account.id,{disabled:true},'owner');
    assert.equal(await users.verify('tester','testing-password'), null);
    await users.remove(account.id);
    await store.remove('second');
    await assets.remove(dup.asset.id);
    assert.equal(await assets.file(first.header.logo.slice(7)), null);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
