'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtemp, cp, symlink, rm } = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { createRequire } = require('node:module');
const sharp = require('sharp');
const { makeCard } = require('../lib/shareCard');

const solid = (width, height, background, channels = 3) => sharp({ create: { width, height, channels, background } });
const at = async (jpg, x, y) => [...(await sharp(jpg).extract({ left: x, top: y, width: 1, height: 1 }).raw().toBuffer())].slice(0, 3);
const near = (a, b) => a.every((v, i) => Math.abs(v - b[i]) < 14);

test('every share picture comes out 1200 x 630', async () => {
  const cases = {
    tall: [await solid(1200, 1714, '#cc2200').jpeg().toBuffer(), 'jpg'], wide: [await solid(1200, 675, '#cc2200').jpeg().toBuffer(), 'jpg'],
    tiny: [await solid(20, 20, '#cc2200').png().toBuffer(), 'png'], strip: [await solid(3000, 90, '#cc2200').webp().toBuffer(), 'webp'],
    gif: [await solid(300, 300, '#cc2200').gif().toBuffer(), 'gif'], svg: [Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 10"><path fill="#fff" d="M0 0h40v10H0z"/></svg>'), 'svg'],
  };
  for (const [name, [bytes, ext]] of Object.entries(cases)) {
    const m = await sharp(await makeCard(bytes, { ext }, '#101820')).metadata();
    assert.deepEqual([m.format, m.width, m.height], ['jpeg', 1200, 630], name);
  }
  const tall = await makeCard(cases.tall[0], { ext: 'jpg' }, '#101820');
  assert.ok(near(await at(tall, 600, 5), [204, 34, 0]) && near(await at(tall, 600, 624), [204, 34, 0])); // whole height shown
  assert.ok((await at(tall, 20, 300))[0] < 150); // darker copy at the sides
  const logo = await makeCard(cases.svg[0], { ext: 'svg' }, '#101820');
  assert.ok(near(await at(logo, 600, 315), [255, 255, 255]));
  await assert.rejects(makeCard(Buffer.from('nope'), { ext: 'png' }, '#101820'));
});

test('see-through logos sit on the page color, and sideways photos are turned upright', async () => {
  const clear = await solid(400, 200, { r: 0, g: 0, b: 0, alpha: 0 }, 4).composite([{ input: await solid(100, 100, '#ffffff').png().toBuffer() }]).png().toBuffer();
  assert.ok(near(await at(await makeCard(clear, { ext: 'png' }, '#101820'), 5, 5), [16, 24, 32]));
  const sideways = await solid(1200, 600, '#cc2200').withMetadata({ orientation: 6 }).jpeg().toBuffer(); // really 600 x 1200
  assert.ok((await at(await makeCard(sideways, { ext: 'jpg' }, '#101820'), 20, 300))[0] < 150);
});

test('published pages get a share picture; drafts and broken images are left alone', async (t) => {
  const saved = {};
  for (const key of ['AWARDS_DB_NAME', 'AWARDS_S3_BUCKET']) { saved[key] = process.env[key]; delete process.env[key]; }
  t.after(() => { for (const [k, v] of Object.entries(saved)) if (v !== undefined) process.env[k] = v; });
  const dir = await mkdtemp(path.join(os.tmpdir(), 'awards-card-'));
  try {
    const app = path.join(__dirname, '..');
    await cp(path.join(app, 'lib'), path.join(dir, 'lib'), { recursive: true });
    await symlink(path.join(app, 'node_modules'), path.join(dir, 'node_modules'));
    const load = createRequire(path.join(dir, 'app.js'));
    const store = load('./lib/store'), assets = load('./lib/assets'), { defaults } = load('./lib/page');
    const url = async (buf) => 'data:image/png;base64,' + (await buf).toString('base64');
    let page = defaults('one');
    page.share.image = await url(solid(600, 900, '#cc2200').png().toBuffer());
    page = await store.save(page, null);
    const id = store.sharePicture(page);
    const draft = await assets.shareCard(id, page.theme.background);
    assert.deepEqual([draft.ready, draft.image], [false, page.share.image]);
    page = await store.save({ ...page, published: true }, 'one');
    const live = await assets.shareCard(id, page.theme.background);
    assert.equal(live.ready, true);
    assert.equal(live.key, draft.key); // the link code is the same before and after it's made
    assert.equal((await sharp((await assets.file(live.image.slice(7))).body).metadata()).width, 1200);
    assert.equal((await assets.get(id)).cards, undefined);
    assert.notEqual((await assets.shareCard(id, '#ABCDEF')).key, live.key);

    const broken = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(40)]);
    const log = console.error; console.error = () => {};
    try { page = await store.save({ ...page, share: { ...page.share, image: await url(Promise.resolve(broken)) } }, 'one'); } finally { console.error = log; }
    assert.equal((await assets.shareCard(store.sharePicture(page), page.theme.background)).ready, false); // still saved, shared with the original

    await assets.remove(id);
    assert.equal(await assets.file(live.image.slice(7)), null);
    assert.deepEqual((await require('node:fs/promises').readdir(path.join(dir, 'data/assets/files'))).filter((f) => f.includes('-card-')), []);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
