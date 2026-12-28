'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('node:zlib');
const { iconData, encodePng } = require('../lib/icon');
const { readHtml } = require('../lib/siteStyle');

const ico = (w, bpp, data) => {
  const h = Buffer.alloc(22);
  h.writeUInt16LE(1, 2); h.writeUInt16LE(1, 4); h[6] = w; h[7] = w; h.writeUInt16LE(bpp, 12); h.writeUInt32LE(data.length, 14); h.writeUInt32LE(22, 18);
  return Buffer.concat([h, data]);
};
const bmp = (w, bpp, rest, colors = 0) => {
  const h = Buffer.alloc(40);
  h.writeUInt32LE(40, 0); h.writeInt32LE(w, 4); h.writeInt32LE(w * 2, 8); h.writeUInt16LE(1, 12); h.writeUInt16LE(bpp, 14); h.writeUInt32LE(colors, 32);
  return Buffer.concat([h, Buffer.from(rest)]);
};
const pixels = (url) => { // our own PNGs have one IDAT and no row filters
  const b = Buffer.from(url.split(',')[1], 'base64'), w = b.readUInt32BE(16), at = b.indexOf('IDAT');
  const raw = zlib.inflateSync(b.subarray(at + 4, at + 4 + b.readUInt32BE(at - 4)));
  return Array.from({ length: raw.length / (w * 4 + 1) }, (_, y) => [...raw.subarray(y * (w * 4 + 1) + 1, (y + 1) * (w * 4 + 1))]).flat();
};

test('.ico files become PNG', () => {
  const png = encodePng(1, 1, Buffer.from([1, 2, 3, 255]));
  assert.equal(iconData(ico(1, 32, png)), 'data:image/png;base64,' + png.toString('base64')); // a PNG inside is used as it is
  // 2 × 2, 32-bit: bottom row first, blue-green-red-alpha
  const c32 = [0, 0, 255, 255, 0, 255, 0, 255, 255, 0, 0, 255, 0, 0, 0, 0];
  assert.deepEqual(pixels(iconData(ico(2, 32, bmp(2, 32, [...c32, 0, 0, 0, 0, 0, 0, 0, 0])))),
    [0, 0, 255, 255, 0, 0, 0, 0, 255, 0, 0, 255, 0, 255, 0, 255]);
  // 2 × 2 with a 2-color palette; the mask hides the top left pixel
  assert.deepEqual(pixels(iconData(ico(2, 1, bmp(2, 1, [0, 0, 255, 0, 255, 255, 255, 0, 0x40, 0, 0, 0, 0x80, 0, 0, 0, 0, 0, 0, 0, 0x80, 0, 0, 0], 2)))),
    [255, 255, 255, 0, 255, 0, 0, 255, 255, 0, 0, 255, 255, 255, 255, 255]);
  for (const junk of [ico(2, 32, bmp(2, 32, [1, 2, 3])), Buffer.from('000001000900', 'hex'), Buffer.from('<html><svg></svg></html>'), Buffer.alloc(0)]) assert.equal(iconData(junk), null);
  assert.match(iconData(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>')), /^data:image\/svg\+xml/);
});

test("the site's sharpest tab icon is tried first, then /favicon.ico", () => {
  const { icons } = readHtml(`<link rel="shortcut icon" href="/s.png"><link rel="icon" sizes="16x16" href="/16.png"><link rel="mask-icon" href="/mask.svg">
    <link rel="apple-touch-icon" href="/touch.png"><link rel="icon" type="image/svg+xml" href="/i.svg">`, 'https://example.com/a/');
  assert.deepEqual(icons.map((u) => new URL(u).pathname), ['/i.svg', '/touch.png', '/s.png', '/16.png', '/favicon.ico']);
  assert.deepEqual(readHtml('<p>', 'https://example.com/a/').icons, ['https://example.com/favicon.ico']);
});
