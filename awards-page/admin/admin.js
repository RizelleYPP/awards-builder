'use strict';
// Light/dark switch. Normally admin/theme.js (loaded in <head>) sets this up; if that file couldn't load
// (e.g. a server started before it existed), the same switch is set up here so the button still works.
if (!window.apbTheme) {
  (function () {
    var KEY = 'apb-theme';
    function saved() { try { return localStorage.getItem(KEY); } catch (e) { return null; } }
    function apply(t) {
      document.documentElement.setAttribute('data-theme', t === 'dark' ? 'dark' : 'light');
      var b = document.getElementById('theme-toggle');
      if (b) { var dark = t === 'dark'; b.setAttribute('aria-label', dark ? 'Switch to light mode' : 'Switch to dark mode'); b.title = dark ? 'Light mode' : 'Dark mode'; b.setAttribute('aria-pressed', String(dark)); }
    }
    window.apbTheme = {
      toggle: function () {
        var next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
        try { localStorage.setItem(KEY, next); } catch (e) {}
        apply(next);
      },
      refresh: function () { apply(saved() || 'light'); },
    };
    window.apbTheme.refresh();
    var b = document.getElementById('theme-toggle');
    if (b) b.addEventListener('click', window.apbTheme.toggle);
  })();
}

// Page builder UI (no framework). The form edits `state.page`; every change refreshes the preview.

const state = {
  voteBase: '',
  pages: [],
  page: null,        // page being edited
  loadedSlug: null,  // slug it was saved under
  dirty: false,
  previewSeq: 0,
  fonts: null,       // font lists from the server
  newAward: null,    // blank award from the server, used by "+ Add award"
  maxAwards: 6,
  awardIdx: 0,       // which award the Fields tab is editing
  newBadge: null,    // blank badge from the server, used by "+ New badge"
  maxBadges: 12,
  badgeIdx: 0,       // which badge the Badges tab is editing
  badgeView: 'badge', // Badges tab preview: the badge on its own, or the vote page
  view: 'dashboard',  // 'dashboard' (home), 'history' (shared awards history), 'users' (accounts, admins only) or 'editor' (a page open)
  me: null,           // signed-in account { username, level: 'admin' | 'user', owner }
  users: [],          // Users screen
  creds: null,        // login details just set on the Users screen, shown once so they can be copied
  minPassword: 10,
  look: new Set(), // what "Match a site's look" changed since the last save: colors, fonts, logo, icon
  previewClosed: false, // preview shows the page as it will look after voting closes
  hist: [],           // shared awards history entries (Awards history screen)
  histDirty: false,
  histFilter: { q: '', result: 'all', show: '' },
  histOpen: new Set(), // Awards history entries opened for editing
  dashFilter: { q: '', status: 'all' }, // dashboard's vote pages table
  assets: null, assetFolders: [], assetsInline: 0, // asset library
  assetFilter: { q: '', folder: '', use: 'all' },
  newHistoryEntry: null,
  maxHistory: 500,
  editorHidden: (() => { try { return localStorage.getItem('apb-editor-hidden') === '1'; } catch { return false; } })(), // settings folded away for a bigger preview
  mode: (() => { try { return localStorage.getItem('apb-mode') === 'simple' ? 'simple' : 'advanced'; } catch { return 'advanced'; } })(), // Simple or Advanced builder
  tab: (() => { try { const t = localStorage.getItem('apb-tab'); return ['design', 'history'].includes(t) ? t : 'content'; } catch { return 'content'; } })(),
};

const MAX_IMAGE_BYTES = 2 * 1024 * 1024;

// ---------- small helpers ----------
const $ = (s, el = document) => el.querySelector(s);
function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k in el && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat(Infinity)) if (kid != null && kid !== false) el.append(kid);
  return el;
}
const getPath = (obj, path) => path.split('.').reduce((o, k) => (o == null ? o : o[k]), obj);
function setPath(obj, path, val) {
  const keys = path.split('.');
  const last = keys.pop();
  keys.reduce((o, k) => (o[k] ??= {}), obj)[last] = val;
}

async function api(method, path, body) {
  const res = await fetch('/admin/api' + path, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
    credentials: 'same-origin',
  });
  if (res.status === 401) { location.href = '/admin/login?e=expired'; throw new Error('Logged out'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || `Request failed (${res.status}).`), { stale: !!data.stale });
  return data;
}

let toastTimer;
function toast(msg, isError = false) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.toggle('error', isError);
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), isError ? 6000 : 2200);
}

async function copyText(text) {
  try { await navigator.clipboard.writeText(text); toast('Link copied'); }
  catch { toast('Copy failed. Select the link and copy it by hand.', true); }
}

const fmtDate = (iso) => iso ? new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : '';

// ---------- time zones ----------
const TIME_ZONES = (() => {
  try { return Intl.supportedValuesOf('timeZone'); }
  catch { return ['America/Los_Angeles', 'America/Denver', 'America/Chicago', 'America/New_York', 'Europe/London', 'Europe/Berlin', 'Asia/Manila', 'Asia/Tokyo', 'Australia/Sydney', 'UTC']; }
})();

// ---------- form schema ----------
// Each section: tab, title, optional help, and fields [path, label, type, extra].
const TABS = [['content', 'Fields'], ['design', 'Design'], ['history', 'History']];

// Badges tab: settings for the badge picked in the badge switcher. Paths are relative to that badge.
const TEXT_SIZE_OPTIONS = [['s', 'Small'], ['m', 'Medium'], ['l', 'Large'], ['xl', 'X-Large']];
const FINISH_OPTIONS = [['gold', 'Gold'], ['silver', 'Silver'], ['bronze', 'Bronze'], ['custom', 'Custom']];
const PART_FINISH_OPTIONS = [['match', 'Match'], ...FINISH_OPTIONS];
const on = (b) => b.wreath !== false; // laurel settings only apply while laurels are shown
const MEDAL_SHAPES = [['circle', 'Circle'], ['rosette', 'Scalloped'], ['hexagon', 'Hexagon'], ['shield', 'Shield']];
const optLabel = (opts, v) => (opts.find(([k]) => k === v) || opts[0])[1];
const BADGE_SECTIONS = [
  { title: 'Center of the badge', open: true, status: (b) => b.mode === 'image' ? 'Emblem' : 'Medal', fields: [
    ['mode', 'Center', 'choice', { options: [['medal', 'Medal'], ['image', 'My own emblem']], rerender: true }],
    ['year', 'Year on the medal', 'text', { when: (b) => b.mode === 'medal' }],
    ['logo', 'Logo on the medal (optional)', 'image', { when: (b) => b.mode === 'medal',
      help: 'A white or light logo works best, like the show’s wordmark. Without one, the medal text below is used.' }],
    ['title', 'Medal text (when there’s no logo)', 'text', { when: (b) => b.mode === 'medal' && !b.logo }],
    ['row2', [['line1', 'Medal line 1', 'text'], ['line2', 'Medal line 2', 'text']], { when: (b) => b.mode === 'medal' }],
    ['image', 'Your emblem', 'image', { when: (b) => b.mode === 'image', help: 'Shown inside the laurels instead of the medal. A transparent PNG works best.' }],
  ] },
  { title: 'Overall look', open: true, status: (b) => optLabel(FINISH_OPTIONS, b.finish) + (b.bgStyle === 'color' ? ' \u00b7 Background' : ''),
    help: 'The main finish colors everything. The medal and laurels can have their own colors below.', fields: [
    ['finish', 'Main finish', 'choice', { options: FINISH_OPTIONS, rerender: true }],
    ['color', 'Custom color', 'color', { when: (b) => b.finish === 'custom' }],
    ['bgStyle', 'Background behind the badge', 'choice', { options: [['none', 'Transparent'], ['color', 'Color']], rerender: true,
      help: 'Transparent works on any page or post. Pick a color for a ready-made square image.' }],
    ['bgColor', 'Background color', 'color', { when: (b) => b.bgStyle === 'color' }],
  ] },
  { title: 'Medal', open: false, status: (b) => optLabel(MEDAL_SHAPES, b.medalShape), fields: [
    ['sub', 'Shape and colors'],
    ['medalShape', 'Shape', 'choice', { options: MEDAL_SHAPES }],
    ['medalFinish', 'Rim color', 'choice', { options: PART_FINISH_OPTIONS, rerender: true }],
    ['medalColor', 'Custom rim color', 'color', { when: (b) => b.medalFinish === 'custom' }],
    ['medalFill', 'Inside of the medal', 'choice', { options: [['metal', 'Metal'], ['color', 'Solid color']], rerender: true }],
    ['medalBg', 'Inside color', 'color', { when: (b) => b.medalFill === 'color' }],
    ['medalRing', 'Light ring inside the rim', 'toggle'],
    ['sub', 'Text on the medal'],
    ['medalTextColor', 'Text color on the medal', 'color'],
    ['yearSize', 'Year size', 'choice', { options: TEXT_SIZE_OPTIONS }],
    ['titleSize', 'Middle text / logo size', 'choice', { options: TEXT_SIZE_OPTIONS }],
    ['linesSize', 'Medal lines size', 'choice', { options: TEXT_SIZE_OPTIONS, help: 'Long words are shrunk to fit inside the medal.' }],
    ['medalFont', 'Font for medal lines', 'font', { role: 'heading', sample: (b) => [b.line1, b.line2].filter(Boolean).join(' ') || 'Nominee' }],
  ], when: (b) => b.mode === 'medal' },
  { title: 'Laurels', open: false, status: (b) => b.wreath !== false ? optLabel([['classic', 'Classic'], ['slim', 'Slim'], ['round', 'Round'], ['pointed', 'Pointed']], b.wreathStyle) : ['Off', 'off'], fields: [
    ['wreath', 'Show laurels', 'toggle', { rerender: true }],
    ['wreathStyle', 'Leaf style', 'choice', { options: [['classic', 'Classic'], ['slim', 'Slim'], ['round', 'Round'], ['pointed', 'Pointed']], when: on }],
    ['wreathShape', 'Wreath shape', 'choice', { options: [['short', 'Short'], ['classic', 'Classic'], ['tall', 'Tall']], when: on,
      help: 'How far the branches reach up around the medal.' }],
    ['wreathWidth', 'Width', 'choice', { options: [['narrow', 'Narrow'], ['normal', 'Normal'], ['wide', 'Wide']], when: on }],
    ['leafSize', 'Leaf size', 'choice', { options: [['s', 'Small'], ['m', 'Medium'], ['l', 'Large']], when: on }],
    ['leaves', 'Leaves on each side', 'choice', { options: [['8', 'Fewer'], ['11', 'Normal'], ['14', 'More']], when: on }],
    ['wreathFinish', 'Laurel color', 'choice', { options: PART_FINISH_OPTIONS, rerender: true, when: on }],
    ['wreathColor', 'Custom laurel color', 'color', { when: (b) => on(b) && b.wreathFinish === 'custom' }],
  ] },
  { title: 'Nomination text', open: true, status: (b) => { const n = String(b.text || '').split('\n').filter((l) => l.trim()).length; return n ? `${n} line${n === 1 ? '' : 's'}` : ['None', 'off']; }, fields: [
    ['text', 'Text under the medal', 'textarea', { help: 'Each line becomes its own line on the badge, e.g. BEST / ALL-SEX / MOVIE.' }],
    ['textStyle', 'Text color', 'choice', { options: [['metal', 'Same as finish'], ['color', 'Solid color']], rerender: true }],
    ['textColor', 'Solid text color', 'color', { when: (b) => b.textStyle === 'color' }],
    ['textSize', 'Text size', 'choice', { options: [['s', 'Small'], ['m', 'Medium'], ['l', 'Large']] }],
    ['textOutline', 'Dark outline around the text', 'toggle'],
    ['font', 'Font for year and nomination', 'font', { role: 'heading', sample: (b) => String(b.text || '').split('\n').find((l) => l.trim()) || b.year || '2027' }],
  ] },
];
// The vote page's own link (as it will be after saving), used as the Share strip's default link.
const thisVoteLink = () => (state.page ? state.voteBase + state.page.slug : '');
const SHARE_TEXT_DEFAULT = 'View our nominations here';

// Choices used by more than one setting, and in the labels next to the section titles.
const ALIGN = [['left', 'Left'], ['center', 'Center'], ['right', 'Right']];
const OWN_ALIGN = [['page', 'Default'], ...ALIGN];
const PAGE_WIDTHS = [['narrow', 'Narrow'], ['normal', 'Normal'], ['wide', 'Wide']];
const BOX_WIDTHS = [['full', 'Full'], ['wide', 'Wide'], ['medium', 'Medium'], ['narrow', 'Narrow']];
const LOGO_PLACES = [['right', 'Right'], ['left', 'Left'], ['center', 'Center'], ['none', 'Hidden']];
const TIMER_PLACES = [['left', 'Left'], ['right', 'Right'], ['top', 'Above'], ['bottom', 'Below']];
const optionName = (options, value) => options.find(([v]) => v === value)?.[1] || '';

const SECTIONS = [
  { tab: 'content', title: 'Link & status', open: true, status: (p) => p.published ? 'Live' : ['Draft', 'off'], fields: [
    ['slug', 'Link name', 'slug', { help: 'Lowercase letters, numbers and dashes. Changing it changes the public link.' }],
    ['published', 'Published', 'toggle', { help: 'When off, the public link shows "page not available".' }],
    ['meta.pageTitle', 'Browser tab title', 'text'],
    ['meta.favicon', 'Browser tab icon (favicon, optional)', 'image', { help: 'The small icon next to the title in the browser tab. Use a simple square image, at least 180 × 180. "Match a site\'s look" can copy the site\'s own icon.' }],
  ] },
  { tab: 'content', title: 'Top of page', open: true, fields: [
    ['hero.eyebrow', 'Small line above the headline', 'text'],
    ['hero.title', 'Headline', 'text'],
    ['hero.subtitle', 'Intro', 'textarea'],
  ] },
  // Sections marked `award: true` edit the award picked in the "Awards on this page" bar.
  // Their paths are relative to that award.
  { tab: 'content', award: true, title: 'Award details', open: true, fields: [
    ['fullName', 'Full award name', 'text', { help: 'Shown as the title of the award section.' }],
    ['row2', [['name', 'Short name', 'text', { help: 'On the award\'s button and in "How to vote on ___".' }], ['year', 'Year', 'text']], { cls: 'wide-first' }],
    ['ballotUrl', 'Official ballot link', 'url'],
    ['deadline', 'Voting closes', 'datetime', { help: 'Leave empty to hide the countdown.' }],
    ['timeZone', 'Time zone', 'timezone'],
    ['emblem', 'Award logo or emblem', 'image', { help: 'Shown at the top of the page. Without one, a badge is drawn from the short name and year.' }],
    ['buttonLogo', 'Small logo for the award button (optional)', 'image', { help: 'Shown inside this award’s button at the top when the page has 2 or more awards.' }],
  ] },
  { tab: 'content', award: true, title: 'Nominations', list: 'nominations', itemLabel: 'Nomination', addLabel: '+ Add nomination', max: 30,
    status: (a) => String((a.nominations || []).length), itemTitle: (n) => n.nominee || n.category,
    help: 'Put the scene URL in Note and the nominee name links to it. "Won" adds a Winner tag.',
    blank: () => ({ id: Math.random().toString(36).slice(2, 10), category: '', nominee: '', voteUrl: '', models: '', note: '' }), // id: badges can point to it
    itemFields: [['row2', [['category', 'Category', 'text'], ['nominee', 'Nominee', 'text']]], ['voteUrl', 'Voting page link (optional)', 'url', { help: 'Adds a Vote button next to this nomination. When 2 or more nominations all have one, the button under the countdown is hidden.' }], ['models', 'Model name(s) (optional)', 'text', { placeholder: 'For scene nominations, e.g. Model A & Model B' }], ['note', 'Note (optional)', 'text', { placeholder: 'e.g. scene URL' }], ['won', 'Won this award', 'toggle']] },
  { tab: 'content', award: true, title: 'How to vote', list: 'steps', itemLabel: 'Step', addLabel: '+ Add step', max: 10,
    status: (a) => a.showSteps === false ? ['Off', 'off'] : `${(a.steps || []).length} step${(a.steps || []).length === 1 ? '' : 's'}`,
    help: 'Wrap words in **double stars** to make them bold.',
    toggle: ['showSteps', 'Show the "Step by step" section', 'toggle', { help: 'When off, the steps are hidden from the vote page.', rerender: true }],
    blank: () => ({ text: '', images: [] }),
    itemFields: [['text', 'Instructions', 'textarea'], ['images', 'Screenshots (optional)', 'images', { max: 12 }]] },
  { tab: 'history', title: 'Awards history', kind: 'history', open: true,
    status: (p) => { const hd = p.historyDisplay || {}; return hd.show || hd.showWinners ? 'On' : ['Off', 'off']; },
    help: 'Show past and recent results from the shared Awards history. They stay on the page after voting closes.' },
  { tab: 'content', title: 'Share strip', status: (p) => p.share?.show ? 'On' : ['Off', 'off'], fields: [
    ['share.show', 'Show the share strip', 'toggle'],
    ['share.source', 'Get text from a site (optional)', 'url', { help: 'Fills the heading, line and post text below from that site\'s share title and description. The strip still shares this vote page.',
      action: { label: 'Get text', run: getShareText } }],
    ['share.title', 'Heading', 'text', { placeholder: 'Voted? Tell your followers', help: 'Leave empty for "Voted? Tell your followers".' }],
    ['share.blurb', 'Line under the heading', 'textarea', { placeholder: 'Every share sends more fans to the ballot.' }],
    ['share.text', 'Post text for X', 'textarea', { help: 'The start of the post. X adds the link\'s preview card under the post.' }],
    ['share.linkText', 'Text before the link', 'text', { defaultValue: () => SHARE_TEXT_DEFAULT,
      help: `Goes right before the vote page link, after the post text. Clear it to go back to "${SHARE_TEXT_DEFAULT}".` }],
    ['share.url', 'Link to share', 'url', { defaultValue: thisVoteLink, help: 'This vote page\'s link, unless you change it to share a different page.' }],
    ['share.cardTitle', 'Share card title', 'text', { help: 'The link preview when this page is shared on X or in apps. "Get text" copies the site\'s own card here. Empty: the heading above, or the page title.' }],
    ['share.cardText', 'Share card text', 'textarea', { help: 'Empty: the line above, or the page intro.' }],
    ['share.image', 'Share card picture (OG image)', 'image', { help: 'Shown when the link is shared on X or in apps. Any shape works: when you save a published page, it\'s fitted to X\'s wide card (1200 × 630), and tall pictures are shown whole. "Get text" copies the site\'s card picture. Without one, the header logo or award logo is used.' }],
  ] },

  // The Design tab: first what applies to the whole page, then each part of the page in the order it appears there.
  // The sections start closed, with their current setting next to the title. (`open` is for Simple mode, which shows some of them.)
  { tab: 'design', group: 'Whole page', title: 'Match a site\'s look', open: true, kind: 'site-style',
    help: 'Paste a site\'s address to use its colors, fonts, logo and browser tab icon on this page. The layout stays the same. Check the preview, then Save.' },
  { tab: 'design', group: 'Whole page', title: 'Colors', kind: 'colors', swatches: (p) => [p.theme.background, p.theme.surface, p.theme.text, p.theme.accent, ...p.awards.map((a) => a.color)], fields: [
    ['row2', [['theme.background', 'Background', 'color'], ['theme.surface', 'Cards', 'color']]],
    ['row2', [['theme.text', 'Text', 'color'], ['theme.muted', 'Secondary text', 'color']]],
    ['row2', [['theme.accent', 'Page accent', 'color', { help: 'Small line above the headline and the share button.' }], ['theme.accentInk', 'Share button text', 'color']]],
  ] },
  { tab: 'design', group: 'Whole page', title: 'Fonts', status: ({ design: d }) => [d.headingFont === d.bodyFont ? d.headingFont : `${d.headingFont} + ${d.bodyFont}`, 'off'], fields: [
    ['design.headingFont', 'Heading font', 'font', { role: 'heading' }],
    ['design.headingCase', 'Heading letters', 'choice', { options: [['upper', 'ALL CAPS'], ['normal', 'As typed']] }],
    ['design.headingSize', 'Heading size', 'choice', { options: [['s', 'Small'], ['m', 'Medium'], ['l', 'Large']] }],
    ['design.bodyFont', 'Body font', 'font', { role: 'body' }],
  ] },
  { tab: 'design', group: 'Whole page', title: 'Page layout', status: ({ design: d }) => [`${optionName(ALIGN, d.align)}, ${optionName(PAGE_WIDTHS, d.width).toLowerCase()} width`, 'off'], fields: [
    ['design.align', 'Text alignment', 'choice', { options: ALIGN.slice(0, 2) }],
    ['design.width', 'Page width', 'choice', { options: PAGE_WIDTHS }],
    ['design.spacing', 'Spacing between sections', 'choice', { options: [['compact', 'Compact'], ['normal', 'Normal'], ['roomy', 'Roomy']] }],
    ['design.multi', 'Showing the awards', 'choice', { when: (p) => p.awards.length > 1, options: [['tabs', 'One at a time'], ['stacked', 'All on the page']],
      help: 'One at a time: visitors pick an award with its button. All on the page: awards are shown one below the other, and the buttons jump to each.' }],
  ] },
  { tab: 'design', group: 'Sections, top to bottom', title: 'Header', status: (p) => p.header?.show ? 'On' : ['Off', 'off'], help: 'Most apps show their own header, so this is off by default.', fields: [
    ['header.show', 'Show a header bar', 'toggle'],
    ['header.logo', 'Site logo', 'image'],
    ['header.logoLink', 'Logo links to (optional)', 'url'],
  ] },
  { tab: 'design', group: 'Sections, top to bottom', title: 'Award logo', status: (p) => [optionName(LOGO_PLACES, p.design.heroLayout), 'off'], fields: [
    ['design.heroLayout', 'Position, next to the headline', 'choice', { options: LOGO_PLACES }],
  ] },
  { tab: 'design', group: 'Sections, top to bottom', title: 'Timer & nominations', open: true, status: (p) => [`Timer ${optionName(TIMER_PLACES, p.design.countdownPosition).toLowerCase()}`, 'off'], fields: [
    ['sub', 'Timer'],
    ['design.countdownPosition', 'Position, next to the nominations', 'choice', { options: TIMER_PLACES }],
    ['design.countdownAlign', 'Alignment inside the box', 'choice', { options: ALIGN }],
    ['design.countdownWidth', 'Box width', 'choice', { options: BOX_WIDTHS, spoken: 'Timer box width' }],
    ['sub', 'Nominations'],
    ['design.nominationsWidth', 'Box width', 'choice', { options: BOX_WIDTHS, spoken: 'Nominations box width',
      help: 'Timer to the left or right: the wider box gets more of the row (click Hide above for a bigger preview). On phones the boxes stack at full width.' }],
  ] },
  { tab: 'design', group: 'Sections, top to bottom', title: 'Step by step guide', status: (p) => [optionName(OWN_ALIGN, p.design.stepsAlign), 'off'], fields: [
    ['design.stepsAlign', 'Alignment', 'choice', { options: OWN_ALIGN, spoken: 'Step by step guide alignment', help: 'Default follows the page\'s text alignment.' }],
  ] },
  { tab: 'design', group: 'Sections, top to bottom', title: 'Footer', status: (p) => [optionName(OWN_ALIGN, p.design.footerAlign), 'off'], fields: [
    ['design.footerAlign', 'Alignment', 'choice', { options: OWN_ALIGN, spoken: 'Footer alignment', help: 'For the share strip, and badges placed at the bottom. Default follows the page\'s text alignment.' }],
  ] },
  // Simple mode has the two alignments together, in one section on the Fields tab.
  { tab: 'simple', title: 'Steps & footer alignment', open: true, help: 'Default follows the page\'s text alignment. The steps setting is the same for every award on this page.', fields: [
    ['design.stepsAlign', 'Step by step guide', 'choice', { options: OWN_ALIGN }],
    ['design.footerAlign', 'Footer (share strip and bottom badges)', 'choice', { options: OWN_ALIGN }],
  ] },
];

// Loads a Google Font into the builder so the font picker can show a sample.
// Returns a promise that settles once the font's stylesheet has loaded.
const loadedFonts = new Map();
function ensureFont(name) {
  const info = state.fonts?.info?.[name];
  if (!info) return Promise.resolve();
  if (!loadedFonts.has(name)) {
    const fam = name.replace(/ /g, '+') + (info.weights.length > 1 ? ':wght@' + info.weights.join(';') : '');
    loadedFonts.set(name, new Promise((resolve) => {
      const link = h('link', { rel: 'stylesheet', href: `https://fonts.googleapis.com/css2?family=${fam}&display=swap` });
      link.addEventListener('load', resolve);
      link.addEventListener('error', resolve);
      document.head.append(link);
    }));
  }
  return loadedFonts.get(name);
}
const fontCss = (name) => `"${name}", ${state.fonts?.info?.[name]?.fallback || 'sans-serif'}`;

// Share strip: fill the heading, line and post text from the shared link's share title and description.
async function getShareText(btn, url) {
  url = String(url || '').trim();
  if (!url) { toast('Paste the site\'s address first.', true); return; }
  const label = btn.textContent;
  btn.disabled = true; btn.textContent = 'Reading…';
  try {
    const { preview: pv } = await api('POST', '/link-preview', { url });
    const s = state.page.share;
    const cut = (t, n) => (t.length > n ? t.slice(0, n - 1).trimEnd() + '…' : t);
    if (pv.title) { s.title = cut(pv.title, 120); s.text = cut(pv.title, 260); }
    if (pv.description) s.blurb = cut(pv.description, 300);
    // The vote page's share card copies the site's own card: title, text and picture.
    s.cardTitle = cut(pv.cardTitle || pv.title || '', 200);
    s.cardText = cut(pv.cardText || pv.description || '', 500);
    if (pv.imageUrl) s.image = pv.imageUrl;
    onChange('share.title', s.title, { rerender: true });
    toast(`Filled from ${pv.siteName || new URL(pv.url).hostname}. Check the text, then Save.`);
  } catch (e) { toast(e.message, true); }
  finally { btn.disabled = false; btn.textContent = label; }
}

// "Match a site's look" (Design tab; in Simple mode it's on the Fields tab). The server reads the site;
// this fills the design settings to check before saving. `before` is the look to go back to with Undo.
const siteMatch = { url: '', colors: true, fonts: true, logo: true, icon: true, note: null, before: null };
const LOOK_FONTS = ['headingFont', 'bodyFont', 'headingCase'];
const awardColorsOf = (p) => p.awards.map((a) => ({ id: a.id, color: a.color, ink: a.ink }));
// Called right before a match changes `part` ('colors', 'fonts', 'logo' or 'icon'): remembers how it was, for Undo, and
// notes the change, which tells the server what a Simple mode save may change.
function beforeLook(part) {
  const p = state.page, b = (siteMatch.before ||= {});
  if (part === 'colors') b.colors ||= { theme: { ...p.theme }, awards: awardColorsOf(p) };
  if (part === 'fonts') b.fonts ||= Object.fromEntries(LOOK_FONTS.map((k) => [k, p.design[k]]));
  if (part === 'logo') b.logo ||= { ...p.header };
  if (part === 'icon') b.icon ||= { favicon: p.meta.favicon || null };
  state.look.add(part);
}
function undoSiteLook() {
  const p = state.page, old = siteMatch.before;
  if (!old) return;
  for (const part of Object.keys(old)) state.look.add(part); // so undoing a match that was already saved can be saved too
  if (old.logo) Object.assign(p.header, old.logo);
  if (old.icon) Object.assign(p.meta, old.icon);
  if (old.fonts) Object.assign(p.design, old.fonts);
  if (old.colors) {
    Object.assign(p.theme, old.colors.theme);
    p.awards.forEach((a) => { const was = old.colors.awards.find((x) => x.id && x.id === a.id); if (was) { a.color = was.color; a.ink = was.ink; } });
  }
  siteMatch.note = null; siteMatch.before = null;
  onChange('theme.background', p.theme.background, { rerender: true });
  toast('Back to the look from before matching. Save to keep it.');
}
function siteStyleControls() {
  const input = h('input', { id: 'site-style-url', type: 'url', placeholder: 'https://', value: siteMatch.url, oninput: (e) => { siteMatch.url = e.target.value; } });
  const btn = h('button', { class: 'btn btn-sm', type: 'button', onclick: () => matchSiteLook(btn) }, 'Match look');
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); matchSiteLook(btn); } });
  const opt = (key, label) => h('label', { class: 'check', for: `site-style-${key}` },
    h('input', { id: `site-style-${key}`, type: 'checkbox', checked: siteMatch[key], onchange: (e) => { siteMatch[key] = e.target.checked; } }), label);
  const n = siteMatch.note;
  return [
    h('label', { class: 'field', for: 'site-style-url' }, h('span', {}, 'Site address'), h('div', { class: 'input-action' }, input, btn)),
    h('div', { class: 'site-style-opts' }, opt('colors', 'Colors (page and awards)'), opt('fonts', 'Fonts'), opt('logo', 'Logo in the header'), opt('icon', 'Browser tab icon')),
    n ? h('div', { class: 'site-style-note', role: 'status' },
      h('strong', {}, `Matched ${n.site}`),
      n.swatches.length ? h('div', { class: 'site-style-swatches' }, n.swatches.map(([c, t]) => h('span', { title: `${t} ${c}` }, h('i', { style: `background:${c}` }), t))) : null,
      h('ul', {}, n.lines.map((l) => h('li', {}, l))),
      siteMatch.before ? h('button', { class: 'btn btn-sm site-style-undo', type: 'button', onclick: undoSiteLook }, 'Undo match') : null) : null,
  ];
}
async function matchSiteLook(btn) {
  const url = siteMatch.url.trim();
  if (!url) { toast('Paste the site\'s address first.', true); return; }
  if (!siteMatch.colors && !siteMatch.fonts && !siteMatch.logo && !siteMatch.icon) { toast('Tick at least one thing to match.', true); return; }
  btn.disabled = true; btn.textContent = 'Reading the site…';
  try {
    const slug = state.loadedSlug;
    const { style: st } = await api('POST', '/site-style', { url, icon: siteMatch.icon });
    if (!state.page || state.loadedSlug !== slug) return; // another page was opened while the site was being read
    const p = state.page, lines = [], swatches = [];
    const t = st.theme;
    if (siteMatch.colors) {
      beforeLook('colors');
      for (const k of ['background', 'surface', 'text', 'muted']) p.theme[k] = t[k];
      if (t.accent) { p.theme.accent = t.accent; p.theme.accentInk = t.accentInk; }
      swatches.push([t.background, 'Background'], [t.surface, 'Cards'], [t.text, 'Text']);
      if (t.accent) swatches.push([t.accent, 'Accent']);
      // The accent replaces the template's colors everywhere: the page accent and every award's color.
      if (t.accent) {
        p.awards.forEach((a) => { a.color = t.accent; a.ink = t.accentInk; });
        lines.push(`Page and award colors updated; every award now uses the site's accent.`);
      } else lines.push('Page colors updated. No clear accent color was found, so the accent and award colors stayed as they were.');
    }
    if (siteMatch.fonts) {
      beforeLook('fonts');
      const f = st.fonts, say = (role, m) => {
        if (!m) return `${role}: the site doesn't name a font, so it stayed as it was.`;
        if (!m.use) return `${role}: the site uses ${m.found}, which isn't in the font list, so it stayed as it was.`;
        return m.exact ? `${role}: ${m.use}.` : `${role}: ${m.use} (the site uses ${m.found}, which isn't in the font list).`;
      };
      if (f.heading?.use) p.design.headingFont = f.heading.use;
      if (f.body?.use) p.design.bodyFont = f.body.use;
      if (f.headingCase) p.design.headingCase = f.headingCase;
      lines.push(say('Heading font', f.heading), say('Body font', f.body));
      if (f.headingCase === 'upper') lines.push('Headings in ALL CAPS, like the site.');
    }
    if (siteMatch.logo) {
      if (st.logo) {
        beforeLook('logo');
        p.header.logo = st.logo; p.header.show = true;
        if (!p.header.logoLink) p.header.logoLink = st.url;
        openSections.add('design:Header');
        lines.push('Logo added to the header (saved in Assets › Logos).');
        state.assets = null; // the library has a new image
      } else lines.push('No logo was found on the site, so the header stayed as it was.');
    }
    if (siteMatch.icon) {
      if (st.icon) {
        beforeLook('icon');
        p.meta.favicon = st.icon;
        lines.push('Browser tab icon added (see Link & status on the Fields tab).');
        state.assets = null;
      } else lines.push('No tab icon could be read from the site, so it stayed as it was.');
    }
    siteMatch.note = { site: st.siteName, lines, swatches };
    onChange('theme.background', p.theme.background, { rerender: true });
    toast(`Matched ${st.siteName}. Check the preview, then Save.`);
  } catch (e) { toast(e.message, true); }
  finally { btn.disabled = false; btn.textContent = 'Match look'; }
}

// ---------- field builders ----------
function onChange(path, value, { rerender = false } = {}) {
  setPath(state.page, path, value);
  markDirty();
  if (path === 'slug') updateLinkBox();
  if (rerender) renderEditor();
  else refreshLabels();
  if (path.startsWith('badges')) scheduleBadge(); // redraws the badge, then refreshes the preview
  else schedulePreview();
}

function fieldWrap(label, control, help) {
  return h('label', { class: 'field' }, h('span', {}, label), control, help ? h('small', {}, help) : null);
}

function buildField(obj, path, label, type, extra = {}, fullPath = path) {
  const val = getPath(obj, path);
  const set = (v, o) => { setPath(obj, path, v); onChange(fullPath, getPath(state.page, fullPath), o); };
  const id = 'f-' + fullPath.replace(/[^a-z0-9]+/gi, '-');

  switch (type) {
    case 'text':
    case 'url': {
      // extra.defaultValue: shown when empty; typing it back (or clearing the box) saves "empty" again.
      const dflt = extra.defaultValue ? extra.defaultValue() : '';
      const input = h('input', { id, type: type === 'url' ? 'url' : 'text', value: val || dflt, placeholder: extra.placeholder || (type === 'url' ? 'https://' : ''),
        oninput: (e) => { const v = e.target.value.trim(); set(dflt && (v === '' || v === (extra.defaultValue ? extra.defaultValue() : '')) ? '' : e.target.value); },
        onblur: dflt ? (e) => { if (!e.target.value.trim()) e.target.value = extra.defaultValue(); } : null });
      if (!extra.action) return fieldWrap(label, input, extra.help);
      const btn = h('button', { class: 'btn btn-sm', type: 'button', onclick: (e) => { e.preventDefault(); extra.action.run(btn, input.value); } }, extra.action.label);
      return fieldWrap(label, h('div', { class: 'input-action' }, input, btn), extra.help);
    }
    case 'slug':
      return fieldWrap(label, h('input', { id, type: 'text', value: val || '', spellcheck: false, autocomplete: 'off',
        oninput: (e) => {
          const clean = e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '-');
          if (clean !== e.target.value) e.target.value = clean;
          set(clean);
        } }), extra.help);
    case 'textarea':
      return fieldWrap(label, h('textarea', { id, rows: 3, placeholder: extra.placeholder || null, oninput: (e) => set(e.target.value) }, val || ''), extra.help);
    case 'datetime':
      return fieldWrap(label, h('input', { id, type: 'datetime-local', value: val || '', oninput: (e) => set(e.target.value) }), extra.help);
    case 'select': {
      const opts = typeof extra.options === 'function' ? extra.options() : extra.options;
      const sel = h('select', { id, onchange: (e) => set(e.target.value, { rerender: !!extra.rerender }) },
        opts.map(([v, text]) => h('option', { value: v, selected: v === (val || '') }, text)));
      return fieldWrap(label, sel, extra.help);
    }
    case 'timezone': {
      const sel = h('select', { id, onchange: (e) => set(e.target.value) },
        TIME_ZONES.map((z) => h('option', { value: z, selected: z === val }, z.replace(/_/g, ' '))));
      return fieldWrap(label, sel, extra.help);
    }
    case 'choice': {
      const group = h('div', { class: 'seg seg-field', role: 'group', 'aria-label': extra.spoken || label });
      for (const [v, text] of extra.options) {
        group.append(h('button', { type: 'button', id: `${id}-${v}`, 'aria-pressed': String(val === v), onclick: () => {
          group.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b === document.getElementById(`${id}-${v}`))));
          set(v, { rerender: !!extra.rerender });
        } }, text));
      }
      return h('div', { class: 'field' }, h('span', { class: 'field-label' }, label), group, extra.help ? h('small', {}, extra.help) : null);
    }
    case 'font': {
      const list = state.fonts?.[extra.role] || [val];
      const info = state.fonts?.info || {};
      const sample = h('div', { class: 'font-sample' + (extra.role === 'heading' ? ' is-heading' : '') },
        extra.sample ? extra.sample(obj) : extra.role === 'heading' ? 'Cast your vote' : "We're nominated! Fan voting is open now.");
      const show = (name) => {
        ensureFont(name);
        sample.style.fontFamily = fontCss(name);
        sample.style.fontWeight = extra.role === 'heading' ? info[name]?.heading || 400 : 400;
      };
      show(val);
      const sel = h('select', { id, onchange: (e) => { show(e.target.value); set(e.target.value); } },
        list.map((f) => h('option', { value: f, selected: f === val }, f)));
      return h('div', { class: 'field' }, h('label', { class: 'field-label', for: id }, label), sel, sample);
    }
    case 'toggle':
      return h('label', { class: 'toggle' },
        h('input', { id, type: 'checkbox', checked: !!val, onchange: (e) => set(e.target.checked, { rerender: !!extra.rerender }) }),
        h('span', {}, label, extra.help ? h('small', {}, extra.help) : null));
    case 'color': {
      const text = h('input', { id: id + '-hex', type: 'text', 'aria-label': `${label}, color code`, value: val || '', maxlength: 7, spellcheck: false });
      const pick = h('input', { id, type: 'color', value: /^#[0-9a-f]{6}$/i.test(val) ? val : '#000000', 'aria-label': label });
      pick.addEventListener('input', () => { text.value = pick.value.toUpperCase(); set(text.value); });
      text.addEventListener('input', () => {
        let v = text.value.trim();
        if (v && v[0] !== '#') v = '#' + v;
        if (/^#[0-9a-f]{6}$/i.test(v)) { pick.value = v; set(v.toUpperCase()); }
      });
      return h('div', { class: 'field' }, h('span', { class: 'field-label' }, label), h('div', { class: 'color' }, pick, text));
    }
    case 'image': {
      // uploads go into the asset library; "Library" picks an image already there
      return h('div', { class: 'field' },
        h('span', { class: 'field-label', id }, label),
        h('div', { class: 'img-field' },
          h('div', { class: 'thumb' }, val ? h('img', { src: val, alt: '' }) : 'None'),
          imageControls(val, (v) => set(v, { rerender: true }), folderFor(fullPath), label)),
        extra.help ? h('small', {}, extra.help) : null);
    }
    case 'images': { // several images in order, e.g. a step's screenshots
      const list = val || [], folder = folderFor(fullPath);
      const noms = state.page.awards[state.awardIdx]?.nominations || [];
      const now = () => getPath(obj, path) || []; // read again after an upload: the list may have changed meanwhile
      const save = (next) => set(next.slice(0, extra.max), { rerender: true });
      const move = (i, d) => { const next = [...now()]; const [x] = next.splice(i, 1); next.splice(i + d, 0, x); save(next); };
      const btn = (key, text, title, onclick, disabled = false) => h('button', { id: `${id}-${key}`, class: 'btn btn-sm icon-btn btn-quiet', type: 'button', title, 'aria-label': title, disabled, onclick }, text);
      const left = extra.max - list.length;
      return h('div', { class: 'field' },
        h('span', { class: 'field-label', id }, label),
        list.map(({ src, nom }, i) => h('div', { class: 'shot-item' },
          noms.length > 1 || noms.some((n) => n.id === nom)
            ? h('select', { id: `${id}-nom-${i}`, class: 'shot-nom', 'aria-label': `Which nomination is screenshot ${i + 1} for?`,
                onchange: (e) => save(now().map((x, k) => (k === i ? { ...x, nom: e.target.value } : x))) },
              h('option', { value: '' }, 'Not for one nomination'),
              noms.map((n, k) => h('option', { value: n.id, selected: n.id === nom, 'data-nom-name': n.id }, nomName(n, k))))
            : null,
          h('div', { class: 'img-field' },
          h('div', { class: 'thumb' }, h('img', { src, alt: `Screenshot ${i + 1}` })),
          h('button', { class: 'btn btn-sm', type: 'button', 'aria-label': `Replace screenshot ${i + 1}`, onclick: async () => {
            const files = await chooseFiles();
            if (!files.length) return;
            const [a] = await uploadAssets(files, folder);
            if (a) save(now().map((x, k) => (k === i ? { ...x, src: a.url } : x)));
          } }, 'Replace'),
          list.length > 1 ? btn(`up-${i}`, '↑', `Move screenshot ${i + 1} up`, () => move(i, -1), i === 0) : null,
          list.length > 1 ? btn(`down-${i}`, '↓', `Move screenshot ${i + 1} down`, () => move(i, 1), i === list.length - 1) : null,
          btn(`remove-${i}`, '✕', `Remove screenshot ${i + 1}`, () => save(now().filter((_, k) => k !== i)))))),
        noms.length > 1 && list.length ? h('small', {}, 'Choose the nomination each screenshot is for, and the page puts them in one row under its category and nominee.') : null,
        left > 0 ? h('div', { class: 'img-field' },
          list.length ? null : h('div', { class: 'thumb' }, 'None'),
          h('button', { class: 'btn btn-sm', type: 'button', title: 'You can choose several files at once', onclick: async () => {
            const files = await chooseFiles({ multiple: true });
            if (!files.length) return;
            const room = extra.max - now().length;
            const added = await uploadAssets(files.slice(0, room), folder);
            if (added.length) save([...now(), ...added.map((a) => ({ src: a.url, nom: '' }))]);
            if (files.length > room) toast(`A step holds up to ${extra.max} screenshots, so only the first ${room} were added.`, true);
          } }, list.length ? '+ Add screenshots' : 'Upload'),
          h('button', { class: 'btn btn-sm btn-quiet', type: 'button', title: 'Pick an image already in the library', onclick: async () => {
            const url = await pickAsset({ folder, title: 'Choose a screenshot' });
            if (url) save([...now(), { src: url, nom: '' }]);
          } }, 'Library')) : h('small', {}, `That's the most one step can hold (${extra.max}).`));
    }
  }
  return null;
}

function buildFields(fields, obj = state.page, prefix = '') {
  return fields.map((f) => {
    const extra = f[0] === 'row2' ? f[2] : f[3];
    if (extra?.when && !extra.when(obj)) return null; // field only applies to some settings
    if (f[0] === 'sub') return h('div', { class: 'sub-head' }, f[1]); // small heading inside a long section
    if (f[0] === 'row2') return h('div', { class: 'row2' + (extra?.cls ? ' ' + extra.cls : '') }, buildFields(f[1], obj, prefix));
    const [path, label, type] = f;
    return buildField(obj, path, label, type, extra, prefix + path);
  });
}

// Live labels: section summaries ("3", "Off") and list item titles follow the form without a full re-render.
function refreshLabels() {
  document.querySelectorAll('[data-nom-name]').forEach((el) => {
    const noms = state.page.awards[state.awardIdx]?.nominations || [], i = noms.findIndex((n) => n.id === el.dataset.nomName);
    if (i >= 0) el.textContent = nomName(noms[i], i);
  });
  document.querySelectorAll('[data-sec-status]').forEach((el) => {
    const sec = SECTIONS.find((s) => s.title === el.dataset.secStatus);
    if (!sec?.status) return;
    const obj = sec.award ? state.page.awards[state.awardIdx] : state.page;
    const [text, tone] = [].concat(sec.status(obj));
    el.textContent = text;
    el.classList.toggle('is-off', tone === 'off');
  });
  document.querySelectorAll('[data-sec-swatches]').forEach((el) => {
    el.replaceChildren(...SECTIONS.find((s) => s.title === el.dataset.secSwatches).swatches(state.page).map(swatch));
  });
  const b = state.tab === 'badges' ? state.page.badges?.[state.badgeIdx] : null;
  if (b) document.querySelectorAll('[data-badge-status]').forEach((el) => {
    const sec = BADGE_SECTIONS.find((s) => s.title === el.dataset.badgeStatus);
    const [text, tone] = [].concat(sec.status(b));
    el.textContent = text;
    el.classList.toggle('is-off', tone === 'off');
  });
  document.querySelectorAll('[data-item-title]').forEach((el) => {
    const [list, i, title] = [el.dataset.itemTitle, +el.dataset.itemIdx, SECTIONS.find((s) => s.title === el.dataset.itemSec)?.itemTitle];
    const item = getPath(state.page, list)?.[i];
    el.textContent = item && title ? title(item) || '' : '';
  });
}

// A nomination's name in a menu.
const nomName = (n, i) => [n.category, n.nominee].filter(Boolean).join(': ') || `Nomination ${i + 1}`;

const hasContent = (item) => Object.entries(item || {}).some(([k, v]) => k !== 'id' && v !== '' && v != null && v !== false && !(Array.isArray(v) && !v.length));

let listDrag = null; // the list item being dragged: { list, from }
function buildList(sec) {
  const arr = getPath(state.page, sec.list) || [];
  const move = (i, d) => { const [x] = arr.splice(i, 1); arr.splice(i + d, 0, x); onChange(sec.list, arr, { rerender: true }); };
  const removeItem = (i) => {
    const name = sec.itemTitle?.(arr[i]);
    if (hasContent(arr[i]) && !confirm(`Remove ${sec.itemLabel.toLowerCase()} ${i + 1}${name ? ` (${name})` : ''}?`)) return;
    arr.splice(i, 1);
    onChange(sec.list, arr, { rerender: true });
  };
  const add = () => {
    arr.push(sec.blank());
    setPath(state.page, sec.list, arr);
    onChange(sec.list, arr, { rerender: true });
    // bring the new one into view and start typing in it
    const items = document.querySelectorAll(`[data-list="${sec.list}"] > .item`);
    const last = items[items.length - 1];
    last?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    last?.querySelector('input[type=text], textarea')?.focus({ preventScroll: true });
  };
  // Drag an item by its header to a new place (the arrows still work, e.g. on touch screens).
  const clearDrop = () => document.querySelectorAll('.item.drop-before, .item.drop-after').forEach((x) => x.classList.remove('drop-before', 'drop-after'));
  const dropAfter = (el, e) => { const r = el.getBoundingClientRect(); return e.clientY > r.top + r.height / 2; };
  const dragItem = (el, i) => ({
    ondragstart: (e) => {
      listDrag = { list: sec.list, from: i };
      e.dataTransfer.effectAllowed = 'move';
      try { e.dataTransfer.setData('application/x-apb-item', String(i)); } catch {}
      requestAnimationFrame(() => el.classList.add('is-dragging'));
    },
    ondragend: () => { el.draggable = false; el.classList.remove('is-dragging'); clearDrop(); listDrag = null; },
    ondragover: (e) => {
      if (listDrag?.list !== sec.list) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      const after = dropAfter(el, e);
      if (!el.classList.contains(after ? 'drop-after' : 'drop-before')) { clearDrop(); el.classList.add(after ? 'drop-after' : 'drop-before'); }
    },
    ondragleave: (e) => { if (!el.contains(e.relatedTarget)) el.classList.remove('drop-before', 'drop-after'); },
    ondrop: (e) => {
      if (listDrag?.list !== sec.list) return;
      e.preventDefault();
      const from = listDrag.from;
      let to = i + (dropAfter(el, e) ? 1 : 0);
      if (to > from) to--;
      clearDrop();
      if (to === from) return;
      const [x] = arr.splice(from, 1);
      arr.splice(to, 0, x);
      onChange(sec.list, arr, { rerender: true });
    },
  });
  return h('div', { class: 'items', 'data-list': sec.list },
    arr.map((item, i) => { const el = h('div', { class: 'item' },
      h('div', { class: 'item-head', title: 'Drag to reorder',
        // only the header starts a drag, so selecting text in the fields still works
        onmousedown: (e) => { if (!e.target.closest('button')) el.draggable = true; },
        onmouseup: () => { el.draggable = false; } },
        h('span', { class: 'drag-grip', 'aria-hidden': 'true' }, '\u283F'),
        h('strong', {}, h('span', { class: 'item-num' }, `${sec.itemLabel} ${i + 1}`),
          sec.itemTitle ? h('span', { class: 'item-title', 'data-item-title': sec.list, 'data-item-idx': String(i), 'data-item-sec': sec.title }, sec.itemTitle(item) || '') : null),
        h('button', { class: 'btn btn-sm icon-btn btn-quiet', type: 'button', title: 'Move up', 'aria-label': `Move ${sec.itemLabel} ${i + 1} up`, disabled: i === 0, onclick: () => move(i, -1) }, '↑'),
        h('button', { class: 'btn btn-sm icon-btn btn-quiet', type: 'button', title: 'Move down', 'aria-label': `Move ${sec.itemLabel} ${i + 1} down`, disabled: i === arr.length - 1, onclick: () => move(i, 1) }, '↓'),
        h('button', { class: 'btn btn-sm icon-btn btn-quiet', type: 'button', title: 'Remove', 'aria-label': `Remove ${sec.itemLabel} ${i + 1}`, onclick: () => removeItem(i) }, '✕')),
      buildFields(sec.itemFields, item, `${sec.list}.${i}.`));
    for (const [k, fn] of Object.entries(dragItem(el, i))) el.addEventListener(k.slice(2), fn);
    return el; }),
    arr.length < sec.max
      ? h('button', { class: 'btn btn-sm add-item', type: 'button', onclick: add }, sec.addLabel)
      : null);
}

// ---------- editor ----------
// Which sections are open, remembered in this browser ("!" + title = closed on purpose).
const openSections = (() => {
  const set = new Set(SECTIONS.filter((s) => s.open).map((s) => s.title));
  try {
    for (const k of JSON.parse(localStorage.getItem('apb-sections') || '[]')) {
      if (typeof k !== 'string') continue;
      if (k.startsWith('-')) { set.delete(k.slice(1)); set.add('!' + k.slice(1)); } else { set.add(k); set.delete('!' + k); }
    }
  } catch {}
  return set;
})();
function rememberSection(key, open) {
  try {
    const saved = JSON.parse(localStorage.getItem('apb-sections') || '[]').filter((k) => k !== key && k !== '-' + key);
    saved.push(open ? key : '-' + key);
    localStorage.setItem('apb-sections', JSON.stringify(saved.slice(-80)));
  } catch {}
}

function renderEditor() {
  const ed = $('#editor');
  const scroll = ed.scrollTop;
  const focusId = document.activeElement?.id;
  ed.replaceChildren();
  if (!state.page) {
    ed.append(h('div', { class: 'empty' }, h('h2', {}, 'No page selected'),
      h('p', {}, 'Pick a page on the left, or make a new one. Each page gets one public link you can paste into your apps.')));
    updatePreviewMode();
    return;
  }
  const p = state.page;
  ed.append(
    h('div', { class: 'ed-head' },
      h('div', { class: 'ed-title' },
        h('h2', { id: 'ed-name' }, pageTitleOf(p)),
        h('span', { class: 'pill' + (p.published ? ' live' : ''), id: 'ed-pill' }, p.published ? 'Live' : 'Draft'),
        h('button', { class: 'btn btn-sm btn-quiet hide-editor', type: 'button', onclick: () => setEditorHidden(true),
          title: 'Hide the settings for a bigger preview', 'aria-label': 'Hide settings' }, '\u2039 Hide')),
      h('div', { class: 'linkbox' },
        h('input', { id: 'public-link', readOnly: true, value: '', 'aria-label': 'Public link', onfocus: (e) => e.target.select() }),
        h('button', { class: 'btn btn-sm', type: 'button', onclick: () => copyText($('#public-link').value) }, 'Copy'),
        h('a', { class: 'btn btn-sm', id: 'open-link', target: '_blank', rel: 'noopener' }, 'Open')),
      h('p', { class: 'link-note', id: 'link-note' }),
      h('div', { class: 'ed-actions' },
        h('button', { class: 'btn btn-primary', id: 'save', type: 'button', onclick: save }, 'Save'),
        h('button', { class: 'btn btn-sm btn-quiet', id: 'discard', type: 'button', onclick: discardChanges, hidden: !state.dirty,
          title: 'Go back to the last saved version of this page' }, 'Discard changes'),
        h('span', { class: 'dirty-note', id: 'dirty-note' }),
        h('span', { class: 'spacer' }),
        h('button', { class: 'btn btn-sm btn-quiet', type: 'button', onclick: duplicate }, 'Duplicate'),
        isAdmin() ? h('button', { class: 'btn btn-sm btn-quiet', type: 'button', title: 'Copy this page to another user',
          onclick: () => copyToUser({ ...(state.pages.find((x) => x.slug === state.loadedSlug) || {}), slug: state.loadedSlug, name: pageTitleOf(state.page) }) }, 'Copy to user') : null,
        isAdmin() ? h('button', { class: 'btn btn-sm btn-quiet btn-quiet-danger', type: 'button', onclick: remove, title: 'Delete this page' }, 'Delete') : null),
      state.view === 'badges' ? h('label', { class: 'badge-page-pick' }, h('span', {}, 'Badges for'),
        h('select', { onchange: (e) => { const slug = e.target.value; e.target.value = state.loadedSlug; openPage(slug, { view: 'badges' }); } },
          state.pages.map((x) => h('option', { value: x.slug, selected: x.slug === state.loadedSlug }, x.name || x.slug))))
      : isSimple() ? null : h('div', { class: 'tabs', role: 'tablist', 'aria-label': 'Settings' },
        TABS.map(([key, text]) => h('button', {
          type: 'button', role: 'tab', id: `tab-${key}`, 'aria-selected': String(state.tab === key), 'aria-controls': 'sections',
          tabindex: state.tab === key ? '0' : '-1',
          onclick: () => setTab(key),
          onkeydown: (e) => {
            if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
            const i = TABS.findIndex(([k]) => k === state.tab);
            const next = TABS[(i + (e.key === 'ArrowRight' ? 1 : TABS.length - 1)) % TABS.length][0];
            setTab(next);
            document.getElementById(`tab-${next}`)?.focus();
          },
        }, text)))),
    h('div', { class: 'sections', id: 'sections', role: 'tabpanel', 'aria-labelledby': `tab-${state.tab}` },
      renderSections()));
  ed.scrollTop = scroll;
  updatePreviewMode();
  if (focusId) document.getElementById(focusId)?.focus();
  updateLinkBox();
  updateDirtyUi();
}

// The sections of the current tab. On the Fields tab, the award sections are grouped
// under the "Awards on this page" bar and edit the award picked there.
function renderSections() {
  if (state.tab === 'badges') return renderBadgesTab();
  const p = state.page;
  state.awardIdx = Math.min(Math.max(0, state.awardIdx), p.awards.length - 1);
  const secs = SECTIONS.filter((sec) => sec.tab === state.tab);
  // Simple mode has no Design tab, so "Match a site's look" sits on the Fields tab, right after Link & status,
  // "Timer & nominations" between Top of page and the awards, and "Steps & footer alignment" right before the share strip.
  if (isSimple()) {
    secs.splice(1, 0, SECTIONS.find((sec) => sec.kind === 'site-style'));
    secs.splice(secs.findIndex((sec) => sec.award), 0, SECTIONS.find((sec) => sec.title === 'Timer & nominations'));
    secs.splice(secs.findIndex((sec) => sec.title === 'Share strip'), 0, SECTIONS.find((sec) => sec.title === 'Steps & footer alignment'));
  }
  const out = [];
  let group = null, heading = null;
  for (const sec of secs) {
    if (!isSimple() && sec.group && sec.group !== heading) out.push(h('h3', { class: 'sec-group' }, heading = sec.group));
    if (sec.award && !group) {
      group = h('div', { class: 'award-group', style: `--award:${p.awards[state.awardIdx].color}` }, renderAwardBar());
      out.push(group);
    }
    (sec.award ? group : { append: (x) => out.push(x) }).append(renderSection(sec));
  }
  return out;
}

const swatch = (color) => h('span', { class: 'swatch', style: `background:${color}` });

function renderSection(sec) {
  const p = state.page;
  const i = state.awardIdx;
  const obj = sec.award ? p.awards[i] : p;
  const prefix = sec.award ? `awards.${i}.` : '';
  let body;
  if (sec.kind === 'history') {
    body = historyControls();
  } else if (sec.kind === 'site-style') {
    body = siteStyleControls();
  } else if (sec.kind === 'colors') {
    body = [
      h('div', { class: 'sub-head' }, 'Page'),
      buildFields(sec.fields, p, ''),
      h('div', { class: 'sub-head' }, p.awards.length > 1 ? 'Awards' : 'Award'),
      h('p', { class: 'sec-help' }, 'Used for the award\'s button, labels, countdown and vote buttons.'),
      p.awards.map((a, j) => h('div', { class: 'award-colors' },
        h('div', { class: 'award-colors-name' }, swatch(a.color), a.fullName || `Award ${j + 1}`),
        h('div', { class: 'row2' }, buildFields([['color', 'Award color', 'color'], ['ink', 'Text on its buttons', 'color']], a, `awards.${j}.`)))),
    ];
  } else {
    const off = sec.toggle && !getPath(obj, sec.toggle[0]); // a section switched off hides its own settings
    body = [
      sec.toggle ? buildFields([sec.toggle], obj, prefix) : null,
      off ? null : [
        sec.list ? buildList({ ...sec, list: prefix + sec.list }) : buildFields(sec.fields, obj, prefix),
      ],
    ];
  }
  const [statusText, tone] = sec.status ? [].concat(sec.status(obj)) : [];
  const key = sec.tab === 'design' && !isSimple() ? 'design:' + sec.title : sec.title; // open or closed is remembered per mode
  const d = h('details', { class: 'sec', open: openSections.has(key) },
    h('summary', {}, h('span', { class: 'sec-title' }, sec.title),
      sec.status ? h('span', { class: 'sec-status' + (tone === 'off' ? ' is-off' : ''), 'data-sec-status': sec.title }, statusText) : null,
      sec.swatches ? h('span', { class: 'sec-swatches', 'aria-hidden': 'true', 'data-sec-swatches': sec.title }, sec.swatches(p).map(swatch)) : null),
    h('div', { class: 'sec-body' }, sec.help && !(sec.toggle && !getPath(obj, sec.toggle[0])) ? h('p', { class: 'sec-help' }, sec.help) : null, body));
  d.addEventListener('toggle', () => { d.open ? openSections.add(key) : openSections.delete(key); rememberSection(key, d.open); });
  return d;
}

const AWARD_COLORS = ['#D9B25F', '#FF6B6B', '#5FB4FF', '#6BD49A', '#C58BFF', '#FF9F45'];

function renderAwardBar() {
  const p = state.page;
  const i = state.awardIdx;
  const n = p.awards.length;
  const max = state.maxAwards || 6;
  return h('div', { class: 'award-bar' },
    h('div', { class: 'award-bar-head' },
      h('span', { class: 'field-label' }, 'Awards on this page'),
      h('button', { class: 'btn btn-sm', type: 'button', disabled: n >= max, title: n >= max ? `Up to ${max} awards per page` : null, onclick: addAward }, '+ Add award')),
    h('div', { class: 'award-pills', role: 'group', 'aria-label': 'Award to edit' },
      p.awards.map((a, j) => h('button', {
        type: 'button', class: 'award-pill', 'aria-pressed': String(j === i), style: `--award:${a.color}`,
        onclick: () => { state.awardIdx = j; renderEditor(); },
      }, h('span', { class: 'swatch', style: `background:${a.color}` }), h('span', { class: 'award-pill-name', 'data-award-index': j }, a.name || `Award ${j + 1}`)))),
    n > 1 ? h('div', { class: 'award-bar-actions' },
      h('span', {}, `Editing award ${i + 1} of ${n}`),
      h('span', { class: 'spacer' }),
      h('button', { class: 'btn btn-sm btn-quiet', type: 'button', disabled: i === 0, onclick: () => moveAward(-1) }, '← Move earlier'),
      h('button', { class: 'btn btn-sm btn-quiet', type: 'button', disabled: i === n - 1, onclick: () => moveAward(1) }, 'Move later →'),
      h('button', { class: 'btn btn-sm btn-danger', type: 'button', onclick: removeAward }, 'Remove award')) : null);
}

function addAward() {
  const p = state.page;
  const a = structuredClone(state.newAward);
  a.id = Math.random().toString(36).slice(2, 10); // permanent id (badges point to it)
  a.name = `Award ${p.awards.length + 1}`;
  a.color = AWARD_COLORS[p.awards.length % AWARD_COLORS.length];
  a.ink = '#1A1408';
  a.timeZone = p.awards[0]?.timeZone || a.timeZone;
  p.awards.push(a);
  state.awardIdx = p.awards.length - 1;
  openSections.add('Award details');
  onChange('awards', p.awards, { rerender: true });
  toast('Award added. Fill in its details below.');
}

function moveAward(d) {
  const arr = state.page.awards;
  const i = state.awardIdx;
  const [x] = arr.splice(i, 1);
  arr.splice(i + d, 0, x);
  state.awardIdx = i + d;
  onChange('awards', arr, { rerender: true });
}

function removeAward() {
  const arr = state.page.awards;
  const a = arr[state.awardIdx];
  if (arr.length < 2) return;
  if (!confirm(`Remove "${a.fullName || a.name}" from this page? Its nominations and steps go with it.`)) return;
  arr.splice(state.awardIdx, 1);
  state.awardIdx = Math.max(0, state.awardIdx - 1);
  onChange('awards', arr, { rerender: true });
}

// ---------- badges ----------
const BADGE_PAGE_WIDTH = 640;     // picture stored for the vote page
const BADGE_COMPACT_WIDTH = 320;  // same, without nomination text, for nomination rows
const BADGE_DOWNLOAD_WIDTH = 2400; // PNG download

function renderBadgesTab() {
  const p = state.page;
  const list = p.badges || (p.badges = []);
  const max = state.maxBadges || 12;
  const intro = h('p', { class: 'sec-help badges-intro' },
    'Make award badges: laurels, a medal or your own emblem, and the nomination. Download each one as a PNG, or show it on the vote page.');
  if (!list.length) {
    return [h('div', { class: 'badge-empty' }, intro,
      h('button', { class: 'btn btn-primary', type: 'button', onclick: addBadge }, '+ New badge'))];
  }
  state.badgeIdx = Math.min(Math.max(0, state.badgeIdx), list.length - 1);
  const i = state.badgeIdx;
  const b = list[i];
  const bar = h('div', { class: 'award-bar' },
    h('div', { class: 'award-bar-head' },
      h('span', { class: 'field-label' }, 'Badges on this page'),
      h('button', { class: 'btn btn-sm', type: 'button', disabled: list.length >= max, title: list.length >= max ? `Up to ${max} badges per page` : null, onclick: addBadge }, '+ New badge')),
    h('div', { class: 'award-pills', role: 'group', 'aria-label': 'Badge to edit' },
      list.map((x, j) => h('button', {
        type: 'button', class: 'award-pill', 'aria-pressed': String(j === i),
        onclick: () => { state.badgeIdx = j; renderEditor(); },
      }, h('span', { class: 'pill-dot' + (x.show ? ' on' : ''), title: x.show ? 'Shown on the vote page' : 'Not on the vote page' }),
        h('span', { class: 'award-pill-name', 'data-badge-index': j }, x.name || `Badge ${j + 1}`)))));

  const card = h('div', { class: 'badge-card' },
    h('div', { class: 'badge-actions' },
      h('button', { class: 'btn btn-sm', type: 'button', onclick: downloadBadge, title: 'Transparent PNG, 2400 px wide' },
        h('span', { 'aria-hidden': 'true' }, '\u2193'), 'Download PNG'),
      h('button', { class: 'btn btn-sm btn-quiet', type: 'button', disabled: list.length >= max, onclick: duplicateBadge }, 'Duplicate'),
      h('span', { class: 'spacer' }),
      h('button', { class: 'btn btn-sm btn-quiet btn-quiet-danger', type: 'button', onclick: removeBadge, title: 'Remove this badge' }, 'Remove')),
    buildFields([
      ['name', 'Badge name (only shown here)', 'text'],
      ['show', 'Show on the vote page', 'toggle', { help: PLACEMENT_HELP[p.design?.badgePlacement] || PLACEMENT_HELP.top, rerender: true }],
    ], b, `badges.${i}.`),
    nominationPicker(b, i));

  const sections = BADGE_SECTIONS.filter((sec) => !sec.when || sec.when(b)).map((sec) => {
    const key = 'badge:' + sec.title;
    if (sec.open && !openSections.has('!' + key)) openSections.add(key);
    const [statusText, tone] = sec.status ? [].concat(sec.status(b)) : [];
    const d = h('details', { class: 'sec', open: openSections.has(key) },
      h('summary', {}, h('span', { class: 'sec-title' }, sec.title),
        sec.status ? h('span', { class: 'sec-status' + (tone === 'off' ? ' is-off' : ''), 'data-badge-status': sec.title }, statusText) : null),
      h('div', { class: 'sec-body' }, sec.help ? h('p', { class: 'sec-help' }, sec.help) : null, buildFields(sec.fields, b, `badges.${i}.`)));
    d.addEventListener('toggle', () => {
      if (d.open) { openSections.add(key); openSections.delete('!' + key); } else { openSections.delete(key); openSections.add('!' + key); }
      rememberSection(key, d.open);
    });
    return d;
  });

  return [intro, placementField(), h('div', { class: 'award-group badge-group' }, bar, card, sections)];
}

const PLACEMENT_HELP = {
  top: 'Shown in a row under the headline at the top of the vote page.',
  award: 'Shown on the right of its nomination, in the award’s “Our nominations” box.',
  footer: 'Shown in a row at the bottom of the vote page.',
};
// "Next to each award": the nomination rows a badge sits in (any number). Saved as "awardId:nominationId".
function nominationPicker(b, i) {
  const p = state.page;
  if (!b.show || p.design?.badgePlacement !== 'award') return null;
  const choices = [];
  p.awards.forEach((a, ai) => (a.nominations || []).forEach((n, ni) => {
    const what = [n.category, n.nominee].filter(Boolean).join(' \u2013 ') || `Nomination ${ni + 1}`;
    choices.push({ value: `${a.id}:${n.id}`, award: a.fullName || `Award ${ai + 1}`, label: what });
  }));
  if (!choices.length) {
    return h('p', { class: 'sec-help' }, 'Add a nomination in the Fields tab to show this badge next to it.');
  }
  const valid = new Set(choices.map((c) => c.value));
  const picked = new Set((b.targets || []).filter((t) => valid.has(t)));
  const save = () => {
    b.targets = choices.map((c) => c.value).filter((v) => picked.has(v)); // keep page order
    onChange(`badges.${i}.targets`, b.targets, { rerender: true });
  };
  const groups = new Map();
  for (const c of choices) {
    if (!groups.has(c.award)) groups.set(c.award, []);
    groups.get(c.award).push(c);
  }
  const box = (c, k) => {
    const id = `f-badges-${i}-target-${k}`;
    return h('label', { class: 'check', for: id },
      h('input', { id, type: 'checkbox', checked: picked.has(c.value), onchange: (e) => { e.target.checked ? picked.add(c.value) : picked.delete(c.value); save(); } }),
      h('span', {}, c.label));
  };
  let k = 0;
  return h('div', { class: 'field' },
    h('div', { class: 'check-head' },
      h('span', { class: 'field-label' }, 'Show it next to'),
      h('span', { class: 'spacer' }),
      h('button', { class: 'btn btn-sm btn-quiet', type: 'button', disabled: picked.size === choices.length, onclick: () => { choices.forEach((c) => picked.add(c.value)); save(); } }, 'Select all'),
      h('button', { class: 'btn btn-sm btn-quiet', type: 'button', disabled: !picked.size, onclick: () => { picked.clear(); save(); } }, 'Clear')),
    h('div', { class: 'check-list', role: 'group', 'aria-label': 'Nominations this badge sits next to' },
      [...groups].map(([award, list]) => [
        p.awards.length > 1 ? h('div', { class: 'check-group' }, award) : null,
        list.map((c) => box(c, k++)),
      ])),
    h('small', { class: picked.size ? '' : 'warn' }, picked.size
      ? `Shown in ${picked.size} nomination row${picked.size === 1 ? '' : 's'}.`
      : 'Not shown anywhere yet. Tick at least one nomination.'));
}

// Page-wide setting: where the badges that are switched on appear on the vote page.
function placementField() {
  return h('div', { class: 'placement-box' }, buildFields([
    ['design.badgePlacement', 'Where badges show on the vote page', 'choice', {
      options: [['top', 'Top'], ['award', 'Nominations'], ['footer', 'Footer']], rerender: true,
      help: 'Applies to every badge on this page that has “Show on the vote page” turned on.',
    }],
  ]));
}

function addBadge() {
  const list = state.page.badges || (state.page.badges = []);
  const b = structuredClone(state.newBadge);
  b.id = Math.random().toString(36).slice(2, 10);
  b.name = `Badge ${list.length + 1}`;
  // Start from the page's first award so the medal is close to right already.
  const a = state.page.awards[0];
  if (a) { b.year = a.year || b.year; b.title = a.name || b.title; b.logo = null; }
  b.targets = a && a.nominations?.[0] ? [`${a.id}:${a.nominations[0].id}`] : [];
  const nom = a?.nominations?.find((n) => n.category);
  if (nom) b.text = nom.category.toUpperCase().split(/\s+/).reduce((lines, w) => {
    const last = lines[lines.length - 1];
    if (last && (last + ' ' + w).length <= 12) lines[lines.length - 1] = last + ' ' + w; else lines.push(w);
    return lines;
  }, []).join('\n');
  list.push(b);
  state.badgeIdx = list.length - 1;
  onChange('badges', list, { rerender: true });
}

function duplicateBadge() {
  const list = state.page.badges;
  const b = structuredClone(list[state.badgeIdx]);
  b.id = Math.random().toString(36).slice(2, 10);
  b.name = `${b.name} copy`;
  list.splice(state.badgeIdx + 1, 0, b);
  state.badgeIdx += 1;
  onChange('badges', list, { rerender: true });
}

function removeBadge() {
  const list = state.page.badges;
  const b = list[state.badgeIdx];
  if (!confirm(`Remove "${b.name}"?${b.show ? ' It will also disappear from the vote page after you save.' : ''}`)) return;
  list.splice(state.badgeIdx, 1);
  state.badgeIdx = Math.max(0, state.badgeIdx - 1);
  onChange('badges', list, { rerender: true });
}

// Loads what a badge needs before drawing: its fonts and images.
const fontReady = new Map();
function loadFont(name) {
  if (!fontReady.has(name)) {
    const info = state.fonts?.info?.[name];
    const weights = [...new Set([info?.heading || 400, 600])].filter((w) => info?.weights.includes(w) || w === info?.heading);
    fontReady.set(name, ensureFont(name)
      .then(() => Promise.all(weights.map((w) => document.fonts.load(`${w} 48px "${name}"`))))
      .catch(() => {}));
  }
  return fontReady.get(name);
}
const imageCache = new Map();
function loadImage(src) {
  if (!src) return Promise.resolve(null);
  if (!imageCache.has(src)) {
    imageCache.set(src, new Promise((resolve) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = src;
    }));
  }
  return imageCache.get(src);
}
async function badgeAssets(b) {
  await Promise.all([loadFont(b.font), loadFont(b.medalFont)]);
  const [logo, image] = await Promise.all([loadImage(b.mode === 'medal' ? b.logo : null), loadImage(b.mode === 'image' ? b.image : null)]);
  const weights = {};
  for (const n of [b.font, b.medalFont]) weights[n] = state.fonts?.info?.[n]?.heading || 400;
  return { images: { logo, image }, weights };
}
async function renderBadge(b, width) {
  const canvas = document.createElement('canvas');
  window.Badge.draw(canvas, b, { width, ...(await badgeAssets(b)) });
  return canvas;
}

let badgeTimer;
function scheduleBadge() {
  clearTimeout(badgeTimer);
  badgeTimer = setTimeout(async () => {
    await drawBadgePreview();
    await refreshBadgePictures([state.page?.badges?.[state.badgeIdx]]);
    schedulePreview();
  }, 200);
}
async function drawBadgePreview() {
  const canvas = $('#badge-canvas');
  const b = state.page?.badges?.[state.badgeIdx];
  if (!canvas || !b) return;
  const assets = await badgeAssets(b);
  if (state.page?.badges?.[state.badgeIdx] !== b) return; // switched badge while loading
  window.Badge.draw(canvas, b, { width: 1200, ...assets });
  const dlH = Math.round((canvas.height * BADGE_DOWNLOAD_WIDTH) / canvas.width);
  $('#badge-size').textContent = `${b.name || 'Badge'} · PNG download: ${BADGE_DOWNLOAD_WIDTH} × ${dlH} px`;
}
// Re-draws the stored vote-page picture of the given badges (default: all).
async function refreshBadgePictures(list = state.page?.badges || []) {
  for (const b of list) {
    if (!b) continue;
    const canvas = await renderBadge(b, BADGE_PAGE_WIDTH);
    b.png = canvas.toDataURL('image/png');
    // Compact version for nomination rows: no nomination text, since the row already shows the category.
    const compact = await renderBadge({ ...b, text: '' }, BADGE_COMPACT_WIDTH);
    b.pngCompact = compact.toDataURL('image/png');
  }
}
async function downloadBadge() {
  const b = state.page.badges[state.badgeIdx];
  try {
    const canvas = await renderBadge(b, BADGE_DOWNLOAD_WIDTH);
    const blob = await new Promise((r) => canvas.toBlob(r, 'image/png'));
    const a = h('a', { href: URL.createObjectURL(blob), download: `${(b.name || 'badge').replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase() || 'badge'}.png` });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    toast(`Downloaded ${a.download} (${canvas.width}×${canvas.height})`);
  } catch (e) {
    toast('Could not make the PNG: ' + e.message, true);
  }
}

const pageTitleOf = (p) => p.awards.map((a) => a.fullName).filter(Boolean).join(' + ') || p.slug;

function setTab(key) {
  if (state.tab === key || (isSimple() && key !== 'content')) return;
  state.tab = key;
  try { localStorage.setItem('apb-tab', key); } catch {}
  renderEditor();
  $('#editor').scrollTop = 0;
}

function updateLinkBox() {
  if (!state.page) return;
  const shareBox = $('#f-share-url');
  if (shareBox && !state.page.share?.url && document.activeElement !== shareBox) shareBox.value = thisVoteLink(); // follows link-name edits
  const saved = state.loadedSlug;
  const link = state.voteBase + (saved || state.page.slug);
  const savedPage = state.pages.find((x) => x.slug === saved);
  $('#public-link').value = link;
  $('#open-link').href = link;
  let note = '';
  if (state.page.slug !== saved) note = `After you save, the link changes to ${state.voteBase}${state.page.slug}. Apps using the old link will stop working.`;
  else if (!savedPage?.published) note = 'This page is a draft. Turn on Published and save to make the link work.';
  $('#link-note').textContent = note;
  $('#link-note').hidden = !note;
}

function markDirty() {
  state.dirty = true;
  updateDirtyUi();
  $('#ed-name').textContent = pageTitleOf(state.page);
  // Keep award names on the switcher in step with typing.
  document.querySelectorAll('[data-award-index]').forEach((el) => {
    const a = state.page.awards[+el.dataset.awardIndex];
    if (a) el.textContent = a.name || `Award ${+el.dataset.awardIndex + 1}`;
  });
  document.querySelectorAll('[data-badge-index]').forEach((el) => {
    const b = state.page.badges?.[+el.dataset.badgeIndex];
    if (b) el.textContent = b.name || `Badge ${+el.dataset.badgeIndex + 1}`;
  });
  const pill = $('#ed-pill');
  pill.textContent = state.page.published ? 'Live' : 'Draft';
  pill.classList.toggle('live', !!state.page.published);
}
function updateDirtyUi() {
  const n = $('#dirty-note');
  if (n) n.textContent = state.dirty ? 'Unsaved changes' : '';
  const b = $('#save');
  if (b && !b.classList.contains('is-saving')) { b.disabled = !state.dirty; b.textContent = state.dirty ? 'Save' : 'Saved'; }
  const d = $('#discard');
  if (d) d.hidden = !state.dirty; // only offered while there's something to discard
  const se = $('#show-editor');
  if (se) se.classList.toggle('has-changes', !!state.dirty); // settings hidden: still flag unsaved edits
}

// Throws away unsaved edits and reloads the last saved version, staying on the same tab/award/badge.
async function discardChanges() {
  if (!state.dirty || !state.loadedSlug) return;
  if (!confirm(`Discard your unsaved changes to "${pageTitleOf(state.page)}"? The page goes back to how it was when you last saved. This can't be undone.`)) return;
  const keep = { awardIdx: state.awardIdx, badgeIdx: state.badgeIdx };
  state.dirty = false;
  await openPage(state.loadedSlug, { force: true });
  if (state.page) {
    state.awardIdx = Math.min(keep.awardIdx, state.page.awards.length - 1);
    state.badgeIdx = Math.min(keep.badgeIdx, Math.max(0, (state.page.badges || []).length - 1));
    renderEditor();
    toast('Changes discarded');
  }
}

// ---------- preview ----------
let previewTimer;
function schedulePreview() {
  clearTimeout(previewTimer);
  previewTimer = setTimeout(refreshPreview, 350);
}
async function refreshPreview() {
  const frame = $('#preview-frame');
  if (!state.page) frame.hidden = true; // otherwise updatePreviewMode() decides what's shown
  if (!state.page) { frame.removeAttribute('src'); $('#preview-error').textContent = ''; return; }
  const seq = ++state.previewSeq;
  try {
    const { url, error } = await api('POST', '/preview', { ...state.page, __previewClosed: !!state.previewClosed });
    if (seq !== state.previewSeq) return;
    $('#preview-error').textContent = error ? `Preview paused: ${error}` : '';
    if (url) frame.src = url;
  } catch (e) {
    if (seq === state.previewSeq) $('#preview-error').textContent = e.message;
  }
}
// One-of-several buttons in the preview bar.
function segGroup(groupSel, onPick) {
  const btns = document.querySelectorAll(`${groupSel} button`);
  btns.forEach((b) => b.addEventListener('click', () => {
    btns.forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    onPick(b);
  }));
}
segGroup('#size-switch', (b) => $('#preview-stage').classList.toggle('phone', b.dataset.size === 'phone'));
segGroup('#badge-view', (b) => { state.badgeView = b.dataset.view; updatePreviewMode(); });
segGroup('#badge-backdrop', (b) => {
  const el = $('#badge-preview');
  el.classList.remove('backdrop-checker', 'backdrop-page', 'backdrop-light');
  el.classList.add('backdrop-' + b.dataset.backdrop);
  el.style.setProperty('--page-bg', state.page?.theme?.background || '#121014');
});

// On the Badges tab the main preview shows the badge itself (or, if picked, the vote page).
function updatePreviewMode() {
  const onBadges = state.tab === 'badges' && !!state.page;
  const hasBadge = onBadges && !!state.page.badges?.length;
  const showBadge = hasBadge && state.badgeView !== 'page';
  $('#badge-view').hidden = !hasBadge;
  $('#badge-backdrop').hidden = !showBadge;
  $('#size-switch').hidden = showBadge;
  $('#badge-preview').hidden = !showBadge;
  $('#preview-frame').hidden = showBadge || !state.page;
  $('#preview-label').textContent = showBadge ? 'Badge' : 'Preview';
  $('#badge-preview').style.setProperty('--page-bg', state.page?.theme?.background || '#121014');
  if (showBadge) drawBadgePreview();
}

// ---------- pages ----------
function renderList() {
  const count = $('#nav-pages-count');
  if (count) count.textContent = String(state.pages.length);
  const ul = $('#page-list');
  ul.replaceChildren();
  if (!state.pages.length) { ul.append(h('li', { class: 'none' }, 'No pages yet.')); return; }
  const item = (p) => h('li', {}, h('button', { type: 'button', 'aria-current': p.slug === state.loadedSlug ? 'true' : 'false', onclick: () => openPage(p.slug) },
    h('span', { class: 'pl-name' }, p.name),
    h('span', { class: 'pl-meta' }, h('span', { class: 'pill' + (p.published ? ' live' : '') }, p.published ? 'Live' : 'Draft'), `/${p.slug}`, fmtDate(p.updatedAt) ? ` · ${fmtDate(p.updatedAt)}` : '')));
  if (!isAdmin()) { state.pages.forEach((p) => ul.append(item(p))); return; }
  // Admins see every page, grouped by owner: their own first, then each User's, then pages with no owner.
  const me = state.me?.id;
  const groups = new Map([[me, { name: 'Your pages', pages: [] }]]);
  for (const p of state.pages) {
    const key = p.owner || '';
    if (!groups.has(key)) groups.set(key, { name: key ? (p.ownerName ? `${p.ownerName}'s pages` : 'Deleted account') : 'Admins only', pages: [] });
    groups.get(key).pages.push(p);
  }
  const order = [...groups.keys()].sort((a, b) => (a === me ? -1 : b === me ? 1 : !a ? 1 : !b ? -1 : groups.get(a).name.localeCompare(groups.get(b).name)));
  for (const k of order) {
    const g = groups.get(k);
    if (!g.pages.length) continue;
    ul.append(h('li', { class: 'pl-group' }, g.name, h('span', { class: 'pl-group-count' }, String(g.pages.length))));
    g.pages.forEach((p) => ul.append(item(p)));
  }
}

function leaveOk() {
  if (!state.dirty && !state.histDirty) return true;
  if (!confirm('You have unsaved changes. Leave without saving?')) return false;
  if (state.histDirty) { state.histDirty = false; loadHistory(); } // throw away unsaved history edits
  return true;
}

async function loadList() {
  const r = await api('GET', '/pages');
  state.pages = r.pages;
  state.owners = r.owners || []; // admins only: accounts a page can be given to
  renderList();
}

// The Badges screen is the page editor showing only a page's badges (with a page picker instead of the tabs).
function enterView(view) {
  if (view === 'badges') { if (state.tab !== 'badges') state.pageTab = state.tab; state.tab = 'badges'; }
  else if (state.tab === 'badges') state.tab = state.pageTab || 'content';
  setView(view);
}

async function showBadges() {
  if (isSimple()) return;
  if (!state.pages.length) await loadList().catch(() => {});
  const slug = state.loadedSlug || state.pages[0]?.slug;
  if (!slug) { toast('Make a vote page first, then add badges to it.', true); return; }
  await openPage(slug, { view: 'badges' });
}

async function openPage(slug, { force = false, view = 'editor' } = {}) {
  if (!force && slug === state.loadedSlug) {
    if (state.page) { enterView(view); renderList(); renderEditor(); }
    return;
  }
  if (!force && !leaveOk()) return;
  try {
    const { page } = await api('GET', '/pages/' + encodeURIComponent(slug));
    state.page = page;
    state.loadedSlug = page.slug;
    state.awardIdx = 0;
    state.badgeIdx = 0;
    state.dirty = false;
    state.look.clear();
    siteMatch.note = null; siteMatch.before = null; // the match note and its Undo belong to the page they were made on
    state.previewClosed = false; // "preview after voting closes" is for the page it was ticked on
    try { history.replaceState(null, '', '#' + page.slug); } catch {}
    enterView(view);
    renderList();
    renderEditor();
    refreshPreview();
  } catch (e) { toast(e.message, true); }
}

// ---------- dashboard ----------
// The builder's home: totals, deadlines coming up, and every vote page with quick actions.
// Folds the settings panel away (bigger preview) or brings it back. Remembered in this browser.
function setEditorHidden(hide) {
  state.editorHidden = hide;
  try { localStorage.setItem('apb-editor-hidden', hide ? '1' : '0'); } catch {}
  setView(state.view);
  updateDirtyUi();
  (hide ? $('#show-editor') : document.querySelector('.hide-editor'))?.focus();
}

// Round icons on the dashboard tiles.
const TILE_ICONS = {
  users: '<svg viewBox="0 0 24 24"><circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><path d="M16 4.6a3.5 3.5 0 0 1 0 6.8M18 14.2a6.5 6.5 0 0 1 3.5 5.8"/></svg>',
  page: '<svg viewBox="0 0 24 24"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M9 13h6M9 17h4"/></svg>',
  vote: '<svg viewBox="0 0 24 24"><path d="M9 12l2 2 4-4"/><rect x="4" y="4" width="16" height="16" rx="3"/></svg>',
  clock: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8"/><path d="M12 8v4l3 2"/></svg>',
  star: '<svg viewBox="0 0 24 24"><path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8L3.5 9.7l5.9-.9z"/></svg>',
  trophy: '<svg viewBox="0 0 24 24"><path d="M8 21h8M12 17v4"/><path d="M7 4h10v5a5 5 0 0 1-10 0z"/><path d="M17 5h3v2a3 3 0 0 1-3 3M7 5H4v2a3 3 0 0 0 3 3"/></svg>',
};

// The page header: what this screen is.
const VIEW_TITLES = {
  dashboard: ['Dashboard', 'Everything happening across your vote pages'],
  history: ['Awards history', 'Past and recent results, shown on any vote page that turns them on (History tab)'],
  assets: ['Assets', 'Every image in one place: upload once, then pick it from any image field with Library'],
  users: ['Users', 'Who can log in to the builder'],
  editor: ['Vote pages', 'Edit the content and design; the preview updates as you type'],
  badges: ['Badges', 'Make award badges for a vote page and choose where they show on it'],
};
function setPageHeader(view) {
  const [t, sub] = VIEW_TITLES[view] || VIEW_TITLES.dashboard;
  $('#ph-title').textContent = t;
  $('#ph-sub').textContent = view === 'editor' && isSimple() ? 'Edit the text, awards, nominations and steps; the preview updates as you type' : sub;
  document.title = `${t} \u00b7 Paysite Awards`;
}

function setView(view) {
  state.view = view;
  setPageHeader(view);
  const dash = view === 'dashboard', histView = view === 'history', usersView = view === 'users', assetsView = view === 'assets';
  const overview = dash || histView || usersView || assetsView; // full-width screens without the editor + preview
  $('#assets-view').hidden = !assetsView;
  $('#nav-assets').setAttribute('aria-current', assetsView ? 'page' : 'false');
  $('#dashboard').hidden = !dash;
  $('#history-view').hidden = !histView;
  $('#users-view').hidden = !usersView;
  $('#nav-users').setAttribute('aria-current', usersView ? 'page' : 'false');
  $('#editor').hidden = overview || state.editorHidden;
  document.querySelector('.preview').hidden = overview;
  document.body.classList.toggle('editor-hidden', !overview && state.editorHidden);
  $('#show-editor').hidden = overview || !state.editorHidden;
  document.body.classList.toggle('on-dashboard', overview);
  $('#nav-dashboard').setAttribute('aria-current', dash ? 'page' : 'false');
  $('#nav-history').setAttribute('aria-current', histView ? 'page' : 'false');
  $('#nav-pages').setAttribute('aria-current', view === 'editor' ? 'page' : 'false'); // a page is open
  $('#nav-badges').setAttribute('aria-current', view === 'badges' ? 'page' : 'false');
}

// ---------- shared awards history ----------
async function loadHistory() {
  try { const r = await api('GET', '/history'); state.hist = r.entries; state.histVersion = r.version; } catch (e) { toast(e.message, true); }
}

async function showHistory({ force = false } = {}) {
  if (!force && !leaveOk()) return;
  state.page = null;
  state.loadedSlug = null;
  state.dirty = false;
  try { history.replaceState(null, '', location.pathname); } catch {}
  setView('history');
  if (!state.histDirty) await loadHistory();
  renderList();
  renderHistory();
}

function markHistDirty() {
  state.histDirty = true;
  updateHistSaveUi();
}

async function saveHistory() {
  const b = $('#hist-save');
  if (b) { b.disabled = true; b.textContent = 'Saving\u2026'; b.classList.add('is-saving'); }
  try {
    const r = await api('PUT', '/history', { entries: state.hist, version: state.histVersion });
    state.hist = r.entries;
    state.histVersion = r.version;
    state.histDirty = false;
    renderHistory();
    toast('Awards history saved');
  } catch (e) {
    toast(e.message, true);
    b?.classList.remove('is-saving');
    updateHistSaveUi();
  }
}

async function discardHistory() {
  if (!confirm('Discard your unsaved changes to the awards history?')) return;
  state.histDirty = false;
  await loadHistory();
  renderHistory();
  toast('Changes discarded');
}

function addHistoryEntry() {
  if (state.hist.length >= state.maxHistory) { toast(`Up to ${state.maxHistory} entries.`, true); return; }
  const e = structuredClone(state.newHistoryEntry || { year: '', show: '', category: '', title: '', result: 'won', url: '', badge: null, thumb: null });
  e.id = Math.random().toString(36).slice(2, 12);
  // start from the most recent entry's year and show, which is usually what's being added
  if (state.hist[0]) { e.year = state.hist[0].year || e.year; e.show = state.hist[0].show || e.show; }
  state.hist.unshift(e);
  state.histOpen.add(e.id);
  state.histFilter = { q: '', result: 'all', show: '' };
  markHistDirty();
  renderHistory();
  const input = document.getElementById(`h-${e.id}-category`);
  input?.closest('.hist-entry')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  input?.focus({ preventScroll: true });
}

function historyShows() {
  return [...new Set(state.hist.map((e) => e.show).filter(Boolean))].sort();
}

function histInput(e, key, label, attrs = {}) {
  const id = `h-${e.id}-${key}`;
  return h('label', { class: 'field' }, h('span', {}, label),
    h('input', { id, type: attrs.type || 'text', value: e[key] || '', 'data-key': key, placeholder: attrs.placeholder || '', list: attrs.list || null,
      oninput: (ev) => { e[key] = ev.target.value; markHistDirty(); refreshHistSummary(e); } }));
}

function histImage(e, key, label, help) {
  const set = (v) => { e[key] = v; markHistDirty(); renderHistory(); };
  return h('div', { class: 'field' }, h('span', { class: 'field-label' }, label),
    h('div', { class: 'img-field' },
      h('div', { class: 'thumb hist-entry-thumb' + (key === 'badge' ? ' is-badge' : '') }, e[key] ? h('img', { src: e[key], alt: '' }) : 'None'),
      imageControls(e[key], set, key === 'badge' ? 'badges' : 'thumbnails', label)),
    h('small', {}, help));
}

// Entries that pass the search, Won/Nominated and award-show filters.
function histMatches(e) {
  const f = state.histFilter;
  const q = f.q.trim().toLowerCase();
  return (f.result === 'all' || e.result === f.result)
    && (!f.show || e.show === f.show)
    && (!q || [e.year, e.show, e.category, e.title].join(' ').toLowerCase().includes(q));
}

function updateHistSaveUi() {
  const b = $('#hist-save'), d = $('#hist-discard'), n = $('#hist-dirty');
  if (b && !b.classList.contains('is-saving')) { b.disabled = !state.histDirty; b.textContent = state.histDirty ? 'Save' : 'Saved'; }
  if (d) d.hidden = !state.histDirty;
  if (n) n.textContent = state.histDirty ? 'Unsaved changes' : '';
}

function renderHistory() {
  const el = $('#history-view');
  const f = state.histFilter;
  const wins = state.hist.filter((e) => e.result === 'won').length;

  const head = h('div', { class: 'dash-head' },
    h('div', {}, h('h1', {}, 'Awards history'),
      h('p', {}, 'Past and recent results, entered once and shown on any vote page that turns them on (History tab).')),
    h('div', { class: 'hist-actions' },
      h('span', { class: 'dirty-note', id: 'hist-dirty' }),
      h('button', { class: 'btn btn-sm btn-quiet', id: 'hist-discard', type: 'button', onclick: discardHistory }, 'Discard changes'),
      h('button', { class: 'btn', type: 'button', onclick: addHistoryEntry }, '+ Add entry'),
      h('button', { class: 'btn btn-primary', id: 'hist-save', type: 'button', onclick: saveHistory }, 'Save')));

  if (!state.hist.length) {
    el.replaceChildren(head, h('div', { class: 'dash-empty' },
      h('h2', {}, 'No awards yet'),
      h('p', {}, 'Add wins and nominations from past and recent award shows, or use "Add this page’s nominations to Awards history" on a vote page (History tab).'),
      h('button', { class: 'btn btn-primary', type: 'button', onclick: addHistoryEntry }, '+ Add entry')));
    updateHistSaveUi();
    return;
  }

  const shows = historyShows();
  if (f.show && !shows.includes(f.show)) f.show = '';
  const showsList = h('datalist', { id: 'hist-shows' }, shows.map((x) => h('option', { value: x })));
  const tools = h('div', { class: 'hist-tools' },
    h('input', { id: 'hist-search', type: 'search', placeholder: 'Search year, show, category or scene', value: f.q, 'aria-label': 'Search history',
      oninput: (ev) => { f.q = ev.target.value; renderHistoryList(); } }),
    shows.length > 1 ? h('select', { class: 'hist-show-filter', 'aria-label': 'Award show', onchange: (ev) => { f.show = ev.target.value; renderHistoryList(); } },
      h('option', { value: '' }, 'All award shows'),
      shows.map((x) => h('option', { value: x, selected: x === f.show }, x))) : null,
    h('div', { class: 'seg seg-field', role: 'group', 'aria-label': 'Show' },
      [['all', 'All'], ['won', 'Wins'], ['nominated', 'Nominations']].map(([v, t]) => h('button', {
        type: 'button', id: `hist-f-${v}`, 'aria-pressed': String(f.result === v),
        onclick: () => { f.result = v; renderHistory(); } }, t))),
    h('span', { class: 'hist-count', id: 'hist-count' }, `${state.hist.length} entr${state.hist.length === 1 ? 'y' : 'ies'} · ${wins} win${wins === 1 ? '' : 's'}`));

  el.replaceChildren(head, tools, showsList, h('div', { class: 'hist-entries', id: 'hist-entries' }));
  updateHistSaveUi();
  renderHistoryList();
}

// One line per entry: picture, category, title, show and result. Click it to edit.
function histSummary(e) {
  const open = state.histOpen.has(e.id);
  const pic = e.badge || e.thumb;
  const missing = !e.title && !e.category;
  return h('button', { class: 'hist-sum', id: `hs-${e.id}`, type: 'button', 'aria-expanded': String(open), 'aria-controls': `hf-${e.id}`,
      onclick: () => { open ? state.histOpen.delete(e.id) : state.histOpen.add(e.id); renderHistoryList(); document.getElementById(`hs-${e.id}`)?.focus(); } },
    h('span', { class: 'hist-sum-img' + (e.badge ? ' is-badge' : '') }, pic ? h('img', { src: pic, alt: '' }) : h('span', { 'aria-hidden': 'true' }, '★')),
    h('span', { class: 'hist-sum-text' },
      h('span', { class: 'hist-sum-cat' }, e.category || '—'),
      h('strong', {}, e.title || (missing ? '' : e.category)),
      missing ? h('span', { class: 'hist-sum-warn' }, 'Needs a category or a scene/title before it can be saved')
        : h('span', { class: 'hist-sum-show' }, [e.show, e.url ? 'Linked' : ''].filter(Boolean).join(' · '))),
    h('span', { class: 'hist-tag' + (e.result === 'won' ? ' is-won' : '') }, e.result === 'won' ? 'Won' : 'Nominated'),
    h('span', { class: 'hist-chev', 'aria-hidden': 'true' }, '▾'));
}

function refreshHistSummary(e) {
  const old = document.getElementById(`hs-${e.id}`);
  if (old) old.replaceWith(histSummary(e));
}

function histForm(e) {
  return h('div', { class: 'hist-form', id: `hf-${e.id}` },
    h('div', { class: 'hist-entry-row' },
      histInput(e, 'year', 'Year', { placeholder: '2026' }),
      histInput(e, 'show', 'Award show', { placeholder: 'e.g. XMA Awards', list: 'hist-shows' }),
      h('div', { class: 'field' }, h('span', { class: 'field-label' }, 'Result'),
        h('div', { class: 'seg seg-field', role: 'group', 'aria-label': 'Result' },
          [['won', 'Won'], ['nominated', 'Nominated']].map(([v, t]) => h('button', {
            type: 'button', 'aria-pressed': String(e.result === v),
            onclick: () => { e.result = v; markHistDirty(); renderHistory(); } }, t))))),
    h('div', { class: 'hist-entry-row two' },
      histInput(e, 'category', 'Category', { placeholder: 'e.g. Best New Site' }),
      histInput(e, 'title', 'Scene or title', { placeholder: 'e.g. Bound For Five' })),
    histInput(e, 'url', 'Scene link (optional)', { type: 'url', placeholder: 'https://' }),
    h('div', { class: 'hist-entry-images' },
      histImage(e, 'badge', 'Badge (optional)', 'Shown in "Our awards". Make one on the Badges screen and download the PNG.'),
      histImage(e, 'thumb', 'Scene thumbnail (optional)', 'Shown on the "Winning scenes" cards. A wide scene still works best.')),
    h('div', { class: 'hist-entry-foot' },
      h('button', { class: 'btn btn-sm btn-quiet btn-quiet-danger', type: 'button', onclick: () => {
        if (!confirm(`Remove "${e.title || e.category || 'this entry'}" from the awards history?`)) return;
        state.hist = state.hist.filter((x) => x !== e); state.histOpen.delete(e.id); markHistDirty(); renderHistory();
      } }, 'Remove entry'),
      h('button', { class: 'btn btn-sm', type: 'button', onclick: () => { state.histOpen.delete(e.id); renderHistoryList(); document.getElementById(`hs-${e.id}`)?.focus(); } }, 'Done')));
}

function renderHistoryList() {
  const box = $('#hist-entries');
  if (!box) return;
  const visible = state.hist.filter(histMatches);
  if (!visible.length) { box.replaceChildren(h('p', { class: 'sec-help' }, 'Nothing matches. Clear the search or pick All.')); return; }
  // grouped by year, in list order (newest first; new unsaved entries are at the top)
  const years = [];
  for (const e of visible) {
    const y = e.year || 'No year';
    let g = years.find((x) => x.year === y);
    if (!g) years.push(g = { year: y, list: [] });
    g.list.push(e);
  }
  box.replaceChildren(...years.map((g) => h('section', { class: 'hist-year-group' },
    h('h2', { class: 'hist-year' }, g.year, h('span', {}, `${g.list.length}`)),
    g.list.map((e) => h('article', { class: 'hist-entry' + (e.result === 'won' ? ' is-won' : '') + (state.histOpen.has(e.id) ? ' is-open' : '') },
      histSummary(e),
      state.histOpen.has(e.id) ? histForm(e) : null)))));
}

// History tab: what this page shows from the shared history.
function historyControls() {
  const p = state.page;
  const hd = p.historyDisplay || (p.historyDisplay = { show: false, title: 'Our awards', showWinners: false, winnersTitle: 'Winning scenes', shows: [] });
  const shows = historyShows();
  const wins = state.hist.filter((e) => e.result === 'won').length;
  const picked = new Set(hd.shows || []);
  const saveShows = () => { hd.shows = shows.filter((x) => picked.has(x)); onChange('historyDisplay.shows', hd.shows, { rerender: true }); };
  return [
    h('p', { class: 'sec-help' }, state.hist.length
      ? `The shared history has ${state.hist.length} entr${state.hist.length === 1 ? 'y' : 'ies'} (${wins} win${wins === 1 ? '' : 's'}).`
      : 'The shared history is empty. Add your past results first.'),
    h('button', { class: 'btn btn-sm', type: 'button', onclick: () => showHistory() }, 'Edit awards history'),
    buildFields([
      ['historyDisplay.showWinners', 'Show "Winning scenes"', 'toggle', { rerender: true, help: 'Cards for each win, with its image and scene link.' }],
      ['historyDisplay.winnersTitle', 'Winning scenes title', 'text', { when: () => hd.showWinners }],
      ['historyDisplay.show', 'Show "Our awards" list', 'toggle', { rerender: true, help: 'Every win and nomination by year, with All / Wins / Nominations filters.' }],
      ['historyDisplay.title', 'Our awards title', 'text', { when: () => hd.show }],
    ]),
    (hd.show || hd.showWinners) && shows.length > 1 ? h('div', { class: 'field' },
      h('div', { class: 'check-head' }, h('span', { class: 'field-label' }, 'Only these award shows')),
      h('div', { class: 'check-list' }, shows.map((x, i) => h('label', { class: 'check', for: `hd-show-${i}` },
        h('input', { id: `hd-show-${i}`, type: 'checkbox', checked: picked.has(x), onchange: (ev) => { ev.target.checked ? picked.add(x) : picked.delete(x); saveShows(); } }),
        h('span', {}, x)))),
      h('small', {}, picked.size ? `Showing ${picked.size} of ${shows.length} shows.` : 'None ticked: every show is included.')) : null,

    // --- when voting closes ---
    h('div', { class: 'sub-head' }, 'When voting closes'),
    buildFields([
      ['historyDisplay.afterClose', 'After the deadline', 'choice', { rerender: true,
        options: [['keep', 'Keep the page'], ['only-history', 'Show only awards history']],
        help: hd.afterClose === 'only-history'
          ? 'Everything about voting for a closed award is removed. Once all awards have closed, the page shows only "Voting has closed" and the awards history lists you turned on above, or Our awards if none is on.'
          : 'The page stays up, with "Voting closed" in place of the vote buttons and without the how-to-vote steps. Once all awards have closed, the title and message below replace the headline and intro, and the share strip goes.' }],
      ['historyDisplay.closedTitle', 'Title once voting has closed', 'text', { when: () => hd.afterClose !== 'only-history' }],
      ['historyDisplay.closedMessage', 'Message once voting has closed', 'textarea', { when: () => hd.afterClose !== 'only-history' }],
    ]),
    h('label', { class: 'toggle' },
      h('input', { id: 'preview-closed', type: 'checkbox', checked: !!state.previewClosed, onchange: (ev) => { state.previewClosed = ev.target.checked; refreshPreview(); } }),
      h('span', {}, 'Preview after voting closes', h('small', {}, 'Only changes the preview on the right, not the live page.'))),
    hd.show || hd.showWinners ? buildFields([
      ['historyDisplay.hideCurrent', 'Hide this page\u2019s nominations in Our awards while voting is open', 'toggle', { rerender: true,
        help: 'They are already shown in the award\u2019s own box, so Our awards and Winning scenes leave them out until that award\u2019s voting closes.' }],
    ]) : null,

    // --- add this page's nominations to the shared history ---
    h('div', { class: 'sub-head' }, 'Add to Awards history'),
    h('p', { class: 'sec-help' }, 'Copies this page\u2019s nominations into the shared history (year, show, category, nominee, Won or Nominated from "Won this award", scene link and its badge). They appear at the top as the newest year. Running it again updates them instead of adding duplicates.'),
    h('button', { class: 'btn btn-sm btn-primary', type: 'button', onclick: importNominations }, 'Add this page\u2019s nominations to Awards history'),
  ];
}

// A nomination note that is a web address (same rule as the vote page).
function noteUrl(note) {
  const s = String(note || '').trim();
  if (!/^(https?:\/\/|www\.)\S+$/i.test(s)) return '';
  try { const u = new URL(/^www\./i.test(s) ? 'https://' + s : s); return /^https?:$/.test(u.protocol) ? u.toString() : ''; } catch { return ''; }
}

async function importNominations() {
  const p = state.page;
  if (state.histDirty) { toast('Save or discard your Awards history changes first.', true); return; }
  if (state.dirty) await refreshBadgePictures(); // so badges match what's on screen
  const entries = [];
  for (const a of p.awards) {
    for (const n of a.nominations || []) {
      if (!n.category && !n.nominee) continue;
      const badge = (p.badges || []).find((b) => (b.targets || []).includes(`${a.id}:${n.id}`) && b.png);
      entries.push({
        year: a.year || '', show: a.fullName || a.name || '', category: n.category || '', title: n.nominee || '',
        result: n.won ? 'won' : 'nominated', url: noteUrl(n.note), badge: badge ? badge.png : null, thumb: null,
      });
    }
  }
  if (!entries.length) { toast('This page has no nominations to add yet.', true); return; }
  if (!confirm(`Add this page's ${entries.length} nomination${entries.length === 1 ? '' : 's'} to the Awards history?\n\nIf a nomination is already in the history, it will be updated instead of added again.`)) return;
  try {
    const r = await api('POST', '/history/import', { entries });
    state.hist = r.entries;
    state.histVersion = r.version;
    renderEditor();
    schedulePreview();
    toast(`Awards history: ${r.added} added, ${r.updated} updated`);
  } catch (e) { toast(e.message, true); }
}

async function showDashboard({ force = false } = {}) {
  if (!force && !leaveOk()) return;
  state.page = null;
  state.loadedSlug = null;
  state.dirty = false;
  try { history.replaceState(null, '', location.pathname); } catch {}
  setView('dashboard');
  await Promise.all([loadList(), isAdmin() ? loadUsers().catch(() => {}) : null]); // admins: user counts for the Users tile
  renderDashboard();
}

const DAY = 864e5;
function relTime(iso) {
  const diff = new Date(iso).getTime() - Date.now();
  const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });
  const a = Math.abs(diff);
  if (a < 3600e3) return rtf.format(Math.round(diff / 60e3), 'minute');
  if (a < 2 * DAY) return rtf.format(Math.round(diff / 3600e3), 'hour');
  return rtf.format(Math.round(diff / DAY), 'day');
}
const fmtDateTime = (iso) => new Date(iso).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

// Admins only: copy a page to another account as a draft they own. The original stays as it is.
function copyToUser(p) {
  if (state.view !== 'dashboard' && state.dirty) { toast('Save your changes first, then copy.', true); return; }
  const owners = (state.owners || []).filter((o) => o.id !== p.owner);
  if (!owners.length) { toast('Add a User first, then copy pages to them.', true); return; }
  const sel = h('select', { id: 'copy-to', required: true }, owners.map((o) => h('option', { value: o.id }, o.name)));
  const err = h('p', { class: 'dlg-error', role: 'alert', hidden: true });
  const go = h('button', { class: 'btn btn-primary', type: 'submit' }, 'Copy page');
  const form = h('form', { class: 'dlg-form' },
    h('h2', {}, 'Copy to a user'),
    h('p', { class: 'sec-help' }, `Makes a draft copy of "${p.name}" that belongs to the person you choose. It shows up in their vote pages; this page doesn't change.`),
    h('label', { class: 'field', for: 'copy-to' }, h('span', {}, 'Copy to'), sel),
    err,
    h('div', { class: 'dlg-actions' },
      h('button', { class: 'btn btn-quiet', type: 'button', onclick: () => dlg.close() }, 'Cancel'), go));
  const dlg = h('dialog', { class: 'dlg' }, form);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const to = owners.find((o) => o.id === sel.value);
    go.disabled = true; err.hidden = true;
    try {
      const { page } = await api('POST', '/pages', { copyFrom: p.slug, slug: `${p.slug}-${to.name}`.toLowerCase().replace(/[^a-z0-9-]+/g, '-'), forUser: to.id });
      dlg.close();
      await loadList();
      if (state.view === 'dashboard') renderDashboard();
      toast(`Copied to ${to.name} as a draft: /vote/${page.slug}`);
    } catch (ex) { err.textContent = ex.message; err.hidden = false; go.disabled = false; }
  });
  dlg.addEventListener('close', () => dlg.remove());
  document.body.append(dlg);
  dlg.showModal();
  sel.focus();
}

function renderDashboard() {
  const el = $('#dashboard');
  const pages = state.pages;
  const now = Date.now();
  const live = pages.filter((p) => p.published);
  // Every award on every page, with its page.
  const allAwards = pages.flatMap((p) => (p.awards || []).map((a) => ({ ...a, page: p })));
  const isOpen = (a) => !a.deadline || new Date(a.deadline).getTime() > now;
  const openLive = allAwards.filter((a) => a.page.published && isOpen(a));
  const upcoming = allAwards.filter((a) => a.deadline && new Date(a.deadline).getTime() > now)
    .sort((x, y) => new Date(x.deadline) - new Date(y.deadline));
  const nextLive = upcoming.find((a) => a.page.published);
  const soon = upcoming.filter((a) => new Date(a.deadline).getTime() - now <= 7 * DAY);

  // A tile with somewhere to go is a button.
  const tile = (label, value, sub, cls = '', go = null, icon = '') => {
    const ico = h('span', { class: 'tile-ico', 'aria-hidden': 'true' });
    ico.innerHTML = TILE_ICONS[icon] || ''; // fixed icon markup, no user text
    return h(go ? 'button' : 'div', { class: 'tile ' + cls + (go ? ' is-link' : ''), type: go ? 'button' : null, onclick: go },
      h('span', { class: 'tile-label' }, label), icon ? ico : null, h('strong', { class: 'tile-value' }, value), sub ? h('span', { class: 'tile-sub' }, sub) : null);
  };
  const link = (p) => state.voteBase + p.slug;

  const nextDeadlineOf = (p) => {
    const ds = (p.awards || []).filter((a) => a.deadline).map((a) => new Date(a.deadline).getTime());
    if (!ds.length) return { text: 'Not set', cls: 'muted' };
    const future = ds.filter((t) => t > now).sort((a, b) => a - b);
    if (!future.length) return { text: 'Voting closed', cls: 'muted' };
    const iso = new Date(future[0]).toISOString();
    return { text: fmtDateTime(iso), sub: relTime(iso), cls: future[0] - now <= 7 * DAY ? 'soon' : '' };
  };

  // Spotlight banner: greeting, status, main actions, and a countdown to the next deadline.
  const left = (iso) => {
    const ms = Math.max(0, new Date(iso).getTime() - now);
    const d = Math.floor(ms / DAY), hr = Math.floor(ms / 36e5) % 24, mi = Math.floor(ms / 6e4) % 60;
    return d ? [[d, 'days'], [hr, 'hrs']] : [[hr, 'hrs'], [mi, 'min']];
  };
  const hero = h('section', { class: 'hero-card', 'aria-label': 'Welcome' },
    h('div', { class: 'hero-main' },
      h('span', { class: 'hero-eyebrow' }, new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })),
      h('h1', {}, `Welcome back${state.me ? ', ' + (state.me.name || state.me.username).split(' ')[0] : ''}`),
      h('p', {}, (() => {
        const closing = allAwards.filter((a) => a.deadline && new Date(a.deadline).getTime() > now && new Date(a.deadline).getTime() - now <= 7 * DAY).length;
        if (!pages.length) return 'Make your first vote page to get started.';
        if (closing) return `${closing} award${closing === 1 ? '' : 's'} close${closing === 1 ? 's' : ''} for voting in the next 7 days. Time for a last push.`;
        return openLive.length ? `${openLive.length} award${openLive.length === 1 ? ' is' : 's are'} open for voting.` : 'Nothing open for voting right now.';
      })()),
      h('div', { class: 'hero-actions' },
        h('button', { class: 'btn btn-primary', type: 'button', onclick: openNewPage }, '+ New page'),
        h('button', { class: 'btn btn-glass', type: 'button', onclick: () => showHistory() }, 'Awards history'))),
    nextLive ? h('button', { class: 'hero-next', type: 'button', onclick: () => openPage(nextLive.page.slug), title: 'Open this page' },
      h('span', { class: 'hero-next-label' }, 'Next deadline'),
      h('span', { class: 'hero-count' }, left(nextLive.deadline).map(([n, u]) => h('span', {}, h('b', {}, String(n).padStart(2, '0')), h('small', {}, u)))),
      h('span', { class: 'hero-next-name' }, nextLive.name),
      h('span', { class: 'hero-next-date' }, fmtDateTime(nextLive.deadline)))
      : h('div', { class: 'hero-next is-empty' }, h('span', { class: 'hero-next-label' }, 'Next deadline'), h('span', { class: 'hero-next-name' }, 'None coming up on live pages')));

  const head = h('div', { class: 'dash-head' },
    h('div', {}, h('h1', {}, `Welcome back${state.me ? ', ' + (state.me.name || state.me.username).split(' ')[0] : ''}`),
      h('p', {}, (() => {
        const closing = allAwards.filter((a) => a.deadline && new Date(a.deadline).getTime() > now && new Date(a.deadline).getTime() - now <= 7 * DAY).length;
        if (!pages.length) return 'Make your first vote page to get started.';
        if (closing) return `${closing} award${closing === 1 ? '' : 's'} close${closing === 1 ? 's' : ''} for voting in the next 7 days`;
        return openLive.length ? `${openLive.length} award${openLive.length === 1 ? ' is' : 's are'} open for voting` : 'Nothing open for voting right now';
      })())),
    h('button', { class: 'btn btn-primary', type: 'button', onclick: openNewPage }, '+ New page'));

  if (!pages.length) {
    el.replaceChildren(hero, h('div', { class: 'dash-empty' },
      h('h2', {}, 'No vote pages yet'),
      h('p', {}, 'Make your first page: add the award, your nominations and the ballot link, then publish it to get a link for your apps.'),
      h('button', { class: 'btn btn-primary', type: 'button', onclick: openNewPage }, '+ New page')));
    return;
  }

  const hWins = state.hist.filter((e) => e.result === 'won').length;
  const tiles = h('div', { class: 'tiles' },
    tile('Vote pages', String(pages.length), `${live.length} live · ${pages.length - live.length} draft${pages.length - live.length === 1 ? '' : 's'}`, 'tone-purple', null, 'page'),
    tile('Awards open for voting', String(openLive.length), 'On live pages', 'tone-green', null, 'vote'),
    // (the next deadline is in the banner above, so this tile counts nominations instead)
    ((n) => tile('Nominations', String(n), `across ${allAwards.length} award${allAwards.length === 1 ? '' : 's'} on ${pages.length} page${pages.length === 1 ? '' : 's'}`, 'tone-orange', null, 'star'))(allAwards.reduce((t, a) => t + (a.nominations || 0), 0)),
    tile('Awards history', String(state.hist.length), `${hWins} win${hWins === 1 ? '' : 's'} · ${state.hist.length - hWins} nomination${state.hist.length - hWins === 1 ? '' : 's'}`, 'tone-blue', () => showHistory(), 'trophy'),
    // Admins: every builder account (as on the Users screen); "active" = not turned off.
    isAdmin() && state.users ? ((us) => ((on) => tile('Users', String(us.length), `${on} active · ${us.length - on} turned off`, 'tone-teal', () => showUsers(), 'users'))(us.filter((u) => !u.disabled).length))(state.users) : null);

  // Voting closed in the last 30 days: the moment to add those nominations to the awards history.
  const inHistory = (a) => state.hist.some((e) => e.show === a.name);
  const justClosed = allAwards.filter((a) => a.deadline && new Date(a.deadline).getTime() <= now && now - new Date(a.deadline).getTime() <= 30 * DAY)
    .sort((x, y) => new Date(y.deadline) - new Date(x.deadline));
  const closedBox = justClosed.length ? h('section', { class: 'dash-card closed-box' },
    h('h2', {}, 'Voting just closed'),
    h('ul', { class: 'soon-list' }, justClosed.map((a) => h('li', {},
      h('span', { class: 'swatch', style: `background:${a.color || 'var(--accent)'}` }),
      h('span', { class: 'soon-name' }, a.name, a.page.name !== a.name ? h('small', {}, ` on ${a.page.name}`) : null),
      h('span', { class: 'closed-when' }, `Closed ${relTime(a.deadline)}`),
      inHistory(a)
        ? h('span', { class: 'closed-done' }, '\u2713 In awards history')
        : isSimple() ? null : h('button', { class: 'btn btn-sm', type: 'button', onclick: () => openPageAt(a.page.slug, 'Awards history'),
            title: 'Opens the page at its History tab, where you can add its nominations' }, 'Add to awards history'))))) : null;

  const soonBox = soon.length ? h('section', { class: 'dash-card soon-box' },
    h('h2', {}, 'Voting closes soon'),
    h('ul', { class: 'soon-list' }, soon.map((a) => h('li', {},
      h('span', { class: 'swatch', style: `background:${a.color || 'var(--accent)'}` }),
      h('span', { class: 'soon-name' }, a.name, a.page.name !== a.name || !a.page.published ? h('small', {}, `${a.page.name !== a.name ? ` on ${a.page.name}` : ''}${a.page.published ? '' : ' (draft)'}`) : null),
      h('span', { class: 'soon-when' }, `${relTime(a.deadline)} · ${fmtDateTime(a.deadline)}`),
      h('button', { class: 'btn btn-sm', type: 'button', onclick: () => openPage(a.page.slug) }, 'Edit'))))) : null;

  const df = state.dashFilter;
  const q = df.q.trim().toLowerCase();
  const shown = pages
    .filter((p) => (df.status === 'all' || (df.status === 'live') === !!p.published)
      && (!q || [p.name, p.slug, ...(p.awards || []).map((a) => a.name)].join(' ').toLowerCase().includes(q)))
    .sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''))); // last saved first
  const rows = shown.map((p) => {
    const nd = nextDeadlineOf(p);
    return h('tr', { class: 'is-link', onclick: (e) => { if (!e.target.closest('button, a')) openPage(p.slug); } },
      h('td', {}, h('button', { class: 'linkish', type: 'button', onclick: () => openPage(p.slug) }, p.name), h('div', { class: 'cell-sub' }, `/vote/${p.slug}`),
        isAdmin() ? h('div', { class: 'cell-sub' }, `Owner: ${p.ownerName || (p.owner ? 'Deleted account' : 'Admins only')}`) : null),
      h('td', {}, h('span', { class: 'pill' + (p.published ? ' live' : '') }, p.published ? 'Live' : 'Draft')),
      h('td', { class: 'num' }, String(p.awardCount),
        ((n) => h('div', { class: 'cell-sub' }, `${n} nomination${n === 1 ? '' : 's'}`))((p.awards || []).reduce((n, a) => n + (a.nominations || 0), 0))),
      h('td', { class: nd.cls }, nd.text, nd.sub ? h('div', { class: 'cell-sub' }, nd.sub) : null),
      h('td', { class: 'num' }, p.badgeCount ? `${p.badgesShown} of ${p.badgeCount}` : '—', p.badgeCount ? h('div', { class: 'cell-sub' }, 'shown') : null),
      h('td', { title: p.updatedAt ? fmtDateTime(p.updatedAt) : '' }, p.updatedAt ? relTime(p.updatedAt) : '—'),
      h('td', {}, h('div', { class: 'actions' },
        h('button', { class: 'btn btn-sm', type: 'button', onclick: () => openPage(p.slug) }, 'Edit'),
        h('button', { class: 'btn btn-sm btn-quiet', type: 'button', onclick: () => copyText(link(p)), title: link(p) }, 'Copy link'),
        isAdmin() ? h('button', { class: 'btn btn-sm btn-quiet', type: 'button', onclick: () => copyToUser(p), title: 'Copy this page to another user' }, 'Copy to user') : null,
        p.published ? h('a', { class: 'btn btn-sm btn-quiet', href: link(p), target: '_blank', rel: 'noopener' }, 'Open')
          : h('span', { class: 'btn btn-sm btn-quiet is-placeholder', 'aria-hidden': 'true' }, 'Open'))));
  });

  const filters = pages.length > 4 ? h('div', { class: 'dash-filters' },
    h('input', { type: 'search', id: 'dash-search', placeholder: 'Search pages or awards', value: df.q, 'aria-label': 'Search vote pages',
      oninput: (e) => { df.q = e.target.value; renderDashboard(); const s = $('#dash-search'); s.focus(); s.setSelectionRange(s.value.length, s.value.length); } }),
    h('div', { class: 'seg seg-field', role: 'group', 'aria-label': 'Status' },
      [['all', 'All'], ['live', 'Live'], ['draft', 'Drafts']].map(([v, t]) => h('button', { type: 'button', 'aria-pressed': String(df.status === v), onclick: () => { df.status = v; renderDashboard(); } }, t)))) : null;
  const table = h('section', { class: 'dash-card' },
    h('div', { class: 'dash-card-head' }, h('h2', {}, 'Vote pages'), filters),
    shown.length ? null : h('p', { class: 'sec-help' }, 'No pages match. Clear the search or pick All.'),
    h('div', { class: 'table-wrap' },
      h('table', { class: 'dash-table' },
        h('thead', {}, h('tr', {}, ['Page', 'Status', 'Awards', 'Next deadline', 'Badges', 'Last saved', ''].map((t) => h('th', { scope: 'col' }, t)))),
        h('tbody', {}, rows))));

  el.replaceChildren(...[hero, tiles, soonBox, closedBox, table].filter(Boolean), // the boxes are null when there's nothing in them
    h('p', { class: 'dash-note' }, 'Votes are cast on each award show’s own ballot site, so vote counts aren’t available here.'));
}

// Opens a page on the tab holding one section, with that section open and in view (e.g. "Awards history").
async function openPageAt(slug, sectionTitle) {
  state.tab = SECTIONS.find((sec) => sec.title === sectionTitle)?.tab || 'content';
  if (isSimple()) state.tab = 'content';
  openSections.add(sectionTitle);
  await openPage(slug);
  if (state.loadedSlug !== slug) return; // stayed put (unsaved changes)
  const sec = [...document.querySelectorAll('#sections details.sec')].find((d) => d.querySelector('.sec-title')?.textContent === sectionTitle);
  if (!sec) return;
  sec.open = true;
  // scroll it to just under the sticky page header
  const ed = $('#editor'), head = document.querySelector('.ed-head');
  ed.scrollTo({ top: ed.scrollTop + sec.getBoundingClientRect().top - ed.getBoundingClientRect().top - (head?.offsetHeight || 0) - 8, behavior: 'smooth' });
}

async function save() {
  if (!state.page || state.saving) return;
  state.saving = true;
  const b = $('#save');
  b.disabled = true;
  b.textContent = 'Saving…';
  b.classList.add('is-saving');
  try {
    await refreshBadgePictures(); // the vote page uses each badge's stored picture, so bring them all up to date
    const sent = JSON.stringify(state.page);
    const put = (extra) => api('PUT', '/pages/' + encodeURIComponent(state.loadedSlug), { ...state.page, __look: [...state.look], ...extra });
    const { page } = await put().catch((e) => {
      // Saved from somewhere else since it was opened here (another person, or another tab).
      if (!e.stale) throw e;
      if (confirm('This page was saved by someone else, or in another tab, since you opened it.\n\nOK: save yours and replace their changes.\nCancel: keep theirs. Your changes stay here, unsaved.')) return put({ __replace: true });
      throw new Error('Not saved. Copy anything you want to keep, then use Discard changes to see the latest version.');
    });
    state.loadedSlug = page.slug;
    if (JSON.stringify(state.page) === sent) {
      state.page = page;
      state.dirty = false;
      state.look.clear();
    } else {
      // Changes were made while saving: keep them (still unsaved), take only what the server set.
      Object.assign(state.page, { createdAt: page.createdAt, updatedAt: page.updatedAt, owner: page.owner });
      state.dirty = true;
    }
    try { history.replaceState(null, '', '#' + page.slug); } catch {}
    await loadList();
    renderEditor();
    toast(page.published ? 'Saved. The public link is live.' : 'Saved as draft');
  } catch (e) {
    toast(e.message, true);
  } finally {
    state.saving = false;
    $('#save')?.classList.remove('is-saving');
    updateDirtyUi(); // "Save" while there are changes, "Saved" once there aren't
  }
}

// ---------- new page: templates ----------
// "+ New page" opens a picker: a blank page, or one of the ready-made templates (lib/templates.js),
// each shown as a small live preview of the real vote page.
const THUMB_W = 1280, THUMB_H = 900; // the preview is drawn at desktop size, then scaled down to the card

async function openNewPage() {
  if (!leaveOk()) return;
  let templates = [];
  try { templates = (await api('GET', '/templates')).templates; } catch (e) { toast(e.message, true); }

  const pick = (body) => { dlg.close(); createPage(body); };
  const thumbs = [];
  const card = (t) => {
    const frame = h('iframe', { title: '', tabindex: '-1', 'aria-hidden': 'true', loading: 'lazy' });
    const box = h('div', { class: 'tpl-thumb' }, frame, h('span', { class: 'tpl-loading' }, 'Loading preview…'));
    thumbs.push(box);
    // the real vote page for this template, rendered by the server like the editor's preview
    api('POST', '/preview', t.page).then((r) => {
      if (r.url) { frame.src = r.url; frame.addEventListener('load', () => box.classList.add('is-ready'), { once: true }); }
    }).catch(() => {});
    const swatches = [t.page.theme.background, t.page.theme.surface, ...t.page.awards.map((a) => a.color)].slice(0, 5);
    return h('button', { class: 'tpl-card', type: 'button', onclick: () => pick({ template: t.id, slug: t.id }) },
      box,
      h('span', { class: 'tpl-body' },
        h('span', { class: 'tpl-name' }, t.name,
          h('span', { class: 'tpl-swatches', 'aria-hidden': 'true' }, swatches.map((c) => h('span', { style: `background:${c}` })))),
        h('span', { class: 'tpl-desc' }, t.description),
        h('span', { class: 'tpl-meta' }, [t.page.design.headingFont, `${t.page.awards.length} award${t.page.awards.length === 1 ? '' : 's'}`].join(' · '))));
  };
  const blank = h('button', { class: 'tpl-card tpl-blank', type: 'button', onclick: () => pick({ slug: 'new-award' }) },
    h('span', { class: 'tpl-thumb' }, h('span', { class: 'tpl-plus', 'aria-hidden': 'true' }, '+')),
    h('span', { class: 'tpl-body' },
      h('span', { class: 'tpl-name' }, 'Blank page'),
      h('span', { class: 'tpl-desc' }, 'The default dark and gold look with one award and placeholder text. Fill everything in yourself.')));

  const dlg = h('dialog', { class: 'dlg tpl-dlg', 'aria-labelledby': 'tpl-h' },
    h('div', { class: 'tpl-head' },
      h('div', {}, h('h2', { id: 'tpl-h' }, 'Start a new page'),
        h('p', { class: 'sec-help' }, 'Pick a template to start from. Everything in it (text, colors, fonts, awards) can be changed afterwards. The page starts as a draft.')),
      h('button', { class: 'btn btn-quiet btn-sm', type: 'button', onclick: () => dlg.close(), 'aria-label': 'Close' }, '✕')),
    h('div', { class: 'tpl-grid' }, blank, templates.map(card)));

  // scale each preview to its card
  const fit = () => thumbs.forEach((box) => {
    const f = box.querySelector('iframe');
    if (f) f.style.transform = `scale(${box.clientWidth / THUMB_W})`;
  });
  const ro = new ResizeObserver(fit);
  dlg.addEventListener('close', () => { ro.disconnect(); dlg.remove(); });
  document.body.append(dlg);
  dlg.showModal();
  thumbs.forEach((b) => ro.observe(b));
  fit();
  dlg.querySelector('.tpl-card')?.focus();
}

async function createPage(body = {}) {
  if (!leaveOk()) return;
  try {
    let { page } = await api('POST', '/pages', body);
    // A template's badges are drawn here in the browser, then saved, so they show on the page right away.
    if ((page.badges || []).some((b) => b.show && !b.png)) {
      await refreshBadgePictures(page.badges);
      page = (await api('PUT', '/pages/' + encodeURIComponent(page.slug), page)).page;
    }
    await loadList();
    state.dirty = false;
    openSections.add('Link & status'); openSections.add('Award');
    await openPage(page.slug, { force: true });
    toast(body.copyFrom ? 'Copy made as a draft' : body.template ? 'New draft page made from the template. Make it yours!' : 'New draft page made');
  } catch (e) { toast(e.message, true); }
}

function duplicate() {
  if (state.dirty) { toast('Save your changes first, then duplicate.', true); return; }
  createPage({ copyFrom: state.loadedSlug, slug: state.loadedSlug + '-copy' });
}

async function remove() {
  const slug = state.loadedSlug;
  if (!confirm(`Delete "${pageTitleOf(state.page)}"? Its public link (/vote/${slug}) will stop working. This can't be undone.`)) return;
  try {
    await api('DELETE', '/pages/' + encodeURIComponent(slug));
    state.dirty = false;
    await showDashboard({ force: true });
    toast('Page deleted');
  } catch (e) { toast(e.message, true); }
}

$('#new-page').addEventListener('click', openNewPage);
$('#show-editor').addEventListener('click', () => setEditorHidden(false));
$('#nav-dashboard').addEventListener('click', () => { if (state.view !== 'dashboard') showDashboard(); });
$('#nav-history').addEventListener('click', () => { if (state.view !== 'history') showHistory(); });
$('#nav-badges').addEventListener('click', () => { if (state.view !== 'badges') showBadges(); });
$('#nav-users').addEventListener('click', () => { if (state.view !== 'users') showUsers(); });
$('#nav-assets').addEventListener('click', () => { if (state.view !== 'assets') showAssets(); });
$('#change-pw').addEventListener('click', changeOwnPassword);
// Vote pages: fold the list of pages open or closed (remembered in this browser).
function setPagesOpen(open) {
  $('#nav-pages').setAttribute('aria-expanded', String(open));
  $('#pages-panel').hidden = !open;
  try { localStorage.setItem('apb-pages-open', open ? '1' : '0'); } catch {}
}
$('#nav-pages').addEventListener('click', () => setPagesOpen($('#nav-pages').getAttribute('aria-expanded') !== 'true'));
try { if (localStorage.getItem('apb-pages-open') === '0') setPagesOpen(false); } catch {}
addEventListener('hashchange', () => {
  let slug = ''; try { slug = decodeURIComponent(location.hash.slice(1)); } catch {}
  if (!slug) { if (state.view !== 'dashboard') showDashboard(); return; }
  if (slug !== state.loadedSlug && state.pages.some((p) => p.slug === slug)) openPage(slug);
});
addEventListener('beforeunload', (e) => { if (state.dirty || state.histDirty) { e.preventDefault(); e.returnValue = ''; } });
addEventListener('keydown', (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') { e.preventDefault(); if (state.view === 'history') { if (state.histDirty) saveHistory(); } else if (state.dirty) save(); }
});

// ---------- accounts ----------
const isAdmin = () => state.me?.level === 'admin';
// Simple mode: only the Fields tab. Advanced: design, badges and the page's awards history settings too.
// Admins decide which Users may use Advanced (Users screen); everyone else always gets Simple.
const canAdvanced = () => isAdmin() || !!state.me?.advanced;
const isSimple = () => !canAdvanced() || state.mode === 'simple';
function applyMode() {
  const simple = isSimple();
  const sw = $('#mode-switch');
  sw.hidden = !canAdvanced();
  sw.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.mode === (simple ? 'simple' : 'advanced'))));
  $('#nav-badges').hidden = simple;
  document.body.classList.toggle('simple-mode', simple);
  if (simple) {
    if (state.view === 'badges') enterView('editor');
    if (state.tab !== 'content') state.tab = 'content';
  }
  if (state.view) setPageHeader(state.view);
  if (state.page && (state.view === 'editor' || state.view === 'badges')) renderEditor();
  if (state.view === 'dashboard' && state.pages) renderDashboard();
}
function setMode(mode) {
  if (!canAdvanced() || state.mode === mode) return;
  state.mode = mode;
  try { localStorage.setItem('apb-mode', mode); } catch {}
  applyMode();
  toast(mode === 'simple' ? 'Simple mode: just the fields' : 'Advanced mode: every setting');
}
$('#mode-switch').addEventListener('click', (e) => { const b = e.target.closest('button[data-mode]'); if (b) setMode(b.dataset.mode); });
const LEVEL_TEXT = { admin: 'Admin', user: 'User' };

// Top bar: who is signed in. Admin-only parts of the builder show or hide from here.
function showMe() {
  const me = state.me;
  if (!me) return;
  $('#me-name').textContent = me.name || me.username;
  $('#me-avatar').textContent = (me.name || me.username || '?').trim().charAt(0).toUpperCase();
  $('#admin-label').hidden = !(me.level === 'admin');
  $('#me-level').textContent = me.owner ? 'Owner \u00b7 Admin' : LEVEL_TEXT[me.level];
  $('#me-level').classList.toggle('is-admin', me.level === 'admin');
  $('#me').hidden = false;
  $('#change-pw').hidden = !!me.owner; // the owner's login lives in .env
  $('#nav-users').hidden = !isAdmin();
  applyMode();
}

function randomPassword() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (b) => chars[b % chars.length]).join('');
}

// A small dialog asking for a password. Resolves to { current, password } or null if cancelled.
function passwordDialog({ title, intro, needCurrent = false, offerGenerate = false, submitText = 'Save' }) {
  return new Promise((resolve) => {
    const cur = needCurrent ? h('input', { id: 'pw-current', type: 'password', autocomplete: 'current-password', required: true }) : null;
    const pw = h('input', { id: 'pw-new', type: 'password', autocomplete: 'new-password', required: true, minLength: state.minPassword });
    const err = h('p', { class: 'dlg-error', role: 'alert', hidden: true });
    const showBtn = h('button', { class: 'btn btn-sm btn-quiet', type: 'button', onclick: () => { pw.type = pw.type === 'password' ? 'text' : 'password'; showBtn.textContent = pw.type === 'password' ? 'Show' : 'Hide'; } }, 'Show');
    const form = h('form', { method: 'dialog', class: 'dlg-form' },
      h('h2', {}, title),
      intro ? h('p', { class: 'sec-help' }, intro) : null,
      cur ? h('label', { class: 'field', for: 'pw-current' }, h('span', {}, 'Current password'), cur) : null,
      h('label', { class: 'field', for: 'pw-new' }, h('span', {}, 'New password'),
        h('div', { class: 'pw-row' }, pw, showBtn,
          offerGenerate ? h('button', { class: 'btn btn-sm', type: 'button', onclick: () => { pw.value = randomPassword(); pw.type = 'text'; showBtn.textContent = 'Hide'; pw.select(); } }, 'Generate') : null),
        h('small', {}, `At least ${state.minPassword} characters.`)),
      err,
      h('div', { class: 'dlg-actions' },
        h('button', { class: 'btn btn-quiet', type: 'button', onclick: () => { dlg.close(); } }, 'Cancel'),
        h('button', { class: 'btn btn-primary', type: 'submit' }, submitText)));
    const dlg = h('dialog', { class: 'dlg' }, form);
    let result = null;
    form.addEventListener('submit', (e) => {
      if (pw.value.length < state.minPassword) { e.preventDefault(); err.textContent = `Use at least ${state.minPassword} characters.`; err.hidden = false; return; }
      result = { current: cur ? cur.value : undefined, password: pw.value };
    });
    dlg.addEventListener('close', () => { dlg.remove(); resolve(result); });
    document.body.append(dlg);
    dlg.showModal();
    (cur || pw).focus();
  });
}

async function changeOwnPassword() {
  const r = await passwordDialog({ title: 'Change your password', needCurrent: true, intro: 'Other browsers signed in to your account will be logged out.' });
  if (!r) return;
  try { await api('PUT', '/me/password', { current: r.current, password: r.password }); toast('Password changed'); }
  catch (e) { toast(e.message, true); }
}

async function loadUsers() {
  const r = await api('GET', '/users');
  state.users = r.users;
  state.minPassword = r.minPassword || state.minPassword;
}

async function showUsers({ force = false } = {}) {
  if (!isAdmin()) return;
  if (!force && !leaveOk()) return;
  state.creds = null;
  state.page = null;
  state.loadedSlug = null;
  state.dirty = false;
  try { history.replaceState(null, '', location.pathname); } catch {}
  setView('users');
  renderList();
  try { await loadUsers(); } catch (e) { toast(e.message, true); }
  renderUsers();
}

async function updateUser(u, changes, okText) {
  try {
    await api('PUT', '/users/' + u.id, changes);
    await loadUsers();
    renderUsers();
    toast(okText);
    return true;
  } catch (e) { toast(e.message, true); renderUsers(); return false; }
}

function renderUsers() {
  const el = $('#users-view');
  const head = h('div', { class: 'dash-head' },
    h('div', {}, h('h1', {}, 'Users'),
      h('p', {}, 'Who can log in to the builder.')));

  const levels = h('div', { class: 'level-help' },
    h('div', {}, h('span', { class: 'level-tag is-admin' }, 'Admin'), h('span', {}, 'Everything, plus deleting vote pages and managing users.')),
    h('div', {}, h('span', { class: 'level-tag' }, 'User'), h('span', {}, 'Makes and edits vote pages, badges and the awards history, and can publish. Can’t delete pages or see this screen.')),
    h('div', {}, h('span', { class: 'level-tag mode-tag' }, 'Advanced'), h('span', {}, 'Simple mode shows only the Fields tab, plus Match a site’s look. Advanced mode adds Design, Badges and each page’s History settings. Admins always have Advanced; tick it for Users who should too.')));

  // --- add an account ---
  const nu = { username: '', name: '', password: '', level: 'user', advanced: false };
  const pw = h('input', { id: 'nu-password', type: 'text', autocomplete: 'new-password', spellcheck: false, oninput: (e) => (nu.password = e.target.value) });
  const levelSeg = h('div', { class: 'seg seg-field', role: 'group', 'aria-label': 'Level' },
    ['user', 'admin'].map((l) => h('button', { type: 'button', 'data-level': l, 'aria-pressed': String(nu.level === l),
      onclick: (e) => { nu.level = l; levelSeg.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.level === l))); advField.hidden = l === 'admin'; } }, LEVEL_TEXT[l])));
  const advField = h('label', { class: 'check user-adv' },
    h('input', { type: 'checkbox', onchange: (e) => (nu.advanced = e.target.checked) }),
    h('span', {}, 'Enable Advanced mode', h('small', {}, 'Design, Badges and page History settings. Without it they only get the Fields tab and Match a site’s look.')));
  const add = h('form', { class: 'dash-card user-add', onsubmit: async (e) => {
      e.preventDefault();
      const btn = e.target.querySelector('button[type=submit]');
      btn.disabled = true;
      try {
        const { user } = await api('POST', '/users', nu);
        state.creds = { title: `Account ready for ${user.username}`, username: user.username, password: nu.password, level: user.level };
        await loadUsers();
        renderUsers();
        $('#creds-copy')?.focus();
      } catch (err) { toast(err.message, true); btn.disabled = false; }
    } },
    h('h2', {}, 'Add an account'),
    h('div', { class: 'user-add-grid' },
      h('label', { class: 'field', for: 'nu-username' }, h('span', {}, 'Username'),
        h('input', { id: 'nu-username', type: 'text', autocomplete: 'off', autocapitalize: 'none', spellcheck: false, required: true, placeholder: 'e.g. jamie', maxLength: 40,
          oninput: (e) => { const v = e.target.value.toLowerCase().replace(/\s+/g, ''); if (v !== e.target.value) e.target.value = v; nu.username = v; } }),
        h('small', {}, 'Lowercase letters, numbers, dots, dashes, underscores or @.')),
      h('label', { class: 'field', for: 'nu-name' }, h('span', {}, 'Name (optional)'),
        h('input', { id: 'nu-name', type: 'text', autocomplete: 'off', placeholder: 'e.g. Jamie Cruz', oninput: (e) => (nu.name = e.target.value) })),
      h('label', { class: 'field', for: 'nu-password' }, h('span', {}, 'Password'),
        h('div', { class: 'pw-row' }, pw,
          h('button', { class: 'btn btn-sm', type: 'button', onclick: () => { pw.value = nu.password = randomPassword(); pw.select(); } }, 'Generate')),
        h('small', {}, `At least ${state.minPassword} characters. You can copy it after adding the account.`)),
      h('div', { class: 'field' }, h('span', { class: 'field-label' }, 'Level'), levelSeg, advField)),
    h('div', {}, h('button', { class: 'btn btn-primary', type: 'submit' }, 'Add account')));

  // --- accounts table ---
  const rows = state.users.map((u) => {
    const self = u.id === state.me.id;
    const levelCell = u.owner
      ? h('span', { class: 'level-tag is-admin' }, 'Admin')
      : h('select', { 'aria-label': `Level for ${u.username}`, disabled: self,
          title: self ? 'Ask another admin to change your own level' : null,
          onchange: (e) => {
            const l = e.target.value;
            if (!confirm(`Make ${u.username} ${l === 'admin' ? 'an Admin' : 'a User'}?`)) { e.target.value = u.level; return; }
            updateUser(u, { level: l }, `${u.username} is now ${l === 'admin' ? 'an Admin' : 'a User'}`);
          } },
          ['admin', 'user'].map((l) => h('option', { value: l, selected: u.level === l }, LEVEL_TEXT[l])));
    // Which builder mode this account gets: a two-way switch for Users, fixed for Admins.
    const modeCell = u.level === 'admin'
      ? h('span', { class: 'mode-fixed', title: 'Admins always have every setting' }, h('span', { class: 'level-tag mode-tag' }, 'Advanced'), h('small', {}, 'always'))
      : h('div', { class: 'seg seg-field mode-seg', role: 'group', 'aria-label': `Builder mode for ${u.username}` },
          [[false, 'Simple'], [true, 'Advanced']].map(([adv, text]) => h('button', {
            type: 'button', 'aria-pressed': String(!!u.advanced === adv),
            title: adv ? 'Fields, Design, History and Badges' : 'Only the Fields tab',
            onclick: () => { if (!!u.advanced !== adv) updateUser(u, { advanced: adv }, adv ? `Advanced mode enabled for ${u.username}` : `${u.username} now has Simple mode only`); },
          }, text)));
    const actions = u.owner ? h('span', { class: 'muted-note' }, 'Set in .env')
      : h('div', { class: 'actions' },
        h('button', { class: 'btn btn-sm', type: 'button', onclick: async () => {
            const r = await passwordDialog({ title: `New password for ${u.username}`, offerGenerate: true, submitText: 'Set password',
              intro: self ? 'Your other browsers will be logged out.' : `${u.username} will be logged out and needs the new password to log in again.` });
            if (!r) return;
            const ok = await updateUser(u, { password: r.password }, `Password changed for ${u.username}`);
            if (ok && !self) { state.creds = { title: `New password for ${u.username}`, username: u.username, password: r.password, level: u.level }; renderUsers(); $('#creds-copy')?.focus(); }
          } }, 'Reset password'),
        self ? null : h('button', { class: 'btn btn-sm btn-quiet', type: 'button', onclick: () => {
            if (!u.disabled && !confirm(`Turn off ${u.username}'s account? They'll be logged out and can't log in until it's turned back on.`)) return;
            updateUser(u, { disabled: !u.disabled }, u.disabled ? `${u.username} can log in again` : `${u.username} is turned off`);
          } }, u.disabled ? 'Turn on' : 'Turn off'),
        self ? null : h('button', { class: 'btn btn-sm btn-danger', type: 'button', onclick: async () => {
            if (!confirm(`Delete ${u.username}'s account? They'll be logged out right away. Their pages and edits stay. This can't be undone.`)) return;
            try { await api('DELETE', '/users/' + u.id); await loadUsers(); renderUsers(); toast(`${u.username} deleted`); }
            catch (e) { toast(e.message, true); }
          } }, 'Delete'));
    return h('tr', { class: u.disabled ? 'is-off' : '' },
      h('td', {}, h('div', { class: 'cell-main' },
        h('strong', {}, u.username), self ? h('span', { class: 'you-tag' }, 'You') : null),
        u.owner ? h('div', { class: 'cell-sub' }, 'Owner, from the .env file') : u.name ? h('div', { class: 'cell-sub' }, u.name) : null),
      h('td', {}, levelCell),
      h('td', {}, modeCell),
      h('td', { class: u.disabled ? 'muted' : '' }, u.disabled ? 'Turned off' : 'Active'),
      h('td', { class: 'muted' }, u.owner ? '—' : u.lastLogin ? relTime(u.lastLogin) : 'Never'),
      h('td', {}, actions));
  });
  const table = h('div', { class: 'dash-card' },
    h('h2', {}, `Accounts (${state.users.length})`),
    h('div', { class: 'table-wrap' }, h('table', { class: 'dash-table users-table' },
      h('thead', {}, h('tr', {}, ['Username', 'Level', 'Builder mode', 'Status', 'Last login', ''].map((t) => h('th', { scope: 'col' }, t)))),
      h('tbody', {}, rows))));

  // Login details just set: shown once, with a button that copies them ready to send.
  const c = state.creds;
  const creds = c ? h('div', { class: 'dash-card creds', role: 'status' },
    h('h2', {}, c.title),
    h('dl', { class: 'creds-list' },
      h('dt', {}, 'Builder'), h('dd', {}, location.origin + '/admin'),
      h('dt', {}, 'Username'), h('dd', {}, c.username),
      h('dt', {}, 'Password'), h('dd', {}, h('code', {}, c.password)),
      h('dt', {}, 'Level'), h('dd', {}, LEVEL_TEXT[c.level] || '')),
    h('p', { class: 'sec-help' }, 'Send these to them in a private message. The password can’t be shown again once you close this.'),
    h('div', { class: 'creds-actions' },
      h('button', { class: 'btn btn-primary', id: 'creds-copy', type: 'button', onclick: async () => {
        const text = `Awards builder: ${location.origin}/admin\nUsername: ${c.username}\nPassword: ${c.password}`;
        try { await navigator.clipboard.writeText(text); toast('Login details copied'); }
        catch { toast('Copy failed. Select the details and copy them by hand.', true); }
      } }, 'Copy login details'),
      h('button', { class: 'btn btn-quiet', type: 'button', onclick: () => { state.creds = null; renderUsers(); } }, 'Done'))) : null;

  const alone = state.users.length === 1
    ? h('p', { class: 'sec-help users-alone' }, 'Only you so far. Add your teammates above: Users for people who build pages, Admin for people who also manage accounts.') : null;
  table.append(alone || '');

  el.replaceChildren(head, levels, creds || '', add, table);
}

// ---------- asset library ----------
// One place for every image. Uploads from any image field land here too, and any field can pick from it.
const FOLDER_TEXT = { logos: 'Logos', badges: 'Badges', screenshots: 'Screenshots', thumbnails: 'Thumbnails', other: 'Other' };
const IMAGE_ACCEPT = 'image/png,image/jpeg,image/webp,image/gif,image/svg+xml';

function fmtBytes(n) { return n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`; }

async function loadAssets() {
  const r = await api('GET', '/assets');
  state.assets = r.assets;
  state.assetFolders = r.folders;
  state.assetsInline = r.inline;
  return r.assets;
}

function readFile(f) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = () => reject(new Error(`Could not read ${f.name}.`));
    r.readAsDataURL(f);
  });
}

// Uploads files into the library. Returns the assets (an identical image already there is reused).
async function uploadAssets(files, folder = 'other') {
  const out = [];
  let reused = 0;
  for (const f of files) {
    if (f.size > MAX_IMAGE_BYTES) { toast(`${f.name} is over 2 MB. Use a smaller image.`, true); continue; }
    try {
      const r = await api('POST', '/assets', { data: await readFile(f), name: f.name, folder });
      if (r.existing) reused++;
      out.push(r.asset);
    } catch (e) { toast(`${f.name}: ${e.message}`, true); }
  }
  if (out.length) toast(reused === out.length ? 'Already in the library: reusing it' : `Added to the library${reused ? ` (${reused} already there)` : ''}`);
  return out;
}

// A file picker that resolves with the chosen files (none if cancelled).
function chooseFiles({ multiple = false } = {}) {
  return new Promise((resolve) => {
    const input = h('input', { type: 'file', accept: IMAGE_ACCEPT, multiple, hidden: true });
    input.addEventListener('change', () => { resolve([...input.files]); input.remove(); });
    input.addEventListener('cancel', () => { resolve([]); input.remove(); });
    document.body.append(input);
    input.click();
  });
}

// Which library folder an image field's uploads go to.
function folderFor(path) {
  if (/steps\.\d+\.images$/.test(path)) return 'screenshots';
  if (/badges\.\d+\.image$/.test(path) || /(^|\.)badge$/.test(path)) return 'badges';
  if (/thumb$/.test(path)) return 'thumbnails';
  return 'logos';
}

// The library in a dialog: resolves with the chosen image's address, or null.
async function pickAsset({ folder = '', title = 'Choose an image' } = {}) {
  try { await loadAssets(); } catch (e) { toast(e.message, true); return null; }
  return new Promise((resolve) => {
    let result = null, q = '', f = folder && state.assets.some((a) => a.folder === folder) ? folder : '';
    const grid = h('div', { class: 'asset-pick-grid' });
    const draw = () => {
      const list = state.assets.filter((a) => (!f || a.folder === f) && (!q || a.name.toLowerCase().includes(q)))
        .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
      grid.replaceChildren(...(list.length ? list.map((a) => h('button', { class: 'asset-pick', type: 'button', title: a.name,
          onclick: () => { result = a.url; dlg.close(); } },
          h('span', { class: 'asset-img' }, h('img', { src: a.url, alt: '', loading: 'lazy' })),
          h('span', { class: 'asset-pick-name' }, a.name)))
        : [h('p', { class: 'sec-help' }, state.assets.length ? 'Nothing matches. Try All or clear the search.' : 'The library is empty. Upload an image to start it.')]));
      seg.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.f === f)));
    };
    const seg = h('div', { class: 'seg seg-field', role: 'group', 'aria-label': 'Folder' },
      [['', 'All'], ...state.assetFolders.map((x) => [x, FOLDER_TEXT[x] || x])].map(([v, t]) =>
        h('button', { type: 'button', 'data-f': v, onclick: () => { f = v; draw(); } }, t)));
    const dlg = h('dialog', { class: 'dlg asset-dlg', 'aria-labelledby': 'asset-dlg-h' },
      h('div', { class: 'tpl-head' },
        h('div', {}, h('h2', { id: 'asset-dlg-h' }, title), h('p', { class: 'sec-help' }, 'Pick an image from the library, or upload a new one.')),
        h('button', { class: 'btn btn-quiet btn-sm', type: 'button', 'aria-label': 'Close', onclick: () => dlg.close() }, '✕')),
      h('div', { class: 'asset-tools' },
        h('input', { type: 'search', placeholder: 'Search images', 'aria-label': 'Search images', oninput: (e) => { q = e.target.value.trim().toLowerCase(); draw(); } }),
        seg,
        h('button', { class: 'btn btn-sm btn-primary', type: 'button', onclick: async () => {
          const files = await chooseFiles();
          if (!files.length) return;
          const [a] = await uploadAssets(files, folder || 'other');
          if (a) { result = a.url; dlg.close(); }
        } }, 'Upload new')),
      grid);
    dlg.addEventListener('close', () => { dlg.remove(); resolve(result); });
    document.body.append(dlg);
    draw();
    dlg.showModal();
  });
}

// The controls under an image field: Upload (into the library), Library, Remove.
function imageControls(val, set, folder, label) {
  return [
    h('button', { class: 'btn btn-sm', type: 'button', onclick: async () => {
      const files = await chooseFiles();
      if (!files.length) return;
      const [a] = await uploadAssets(files, folder);
      if (a) set(a.url);
    } }, val ? 'Replace' : 'Upload'),
    h('button', { class: 'btn btn-sm btn-quiet', type: 'button', title: 'Pick an image already in the library', onclick: async () => {
      const url = await pickAsset({ folder, title: label });
      if (url) set(url);
    } }, 'Library'),
    val ? h('button', { class: 'btn btn-sm btn-quiet', type: 'button', onclick: () => set(null) }, 'Remove') : null,
  ];
}

// ---- Assets screen ----
async function showAssets({ force = false } = {}) {
  if (!force && !leaveOk()) return;
  state.page = null;
  state.loadedSlug = null;
  state.dirty = false;
  try { history.replaceState(null, '', location.pathname); } catch {}
  setView('assets');
  renderList();
  try { await loadAssets(); } catch (e) { toast(e.message, true); }
  renderAssets();
}

async function saveAsset(a, changes) {
  try { Object.assign(a, (await api('PUT', '/assets/' + a.id, changes)).asset); toast('Saved'); }
  catch (e) { toast(e.message, true); }
}

function renderAssets() {
  const el = $('#assets-view');
  const f = state.assetFilter;
  const all = state.assets || [];
  const q = f.q.trim().toLowerCase();
  const shown = all.filter((a) => (!f.folder || a.folder === f.folder)
      && (!q || [a.name, ...a.usedBy.map((u) => u.name)].join(' ').toLowerCase().includes(q))
      && (f.use === 'all' || (f.use === 'unused') === !a.usedBy.length))
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  const totalSize = all.reduce((n, a) => n + a.size, 0);

  const upload = async () => {
    const files = await chooseFiles({ multiple: true });
    if (!files.length) return;
    await uploadAssets(files, f.folder || 'other');
    await loadAssets();
    renderAssets();
  };
  const head = h('div', { class: 'dash-head' },
    h('div', {}, h('h1', {}, 'Assets'),
      h('p', {}, 'Every image in one place: award logos, badges, screenshots and scene thumbnails. Upload once, then pick it from any image field with Library.')),
    h('button', { class: 'btn btn-primary', type: 'button', onclick: upload }, '+ Upload images'));

  // Images saved before the library existed are still inside their pages: offer to move them in.
  const inline = isAdmin() && state.assetsInline ? h('div', { class: 'dash-card asset-collect' },
    h('div', {}, h('strong', {}, `${state.assetsInline} image${state.assetsInline === 1 ? ' is' : 's are'} still stored inside pages or the awards history`),
      h('p', { class: 'sec-help' }, 'Move them into the library so they show up here and can be reused. Pages look exactly the same afterwards.')),
    h('button', { class: 'btn', type: 'button', onclick: async (e) => {
      if (!confirm(`Move ${state.assetsInline} image${state.assetsInline === 1 ? '' : 's'} into the asset library? Pages and the awards history will point to the library copies. Nothing changes on the live pages.`)) return;
      e.target.disabled = true; e.target.textContent = 'Moving…';
      try {
        const r = await api('POST', '/assets/collect', {});
        await loadAssets();
        await loadHistory();
        renderAssets();
        toast(`Moved ${r.moved} image${r.moved === 1 ? '' : 's'} into the library${r.failed ? ` (${r.failed} couldn't be moved)` : ''}`);
      } catch (err) { toast(err.message, true); e.target.disabled = false; }
    } }, 'Move into library')) : null;

  const count = (v) => all.filter((a) => a.folder === v).length;
  const tools = h('div', { class: 'hist-tools' },
    h('input', { id: 'asset-search', type: 'search', placeholder: 'Search by name or where it’s used', value: f.q, 'aria-label': 'Search assets',
      oninput: (e) => { f.q = e.target.value; renderAssets(); const s = $('#asset-search'); s.focus(); s.setSelectionRange(s.value.length, s.value.length); } }),
    h('div', { class: 'seg seg-field', role: 'group', 'aria-label': 'Folder' },
      [['', `All ${all.length}`], ...(state.assetFolders || []).map((x) => [x, `${FOLDER_TEXT[x]} ${count(x)}`])].map(([v, t]) =>
        h('button', { type: 'button', 'aria-pressed': String(f.folder === v), onclick: () => { f.folder = v; renderAssets(); } }, t))),
    h('select', { class: 'hist-show-filter', 'aria-label': 'Usage', onchange: (e) => { f.use = e.target.value; renderAssets(); } },
      [['all', 'Used and unused'], ['used', 'In use'], ['unused', 'Not used anywhere']].map(([v, t]) => h('option', { value: v, selected: f.use === v }, t))),
    h('span', { class: 'hist-count' }, `${all.length} image${all.length === 1 ? '' : 's'} · ${fmtBytes(totalSize)}`));

  const card = (a) => {
    const where = a.usedBy;
    return h('article', { class: 'asset-card' },
      h('a', { class: 'asset-img', href: a.url, target: '_blank', rel: 'noopener', title: 'Open full size' }, h('img', { src: a.url, alt: '', loading: 'lazy' })),
      h('div', { class: 'asset-body' },
        h('input', { class: 'asset-name', value: a.name, 'aria-label': 'Image name', maxLength: 80,
          onchange: (e) => saveAsset(a, { name: e.target.value }) }),
        h('div', { class: 'asset-meta' },
          h('select', { 'aria-label': 'Folder', onchange: async (e) => { await saveAsset(a, { folder: e.target.value }); renderAssets(); } },
            (state.assetFolders || []).map((x) => h('option', { value: x, selected: a.folder === x }, FOLDER_TEXT[x]))),
          h('span', {}, [a.ext.toUpperCase(), a.width ? `${a.width}×${a.height}` : '', fmtBytes(a.size)].filter(Boolean).join(' · '))),
        h('div', { class: 'asset-used' + (where.length ? '' : ' is-unused') },
          where.length ? ['Used on ', where.slice(0, 3).map((w, i) => [i ? ', ' : '',
            w.kind === 'page' ? h('button', { class: 'linkish', type: 'button', onclick: () => openPage(w.slug) }, w.name) : h('span', {}, `${w.name} (history)`)]),
            where.length > 3 ? ` and ${where.length - 3} more` : ''] : 'Not used anywhere'),
        h('div', { class: 'asset-actions' },
          h('button', { class: 'btn btn-sm btn-quiet', type: 'button', onclick: () => copyText(new URL(a.shareUrl || a.url, location.origin).href) }, 'Copy link'),
          isAdmin() ? h('button', { class: 'btn btn-sm btn-quiet btn-quiet-danger', type: 'button', disabled: where.length > 0,
            title: where.length ? 'Remove it from the pages that use it first' : 'Delete this image', onclick: async () => {
              if (!confirm(`Delete "${a.name}" from the library? This can't be undone.`)) return;
              try { await api('DELETE', '/assets/' + a.id); state.assets = state.assets.filter((x) => x !== a); renderAssets(); toast('Image deleted'); }
              catch (e) { toast(e.message, true); }
            } }, 'Delete') : null)));
  };

  const body = !all.length
    ? h('div', { class: 'dash-empty asset-drop' },
        h('h2', {}, 'No images yet'),
        h('p', {}, 'Upload award logos, badges, screenshots and scene thumbnails, or drop image files here. Images you upload in any image field land here too.'),
        h('button', { class: 'btn btn-primary', type: 'button', onclick: upload }, '+ Upload images'))
    : shown.length ? h('div', { class: 'asset-grid' }, shown.map(card)) : h('p', { class: 'sec-help' }, 'Nothing matches. Clear the search or pick All.');

  el.replaceChildren(...[head, inline, all.length ? tools : null, body,
    h('p', { class: 'dash-note' }, 'Tip: drop image files anywhere on this screen to upload them. Images are public once a published page uses them.')].filter(Boolean));
}

// Drop files on the Assets screen to upload them.
$('#assets-view').addEventListener('dragover', (e) => { if ([...e.dataTransfer.types].includes('Files')) { e.preventDefault(); $('#assets-view').classList.add('is-dropping'); } });
$('#assets-view').addEventListener('dragleave', (e) => { if (e.target === $('#assets-view')) $('#assets-view').classList.remove('is-dropping'); });
$('#assets-view').addEventListener('drop', async (e) => {
  e.preventDefault();
  $('#assets-view').classList.remove('is-dropping');
  const files = [...e.dataTransfer.files].filter((f) => f.type.startsWith('image/'));
  if (!files.length) return;
  await uploadAssets(files, state.assetFilter.folder || 'other');
  await loadAssets();
  renderAssets();
});

// ---------- start ----------
(async function init() {
  try {
    state.me = (await api('GET', '/me')).me;
    showMe();
    const cfg = await api('GET', '/config');
    state.voteBase = cfg.voteBase;
    state.fonts = cfg.fonts;
    state.newAward = cfg.newAward;
    state.maxAwards = cfg.maxAwards;
    state.newBadge = cfg.newBadge;
    state.maxBadges = cfg.maxBadges;
    state.newHistoryEntry = cfg.newHistoryEntry;
    state.maxHistory = cfg.maxHistory;
    await loadHistory();
    await loadList();
    // Opens on the dashboard, unless the address names a page (e.g. /admin#my-page).
    let wanted = ''; try { wanted = decodeURIComponent(location.hash.slice(1)); } catch {}
    if (state.pages.some((p) => p.slug === wanted)) await openPage(wanted, { force: true });
    else await showDashboard({ force: true });
  } catch (e) { toast(e.message, true); }
})();
