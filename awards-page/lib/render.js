'use strict';
// Renders a saved page into the public vote page HTML (one self-contained document).
// A page has one or more awards. With 2+ awards the top of the page shows a picker,
// and the awards are shown one at a time (tabs) or one below the other (stacked).
const crypto = require('node:crypto');
const { deadlineInstant, designOf, fontsUrl, pageName, FONTS } = require('./page');

const SIZE = { s: 0.85, m: 1, l: 1.18 };
const WIDTH = { narrow: '960px', normal: '1200px', wide: '1440px' };
const SPACE = { compact: 0.7, normal: 1, roomy: 1.35 };
const BOX = { full: 100, wide: 75, medium: 55, narrow: 40 }; // countdown and nominations boxes, in %
// Font names come from a fixed list, so they are safe to put in CSS.
const fontStack = (name) => `"${name}",${FONTS[name].fallback}`;

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// Escaped text with **bold** support.
const rich = (s) => esc(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
const colorVars = (a) => `--c:${a.color};--ci:${a.ink}`; // colors are validated #RRGGBB

function fmtDeadline(date, tz) {
  return date.toLocaleString('en-US', {
    month: 'long', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit',
    timeZone: tz, timeZoneName: 'short',
  });
}

// Short ids for each award, used as #links (e.g. /vote/page#fan-choice). Unique per page.
function awardKeys(awards) {
  const used = new Set(['share-h', 'copy-link']);
  return awards.map((a, i) => {
    const base = String(a.name || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || `award-${i + 1}`;
    let key = base;
    for (let n = 2; used.has(key); n++) key = `${base}-${n}`;
    used.add(key);
    return key;
  });
}

function emblemHtml(a) {
  return a.emblem
    ? `<img src="${esc(a.emblem)}" alt="${esc(a.fullName)} logo">`
    : `<div class="seal" role="img" aria-label="${esc(a.fullName)} ${esc(a.year)} nominee"><div>
         ${a.year ? `<span class="yr">${esc(a.year)}</span>` : ''}<span class="nm" style="--len:${Math.max(4, ...String(a.name || '').split(/\s+/).map((w) => w.length))}">${esc(a.name)}</span><span class="lb">Nominee</span></div></div>`;
}

// A nomination note that is a web address (e.g. the scene URL) turns the nominee name into a link
// to it; the address itself isn't shown. Returns the URL, or null when the note is ordinary text.
function noteUrl(note) {
  const s = String(note || '').trim();
  if (!/^(https?:\/\/|www\.)\S+$/i.test(s)) return null;
  try {
    const url = new URL(/^www\./i.test(s) ? 'https://' + s : s);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.toString() : null;
  } catch { return null; }
}
function nomineeHtml(n) {
  const url = noteUrl(n.note);
  if (url) {
    // no nominee name? fall back to a short form of the address so there's still something to click
    const label = n.nominee || url.replace(/^https?:\/\//i, '').replace(/\/$/, '');
    return `<a class="nom-link" href="${esc(url)}" target="_blank" rel="noopener">${esc(label)}</a>`;
  }
  return esc(n.nominee) + (n.note ? ` <span>· ${esc(n.note)}</span>` : '');
}

function badgeAlt(b) {
  return [b.year, b.mode === 'medal' ? (b.title || '') : '', b.mode === 'medal' ? [b.line1, b.line2].filter(Boolean).join(' ') : '', String(b.text || '').replace(/\s*\n\s*/g, ' ')]
    .filter(Boolean).join(' ').trim() || 'Award badge';
}
const badgeImg = (b) => `<img class="badge-img" src="${esc(b.png)}" alt="${esc(badgeAlt(b))}">`;
// In a nomination row the category is already written next to it, so use the version without the nomination text.
const badgeImgCompact = (b) => `<img class="badge-img" src="${esc(b.pngCompact || b.png)}" alt="${esc(badgeAlt(b))}">`;

// A row of badges on one line that slides sideways; the arrows only appear when they don't all fit.
function badgeSlider(badges) {
  return `<div class="badge-slider">
    <button type="button" class="slide-btn slide-prev" aria-label="Previous badges" hidden>&#8249;</button>
    <div class="badge-row" tabindex="0">${
    badges.map(badgeImg).join('')
  }</div>
    <button type="button" class="slide-btn slide-next" aria-label="More badges" hidden>&#8250;</button>
  </div>`;
}

// How-to-vote screenshots. `sizes` has each library image's width and height, so the page keeps its place while they load.
const isWideShot = (src, sizes) => { const z = sizes[src]; return !!z && z.width >= 480 && z.width / z.height >= 1.9; };
const shotImg = (src, sizes, ratio = '') => `<img class="shot${sizes[src]?.height > sizes[src]?.width ? ' is-tall' : ''}${ratio ? ' is-even' : ''}"${ratio ? ` style="--r:${ratio}"` : ''} src="${esc(src)}" alt=""${sizes[src] ? ` width="${sizes[src].width}" height="${sizes[src].height}"` : ''}>`;

// A step's screenshots. Those chosen for a nomination share a row under its category and nominee, all at one height.
function stepShots(images, nominations, sizes) {
  const groups = new Map(); // in the order each nomination first appears; '' = the ones not tied to a nomination
  for (const { src, nom } of images) groups.set(nom, [...(groups.get(nom) || []), src]);
  return [...groups].map(([id, srcs]) => {
    const n = nominations.find((x) => x.id === id);
    if (!n) return `<div class="shots${srcs.length > 1 ? ' is-many' : ''}">${srcs.map((src) => shotImg(src, sizes)).join('')}</div>`;
    const even = srcs.filter((src) => sizes[src] && !isWideShot(src, sizes)); // a wide one keeps a line to itself
    const height = Math.round(Math.min(340, Math.max(160, 1.25 * Math.min(...even.map((src) => sizes[src].height))))); // small captures aren't blown up
    return `<div class="shot-group">${n.category || n.nominee ? `<p class="shot-for">${n.category ? `<span class="shot-cat">${esc(n.category)}</span>` : ''}${n.nominee ? `<strong>${esc(n.nominee)}</strong>` : ''}</p>` : ''}<div class="shots"${even.length ? ` style="--h:${height}px"` : ''}>${
      srcs.map((src) => shotImg(src, sizes, even.includes(src) ? (sizes[src].width / sizes[src].height).toFixed(3) : '')).join('')}</div></div>`;
  }).join('');
}
// Steps sit in columns, unless a step has a wide screenshot, several, or one for a nomination: then they run down the page.
function stepsLayout(steps, sizes) {
  if (steps.some((st) => st.images.length > 1 || st.images.some((x) => x.nom || isWideShot(x.src, sizes)))) return ' is-stacked';
  return steps.some((st) => st.images.length) ? ' has-shots' : '';
}

function awardSection(a, key, { hidden, labelledByTab, badges = [], imageSizes = {}, countdownFirst = false, boxesInRows = false, widths = { countdown: 100, nominations: 100 }, forceClosed = false }) {
  const deadline = deadlineInstant(a.deadline, a.timeZone);
  const closed = forceClosed || (deadline && deadline <= new Date());
  const showSteps = a.showSteps !== false && a.steps.length > 0;
  const closedBtn = '<span class="btn btn-solid btn-off closed-only" aria-disabled="true">Voting closed</span>';
  const ballotBtn = `<a class="btn btn-solid open-only" href="${esc(a.ballotUrl)}" target="_blank" rel="noopener" aria-label="Cast your vote: ${esc(a.name)}">Cast your vote</a>`
    + closedBtn;
  // With two or more nominations that all have their own Vote button, the countdown box doesn't repeat it.
  const eachHasVote = a.nominations.length > 1 && a.nominations.every((n) => n.voteUrl);

  // "Next to each award": a badge sits in every nomination row it's ticked for ("awardId:nominationId").
  const badgesForNom = (n) => badges.filter((b) => (b.targets || []).includes(`${a.id}:${n.id}`));
  const noms = a.nominations.length ? `<div class="card">
          <div class="eyebrow">${a.nominations.length > 1 ? 'Our nominations' : 'Our nomination'}</div>
          <ul class="noms">${a.nominations.map((n, j) => {
            const mine = badgesForNom(n);
            return `<li class="nom${mine.length ? ' has-badges' : ''}"><div class="nom-text">${n.category || n.won ? `<span class="cat">${esc(n.category)}${n.won ? ' <span class="won-tag">Winner</span>' : ''}</span>` : ''}<span class="who">${nomineeHtml(n)}</span>${n.models ? `<span class="models">${esc(n.models)}</span>` : ''}</div>${
              mine.length ? `<div class="nom-badges">${mine.map(badgeImgCompact).join('')}</div>` : ''}${
              n.voteUrl ? `<a class="btn btn-solid nom-vote open-only" href="${esc(n.voteUrl)}" target="_blank" rel="noopener" aria-label="${esc(['Vote', [n.category, n.nominee].filter(Boolean).join(', ')].filter(Boolean).join(': '))}">Vote</a>` : ''}</li>`;
          }).join('')}</ul>
        </div>` : '';

  // Hidden once voting closes (open-only), also on a page that's already open.
  const steps = showSteps ? `<div class="eyebrow open-only">Step by step</div>
      <h3 class="how-h open-only">How to vote on ${esc(a.name)}</h3>
      <ol class="steps${stepsLayout(a.steps, imageSizes)} open-only">${a.steps.map((st) => `<li class="step"><p>${rich(st.text)}</p>${stepShots(st.images, a.nominations, imageSizes)}</li>`).join('')}</ol>
      <div class="panel-cta open-only">${ballotBtn}</div>` : '';

  const countdown = `<div class="card countdown">
        <div class="eyebrow"><span class="open-only">${deadline ? '<span class="soon-off">Time left to vote</span><span class="soon-on">Last day to vote</span>' : 'Voting is open'}</span><span class="closed-only txt">Thank you for voting</span></div>
        ${deadline ? `<div class="clock" role="timer" aria-label="Time left to vote" data-deadline="${deadline.toISOString()}">
          <div><strong>--</strong><small>Days</small></div><div><strong>--</strong><small>Hours</small></div>
          <div><strong>--</strong><small>Min</small></div><div><strong>--</strong><small>Sec</small></div></div>
        <p class="deadline"><span class="open-only">Voting closes</span><span class="closed-only txt">Voting closed</span> <b>${esc(fmtDeadline(deadline, a.timeZone))}</b></p>`
        : `<p class="deadline">Vote on the official ballot while voting is open.</p>`}
        ${eachHasVote ? closedBtn : ballotBtn}
      </div>`;

  // Widths in percent. Boxes one above the other are that wide and centered; side by side they share the row in that proportion.
  let grid = 'class="panel-grid"';
  if (widths.countdown < 100 || widths.nominations < 100) {
    const cols = (countdownFirst ? [widths.countdown, widths.nominations] : [widths.nominations, widths.countdown]).map((w) => `minmax(340px,${w}fr)`).join(' ');
    grid = `class="panel-grid ${boxesInRows || !noms ? 'is-rows' : 'is-cols'}" style="--cdw:${widths.countdown}%;--nw:${widths.nominations}%;--cols:${cols}"`;
  }

  return `<section class="award${closed ? ' is-closed' : ''}" id="${key}" style="${colorVars(a)}"
    ${labelledByTab ? `role="tabpanel" aria-labelledby="pick-${key}"` : `aria-labelledby="${key}-h"`}${hidden ? ' hidden' : ''}><div class="wrap">
    <div class="panel-head">
      <h2 id="${key}-h">${esc(a.fullName)}</h2>
      <span class="status open-only">Voting open</span><span class="status closed-only">Voting closed</span>
    </div>
    <div ${grid}>
      ${countdownFirst ? countdown + noms : noms + countdown}
    </div>
    ${steps}
  </div></section>`;
}

/**
 * @param {object} page  validated page
 * @param {object} opts  { publicUrl, preview }
 */
// ---- Shared awards history (Fields tab > Awards history) ----
function historyFor(page, history) {
  const hd = page.historyDisplay || {};
  const shows = Array.isArray(hd.shows) ? hd.shows : [];
  return (history || []).filter((e) => !shows.length || shows.includes(e.show));
}
const entryMeta = (e) => [e.show, e.year, e.category].filter(Boolean).map(esc).join(' \u00b7 ');

// "Winning scenes": a card per win, with its image; the whole card links to the scene.
function winnersSection(page, entries) {
  const hd = page.historyDisplay || {};
  const wins = entries.filter((e) => e.result === 'won');
  if (!hd.showWinners || !wins.length) return '';
  const card = (e) => {
    const inner = `<div class="win-img">${e.thumb ? `<img class="win-thumb" src="${esc(e.thumb)}" alt="" loading="lazy">` : e.badge ? `<img class="win-badge" src="${esc(e.badge)}" alt="" loading="lazy">` : '<span aria-hidden="true">\u2605</span>'}<span class="won-tag">Winner</span></div>
      <div class="win-body"><strong>${esc(e.title || e.category)}</strong><span>${entryMeta(e)}</span></div>`;
    return e.url
      ? `<a class="win-card" href="${esc(e.url)}" target="_blank" rel="noopener">${inner}</a>`
      : `<div class="win-card">${inner}</div>`;
  };
  return `<section class="history winners" aria-labelledby="winners-h"><div class="wrap">
    <h2 id="winners-h">${esc(hd.winnersTitle || 'Winning scenes')}</h2>
    <div class="win-grid">${wins.map(card).join('')}</div>
  </div></section>`;
}

// "Our awards": every entry, newest year first, with All / Wins / Nominations filters.
function historySection(page, entries, { force = false } = {}) {
  const hd = page.historyDisplay || {};
  if ((!hd.show && !force) || !entries.length) return '';
  const years = [...new Set(entries.map((e) => e.year || ''))];
  const hasWins = entries.some((e) => e.result === 'won'), hasNoms = entries.some((e) => e.result !== 'won');
  const row = (e) => `<li class="hist-row" data-result="${e.result === 'won' ? 'won' : 'nominated'}">
      ${e.badge ? `<img class="hist-thumb" src="${esc(e.badge)}" alt="" loading="lazy">` : ''}
      <div class="hist-text"><span class="hist-cat">${esc(e.category)}</span>
        <span class="hist-title">${e.url ? `<a class="nom-link" href="${esc(e.url)}" target="_blank" rel="noopener">${esc(e.title || e.category)}</a>` : esc(e.title)}</span>
        ${e.show ? `<span class="hist-show">${esc(e.show)}</span>` : ''}</div>
      <span class="hist-result ${e.result === 'won' ? 'is-won' : ''}">${e.result === 'won' ? 'Won' : 'Nominated'}</span>
    </li>`;
  return `<section class="history" aria-labelledby="history-h"><div class="wrap">
    <div class="hist-head">
      <h2 id="history-h">${esc(hd.title || 'Our awards')}</h2>
      ${hasWins && hasNoms ? `<div class="hist-filter" role="group" aria-label="Show">
        <button type="button" data-filter="all" aria-pressed="true">All</button>
        <button type="button" data-filter="won" aria-pressed="false">Wins</button>
        <button type="button" data-filter="nominated" aria-pressed="false">Nominations</button></div>` : ''}
    </div>
    ${years.map((y) => `<div class="hist-year"><h3>${esc(y || 'Other')}</h3><ul class="hist-list">${entries.filter((e) => (e.year || '') === y).map(row).join('')}</ul></div>`).join('')}
  </div></section>`;
}

// Link preview tags (X card, Open Graph). The card copies the source site's card (Get text) when there is one,
// else the share strip's heading/line, else the page title and intro.
// The page's icon in browser tabs and bookmarks (favicon), and on phone home screens (which can't use SVG).
function iconTags(icon) {
  if (!icon) return '';
  const svg = /\.svg$|^data:image\/svg/.test(icon);
  return `<link rel="icon" href="${esc(icon)}"${svg ? ' type="image/svg+xml"' : ''}>${svg ? '' : `\n<link rel="apple-touch-icon" href="${esc(icon)}">`}`;
}
function shareTags(page, { title, publicUrl, cardImage, cardWide }) {
  const s = page.share || {};
  const cardTitle = s.cardTitle || s.title || title, cardText = s.cardText || s.blurb || page.hero.subtitle || '';
  return [
    `<meta name="description" content="${esc(cardText)}">`,
    '<meta property="og:type" content="website">',
    publicUrl ? `<meta property="og:url" content="${esc(publicUrl)}">` : '',
    `<meta property="og:title" content="${esc(cardTitle)}">`,
    `<meta property="og:description" content="${esc(cardText)}">`,
    cardImage ? `<meta property="og:image" content="${esc(cardImage)}">` : '',
    cardWide ? '<meta property="og:image:width" content="1200">\n<meta property="og:image:height" content="630">' : '',
    `<meta name="twitter:card" content="${cardImage ? 'summary_large_image' : 'summary'}">`,
    `<meta name="twitter:title" content="${esc(cardTitle)}">`,
    `<meta name="twitter:description" content="${esc(cardText)}">`,
    cardImage ? `<meta name="twitter:image" content="${esc(cardImage)}">` : '',
  ].filter(Boolean).join('\n');
}

function renderPage(page, { publicUrl = '', preview = false, history = [], forceClosed = false, cardImage = null, cardKey = '', cardWide = false, imageSizes = {} } = {}) {
  const { theme: t, header: h, hero, share: s } = page;
  // After an award's deadline passes it stays, marked "Voting closed"; once every award has closed, the page's closing
  // title and message replace the headline and intro. Pages set to "only awards history" drop closed awards instead, and
  // end up with just that history. forceClosed: builder's "preview after voting closes".
  const hd = page.historyDisplay || {};
  const hideClosed = hd.afterClose === 'only-history';
  const now = new Date();
  const isClosed = (a) => { const dl = deadlineInstant(a.deadline, a.timeZone); return forceClosed || (!!dl && dl <= now); };
  const awards = hideClosed ? page.awards.filter((a) => !isClosed(a)) : page.awards;
  const historyOnly = hideClosed && awards.length === 0;
  let hist = historyFor(page, history);
  // This page's own nominations are already in each award's box, so leave them out of the history while voting is open.
  if (hd.hideCurrent !== false && awards.length) {
    const key = (e) => [e.year, e.show, e.category, e.title].map((x) => String(x || '').trim().toLowerCase()).join('|');
    const onPage = new Set(awards.filter((a) => !isClosed(a)).flatMap((a) => (a.nominations || []).map((n) => key({ year: a.year, show: a.fullName || a.name, category: n.category, title: n.nominee }))));
    hist = hist.filter((e) => !onPage.has(key(e)));
  }
  const keptClosed = !hideClosed && awards.every(isClosed);
  const heroTitle = keptClosed ? hd.closedTitle || 'Voting has closed' : hero.title, heroText = keptClosed ? hd.closedMessage : hero.subtitle;
  // The history lists for a page that shows only those: the ones it has turned on, else "Our awards".
  const onlyHistory = historyOnly ? winnersSection(page, hist) + historySection(page, hist, { force: !hd.showWinners }) : '';
  const d = designOf(page);
  const many = awards.length > 1;
  const tabs = many && d.multi === 'tabs';
  const keys = awardKeys(awards);
  const first = Math.max(0, awards.findIndex((a) => !isClosed(a))); // the award shown first: one that's still open, if any
  const bodyClass = [`align-${d.align}`, `hero-${d.heroLayout}`, `case-${d.headingCase}`, `cd-${d.countdownAlign}`];
  if (d.headerAlign !== 'left') bodyClass.push(`head-${d.headerAlign}`);
  // The steps and the bottom of the page follow the headline's alignment unless they have their own.
  for (const [cls, own] of [['steps', d.stepsAlign], ['foot', d.footerAlign]]) {
    if (own !== 'page') bodyClass.push(`${cls}-${own}`);
    else if (d.align === 'center') bodyClass.push(`${cls}-center`);
  }
  if (['top', 'bottom'].includes(d.countdownPosition)) bodyClass.push('cd-row');
  const title = page.meta.pageTitle || pageName(page);
  // X keeps the first card it reads for a link for days. When the vote page itself is shared, the
  // link carries a short code of the card (title, text, picture), so a changed card is a new link
  // that X reads afresh. The code changes nothing on the page. The builder preview gets the same
  // code, so sharing from the preview works too.
  const cardCode = crypto.createHash('sha1').update(JSON.stringify([s.cardTitle, s.cardText, s.title, s.blurb, cardKey || cardImage])).digest('hex').slice(0, 6);
  const shareUrl = s.url || (publicUrl ? `${publicUrl}?c=${cardCode}` : publicUrl);
  // X post: the post text, then "View our nominations here" (editable), then the link (X adds it last).
  const postText = [s.text, s.linkText || 'View our nominations here'].filter(Boolean).join('\n\n');
  const xHref = 'https://twitter.com/intent/tweet?text=' + encodeURIComponent(postText) + (shareUrl ? '&url=' + encodeURIComponent(shareUrl) : '');

  const header = !h.show ? '' : `<header><div class="wrap">${
    h.logo
      ? (h.logoLink ? `<a href="${esc(h.logoLink)}" class="site-logo"><img src="${esc(h.logo)}" alt="Home"></a>` : `<span class="site-logo"><img src="${esc(h.logo)}" alt=""></span>`)
      : ''
  }</div></header>`;

  // Award picker (2+ awards only)
  const picker = !many ? '' : `<div class="picker" ${tabs ? 'role="tablist"' : 'role="group"'} aria-label="Choose an award">${
    awards.map((a, i) => `<button type="button" class="pick${isClosed(a) ? ' is-closed' : ''}" id="pick-${keys[i]}" data-award="${keys[i]}" aria-controls="${keys[i]}" style="${colorVars(a)}"
      ${tabs ? `role="tab" aria-selected="${i === first}" tabindex="${i === first ? 0 : -1}"` : `aria-pressed="${i === first}"`}>${
        a.buttonLogo ? `<img class="pick-logo" src="${esc(a.buttonLogo)}" alt="">` : ''}<span><span class="open-only">Vote on </span>${esc(a.name)}<span class="closed-only txt">: voting closed</span></span></button>`).join('')
  }</div>
      <p class="pick-hint">${tabs ? 'Pick an award to see its nominations<span class="open-only"> and how to vote</span>.' : 'Pick an award to jump to its section below.'}</p>`;

  const emblems = awards.map((a, i) => `<div class="emblem" data-award="${keys[i]}" style="${colorVars(a)}"${i === first ? '' : ' hidden'}>${emblemHtml(a)}</div>`).join('')
    // dots for the automatic logo slider (shown by the script when 2+ awards are still open)
    + (many ? `<div class="emblem-dots" hidden>${awards.map((a, i) => `<button type="button" class="emblem-dot" data-award="${keys[i]}" style="${colorVars(a)}" aria-label="Show the ${esc(a.name)} logo" aria-current="${i === first}"></button>`).join('')}</div>` : '');

  // Badges switched on in the Badges tab. Where they go is a page setting:
  // top (in the top section, under the headline), award (inside each award's section) or footer (bottom of the page).
  const shownBadges = (page.badges || []).filter((b) => b.show && b.png);
  const placement = d.badgePlacement;
  const pageBadges = placement === 'award' ? [] : shownBadges;
  const badgesFor = (a) => (placement !== 'award' ? [] : shownBadges.filter((b) => (b.targets || []).some((t) => t.startsWith(a.id + ':'))));
  // "Top" sits inside the top section: under the headline and logo, above the section's bottom line.
  const topRow = placement === 'top' && pageBadges.length ? `<div class="badges-top" role="region" aria-label="Award badges">${badgeSlider(pageBadges)}</div>` : '';
  const footerRow = placement === 'footer' && pageBadges.length ? `<section class="badges badges-footer" aria-label="Award badges"><div class="wrap">${badgeSlider(pageBadges)}</div></section>` : '';

  const sections = awards.map((a, i) => awardSection(a, keys[i], { hidden: tabs && i !== first, labelledByTab: tabs, badges: badgesFor(a, i), imageSizes, forceClosed, countdownFirst: ['left', 'top'].includes(d.countdownPosition), boxesInRows: ['top', 'bottom'].includes(d.countdownPosition), widths: { countdown: BOX[d.countdownWidth], nominations: BOX[d.nominationsWidth] } })).join('\n');

  const shareStrip = !s.show ? '' : `<section class="share open-only" aria-labelledby="share-h"><div class="wrap">
      <div><h2 id="share-h">${esc(s.title || 'Voted? Tell your followers')}</h2><p>${esc(s.blurb || `Every share sends more fans to ${many ? 'the ballots' : 'the ballot'}.`)}</p></div>
      <div class="share-actions">
        <a class="btn btn-solid" href="${esc(xHref)}" target="_blank" rel="noopener">Share on X</a>
        ${shareUrl ? `<button class="btn btn-ghost" type="button" id="copy-link" data-url="${esc(shareUrl)}">Copy page link</button>` : ''}
      </div></div></section>`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${esc(title)}</title>
${iconTags(page.meta.favicon)}
${preview ? '' : shareTags(page, { title, publicUrl, cardImage, cardWide })}
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="${esc(fontsUrl(d))}" rel="stylesheet">
<style>
:root{
  --bg:${t.background}; --surface:${t.surface}; --text:${t.text}; --muted:${t.muted};
  --c:${t.accent}; --ci:${t.accentInk};
  --hw:${FONTS[d.headingFont].heading}; --hcase:${d.headingCase === 'upper' ? 'uppercase' : 'none'};
  --hs:${SIZE[d.headingSize]}; --maxw:${WIDTH[d.width]}; --sp:${SPACE[d.spacing]};
  --line:color-mix(in srgb,var(--text) 13%,var(--surface));
  --off:color-mix(in srgb,var(--text) 16%,var(--bg));
  --tile:color-mix(in srgb,var(--text) 4%,var(--bg));
  --font-display:${fontStack(d.headingFont)};
  --font-body:${fontStack(d.bodyFont)};
}
*{box-sizing:border-box}
[hidden]{display:none!important}
html,body{margin:0}
body{overflow-wrap:break-word;background:var(--bg);color:var(--text);font:16px/1.55 var(--font-body);padding-bottom:env(safe-area-inset-bottom,0px)}
a{color:inherit}
img{max-width:100%}
h1,h2,h3{font-family:var(--font-display);font-weight:var(--hw);letter-spacing:.02em;text-wrap:balance;margin:0;text-transform:var(--hcase)}
.case-normal h1,.case-normal h2,.case-normal h3{letter-spacing:0}
.wrap{max-width:var(--maxw);margin:0 auto;padding-left:max(clamp(16px,5vw,64px),env(safe-area-inset-left,0px));padding-right:max(clamp(16px,5vw,64px),env(safe-area-inset-right,0px))}
.eyebrow{font-size:13px;font-weight:900;letter-spacing:.3em;text-transform:uppercase;color:var(--c)}
.btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;min-height:48px;padding:0 26px;border-radius:4px;font-weight:900;font-size:14px;letter-spacing:.12em;text-transform:uppercase;text-decoration:none;border:2px solid transparent;cursor:pointer;font-family:var(--font-body);justify-self:start;text-align:center}
.btn:focus-visible,a:focus-visible,.pick:focus-visible{outline:3px solid var(--c);outline-offset:3px}
.btn-solid{background:var(--c);color:var(--ci)}
.btn-solid:hover{filter:brightness(1.1)}
.btn-ghost{background:transparent;border-color:var(--c);color:var(--text)}
.btn-ghost:hover{background:color-mix(in srgb,var(--text) 6%,transparent)}
.btn-off{background:var(--off);color:var(--muted);cursor:default}
.btn-off:hover{filter:none}
.closed-only{display:none!important}
.is-closed .open-only{display:none!important}
.is-closed .closed-only{display:inline-flex!important}
.is-closed p.closed-only,.is-closed span.closed-only.txt{display:inline!important}
header{border-bottom:1px solid var(--line)}
header .wrap{display:flex;align-items:center;min-height:72px;padding-top:env(safe-area-inset-top,0px)}
.head-center header .wrap{justify-content:center}
.head-right header .wrap{justify-content:flex-end}
.site-logo{display:inline-flex;height:40px}
.site-logo img{height:100%;width:auto;max-width:220px;object-fit:contain}
.hero{padding-block:calc(64px*var(--sp)) calc(56px*var(--sp));border-bottom:1px solid var(--line)}
.hero .wrap{display:flex;gap:56px;align-items:center;flex-wrap:wrap}
.hero-text{flex:1 1 380px;min-width:0;display:grid;grid-template-columns:minmax(0,1fr);gap:20px}
.hero h1{font-size:calc(clamp(44px,7vw,84px)*var(--hs));line-height:.95}
.case-normal .hero h1{line-height:1.05}
.hero p{margin:0;font-size:18px;color:var(--muted);max-width:52ch}
.hero-media{flex:1 1 340px;min-width:0;max-width:100%}

/* Award picker (2+ awards). The selected award gets its color, an outline and a bottom bar. */
.picker{display:flex;gap:12px;flex-wrap:wrap}
.pick{display:inline-flex;align-items:center;gap:12px;min-height:64px;padding:0 22px;border-radius:4px;border:2px solid var(--line);background:var(--surface);color:var(--text);
  font:900 14px/1.2 var(--font-body);letter-spacing:.12em;text-transform:uppercase;cursor:pointer;text-align:left}
.pick:hover{border-color:var(--c)}
.pick[aria-selected="true"],.pick[aria-pressed="true"]{border-color:var(--c);color:var(--c);box-shadow:inset 0 -4px 0 var(--c)}
.pick-logo{height:32px;width:auto;max-width:96px;object-fit:contain;flex:none}
.hero .pick-hint{font-size:13px;margin-top:-8px}

.emblem{aspect-ratio:4/3;max-width:100%;border-radius:6px;border:1px solid var(--line);display:grid;place-items:center;
  background:radial-gradient(60% 70% at 50% 45%,color-mix(in srgb,var(--c) 22%,transparent),transparent 70%),var(--surface)}
.emblem img{max-width:72%;max-height:82%;object-fit:contain}
/* Automatic logo slider (2+ open awards): the logo changes every 3 seconds, dots show which one */
.emblem-dots{display:flex;justify-content:center;gap:2px;margin-top:10px}
.emblem-dot{width:28px;height:24px;border:0;padding:0;background:none;cursor:pointer;display:grid;place-items:center}
.emblem-dot::before{content:"";width:8px;height:8px;border-radius:4px;background:var(--line);transition:width .3s,background .3s}
.emblem-dot[aria-current="true"]::before{width:22px;background:var(--c)}
.hero-media.is-sliding .emblem:not([hidden]){animation:emblem-in .6s ease both}
@keyframes emblem-in{from{opacity:0;transform:translateX(14px)}to{opacity:1;transform:none}}
@media (prefers-reduced-motion:reduce){.hero-media.is-sliding .emblem:not([hidden]){animation:none}}
.seal{width:min(62%,280px);aspect-ratio:1;border-radius:50%;display:grid;place-items:center;text-align:center;container-type:inline-size;
  border:3px solid var(--c);box-shadow:0 0 0 8px var(--surface),0 0 0 10px color-mix(in srgb,var(--c) 45%,transparent)}
.seal div{display:grid;gap:4px;padding:12%}
.seal .yr{font-size:13px;font-weight:900;letter-spacing:.3em;color:var(--c)}
.seal .nm{font-family:var(--font-display);font-weight:var(--hw);line-height:1;text-transform:var(--hcase);
  /* shrinks so the longest word fits on one line inside the seal, instead of breaking mid-word */
  font-size:min(clamp(28px,4vw,44px),calc(125cqw / var(--len,6)));overflow-wrap:normal}
.seal .lb{font-size:12px;font-weight:900;letter-spacing:.24em;text-transform:uppercase;color:var(--muted)}
.award{padding-block:calc(64px*var(--sp));border-top:4px solid var(--c);background:linear-gradient(180deg,color-mix(in srgb,var(--text) 2.5%,transparent),transparent 320px),var(--bg);scroll-margin-top:8px}
.panel-head{display:flex;align-items:center;gap:20px;flex-wrap:wrap;margin-bottom:32px}
.panel-head h2{min-width:0;max-width:100%;font-size:calc(clamp(32px,4.5vw,48px)*var(--hs))}
.status{font-size:12px;font-weight:900;letter-spacing:.16em;text-transform:uppercase;padding:6px 10px;border-radius:3px;background:color-mix(in srgb,var(--text) 7%,transparent);color:var(--c)}
.status.closed-only{color:var(--muted)}
.panel-grid{display:grid;align-items:start;grid-template-columns:repeat(auto-fit,minmax(min(100%,400px),1fr));gap:24px;margin-bottom:calc(56px*var(--sp))}
.card{background:var(--surface);border:1px solid var(--line);border-radius:6px;padding:28px;display:grid;grid-template-columns:minmax(0,1fr);gap:18px;align-content:start;min-width:0}
.noms{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:minmax(0,1fr);gap:10px}
.nom{display:flex;align-items:center;gap:16px;padding:14px 16px;border:1px solid var(--line);border-radius:4px}
.nom-text{display:grid;grid-template-columns:minmax(0,1fr);gap:2px;flex:1;min-width:0}
.nom-badges{display:flex;flex-wrap:wrap;justify-content:flex-end;gap:8px;flex:none;max-width:60%}
.nom-badges .badge-img{width:clamp(88px,10vw,128px);height:auto}
.nom.has-badges{padding-block:10px}
.nom .btn.nom-vote{flex:none;width:auto;min-height:44px;padding:0 20px;font-size:13px}
.nom .cat{font-size:12px;font-weight:900;letter-spacing:.16em;text-transform:uppercase;color:var(--muted)}
.nom .who{font-weight:800;font-size:17px}
.nom .who span{font-weight:600;color:var(--muted)}
.nom .models{font-size:14px;font-weight:600;color:var(--muted)}
.nom-link{color:inherit;text-decoration:underline;text-underline-offset:3px;text-decoration-thickness:1px;overflow-wrap:anywhere}
.nom-link:hover{color:var(--c)}
.clock{display:grid;grid-template-columns:repeat(4,1fr);gap:8px;font-variant-numeric:tabular-nums}
/* Design > Countdown: above or below the nominations (or without any), the box takes the whole row and the clock keeps a readable width. */
.cd-row .panel-grid{grid-template-columns:minmax(0,1fr)}
.cd-row .clock,.countdown:only-child .clock{width:100%;max-width:440px}
/* Chosen widths. Where there's little room (phones), the boxes keep the full width. */
.award>.wrap:has(>.is-rows,>.is-cols){container-type:inline-size}
@container (min-width:500px){
  .is-rows>.card{justify-self:center;width:max(var(--nw),340px)}
  .is-rows>.countdown{width:max(var(--cdw),340px)}
}
@container (min-width:824px){.is-cols{grid-template-columns:var(--cols)}}
.cd-center .countdown{text-align:center;justify-items:center}
.cd-right .countdown{text-align:right;justify-items:end}
.cd-center .countdown .clock,.cd-right .countdown .clock{width:100%}
.cd-center .countdown .btn{justify-self:center}
.cd-right .countdown .btn{justify-self:end}
.clock div{background:var(--tile);border-radius:4px;padding:10px 4px;text-align:center}
.clock strong{display:block;font-family:var(--font-display);font-size:30px;font-weight:var(--hw);line-height:1.1}
.clock small{font-size:11px;font-weight:800;letter-spacing:.14em;text-transform:uppercase;color:var(--muted)}
.is-closed .clock{display:none}
.deadline{font-size:14px;color:var(--muted);margin:0}
.deadline b{color:var(--text)}
.how-h{font-size:calc(clamp(28px,3.5vw,36px)*var(--hs));margin:8px 0 24px}
.steps{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,240px),1fr));gap:20px;counter-reset:s}
.step{counter-increment:s;display:grid;gap:12px;align-content:start;min-width:0}
.step::before{content:counter(s,decimal-leading-zero);font-family:var(--font-display);font-weight:var(--hw);font-size:40px;line-height:1;color:var(--c)}
.step p{margin:0}
/* Screenshots are shown whole, in their own shape. Tall ones stop at a sensible height. */
.shots{display:flex;flex-wrap:wrap;align-items:flex-start;gap:12px;min-width:0}
.shot{flex:none;width:auto;height:auto;max-width:100%;max-height:440px;border-radius:4px;border:1px solid var(--line);background:var(--surface)}
.is-many .shot{max-height:270px} /* several sit side by side where they fit */
.is-many .is-tall{max-height:400px}
/* One nomination's screenshots: as wide as their shapes, so all in a row are equally tall; they wrap before getting tiny. */
.shot-group{display:grid;gap:10px;min-width:0}
.shot-group+.shot-group,.shots+.shot-group,.shot-group+.shots{margin-top:12px}
.shot-for{display:grid;gap:2px}
.shot-cat{font-size:12px;font-weight:700;letter-spacing:.1em;text-transform:uppercase;color:var(--c)}
.shot-group .is-even{flex:var(--r) 1 calc(var(--r)*150px);min-width:0;max-width:calc(var(--r)*var(--h));max-height:none}
/* Columns: number, text and screenshot line up across the steps. */
.has-shots .step{grid-row:span 3;grid-template-rows:subgrid}
/* A wide screenshot, or several in one step: the steps run down the page, number on the left. */
.steps.is-stacked{grid-template-columns:minmax(0,1fr);gap:28px}
.is-stacked .step{grid-template-columns:56px minmax(0,1fr);column-gap:16px}
.is-stacked .step>*{grid-column:2}
.is-stacked .step::before{grid-column:1}
.is-stacked .step p{align-self:center}
.panel-cta{margin-top:32px;display:flex;align-items:center;gap:16px;flex-wrap:wrap}
.share{background:var(--surface);border-block:1px solid var(--line)}
.share .wrap{display:flex;gap:24px;align-items:center;justify-content:space-between;flex-wrap:wrap;padding-block:calc(40px*var(--sp))}
.share h2{font-size:calc(clamp(28px,4vw,40px)*var(--hs))}
.share p{margin:6px 0 0;color:var(--muted)}
.share-actions{display:flex;gap:12px;flex-wrap:wrap}

/* History-only page (all voting closed) */
.closed-hero .hero-text{flex:1 1 100%}
.history-only .history:first-of-type{border-top:0}

/* Winner tag (current nominations and winning scenes) */
.won-tag{display:inline-block;margin-left:8px;padding:2px 7px;border-radius:3px;background:var(--c);color:var(--ci);font-size:10px;font-weight:900;letter-spacing:.14em;text-transform:uppercase;vertical-align:middle}

/* Shared awards history: Winning scenes + Our awards */
.history{padding-block:calc(56px*var(--sp));border-top:1px solid var(--line)}
.history h2{font-size:calc(clamp(28px,4vw,40px)*var(--hs));margin-bottom:24px}
.win-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,240px),1fr));gap:18px}
.win-card{display:grid;align-content:start;background:var(--surface);border:1px solid var(--line);border-radius:6px;overflow:hidden;text-decoration:none;color:inherit;min-width:0}
a.win-card:hover{border-color:var(--c)}
a.win-card:focus-visible{outline:3px solid var(--c);outline-offset:3px}
.win-img{position:relative;aspect-ratio:16/9;max-width:100%;background:radial-gradient(70% 90% at 50% 40%,color-mix(in srgb,var(--c) 24%,transparent),transparent 70%),var(--tile);display:grid;place-items:center;font-size:42px;color:var(--c)}
.win-img .win-thumb{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
.win-img .win-badge{position:absolute;inset:12% 20%;width:60%;height:76%;object-fit:contain} /* no thumbnail yet: show the badge whole */
.win-img .won-tag{position:absolute;left:10px;top:10px;margin:0}
.win-body{display:grid;gap:4px;padding:14px 16px 16px}
.win-body strong{font-size:17px;font-weight:800}
.win-body span{font-size:13px;color:var(--muted)}
a.win-card:hover .win-body strong{text-decoration:underline;text-underline-offset:3px}
.hist-head{display:flex;align-items:center;justify-content:space-between;gap:16px;flex-wrap:wrap;margin-bottom:8px}
.hist-head h2{margin-bottom:0}
.hist-filter{display:inline-flex;border:1px solid var(--line);border-radius:4px;overflow:hidden}
.hist-filter button{background:transparent;border:0;border-left:1px solid var(--line);color:var(--muted);font:800 12px/1 var(--font-body);letter-spacing:.1em;text-transform:uppercase;padding:9px 14px;cursor:pointer}
.hist-filter button:first-child{border-left:0}
.hist-filter button[aria-pressed="true"]{background:var(--c);color:var(--ci)}
.hist-filter button:focus-visible{outline:3px solid var(--c);outline-offset:-3px}
.hist-year{display:grid;gap:10px;margin-top:24px}
.hist-year h3{font-size:22px;color:var(--c)}
.hist-list{list-style:none;margin:0;padding:0;display:grid;gap:8px}
.hist-row{display:flex;align-items:center;gap:14px;padding:12px 16px;border:1px solid var(--line);border-radius:4px;background:var(--surface)}
.hist-thumb{width:96px;height:64px;max-width:100%;object-fit:contain;flex:none} /* whole image (badges or scene stills) in the same box on every row, so the text lines up */
.hist-text{display:grid;gap:2px;flex:1;min-width:0}
.hist-cat{font-size:12px;font-weight:900;letter-spacing:.14em;text-transform:uppercase;color:var(--muted)}
.hist-title{font-weight:800;font-size:16px}
.hist-show{font-size:13px;color:var(--muted)}
.hist-result{flex:none;font-size:11px;font-weight:900;letter-spacing:.14em;text-transform:uppercase;padding:5px 9px;border-radius:3px;background:color-mix(in srgb,var(--text) 8%,transparent);color:var(--muted)}
.hist-result.is-won{background:var(--c);color:var(--ci)}
.hist-year[hidden],.hist-row[hidden]{display:none!important}

/* Badge slider (Badges tab): one line that scrolls sideways */
.badges-top{max-width:var(--maxw);margin:calc(40px*var(--sp)) auto 0;padding-left:max(clamp(16px,5vw,64px),env(safe-area-inset-left,0px));padding-right:max(clamp(16px,5vw,64px),env(safe-area-inset-right,0px))}
.badges-top .badge-slider{padding-block:0}
.badges-footer{border-top:1px solid var(--line)}
.badge-slider{position:relative;padding-block:calc(40px*var(--sp))}
/* inside an award section: under its title, a little smaller */
.award-badges{margin-bottom:calc(32px*var(--sp))}
.award-badges .badge-slider{padding-block:0}
.award-badges .badge-img{width:clamp(110px,20vw,180px)}
.badge-row{display:flex;gap:clamp(16px,4vw,40px);align-items:center;overflow-x:auto;overscroll-behavior-x:contain;
  scroll-snap-type:x mandatory;scroll-behavior:smooth;scrollbar-width:none;-webkit-overflow-scrolling:touch;padding-block:4px}
.badge-row::-webkit-scrollbar{display:none}
.badge-row:focus-visible{outline:3px solid var(--c);outline-offset:4px;border-radius:4px}
.badge-img{flex:none;width:clamp(130px,26vw,230px);height:auto;scroll-snap-align:start}
/* center (or right-align) the badges when they all fit, without hiding the first ones when they don't */
.align-center :is(.badges-top,.award-badges) .badge-img:first-child,:is(.foot-center,.foot-right) .badges-footer .badge-img:first-child{margin-left:auto}
.align-center :is(.badges-top,.award-badges) .badge-img:last-child,.foot-center .badges-footer .badge-img:last-child{margin-right:auto}
.slide-btn{position:absolute;top:50%;transform:translateY(-50%);z-index:1;width:44px;height:44px;border-radius:50%;
  border:1px solid var(--line);background:color-mix(in srgb,var(--surface) 92%,transparent);color:var(--text);
  font:400 30px/1 var(--font-body);display:grid;place-items:center;padding:0 0 4px;cursor:pointer;box-shadow:0 6px 18px rgba(0,0,0,.35)}
.slide-btn:hover{border-color:var(--c);color:var(--c)}
.slide-btn:focus-visible{outline:3px solid var(--c);outline-offset:2px}
.slide-btn:disabled{opacity:.35;cursor:default;border-color:var(--line);color:var(--text)}
.slide-prev{left:max(4px,env(safe-area-inset-left,0px))}
.slide-next{right:max(4px,env(safe-area-inset-right,0px))}
@media (hover:none){.slide-btn{display:none}} /* phones: swipe instead */

/* Award logo position: right (default), left, centered above the text, or hidden */
.hero-left .hero .wrap{flex-direction:row-reverse}
.hero-center .hero .wrap{flex-direction:column-reverse;align-items:stretch;gap:40px}
.hero-center .hero-text{flex:none;width:100%}
.hero-center .hero-media{flex:none;align-self:center;width:min(100%,420px)}
.hero-none .hero-media{display:none}

/* Centered alignment */
.align-center .hero-text{justify-items:center;text-align:center}
.align-center .hero p{margin-inline:auto}
.align-center .picker,.align-center .panel-head{justify-content:center}

/* Step by step guide: its own alignment, or the headline's */
.steps-center .award>.wrap>.eyebrow,.steps-center .how-h{text-align:center}
.steps-center .panel-cta,.steps-center .shots{justify-content:center}
.steps-center .step{justify-items:center;text-align:center}
.steps-center .is-stacked .step{grid-template-columns:minmax(0,1fr)}
.steps-center .is-stacked .step>*,.steps-center .is-stacked .step::before{grid-column:1}
.steps-right .award>.wrap>.eyebrow,.steps-right .how-h{text-align:right}
.steps-right .panel-cta,.steps-right .shots{justify-content:flex-end}
.steps-right .step{justify-items:end;text-align:right}
.steps-right .is-stacked .step{grid-template-columns:minmax(0,1fr) 56px} /* the number moves to the right edge */
.steps-right .is-stacked .step>*{grid-column:1}
.steps-right .is-stacked .step::before{grid-column:2}
.steps-right .is-stacked .step::before,.steps-right .is-stacked .step>p{grid-row:1}

/* Bottom of the page (share strip): text and buttons together on one side. Without a choice, a left-aligned page has them side by side. */
:is(.foot-left,.foot-center,.foot-right) .share .wrap{flex-direction:column;justify-content:center}
.foot-left .share .wrap{align-items:flex-start}
.foot-center .share .wrap{text-align:center}
.foot-center .share-actions{justify-content:center}
.foot-right .share .wrap{align-items:flex-end;text-align:right}
.foot-right .share-actions{justify-content:flex-end}
/* Under 24 hours left: the countdown takes the award color */
.soon-on{display:none}
.is-soon .soon-off{display:none}
.is-soon .soon-on{display:inline}
.is-soon .clock div{background:color-mix(in srgb,var(--c) 16%,var(--bg));box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--c) 45%,transparent)}
.is-soon .clock strong{color:var(--c)}

/* Phones */
@media (max-width:560px){
  .hero .wrap{gap:28px}
  .emblem{aspect-ratio:16/9} /* shorter logo box, so the nominations are closer to the top */
  .card{padding:20px;gap:16px}
  .card .btn,.panel-cta .btn{width:100%;padding:0 16px;letter-spacing:.08em}
  .eyebrow{letter-spacing:.22em}
  .nom{padding:12px;gap:12px}
  .nom .cat{letter-spacing:.08em}
  .nom-badges .badge-img{width:72px}
  .nom.has-badges:has(.nom-vote){flex-wrap:wrap}
  .nom.has-badges .btn.nom-vote{flex:1 1 100%} /* text and badge first, then the button on its own line */
  .clock strong{font-size:26px}
  .is-many .is-tall{max-height:340px} /* two phone captures fit side by side */
  .is-stacked .step .shots,.is-stacked .step .shot-group{grid-column:1 / -1} /* full width, so its text stays readable */
  .hist-row{display:grid;grid-template-columns:56px minmax(0,1fr);gap:4px 12px;padding:12px}
  .hist-thumb{width:56px;height:44px;grid-row:span 2;align-self:center}
  .hist-text{grid-column:2}
  .hist-cat{letter-spacing:.08em}
  .hist-result{grid-column:2;justify-self:start}
  .hist-row:not(:has(.hist-thumb)) .hist-text,.hist-row:not(:has(.hist-thumb)) .hist-result{grid-column:1 / -1}
  .share-actions{width:100%}
  .share-actions .btn{flex:1 1 auto}
}
@media (prefers-reduced-motion:reduce){*{transition:none!important;scroll-behavior:auto!important}}
</style>
</head>
<body class="${bodyClass.join(' ')}${historyOnly ? ' history-only' : ''}" data-multi="${tabs ? 'tabs' : 'stacked'}" data-after-close="${hideClosed ? 'history' : 'keep'}">
${header}
<main${keptClosed ? ' class="is-closed"' : ''}>
  ${historyOnly ? `<section class="hero closed-hero"><div class="wrap"><div class="hero-text">
      ${hero.eyebrow ? `<div class="eyebrow">${esc(hero.eyebrow)}</div>` : ''}
      <h1>Voting has closed</h1>
      ${onlyHistory ? '' : '<p>Thank you to everyone who voted.</p>'}
    </div></div></section>
  ${onlyHistory}` : `
  <section class="hero"><div class="wrap">
    <div class="hero-text"${hideClosed || keptClosed ? '' : ` data-closed-title="${esc(hd.closedTitle || 'Voting has closed')}" data-closed-message="${esc(hd.closedMessage)}"`}>
      ${hero.eyebrow ? `<div class="eyebrow">${esc(hero.eyebrow)}</div>` : ''}
      <h1>${esc(heroTitle)}</h1>
      ${heroText ? `<p class="hero-intro">${esc(heroText)}</p>` : ''}
      ${picker}
    </div>
    <div class="hero-media" aria-live="polite">${emblems}</div>
  </div>${topRow}</section>
  ${sections}
  ${winnersSection(page, hist)}
  ${historySection(page, hist)}
  ${shareStrip}
  ${footerRow}`}
</main>
<script>
(function(){
  var reduce=window.matchMedia&&matchMedia('(prefers-reduced-motion: reduce)').matches;
  var tabs=document.body.getAttribute('data-multi')==='tabs';
  var picks=[].slice.call(document.querySelectorAll('.pick'));
  var each=function(sel,fn){[].forEach.call(document.querySelectorAll(sel),fn);};
  var media=document.querySelector('.hero-media'), dots=[].slice.call(document.querySelectorAll('.emblem-dot')), slideTimer=null, slidePaused=false;

  // Show one award's logo at the top (and mark its dot).
  function showLogo(key){
    each('.emblem[data-award]',function(e){e.hidden=e.getAttribute('data-award')!==key;});
    dots.forEach(function(d){d.setAttribute('aria-current',d.getAttribute('data-award')===key?'true':'false');});
  }
  function stopSlider(){
    if(slideTimer){clearInterval(slideTimer);slideTimer=null;}
    if(media){media.classList.remove('is-sliding');media.setAttribute('aria-live','polite');}
  }

  // Pick an award: highlight its button, show its logo and (in tabs mode) only its section.
  function select(key,o){
    o=o||{};
    var btn=document.getElementById('pick-'+key);
    if(!btn||picks.indexOf(btn)<0)return;
    picks.forEach(function(b){
      var on=b===btn;
      b.setAttribute(tabs?'aria-selected':'aria-pressed',on?'true':'false');
      if(tabs)b.tabIndex=on?0:-1;
    });
    showLogo(key);
    if(tabs){each('section.award',function(s){s.hidden=s.id!==key;});dispatchEvent(new Event('award-shown'));}
    if(o.hash){try{history.replaceState(null,'','#'+key);}catch(e){}}
    if(o.focus)btn.focus();
    if(o.scroll){var el=document.getElementById(key);if(el)el.scrollIntoView({behavior:reduce?'auto':'smooth',block:'start'});}
  }
  picks.forEach(function(b,i){
    b.addEventListener('click',function(){stopSlider();select(b.getAttribute('data-award'),{scroll:true,hash:true});});
    if(tabs)b.addEventListener('keydown',function(e){
      var d=e.key==='ArrowRight'?1:e.key==='ArrowLeft'?-1:0;
      if(!d)return;
      e.preventDefault();
      select(picks[(i+d+picks.length)%picks.length].getAttribute('data-award'),{focus:true,hash:true});
    });
  });
  // Direct links like /vote/page#award-name open with that award selected.
  function fromHash(){var k='';try{k=decodeURIComponent(location.hash.slice(1));}catch(e){}if(k)select(k,{scroll:!tabs});}
  if(picks.length){fromHash();addEventListener('hashchange',fromHash);}

  // Automatic slider: with 2 or more awards still open for voting, the award logo at the top
  // changes every 3 seconds. It pauses while the pointer or keyboard is on it, stops once the
  // visitor picks an award, and stays off for people who ask for less motion.
  function openKeys(){return picks.map(function(b){return b.getAttribute('data-award');}).filter(function(k){var s=document.getElementById(k);return s&&!s.classList.contains('is-closed');});}
  if(media&&dots.length&&!reduce&&!location.hash&&openKeys().length>=2){
    media.classList.add('is-sliding');
    media.setAttribute('aria-live','off'); // don't announce every change
    media.querySelector('.emblem-dots').hidden=false;
    slideTimer=setInterval(function(){
      if(slidePaused||document.hidden)return;
      var keys=openKeys();
      if(keys.length<2){stopSlider();return;}
      var vis=document.querySelector('.emblem[data-award]:not([hidden])');
      var i=keys.indexOf(vis?vis.getAttribute('data-award'):'');
      showLogo(keys[(i+1)%keys.length]);
    },3000);
    media.addEventListener('mouseenter',function(){slidePaused=true;});
    media.addEventListener('mouseleave',function(){slidePaused=false;});
    media.addEventListener('focusin',function(){slidePaused=true;});
    media.addEventListener('focusout',function(){slidePaused=false;});
    dots.forEach(function(d){d.addEventListener('click',function(){stopSlider();showLogo(d.getAttribute('data-award'));});});
  }

  // Once every award has closed on a page that stays up: its closing title and message at the top.
  function allClosed(){
    var top=document.querySelector('.hero-text[data-closed-title]');
    if(!top||document.querySelector('.award:not(.is-closed)'))return;
    var h=top.querySelector('h1'), p=top.querySelector('.hero-intro'), msg=top.getAttribute('data-closed-message');
    h.textContent=top.getAttribute('data-closed-title');
    if(msg&&!p){p=document.createElement('p');p.className='hero-intro';h.after(p);}
    if(p){p.textContent=msg;p.hidden=!msg;}
    top.removeAttribute('data-closed-title');
    document.querySelector('main').classList.add('is-closed'); // hides the share strip, which asks for votes
  }

  // Countdowns, one per award. When one ends, that award switches to "Voting closed".
  each('.clock',function(clock){
    var section=clock.closest('.award');
    var end=new Date(clock.getAttribute('data-deadline')).getTime(), cells=clock.querySelectorAll('strong'), ran=false;
    var tick=function(){
      var ms=end-Date.now();
      if(ms>0)ran=true;
      if(ms<=0){section.classList.add('is-closed');var pick=document.getElementById('pick-'+section.id);if(pick)pick.classList.add('is-closed');allClosed();
        // voting just closed: show the page without it (after a moment, so it isn't abrupt). If it had already ended when
        // the page opened, this clock runs ahead of the server's: wait longer each time, and give up after two minutes.
        if(document.body.getAttribute('data-after-close')==='history'&&!window.__reloading&&(ran||ms>-120000)){window.__reloading=true;setTimeout(function(){location.reload();},ran?2500:2500-ms);}
        ms=0;
      }
      var v=[Math.floor(ms/864e5),Math.floor(ms/36e5)%24,Math.floor(ms/6e4)%60,Math.floor(ms/1e3)%60];
      for(var i=0;i<4;i++)cells[i].textContent=String(v[i]).padStart(2,'0');
      section.classList.toggle('is-soon',ms>0&&ms<864e5); // last 24 hours
      // for screen readers: the time left in words, updated once a minute (not every second)
      var label=ms>0?'Time left to vote: '+v[0]+' days, '+v[1]+' hours, '+v[2]+' minutes':'Voting closed';
      if(clock.getAttribute('aria-label')!==label&&(v[3]===59||ms<=0||!clock.__said)){clock.setAttribute('aria-label',label);clock.__said=true;}
      if(ms>0)setTimeout(tick,1000-(Date.now()%1000));
    };
    tick();
  });

  // Badge sliders (top, footer, or one per award): arrows only when the badges overflow,
  // disabled at either end. Re-checked on resize and when an award tab is shown.
  each('.badge-slider',function(slider){
    var row=slider.querySelector('.badge-row'), prev=slider.querySelector('.slide-prev'), next=slider.querySelector('.slide-next');
    var update=function(){
      var over=row.scrollWidth>row.clientWidth+2;
      prev.hidden=next.hidden=!over;
      prev.disabled=row.scrollLeft<=2;
      next.disabled=row.scrollLeft+row.clientWidth>=row.scrollWidth-2;
    };
    var go=function(d){row.scrollBy({left:d*row.clientWidth*0.8,behavior:reduce?'auto':'smooth'});};
    prev.addEventListener('click',function(){go(-1);});
    next.addEventListener('click',function(){go(1);});
    row.addEventListener('scroll',update,{passive:true});
    addEventListener('resize',update);
    addEventListener('award-shown',update);
    [].forEach.call(row.querySelectorAll('.badge-img'),function(img){if(!img.complete)img.addEventListener('load',update);});
    update();
  });

  // "Our awards" filter: All / Wins / Nominations (years with nothing left are hidden too)
  each('.hist-filter',function(group){
    var section=group.closest('.history');
    [].forEach.call(group.querySelectorAll('button'),function(btn){
      btn.addEventListener('click',function(){
        var f=btn.getAttribute('data-filter');
        [].forEach.call(group.querySelectorAll('button'),function(b){b.setAttribute('aria-pressed',b===btn?'true':'false');});
        [].forEach.call(section.querySelectorAll('.hist-year'),function(year){
          var shown=0;
          [].forEach.call(year.querySelectorAll('.hist-row'),function(r){var ok=f==='all'||r.getAttribute('data-result')===f;r.hidden=!ok;if(ok)shown++;});
          year.hidden=!shown;
        });
      });
    });
  });

  var copy=document.getElementById('copy-link');
  if(copy)copy.addEventListener('click',function(){
    var url=copy.getAttribute('data-url');
    var done=function(){copy.textContent='Link copied';clearTimeout(copy.__t);copy.__t=setTimeout(function(){copy.textContent='Copy page link';},2500);};
    if(navigator.clipboard&&navigator.clipboard.writeText){navigator.clipboard.writeText(url).then(done,function(){copy.textContent=url;});}
    else copy.textContent=url;
  });
})();
</script>
</body>
</html>`;
}

function notFoundPage() {
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Page not found</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#121014;color:#F3EFF5;font:16px/1.5 system-ui,sans-serif;text-align:center;padding:24px}p{color:#A39DAA}</style></head>
<body><div><h1>This vote page isn't available</h1><p>The link may be wrong, or voting for this award is no longer listed.</p></div></body></html>`;
}

module.exports = { renderPage, notFoundPage };
