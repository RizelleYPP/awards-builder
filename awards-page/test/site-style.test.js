'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseColor, readCss, pickColors, pickFonts, matchFont, readHtml } = require('../lib/siteStyle');

test('reads CSS colors in their usual forms', () => {
  assert.equal(parseColor('#fa0'), '#FFAA00');
  assert.equal(parseColor('#E50914'), '#E50914');
  assert.equal(parseColor('rgb(229, 9, 20)'), '#E50914');
  assert.equal(parseColor('rgb(229 9 20 / 90%)'), '#E50914');
  assert.equal(parseColor('hsl(0, 100%, 50%)'), '#FF0000');
  assert.equal(parseColor('white'), '#FFFFFF');
  assert.equal(parseColor('rgba(0,0,0,.1)'), null); // see-through
  assert.equal(parseColor('transparent'), null);
});

test('picks page colors from body rules, variables and buttons', () => {
  const css = readCss(`:root{--brand:#e50914;--bg:#0b0b0c}
    body{background:var(--bg);color:#f5f5f5;font-family:"Bebas Neue",Montserrat,sans-serif}
    h1{font-family:Oswald,sans-serif;text-transform:uppercase}
    .btn-primary{background-color:var(--brand);color:#fff}`);
  const t = pickColors(css, null);
  assert.equal(t.background, '#0B0B0C');
  assert.equal(t.text, '#F5F5F5');
  assert.equal(t.accent, '#E50914');
  assert.equal(t.accentInk, '#FFFFFF');
  assert.match(t.surface, /^#[0-9A-F]{6}$/);
  const f = pickFonts(css, []);
  assert.equal(f.heading.use, 'Oswald');
  assert.equal(f.body.use, 'Montserrat'); // Bebas Neue isn't a body font, so the next one in the stack
  assert.equal(f.headingCase, 'upper');
});

test('falls back sensibly when a site says little', () => {
  const t = pickColors(readCss('a{color:#1a73e8}'), null);
  assert.equal(t.background, '#FFFFFF');
  assert.equal(t.accent, '#1A73E8');
  assert.deepEqual(matchFont('"Proxima Nova", Helvetica, Arial', 'heading'), { found: 'Proxima Nova', use: 'Montserrat', exact: false });
  assert.deepEqual(matchFont('Lato, sans-serif', 'body'), { found: 'Lato', use: 'Lato', exact: true });
});

test('finds stylesheets, Google Fonts and the logo in the page', () => {
  const info = readHtml(`<html><head>
    <link rel="stylesheet" href="/css/site.css"><link rel="stylesheet" href="print.css" media="print">
    <link href="https://fonts.googleapis.com/css2?family=Poppins:wght@400;700&family=Anton" rel="stylesheet">
    <meta name="theme-color" content="#111111"><meta property="og:site_name" content="Studio">
    </head><body><header><a href="/"><img class="site-logo" src="/img/logo.svg" alt="Studio"></a></header></body></html>`, 'https://example.com/home');
  assert.deepEqual(info.sheets, ['https://example.com/css/site.css']);
  assert.deepEqual(info.google, ['Poppins', 'Anton']);
  assert.equal(info.logo, 'https://example.com/img/logo.svg');
  assert.equal(info.themeColor, '#111111');
  assert.equal(info.siteName, 'Studio');
});

test('the accent always stands out from the background', () => {
  const t = pickColors(readCss('body{background:#0d1117;color:#e6edf3} .btn{background:#023b95;color:#fff} a{color:#4493f8}'), null);
  assert.equal(t.background, '#0D1117');
  assert.equal(t.accent, '#4493F8'); // the dark blue button is skipped for the readable link color
});

test("a site's own CSS beats the framework loaded before it", () => {
  const css = readCss(`:root{--bs-primary:#0d6efd;--bs-body-bg:#fff;--bs-body-color:#212529}
    body{background-color:var(--bs-body-bg);color:var(--bs-body-color);font-family:system-ui}
    .btn-primary{--bs-btn-bg:#0d6efd;background-color:var(--bs-btn-bg)}
    body{background-color:#000;color:#fff;font-family:Montserrat-Regular,sans-serif}
    .nav a{color:#e60000} .badge{background:#e60000} .title{color:#e60000} .btn-red{background:#ca0000}`);
  const t = pickColors(css, '#ffffff');
  assert.equal(t.background, '#000000');
  assert.equal(t.text, '#FFFFFF');
  assert.equal(t.accent, '#E60000'); // the site's red, not Bootstrap's blue
  assert.deepEqual(pickFonts(css, []).body, { found: 'Montserrat', use: 'Montserrat', exact: true });
});

test('ignores dark-mode and print CSS', () => {
  const css = readCss(`body{background:#fff;color:#202122}
    @media (prefers-color-scheme: dark){ body{background:#101418;color:#eaecf0} }
    html.theme-dark body, [data-theme=dark] body{background:#000}
    @media print{ body{background:#fff;color:#000} }`);
  const t = pickColors(css, null);
  assert.equal(t.background, '#FFFFFF');
  assert.equal(t.text, '#202122');
});
