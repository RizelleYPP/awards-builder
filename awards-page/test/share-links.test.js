'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { createRequire } = require('node:module');
const { S3Client } = require('@aws-sdk/client-s3');

test('publish and backfill CDN links while retaining the original media route', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'awards-cdn-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  t.mock.method(S3Client.prototype, 'send', async ({ constructor, input }) => {
    assert.equal(input.Bucket, 'paysite');
    switch (constructor.name) {
      case 'PutObjectCommand': objects.set(input.Key, input); break;
      case 'GetObjectCommand': return { Body: { transformToByteArray: () => objects.get(input.Key).Body } };
      case 'DeleteObjectCommand': objects.delete(input.Key); break;
      default: throw Error(constructor.name);
    }
  });
  const objects = new Map();
  process.env.AWARDS_S3_BUCKET = 'paysite';
  delete process.env.AWARDS_DB_NAME;
  const app = path.join(__dirname, '..');
  await fs.cp(path.join(app, 'lib'), path.join(root, 'lib'), { recursive: true });
  await fs.symlink(path.join(app, 'node_modules'), path.join(root, 'node_modules'));
  const load = createRequire(path.join(root, 'app.js'));
  const assets = load('./lib/assets'), records = load('./lib/records');
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><circle cx="4" cy="4" r="4"/></svg>');
  const { asset } = await assets.add({ data:'data:image/svg+xml;base64,' + svg.toString('base64') });
  const name = asset.id + '.svg';
  const cdnKey = 'thumbs/awards-builder/assets/' + asset.id + '.png';
  assert.equal(asset.url, '/media/' + name);
  assert.equal(asset.shareUrl, 'https://thumbs.paysite.com/' + cdnKey.slice('thumbs/'.length));
  assert.deepEqual((await assets.file(name)).body, svg);
  const png = objects.get(cdnKey).Body;
  assert.equal(png.subarray(0,8).toString('hex'), '89504e470d0a1a0a');
  const { asset: raster } = await assets.add({data:'data:image/png;base64,' + png.toString('base64')});
  const migratedKey = 'thumbs/awards-builder/assets/' + raster.id + '.png';
  objects.delete(migratedKey);
  const record = await records.get('assets', raster.id);
  delete record.cdnPublished;
  await records.save('assets', record, record.id);
  await assets.recover();
  assert.deepEqual(objects.get(migratedKey).Body, png);
  assert.equal(objects.get(migratedKey).ACL, 'public-read');
  assert.equal((await assets.get(raster.id)).shareUrl, 'https://thumbs.paysite.com/' + migratedKey.slice(7));
  await assets.remove(asset.id);
  await assets.remove(raster.id);
  assert.equal(objects.size, 0);
});
