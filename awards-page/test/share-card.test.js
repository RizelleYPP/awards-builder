'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { renderPage } = require('../lib/render');
const { defaults, validate } = require('../lib/page');

const tag = (html, attr, name) => (new RegExp(`<meta ${attr}="${name}" content="([^"]*)"`).exec(html) || [])[1];

test('vote pages carry a full link-preview card', () => {
  const page = validate({ ...defaults('my-page'), published: true });
  page.share.title = 'Official Site';
  page.share.blurb = 'Hot new scenes';
  const html = renderPage(page, { publicUrl: 'https://awards.example.com/vote/my-page', cardImage: 'https://cdn.example.com/card.png' });
  assert.equal(tag(html, 'name', 'twitter:card'), 'summary_large_image');
  assert.equal(tag(html, 'property', 'og:image'), 'https://cdn.example.com/card.png');
  assert.equal(tag(html, 'property', 'og:url'), 'https://awards.example.com/vote/my-page');
  assert.equal(tag(html, 'property', 'og:title'), 'Official Site');
  assert.equal(tag(html, 'property', 'og:description'), 'Hot new scenes');
  page.share.cardTitle = 'Bound For Five | Ricky&apos;s Room';
  page.share.cardText = 'The source site card text';
  const copied = renderPage(page, { publicUrl: 'https://awards.example.com/vote/my-page' });
  assert.equal(tag(copied, 'name', 'twitter:title'), 'Bound For Five | Ricky&amp;apos;s Room');
  assert.equal(tag(copied, 'name', 'twitter:description'), 'The source site card text');
});

test('without a picture the card is the small kind, and previews have no card tags', () => {
  const page = validate({ ...defaults('my-page'), published: true });
  const html = renderPage(page, { publicUrl: 'https://awards.example.com/vote/my-page' });
  assert.equal(tag(html, 'name', 'twitter:card'), 'summary');
  assert.equal(tag(html, 'property', 'og:image'), undefined);
  assert.equal(tag(renderPage(page, { preview: true }), 'name', 'twitter:card'), undefined);
});
