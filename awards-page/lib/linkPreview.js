'use strict';
// Reads the share title and description (Open Graph tags) of a web page, for the Share strip's
// "Get text from link" button. The builder's server fetches the page because browsers can't read
// other sites directly. Kept safe: http(s) on the usual ports only, public addresses only (checked
// on every connection, redirects included), a short time limit, and only the top of the page.
const http = require('node:http');
const https = require('node:https');
const dns = require('node:dns');
const net = require('node:net');
const zlib = require('node:zlib');

const MAX_BYTES = 512 * 1024;   // the tags are in <head>; no need to read more
const TIMEOUT_MS = 6000;
const MAX_REDIRECTS = 4;

const blocked = new net.BlockList();
for (const [a, n] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15],
  ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4]]) blocked.addSubnet(a, n, 'ipv4');
for (const [a, n] of [['::', 128], ['::1', 128], ['fc00::', 7], ['fe80::', 10], ['64:ff9b::', 96], ['2001:db8::', 32], ['ff00::', 8]]) blocked.addSubnet(a, n, 'ipv6');

function isPrivate(ip) {
  const fam = net.isIP(ip);
  if (fam === 4) return blocked.check(ip, 'ipv4');
  if (fam === 6) {
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip); // IPv4 written as IPv6
    return mapped ? blocked.check(mapped[1], 'ipv4') : blocked.check(ip, 'ipv6');
  }
  return true;
}

const fail = (msg) => Object.assign(new Error(msg), { status: 400 });

// DNS lookup used for each connection: refuses names that point at private or local addresses.
function safeLookup(hostname, options, cb) {
  dns.lookup(hostname, { ...options, all: true }, (err, list) => {
    if (err) return cb(err);
    if (!list.length || list.some((a) => isPrivate(a.address))) return cb(fail('That address isn’t a public website.'));
    if (options && options.all) return cb(null, list);
    cb(null, list[0].address, list[0].family);
  });
}

function checkUrl(raw) {
  let u;
  try { u = new URL(String(raw || '').trim()); } catch { throw fail('Enter a full web address starting with https://'); }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') throw fail('The link must start with https://');
  if (u.username || u.password) throw fail('Links with a username or password can’t be read.');
  if (u.port && !['80', '443'].includes(u.port)) throw fail('Only normal web addresses can be read (no custom ports).');
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (net.isIP(host) && isPrivate(host)) throw fail('That address isn’t a public website.');
  if (/^(localhost|.*\.localhost|.*\.local|.*\.internal)$/i.test(host)) throw fail('That address isn’t a public website.');
  return u;
}

function get(u, deadline) {
  return new Promise((resolve, reject) => {
    const lib = u.protocol === 'https:' ? https : http;
    const req = lib.get(u, {
      lookup: safeLookup,
      timeout: Math.max(500, deadline - Date.now()),
      headers: { 'user-agent': 'Mozilla/5.0 (compatible; AwardsPageBuilder/1.0; link preview)', accept: 'text/html,application/xhtml+xml', 'accept-encoding': 'gzip, deflate, br', 'accept-language': 'en' },
    }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) { res.resume(); return resolve({ redirect: new URL(res.headers.location, u) }); }
      if (res.statusCode !== 200) { res.resume(); return reject(fail(`That page answered with an error (${res.statusCode}).`)); }
      const type = String(res.headers['content-type'] || '');
      if (type && !/html/i.test(type)) { res.resume(); return reject(fail('That link isn’t a web page.')); }
      const enc = String(res.headers['content-encoding'] || '').toLowerCase();
      const body = enc === 'gzip' ? res.pipe(zlib.createGunzip()) : enc === 'deflate' ? res.pipe(zlib.createInflate())
        : enc === 'br' ? res.pipe(zlib.createBrotliDecompress()) : res;
      const chunks = []; let size = 0, done = false;
      const finish = () => { if (done) return; done = true; req.destroy(); resolve({ html: Buffer.concat(chunks).toString('utf8') }); };
      body.on('data', (c) => { chunks.push(c); size += c.length; if (size >= MAX_BYTES) finish(); });
      body.on('end', finish);
      body.on('error', (e) => (size ? finish() : reject(e)));
    });
    const tooSlow = () => req.destroy(fail('That page took too long to answer.'));
    const timer = setTimeout(tooSlow, Math.max(500, deadline - Date.now())); // whole request, not just quiet time
    req.on('timeout', tooSlow);
    req.on('close', () => clearTimeout(timer));
    req.on('error', reject);
  });
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', hellip: '…', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“' };
const decode = (s) => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
  if (e[0] === '#') { const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : ''; }
  return ENTITIES[e.toLowerCase()] ?? m;
});
const clean = (s) => decode(String(s || '')).replace(/\s+/g, ' ').trim();

// Pulls title, description and site name from the page's <meta> tags, falling back to <title>.
function parse(html) {
  const head = html.slice(0, MAX_BYTES);
  const meta = {};
  for (const tag of head.match(/<meta\b[^>]*>/gi) || []) {
    const attrs = {};
    for (const [, k, , v1, v2, v3] of tag.matchAll(/([a-z:_-]+)\s*=\s*("([^"]*)"|'([^']*)'|([^\s"'>]+))/gi)) attrs[k.toLowerCase()] = v1 ?? v2 ?? v3 ?? '';
    const key = (attrs.property || attrs.name || '').toLowerCase();
    if (key && attrs.content != null && !(key in meta)) meta[key] = clean(attrs.content);
  }
  const titleTag = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(head);
  return {
    title: meta['og:title'] || meta['twitter:title'] || clean(titleTag?.[1]),
    description: meta['og:description'] || meta['twitter:description'] || meta.description || '',
    siteName: meta['og:site_name'] || '',
  };
}

async function fetchPreview(raw) {
  let u = checkUrl(raw);
  const deadline = Date.now() + TIMEOUT_MS;
  for (let i = 0; i <= MAX_REDIRECTS; i++) {
    let r;
    try { r = await get(u, deadline); } catch (e) { throw e.status ? e : fail('Couldn’t reach that page. Check the link, or fill the text in by hand.'); }
    if (r.redirect) { u = checkUrl(r.redirect.toString()); continue; }
    const out = parse(r.html);
    if (!out.title && !out.description) throw fail('That page has no title or description to use.');
    return { ...out, url: u.toString() };
  }
  throw fail('That link redirects too many times.');
}

module.exports = { fetchPreview, parse, checkUrl, isPrivate };
