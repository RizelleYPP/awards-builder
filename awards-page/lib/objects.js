'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand } = require('@aws-sdk/client-s3');
const { root } = require('./records');
const local = path.join(root, 'assets', 'files');
const bucket = process.env.AWARDS_S3_BUCKET;
const prefix = 'awards-builder/assets/';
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
  if (client) await client.send(new DeleteObjectCommand(target(name)));
  else await fs.rm(path.join(local, name), { force: true });
}
async function importFile(name, bytes, asset) {
  const hash = data => crypto.createHash('sha256').update(data).digest('hex');
  if (hash(bytes) !== asset.hash) throw Error('Legacy asset checksum mismatch: ' + name);
  await put(name, bytes, asset.type);
  if (hash(await get(name)) !== asset.hash) throw Error('Stored asset checksum mismatch: ' + name);
}
module.exports = { filename, put, get, remove, importFile };
