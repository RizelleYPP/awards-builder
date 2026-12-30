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

test('a changed card gives the shared vote link a new code, so X reads it again', () => {
  const page = validate({ ...defaults('my-page'), published: true });
  const base = 'https://awards.example.com/vote/my-page';
  const link = (html) => decodeURIComponent(/&amp;url=([^"&]*)/.exec(html)[1]);
  const first = link(renderPage(page, { publicUrl: base, cardImage: 'https://cdn.example.com/a.jpg' }));
  assert.match(first, /^https:\/\/awards\.example\.com\/vote\/my-page\?c=[0-9a-f]{6}$/);
  assert.equal(link(renderPage(page, { publicUrl: base, cardImage: 'https://cdn.example.com/a.jpg' })), first);
  assert.notEqual(link(renderPage(page, { publicUrl: base, cardImage: 'https://cdn.example.com/b.jpg' })), first);
  page.share.url = 'https://other.example.com/';
  assert.equal(link(renderPage(page, { publicUrl: base })), 'https://other.example.com/'); // a chosen link is left alone
});

test('the builder preview shares the same coded link as the live page', () => {
  const page = validate({ ...defaults('my-page'), published: true });
  const opts = { publicUrl: 'https://awards.example.com/vote/my-page', cardImage: 'https://cdn.example.com/a.jpg' };
  const link = (html) => /&amp;url=([^"&]*)/.exec(html)[1];
  assert.equal(link(renderPage(page, { ...opts, preview: true })), link(renderPage(page, opts)));
});

test('a page can have its own browser tab icon', () => {
  const page = validate({ ...defaults('my-page'), published: true });
  assert.doesNotMatch(renderPage(page, {}), /rel="(icon|apple-touch-icon)"/);
  page.meta.favicon = '/media/0123456789abcdef.png';
  const saved = validate(page);
  assert.equal(saved.meta.favicon, '/media/0123456789abcdef.png');
  assert.match(renderPage(saved, {}), /<link rel="icon" href="\/media\/0123456789abcdef\.png">\n<link rel="apple-touch-icon" href="\/media\/0123456789abcdef\.png">/);
  page.meta.favicon = '/media/0123456789abcdef.svg';
  const svg = renderPage(validate(page), {});
  assert.match(svg, /<link rel="icon" href="[^"]+\.svg" type="image\/svg\+xml">/);
  assert.doesNotMatch(svg, /apple-touch-icon/);
  page.meta.favicon = 'https://example.com/icon.png';
  assert.throws(() => validate(page), /Browser tab icon/);
});

test('how-to-vote screenshots keep their shape, sit under the text, and wide ones stack the steps', () => {
  const page = validate(defaults('my-page'));
  const wide = '/media/0123456789abcdef.png', tall = '/media/fedcba9876543210.png';
  page.awards[0].showSteps = true;
  page.awards[0].steps = [{ text: 'One', images: [] }, { text: 'Two', images: [{ src: wide }] }, { text: 'Three', images: [{ src: tall }] }];
  const html = renderPage(page, { imageSizes: { [wide]: { width: 785, height: 339 }, [tall]: { width: 390, height: 844 } } });
  assert.match(html, /<ol class="steps is-stacked open-only"><li class="step"><p>One/);
  assert.match(html, /<li class="step"><p>Two<\/p><div class="shots"><img class="shot" src="[^"]+" alt="" width="785" height="339"><\/div>/);
  assert.match(html, /<li class="step"><p>Three<\/p><div class="shots"><img class="shot is-tall" src="[^"]+" alt="" width="390" height="844">/);
  assert.match(renderPage(page, {}), /<ol class="steps has-shots open-only"><li class="step">/); // sizes unknown: columns
});

test('a step holds several screenshots, and pages from before keep their one', () => {
  const page = defaults('my-page'), one = '/media/0123456789abcdef.png', two = '/media/fedcba9876543210.png';
  page.awards[0].showSteps = true;
  page.awards[0].steps = [{ text: 'Old', image: one }, { text: 'Old, none', image: null }, { text: 'New', images: [two, null, one] }];
  const saved = validate(page);
  assert.deepEqual(saved.awards[0].steps, [{ text: 'Old', images: [{ src: one, nom: '' }] }, { text: 'Old, none', images: [] }, { text: 'New', images: [{ src: two, nom: '' }, { src: one, nom: '' }] }]);
  assert.deepEqual(validate(saved).awards[0].steps, saved.awards[0].steps);
  assert.match(renderPage(saved), /<ol class="steps is-stacked open-only">.*<div class="shots is-many"><img class="shot" src="\/media\/fedc[^>]*><img class="shot" src="\/media\/0123/);
  page.awards[0].steps = [{ text: '', images: Array(13).fill(one) }];
  assert.throws(() => validate(page), /up to 12/);
  page.awards[0].steps = [null, { text: '', images: ['javascript:alert(1)'] }];
  assert.throws(() => validate(page), /Step 2 screenshot/);
});

test('screenshots chosen for a nomination share a labelled row', () => {
  const page = defaults('my-page'), src = (n) => `/media/${String(n).repeat(16)}.png`;
  page.awards[0].showSteps = true;
  page.awards[0].nominations = [{ id: 'n1', category: 'Couple <b>', nominee: 'A & B' }, { id: 'n2', category: 'Creator', nominee: 'C' }];
  page.awards[0].steps = [{ text: 'Pick', images: [{ src: src(1), nom: 'n1' }, { src: src(2), nom: 'n2' }, { src: src(3), nom: 'n1' }, { src: src(4), nom: 'gone' }] }];
  const saved = validate(page);
  assert.deepEqual(saved.awards[0].steps[0].images.map((x) => x.nom), ['n1', 'n2', 'n1', '']); // a deleted nomination is let go
  const html = renderPage(saved, { imageSizes: { [src(1)]: { width: 330, height: 270 }, [src(3)]: { width: 300, height: 400 }, [src(2)]: { width: 900, height: 200 } } });
  const steps = /<ol class="steps is-stacked open-only">.*<\/ol>/.exec(html)[0], groups = steps.split('<div class="shot-group">').slice(1);
  assert.equal(groups.length, 2);
  assert.match(groups[0], /Couple &lt;b&gt;<\/span><strong>A &amp; B<\/strong>.*--h:338px.*--r:1\.222.*1111.*--r:0\.750.*3333/);
  assert.match(groups[1], /Creator<\/span><strong>C<\/strong><\/p><div class="shots"><img class="shot" src="\/media\/2222.*<div class="shots"><img class="shot" src="\/media\/4444/);
});

test('the ballot button says "Cast your vote", whatever the award is called', () => {
  const page = validate(defaults('my-page'));
  page.awards[0].name = 'AVN';
  page.awards[0].ballotUrl = 'https://example.com/ballot';
  const labels = [...renderPage(page).matchAll(/<a class="btn btn-solid open-only"[^>]*>([^<]*)<\/a>/g)].map((m) => m[1]);
  assert.ok(labels.length && labels.every((t) => t === 'Cast your vote'), labels.join());
});

test('a nomination with its own voting link gets a Vote button', () => {
  const page = defaults('my-page');
  page.awards[0].nominations = [{ id: 'n1', category: 'Couple', nominee: 'A & B', voteUrl: 'https://example.com/vote/couple?a=1&b=2' }, { id: 'n2', category: 'Creator', nominee: 'C' }];
  const saved = validate(page);
  assert.equal(saved.awards[0].nominations[1].voteUrl, '');
  const buttons = renderPage(saved).match(/<a class="btn btn-solid nom-vote open-only"[^>]*>Vote<\/a>/g);
  assert.equal(buttons.length, 1);
  assert.match(buttons[0], /href="https:\/\/example\.com\/vote\/couple\?a=1&amp;b=2" target="_blank" rel="noopener" aria-label="Vote: Couple, A &amp; B"/);
  page.awards[0].nominations[0].voteUrl = 'javascript:alert(1)';
  assert.throws(() => validate(page), /Nomination 1 voting link/);
});

test('the countdown button goes only when two or more nominations all have a voting link', () => {
  const page = defaults('my-page'), link = 'https://example.com/v';
  page.awards[0].showSteps = true;
  const count = (...urls) => {
    page.awards[0].nominations = urls.map((voteUrl, i) => ({ id: `n${i}`, category: 'C', nominee: 'N', voteUrl }));
    const html = renderPage(validate(page));
    assert.equal(html.match(/>Voting closed<\/span>\s*<\/div>/g).length, 3); // heading, countdown and steps still say so after closing
    return html.match(/>Cast your vote<\/a>/g).length;
  };
  assert.deepEqual([count(link, link), count(link, ''), count(link), count('', '')], [1, 2, 2, 2]);
});

test('the countdown box can sit on any side of the nominations and align its content', () => {
  const look = (design) => {
    const page = defaults('my-page');
    page.awards[0].nominations = [{ id: 'n1', category: 'C', nominee: 'N' }];
    Object.assign(page.design, design);
    const html = renderPage(validate(page)), body = /<body class="([^"]*)"/.exec(html)[1].split(' ');
    return [html.indexOf('class="card countdown"') < html.indexOf('<ul class="noms">'), body.includes('cd-row'), body.find((c) => /^cd-(left|center|right)$/.test(c))];
  };
  assert.deepEqual(look({}), [false, false, 'cd-left']); // as pages always looked
  assert.deepEqual(look({ countdownPosition: 'left', countdownAlign: 'center' }), [true, false, 'cd-center']);
  assert.deepEqual(look({ countdownPosition: 'top', countdownAlign: 'right' }), [true, true, 'cd-right']);
  assert.deepEqual(look({ countdownPosition: 'bottom' }), [false, true, 'cd-left']);
  assert.deepEqual(look({ countdownPosition: 'nope', countdownAlign: '"><script>' }), [false, false, 'cd-left']);
});

test('the countdown and nominations boxes can be narrower', () => {
  const look = (design, noms = [{ id: 'n1', category: 'C', nominee: 'N' }]) => {
    const page = defaults('my-page');
    page.awards[0].nominations = noms;
    Object.assign(page.design, design);
    return /<div class="panel-grid([^>]*)>/.exec(renderPage(validate(page)))[1];
  };
  assert.equal(look({}), '"'); // as pages always looked
  assert.equal(look({ countdownWidth: '"><script>' }), '"');
  assert.equal(look({ countdownPosition: 'top', countdownWidth: 'medium', nominationsWidth: 'wide' }), ' is-rows" style="--cdw:55%;--nw:75%;--cols:minmax(340px,55fr) minmax(340px,75fr)"');
  assert.equal(look({ countdownWidth: 'narrow' }), ' is-cols" style="--cdw:40%;--nw:100%;--cols:minmax(340px,100fr) minmax(340px,40fr)"');
  assert.match(look({ countdownWidth: 'narrow' }, []), /^ is-rows"/); // the countdown on its own
});

test('the steps and footer have their own alignment, and older pages keep the look they had', () => {
  const look = (design, drop = []) => {
    const page = defaults('my-page');
    Object.assign(page.design, design);
    for (const k of drop) delete page.design[k];
    return /<body class="([^"]*)"/.exec(renderPage(validate(page)))[1].split(' ').filter((c) => /^(steps|foot)-/.test(c)).join(' ');
  };
  assert.equal(look({}), '');
  assert.equal(look({ align: 'center' }), ''); // centering the headline doesn't move them
  assert.equal(look({ align: 'center', stepsAlign: 'left', footerAlign: 'right' }), 'foot-right');
  assert.equal(look({ stepsAlign: 'right', footerAlign: 'left' }), 'steps-right foot-left');
  assert.equal(look({ stepsAlign: '"><script>', footerAlign: 'nope' }), '');
  // They used to follow the headline: saved as 'page', or not saved at all.
  for (const [old, drop] of [[{ stepsAlign: 'page', footerAlign: 'page' }, []], [{}, ['stepsAlign', 'footerAlign']]]) {
    assert.equal(look({ align: 'center', ...old }, drop), 'steps-center foot-center');
    assert.equal(look({ align: 'left', ...old }, drop), '');
  }
});

test('the header logo has its own alignment', () => {
  const look = (design) => {
    const page = defaults('my-page');
    Object.assign(page.design, design);
    return /<body class="([^"]*)"/.exec(renderPage(validate(page)))[1].split(' ').filter((c) => /^(head|align)-/.test(c)).join(' ');
  };
  assert.equal(look({}), 'align-left');
  assert.equal(look({ align: 'center' }), 'align-center'); // the header stays left, as it always was
  assert.equal(look({ headerAlign: 'center' }), 'align-left head-center');
  assert.equal(look({ headerAlign: '"><script>' }), 'align-left');
});

test('small wording follows what the page has: a closing date or none', () => {
  const page = defaults('my-page');
  page.awards[0].deadline = '';
  assert.match(renderPage(validate(page)), /Voting is open/);
  assert.doesNotMatch(renderPage(validate(page)), />Time left to vote</);
});

test('after voting closes, a page stays up without the awards history unless it is asked for', () => {
  const page = defaults('my-page');
  page.awards[0].deadline = '2020-01-01T10:00';
  const history = [{ year: '2020', show: 'Show', category: 'Category', title: 'Title', result: 'won' }];
  const look = (hd, entries = history) => {
    const html = renderPage(validate({ ...page, historyDisplay: hd }), { history: entries }), has = (re) => re.test(html);
    return { title: /<h1>([^<]*)/.exec(html)[1], award: has(/<section class="award is-closed"/), awards: has(/id="history-h"/), winners: has(/id="winners-h"/), thanks: has(/Thank you to everyone who voted\.</) };
  };
  const kept = { title: 'Voting has closed', award: true, awards: false, winners: false, thanks: true };
  assert.deepEqual(look(undefined), kept);
  assert.deepEqual(look({ closedTitle: 'All done', closedMessage: 'See you' }), { ...kept, title: 'All done', thanks: false });
  assert.deepEqual(look({ show: true }), { ...kept, awards: true });
  const only = { title: 'Voting has closed', award: false, awards: true, winners: false, thanks: false };
  assert.deepEqual(look({ afterClose: 'only-history' }), only);
  assert.deepEqual(look({ afterClose: 'only-history', showWinners: true }), { ...only, awards: false, winners: true });
  assert.deepEqual(look({ afterClose: 'only-history' }, []), { ...only, awards: false, thanks: true });
  // Pages from before: 'history' was simply the default, unless a history list is on.
  const old = 'Thank you to everyone who voted. Here are our awards and nominations.';
  assert.deepEqual(look({ afterClose: 'history', closedMessage: old }), kept);
  assert.deepEqual(look({ afterClose: 'history', show: true }), only);
  // The steps, their headings and their button go once an award is closed.
  const html = renderPage(validate(page));
  assert.match(html, /\.is-closed \.open-only\{display:none!important\}/);
  for (const re of [/class="eyebrow open-only">Step by step/, /class="how-h open-only"/, /<ol class="steps open-only"/, /class="panel-cta open-only"/]) assert.match(html, re);
  // Before the deadline nothing changes at the top.
  page.awards[0].deadline = '2099-01-01T10:00';
  assert.equal(look(undefined).title, page.hero.title);
});

test('with several awards, a page opens on one that is still open and asks for votes only while it can', () => {
  const page = defaults('my-page');
  const award = (id, deadline) => ({ ...page.awards[0], id, name: id, fullName: id, deadline, nominations: [{ id: 'n1', category: 'C', nominee: id }] });
  const history = ['shut', 'open'].map((id) => ({ year: page.awards[0].year, show: id, category: 'C', title: id, result: 'won' }));
  page.historyDisplay.show = true;
  const look = (...deadlines) => {
    page.awards = deadlines.map((d, i) => award(['shut', 'open'][i], d));
    const html = renderPage(validate(page), { history });
    return { shown: [...html.matchAll(/<section class="award[^>]*id="([^"]*)"[^>]*?( hidden)?>/g)].filter((m) => !m[2]).map((m) => m[1]).join(), picked: /id="pick-([^"]*)"[^>]*aria-selected="true"/.exec(html)[1],
      closedButtons: (html.match(/class="pick is-closed"/g) || []).length, mainClosed: html.includes('<main class="is-closed">'), listed: [...html.matchAll(/class="hist-title">([^<]*)/g)].map((m) => m[1]).join() };
  };
  assert.deepEqual(look('2020-01-01T10:00', '2099-01-01T10:00'), { shown: 'open', picked: 'open', closedButtons: 1, mainClosed: false, listed: 'shut' });
  assert.deepEqual(look('2020-01-01T10:00', '2020-01-01T10:00'), { shown: 'shut', picked: 'shut', closedButtons: 2, mainClosed: true, listed: 'shut,open' });
  assert.match(renderPage(validate(page)), /<section class="share open-only"/);
});
