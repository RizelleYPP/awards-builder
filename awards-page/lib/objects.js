'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand } = require('@aws-sdk/client-s3');
const { root } = require('./records');
const local = path.join(root, 'assets', 'files');
const bucket = process.env.AWARDS_S3_BUCKET;
const prefix = 'awards-builder/assets/';
const useCdn = bucket === 'paysite';
if (process.env.AWARDS_DB_NAME && !bucket) throw Error('Awards object storage must be configured with the database.');
const client = bucket && new S3Client({
  endpoint: process.env.AWARDS_S3_ENDPOINT, region: process.env.AWARDS_S3_REGION,
  forcePathStyle: true, requestChecksumCalculation: 'WHEN_REQUIRED', responseChecksumValidation: 'WHEN_REQUIRED',
  credentials: { accessKeyId: process.env.AWARDS_S3_KEY, secretAccessKey: process.env.AWARDS_S3_SECRET },
});
function filename(asset) {
  const name = asset.id + '.' + asset.ext;
  if (!/^[a-f0-9]{16}\.(png|jpg|gif|webp|svg)$/.test(name)) throw Error('Invalid asset key');
  return name;
}
function target(name) { return { Bucket: bucket, Key: prefix + name }; }
// The thumbnail CDN serves the bucket's thumbs/ directory. SVG originals
// retain their sandboxed /media route; their shareable rendition is a PNG.
function sharePath(name) {
  return prefix + name.replace(/\.svg$/, '.png');
}
function shareUrl(asset) {
  const name = filename(asset);
  return useCdn ? 'https://thumbs.paysite.com/' + sharePath(name) : '/media/' + name;
}
// Share cards (1200 x 630, see shareCard.js): next to the image they're made from, on the CDN when there is one.
function cardFile(asset, key) { return `${asset.id}-card-${key}.jpg`; }
function cardUrl(asset, key) {
  const name = cardFile(asset, key);
  return useCdn ? 'https://thumbs.paysite.com/' + prefix + name : '/media/' + name;
}
async function putCard(asset, key, bytes) {
  const name = cardFile(asset, key);
  return useCdn ? publish(name, bytes, 'image/jpeg') : put(name, bytes, 'image/jpeg');
}
async function publish(name, bytes, type) {
  if (!useCdn) return;
  if (type === 'image/svg+xml') {
    try {
      const image = require('sharp')(bytes, { limitInputPixels: 32 * 1024 * 1024 });
      if ((await image.metadata()).format !== 'svg') throw Error('Invalid SVG');
      bytes = await image.resize({ width: 2048, height: 2048, fit: 'inside', withoutEnlargement: true }).png().toBuffer();
    } catch {
      throw Object.assign(new Error('This SVG could not be prepared for sharing. Try exporting it as a PNG.'), { status: 400 });
    }
    type = 'image/png';
  }
  await client.send(new PutObjectCommand({
    Bucket: bucket, Key: 'thumbs/' + sharePath(name), Body: bytes, ContentType: type,
    CacheControl: 'public, max-age=31536000, immutable', ACL: 'public-read',
  }));
}
async function put(name, bytes, type) {
  if (client) await client.send(new PutObjectCommand({ ...target(name), Body: bytes, ContentType: type }));
  else { await fs.mkdir(local, { recursive: true }); await fs.writeFile(path.join(local, name), bytes); }
}
async function get(name) {
  if (!client) return fs.readFile(path.join(local, name));
  const result = await client.send(new GetObjectCommand(target(name)));
  return Buffer.from(await result.Body.transformToByteArray());
}
async function remove(name) {
  if (useCdn) await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: 'thumbs/' + sharePath(name) }));
  if (client) await client.send(new DeleteObjectCommand(target(name)));
  else await fs.rm(path.join(local, name), { force: true });
}
async function importFile(name, bytes, asset) {
  const hash = data => crypto.createHash('sha256').update(data).digest('hex');
  if (hash(bytes) !== asset.hash) throw Error('Legacy asset checksum mismatch: ' + name);
  await put(name, bytes, asset.type);
  if (hash(await get(name)) !== asset.hash) throw Error('Stored asset checksum mismatch: ' + name);
}
module.exports = { filename, put, get, remove, importFile, useCdn, shareUrl, publish, cardFile, cardUrl, putCard };
