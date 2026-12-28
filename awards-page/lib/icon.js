'use strict';
// Site icons (favicons): works out what kind of image the bytes are, and turns Windows .ico files,
// which the asset library doesn't take, into PNG.
const zlib = require('zlib');

const PNG_SIG = Buffer.from('89504e470d0a1a0a', 'hex');
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) { c ^= b; for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1; }
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(name, data) {
  const body = Buffer.concat([Buffer.from(name), data]);
  const len = Buffer.alloc(4), crc = Buffer.alloc(4);
  len.writeUInt32BE(data.length); crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
function encodePng(w, h, rgba) {
  const head = Buffer.alloc(13);
  head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = 6; // 8 bits a channel, RGBA
  const rows = Buffer.alloc(h * (w * 4 + 1));
  for (let y = 0; y < h; y++) rgba.copy(rows, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4);
  return Buffer.concat([PNG_SIG, chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}

// An old-style (bitmap) picture inside an .ico: stored bottom row first, followed by a 1-bit see-through mask.
function bitmapToPng(b) {
  const start = b.readUInt32LE(0), w = b.readInt32LE(4), h = b.readInt32LE(8) / 2, bpp = b.readUInt16LE(14);
  if (!(w > 0 && w <= 256 && h > 0 && h <= 256 && Number.isInteger(h)) || ![1, 4, 8, 24, 32].includes(bpp) || b.readUInt32LE(16) !== 0) return null;
  const colors = bpp <= 8 ? b.readUInt32LE(32) || 1 << bpp : 0;
  const stride = Math.ceil((w * bpp) / 32) * 4, maskStride = Math.ceil(w / 32) * 4;
  const pixels = start + colors * 4, mask = pixels + stride * h;
  if (b.length < mask) return null;
  const out = Buffer.alloc(w * h * 4);
  let seen = false;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const row = pixels + (h - 1 - y) * stride, o = (y * w + x) * 4;
    let p = row + (x * bpp) / 8;
    if (bpp <= 8) {
      const i = (b[row + Math.floor((x * bpp) / 8)] >> (8 - bpp - ((x * bpp) % 8))) & ((1 << bpp) - 1);
      if (i >= colors) return null;
      p = start + i * 4;
    }
    out[o] = b[p + 2]; out[o + 1] = b[p + 1]; out[o + 2] = b[p];
    out[o + 3] = bpp === 32 ? b[p + 3] : 255;
    if (bpp === 32 && out[o + 3]) seen = true;
  }
  if (!seen) { // no transparency of its own: use the mask
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const at = mask + (h - 1 - y) * maskStride + (x >> 3);
      out[(y * w + x) * 4 + 3] = at < b.length && (b[at] >> (7 - (x & 7))) & 1 ? 0 : 255;
    }
  }
  return encodePng(w, h, out);
}

// The biggest picture in an .ico file, as PNG. Null when it can't be read.
function icoToPng(buf) {
  try {
    const list = [];
    for (let i = 0; i < Math.min(buf.readUInt16LE(4), 64); i++) {
      const e = 6 + i * 16;
      const at = buf.readUInt32LE(e + 12);
      list.push({ size: buf[e] || 256, bits: buf.readUInt16LE(e + 6), data: buf.subarray(at, at + buf.readUInt32LE(e + 8)) });
    }
    list.sort((a, b) => b.size - a.size || b.bits - a.bits);
    for (const { data } of list) {
      const png = data.subarray(0, 8).equals(PNG_SIG) ? data : data.length > 40 ? bitmapToPng(data) : null;
      if (png) return png;
    }
  } catch {}
  return null;
}

// Any site icon as a data: URL the asset library accepts, or null.
function iconData(buf) {
  const hex = buf.subarray(0, 12).toString('hex');
  let type = null;
  if (hex.startsWith('00000100')) { buf = icoToPng(buf); if (!buf) return null; type = 'image/png'; }
  else if (hex.startsWith('89504e470d0a1a0a')) type = 'image/png';
  else if (hex.startsWith('ffd8ff')) type = 'image/jpeg';
  else if (hex.startsWith('47494638')) type = 'image/gif';
  else if (hex.startsWith('52494646') && buf.subarray(8, 12).toString() === 'WEBP') type = 'image/webp';
  else if (/^\s*(<\?xml|<!--|<!doctype svg|<svg)/i.test(buf.subarray(0, 200).toString('utf8').replace(/^\ufeff/, '')) && /<svg[\s>]/i.test(buf.subarray(0, 2048).toString('utf8'))) type = 'image/svg+xml';
  return type && `data:${type};base64,${buf.toString('base64')}`;
}

module.exports = { iconData, icoToPng, encodePng };
