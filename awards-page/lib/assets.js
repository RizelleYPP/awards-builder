'use strict';
// Unified asset library: every uploaded image (award logos, emblems, screenshots, badges, scene thumbnails)
// lives here once and is reused by any page or history entry. Files are in data/assets/files/,
// the list (names, folders, sizes) in data/assets/index.json. Pages point to an asset by its
// public address, /media/<id>.<ext>, so replacing nothing in the page is needed when it's reused.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DIR = path.join(__dirname, '..', 'data', 'assets');
const FILES = path.join(DIR, 'files');
const INDEX = path.join(DIR, 'index.json');
const MAX_BYTES = 2 * 1024 * 1024;
const MAX_ASSETS = 1000;
const FOLDERS = ['logos', 'badges', 'screenshots', 'thumbnails', 'other'];
const TYPES = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif', 'image/svg+xml': 'svg' };
const EXT_TYPES = Object.fromEntries(Object.entries(TYPES).map(([t, e]) => [e, t]));
const MEDIA_RE = /^\/media\/([a-f0-9]{16})\.(png|jpg|webp|gif|svg)$/;
const DATA_RE = /^data:(image\/(?:png|jpeg|webp|gif|svg\+xml));base64,([A-Za-z0-9+/=]+)$/;

const bad = (msg, status = 400) => Object.assign(new Error(msg), { status });

function read() {
  try { const d = JSON.parse(fs.readFileSync(INDEX, 'utf8')); return Array.isArray(d.assets) ? d.assets : []; } catch { return []; }
}
function write(list) {
  fs.mkdirSync(DIR, { recursive: true });
  const tmp = INDEX + '.' + process.pid + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify({ assets: list, updatedAt: new Date().toISOString() }, null, 2));
  fs.renameSync(tmp, INDEX);
}

const urlOf = (a) => `/media/${a.id}.${a.ext}`;
const pub = (a) => ({ ...a, url: urlOf(a) });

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

function list() { return read().map(pub); }
function get(id) { const a = read().find((x) => x.id === id); return a ? pub(a) : null; }

// Adds an image from a data: URL. The same picture uploaded twice is kept once (matched by its contents).
function add({ data, name, folder }, by = '') {
  const m = DATA_RE.exec(String(data || ''));
  if (!m) throw bad('Upload a PNG, JPG, WebP, GIF or SVG image.');
  const type = m[1];
  const buf = Buffer.from(m[2], 'base64');
  if (!buf.length) throw bad('That image is empty.');
  if (buf.length > MAX_BYTES) throw bad('That image is over 2 MB. Use a smaller one.');
  if (!sniff(buf, type)) throw bad('That file isn’t the image type it says it is.');
  const hash = crypto.createHash('sha256').update(buf).digest('hex');
  const all = read();
  const same = all.find((a) => a.hash === hash);
  if (same) return { asset: pub(same), existing: true };
  if (all.length >= MAX_ASSETS) throw bad(`The library holds up to ${MAX_ASSETS} images. Delete some you don't use.`);
  const a = {
    id: crypto.randomBytes(8).toString('hex'),
    ext: TYPES[type], type, size: buf.length, hash,
    ...(dimensions(buf, type) || {}),
    name: cleanName(name), folder: cleanFolder(folder),
    createdAt: new Date().toISOString(), by: String(by || '').slice(0, 40),
  };
  fs.mkdirSync(FILES, { recursive: true });
  fs.writeFileSync(path.join(FILES, `${a.id}.${a.ext}`), buf);
  all.push(a);
  write(all);
  return { asset: pub(a), existing: false };
}

function update(id, { name, folder }) {
  const all = read();
  const a = all.find((x) => x.id === id);
  if (!a) throw bad('Image not found.', 404);
  if (name !== undefined) a.name = cleanName(name);
  if (folder !== undefined) a.folder = cleanFolder(folder);
  write(all);
  return pub(a);
}

function remove(id) {
  const all = read();
  const a = all.find((x) => x.id === id);
  if (!a) throw bad('Image not found.', 404);
  write(all.filter((x) => x !== a));
  try { fs.unlinkSync(path.join(FILES, `${a.id}.${a.ext}`)); } catch {}
}

// For the public /media/<id>.<ext> route.
function file(name) {
  const m = /^([a-f0-9]{16})\.(png|jpg|webp|gif|svg)$/.exec(name);
  if (!m) return null;
  const a = read().find((x) => x.id === m[1] && x.ext === m[2]);
  return a ? { path: path.join(FILES, `${a.id}.${a.ext}`), type: EXT_TYPES[a.ext] } : null;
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

module.exports = { list, get, add, update, remove, file, usage, FOLDERS, MEDIA_RE, DATA_RE, MAX_BYTES };
