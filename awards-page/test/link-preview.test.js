'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { parse, checkUrl, isPrivate, fetchPreview } = require('../lib/linkPreview');

test('reads Open Graph title, description and site name, with fallbacks', () => {
  const og = parse(`<head><title>Plain</title>
    <meta property="og:title" content="Vote &amp; win &#8211; 2027">
    <meta content='Fans pick the &quot;best&quot; scene' property='og:description'>
    <meta property="og:site_name" content="Studio"><meta property="og:image" content="/img/card.jpg"></head>`);
  assert.deepEqual(og, { title: 'Vote & win – 2027', description: 'Fans pick the "best" scene', siteName: 'Studio', image: '/img/card.jpg', cardTitle: 'Vote & win – 2027', cardText: 'Fans pick the "best" scene' });
  const plain = parse('<title> Just a   title </title><meta name="description" content="Short text">');
  assert.deepEqual(plain, { title: 'Just a title', description: 'Short text', siteName: '', image: '', cardTitle: 'Just a title', cardText: 'Short text' });
});

test('refuses links that are not public websites', () => {
  for (const bad of ['ftp://example.com', 'http://localhost/', 'http://127.0.0.1/', 'http://10.1.2.3/', 'http://[::1]/',
    'http://169.254.169.254/latest', 'http://192.168.0.5/', 'https://example.com:8443/', 'https://user:pw@example.com/', 'not a url']) {
    assert.throws(() => checkUrl(bad), (e) => e.status === 400, bad);
  }
  assert.equal(checkUrl('https://example.com/a?b=1').hostname, 'example.com');
  assert.equal(isPrivate('::ffff:127.0.0.1'), true);
  assert.equal(isPrivate('8.8.8.8'), false);
});

test('will not fetch a page on this machine, even by name', async (t) => {
  const srv = http.createServer((req, res) => res.end('<meta property="og:title" content="secret">'));
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  t.after(() => srv.close());
  await assert.rejects(fetchPreview(`http://127.0.0.1:${srv.address().port}/`), (e) => e.status === 400);
  await assert.rejects(fetchPreview('http://localhost/'), (e) => e.status === 400);
});
