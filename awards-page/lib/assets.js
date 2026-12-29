'use strict';
// Library metadata is separate from the immutable image bytes.
const records = require('./records');
const objects = require('./objects');
const crypto = require('crypto');
const { makeCard, cardKey } = require('./shareCard');

const MAX_BYTES = 2 * 1024 * 1024;
const MAX_ASSETS = 1000;
const FOLDERS = ['logos', 'badges', 'screenshots', 'thumbnails', 'other'];
const TYPES = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif', 'image/svg+xml': 'svg' };
const EXT_TYPES = Object.fromEntries(Object.entries(TYPES).map(([t, e]) => [e, t]));
const MEDIA_RE = /^\/media\/([a-f0-9]{16})\.(png|jpg|webp|gif|svg)$/;
const DATA_RE = /^data:(image\/(?:png|jpeg|webp|gif|svg\+xml));base64,([A-Za-z0-9+/=]+)$/;

const bad = (msg, status = 400) => Object.assign(new Error(msg), { status });

const urlOf = (a) => `/media/${a.id}.${a.ext}`;
const pub = ({ cdnPublished, cards, ...asset }) => ({ ...asset, url: urlOf(asset), shareUrl: objects.shareUrl(asset) });

// The file really is the image type it claims (checked by its first bytes, not its name).
function sniff(buf, type) {
  const hex = buf.subarray(0, 12).toString('hex');
  switch (type) {
    case 'image/png': return hex.startsWith('89504e470d0a1a0a');
    case 'image/jpeg': return hex.startsWith('ffd8ff');
    case 'image/gif': return hex.startsWith('47494638');
    case 'image/webp': return hex.startsWith('52494646') && buf.subarray(8, 12).toString() === 'WEBP';
    case 'image/svg+xml': return /<svg[\s>]/i.test(buf.subarray(0, 2048).toString('utf8'));
    default: return false;
  }
}

// Width × height for PNG, GIF, JPEG and WebP (shown in the library). Null when unknown.
function dimensions(buf, type) {
  try {
    if (type === 'image/png') return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
    if (type === 'image/gif') return { width: buf.readUInt16LE(6), height: buf.readUInt16LE(8) };
    if (type === 'image/webp') {
      const kind = buf.subarray(12, 16).toString();
      if (kind === 'VP8X') return { width: 1 + buf.readUIntLE(24, 3), height: 1 + buf.readUIntLE(27, 3) };
      if (kind === 'VP8 ') return { width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff };
      if (kind === 'VP8L') { const b = buf.readUInt32LE(21); return { width: 1 + (b & 0x3fff), height: 1 + ((b >> 14) & 0x3fff) }; }
    }
    if (type === 'image/jpeg') {
      let i = 2;
      while (i < buf.length) {
        if (buf[i] !== 0xff) return null;
        const m = buf[i + 1];
        if ((m >= 0xc0 && m <= 0xc3) || (m >= 0xc5 && m <= 0xc7) || (m >= 0xc9 && m <= 0xcb) || (m >= 0xcd && m <= 0xcf)) return { width: buf.readUInt16BE(i + 7), height: buf.readUInt16BE(i + 5) };
        i += 2 + buf.readUInt16BE(i + 2);
      }
    }
  } catch {}
  return null;
}

const cleanName = (n) => String(n || '').replace(/\.[a-z0-9]{2,4}$/i, '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 80) || 'Image';
const cleanFolder = (f) => (FOLDERS.includes(f) ? f : 'other');

async function list() {
  return (await records.list('assets')).filter(a => !a.pending).map(pub);
}
async function get(id) {
  const asset = await records.get('assets', id);
  return asset && !asset.pending ? pub(asset) : null;
}

// Adds an image from a data: URL. The same picture uploaded twice is kept once (matched by its contents).
async function add({ data, name, folder }, by = '') {
  const m = DATA_RE.exec(String(data || ''));
  if (!m) throw bad('Upload a PNG, JPG, WebP, GIF or SVG image.');
  const type = m[1];
  const buf = Buffer.from(m[2], 'base64');
  if (!buf.length) throw bad('That image is empty.');
  if (buf.length > MAX_BYTES) throw bad('That image is over 2 MB. Use a smaller one.');
  if (!sniff(buf, type)) throw bad('That file isn’t the image type it says it is.');
  const hash = crypto.createHash('sha256').update(buf).digest('hex');
  const same = await records.byLookup('assets', hash);
  if (same && !same.pending) return { asset: pub(same), existing: true };
  if (!same && await records.count('assets') >= MAX_ASSETS) throw bad(`The library holds up to ${MAX_ASSETS} images. Delete some you don't use.`);
  const a = {
    id: same?.id || crypto.randomBytes(8).toString('hex'),
    ext: TYPES[type], type, size: buf.length, hash,
    ...(dimensions(buf, type) || {}),
    name: cleanName(name), folder: cleanFolder(folder),
    createdAt: new Date().toISOString(), by: String(by || '').slice(0, 40),
  };
  // A pending row reserves the hash and key until both stores confirm the upload.
  // A retry of the same bytes reuses that key after an interrupted write.
  await records.save('assets', { ...a, pending: 'upload' }, same?.id);
  const filename = objects.filename(a);
  await objects.put(filename, buf, type);
  if (objects.useCdn) {
    await objects.publish(filename, buf, type);
    a.cdnPublished = true;
  }
  await records.save('assets', a, a.id);
  return { asset: pub(a), existing: false };
}

async function storeImages(slots) {
  for (const [object, field, name, folder] of slots) {
    const { asset } = await add({ data: object[field], name, folder });
    object[field] = asset.url;
  }
}
async function update(id, { name, folder }) {
  const a = await records.get('assets', id);
  if (!a || a.pending) throw bad('Image not found.', 404);
  if (name !== undefined) a.name = cleanName(name);
  if (folder !== undefined) a.folder = cleanFolder(folder);
  await records.save('assets', a, id);
  return pub(a);
}

async function remove(id) {
  const a = await records.get('assets', id);
  if (!a) throw bad('Image not found.', 404);
  await records.save('assets', { ...a, pending: 'delete' }, id);
  for (const key of a.cards || []) await objects.remove(objects.cardFile(a, key));
  await objects.remove(objects.filename(a));
  await records.remove('assets', id);
}
async function recover() {
  for (const a of await records.list('assets')) {
    if (a.pending) {
      await remove(a.id);
    } else if (objects.useCdn && !a.cdnPublished) {
      const name = objects.filename(a);
      const bytes = await objects.get(name);
      if (crypto.createHash('sha256').update(bytes).digest('hex') !== a.hash) throw Error('Asset checksum mismatch: ' + name);
      await objects.publish(name, bytes, a.type);
      await records.save('assets', { ...a, cdnPublished: true }, a.id);
    }
  }
}
// The wide share picture for a library image on a page with this background color: { key, image, ready }.
// `image` is the original until the wide one has been made.
async function shareCard(id, background) {
  const a = await records.get('assets', id);
  if (!a || a.pending) return null;
  const key = cardKey(a, background), ready = (a.cards || []).includes(key);
  return { key: `${a.id}-${key}`, image: ready ? objects.cardUrl(a, key) : objects.shareUrl(a), ready };
}
// Makes it if it isn't there yet. Runs in the write queue, like every change to the library.
async function makeShareCard(id, background) {
  const a = await records.get('assets', id);
  if (!a || a.pending) return;
  const key = cardKey(a, background);
  if ((a.cards || []).includes(key)) return;
  await objects.putCard(a, key, await makeCard(await objects.get(objects.filename(a)), a, background));
  await records.save('assets', { ...a, cards: [...(a.cards || []), key] }, id);
}
async function file(name, head) {
  const card = /^([a-f0-9]{16})-card-([a-f0-9]{1,8})\.jpg$/.exec(name);
  if (card) {
    const a = await records.get('assets', card[1]);
    if (!a || a.pending || objects.useCdn || !(a.cards || []).includes(card[2])) return null;
    const body = await objects.get(name);
    return { body: head ? '' : body, type: 'image/jpeg', size: body.length };
  }
  const m = MEDIA_RE.exec('/media/' + name);
  if (!m) return null;
  const a = await get(m[1]);
  if (!a || a.ext !== m[2]) return null;
  return { body: head ? '' : await objects.get(objects.filename(a)), type: EXT_TYPES[a.ext], size: a.size };
}

// Where each image is used: { id: [{ kind: 'page'|'history', slug?, name }] }.
function usage(pages, historyEntries) {
  const out = {};
  const note = (text, where) => {
    for (const m of String(text).matchAll(/\/media\/([a-f0-9]{16})\./g)) {
      const list = out[m[1]] || (out[m[1]] = []);
      if (!list.some((w) => w.kind === where.kind && w.slug === where.slug && w.name === where.name)) list.push(where);
    }
  };
  for (const p of pages) note(JSON.stringify(p), { kind: 'page', slug: p.slug, name: p.name || p.slug });
  for (const e of historyEntries) note(`${e.badge || ''} ${e.thumb || ''}`, { kind: 'history', name: [e.year, e.title || e.category].filter(Boolean).join(' · ') });
  return out;
}

module.exports = { storeImages, recover, list, get, add, update, remove, file, usage, shareCard, makeShareCard, FOLDERS, MEDIA_RE, DATA_RE, MAX_BYTES };
