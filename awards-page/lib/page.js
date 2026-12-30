'use strict';
// The page data model: defaults for a new page, validation, and deadline time-zone math.

const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;
const COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const IMAGE_RE = /^data:image\/(?:png|jpeg|webp|gif|svg\+xml);base64,[A-Za-z0-9+/=]+$/;
const MEDIA_RE = /^\/media\/[a-f0-9]{16}\.(?:png|jpg|webp|gif|svg)$/; // an image in the asset library
const AWARD_ID_RE = /^[a-z0-9]{1,24}$/;
const TARGET_RE = /^[a-z0-9]{1,24}:[a-z0-9]{1,24}$/; // "awardId:nominationId"
const LOCAL_DT_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/;
const MAX_STEP_IMAGES = 12; // screenshots under one how-to-vote step
const MAX_IMAGE_CHARS = 2_800_000; // about 2 MB of image once decoded

// Google Fonts offered in the Design tab. `weights` = weights that exist for the font
// (Google rejects requests for weights a font doesn't have); `heading` = weight used for headings.
const FONTS = {
  'Anton':            { weights: [400], heading: 400, fallback: 'Impact,"Arial Narrow",sans-serif' },
  'Bebas Neue':       { weights: [400], heading: 400, fallback: 'Impact,"Arial Narrow",sans-serif' },
  'Oswald':           { weights: [400, 500, 600, 700], heading: 600, fallback: '"Arial Narrow",sans-serif' },
  'Barlow Condensed': { weights: [400, 600, 700, 800, 900], heading: 800, fallback: '"Arial Narrow",sans-serif' },
  'Archivo Black':    { weights: [400], heading: 400, fallback: '"Arial Black",sans-serif' },
  'Playfair Display': { weights: [400, 600, 700, 800, 900], heading: 800, fallback: 'Georgia,serif' },
  'DM Serif Display': { weights: [400], heading: 400, fallback: 'Georgia,serif' },
  'Abril Fatface':    { weights: [400], heading: 400, fallback: 'Georgia,serif' },
  'Space Grotesk':    { weights: [400, 500, 600, 700], heading: 700, fallback: 'system-ui,sans-serif' },
  'Nunito Sans':      { weights: [400, 600, 800, 900], heading: 900, fallback: 'system-ui,-apple-system,"Segoe UI",sans-serif' },
  'Inter':            { weights: [400, 600, 800, 900], heading: 900, fallback: 'system-ui,-apple-system,"Segoe UI",sans-serif' },
  'Montserrat':       { weights: [400, 600, 800, 900], heading: 900, fallback: 'system-ui,sans-serif' },
  'Poppins':          { weights: [400, 600, 800, 900], heading: 800, fallback: 'system-ui,sans-serif' },
  'DM Sans':          { weights: [400, 600, 800, 900], heading: 900, fallback: 'system-ui,sans-serif' },
  'Work Sans':        { weights: [400, 600, 800, 900], heading: 800, fallback: 'system-ui,sans-serif' },
  'Roboto':           { weights: [400, 500, 700, 900], heading: 900, fallback: 'system-ui,sans-serif' },
  'Open Sans':        { weights: [400, 600, 800], heading: 800, fallback: 'system-ui,sans-serif' },
  'Lato':             { weights: [400, 700, 900], heading: 900, fallback: 'system-ui,sans-serif' },
};
const HEADING_FONTS = Object.keys(FONTS);
const BODY_FONTS = ['Nunito Sans', 'Inter', 'Montserrat', 'Poppins', 'DM Sans', 'Work Sans', 'Roboto', 'Open Sans', 'Lato', 'Space Grotesk'];

// Design choices: [allowed values], first = default.
const DESIGN_OPTIONS = {
  headingFont: HEADING_FONTS,
  bodyFont: BODY_FONTS,
  headingCase: ['upper', 'normal'],
  headingSize: ['m', 's', 'l'],
  align: ['left', 'center'],              // the headline, award titles and buttons
  headerAlign: ['left', 'center', 'right'], // the logo in the header bar
  heroLayout: ['right', 'left', 'center', 'none'],
  width: ['normal', 'narrow', 'wide'],
  spacing: ['normal', 'compact', 'roomy'],
  multi: ['tabs', 'stacked'],   // 2+ awards: one at a time (tabs) or all one below the other
  countdownPosition: ['right', 'left', 'top', 'bottom'], // the countdown box: beside, above or below the nominations
  countdownAlign: ['left', 'center', 'right'],           // what's inside the countdown box
  countdownWidth: ['full', 'wide', 'medium', 'narrow'],   // how wide the countdown and nominations boxes are
  nominationsWidth: ['full', 'wide', 'medium', 'narrow'],
  stepsAlign: ['left', 'center', 'right'],               // the step by step guide
  footerAlign: ['split', 'left', 'center', 'right'],     // share strip and bottom badges; split = text on the left, buttons on the right
  badgePlacement: ['top', 'award', 'footer'], // badges: under the top section, inside each award, or at the bottom
};
const DESIGN_DEFAULTS = Object.fromEntries(Object.entries(DESIGN_OPTIONS).map(([k, v]) => [k, v[0]]));

// Fills in any missing or unknown design value with its default (older pages have none).
function designOf(page) {
  const d = { ...((page && page.design) || {}) };
  if (d.heroLayout === 'top') d.heroLayout = 'center'; // old name for the centered logo
  // The steps and footer once followed the headline (no value, or 'page'). Those pages keep the look they had.
  if (d.align === 'center') for (const k of ['stepsAlign', 'footerAlign']) if (!d[k] || d[k] === 'page') d[k] = 'center';
  return Object.fromEntries(Object.entries(DESIGN_OPTIONS).map(([k, allowed]) => [k, allowed.includes(d[k]) ? d[k] : allowed[0]]));
}

// One Google Fonts stylesheet URL for the heading + body fonts.
function fontsUrl(design) {
  const want = new Map();
  const add = (name, ws) => { const s = want.get(name) || new Set(); ws.forEach((w) => s.add(w)); want.set(name, s); };
  add(design.headingFont, [FONTS[design.headingFont].heading]);
  add(design.bodyFont, FONTS[design.bodyFont].weights);
  const fams = [...want].map(([name, ws]) => {
    const list = [...ws].sort((a, b) => a - b);
    const fam = 'family=' + name.replace(/ /g, '+');
    return list.length === 1 && list[0] === 400 ? fam : `${fam}:wght@${list.join(';')}`;
  });
  return `https://fonts.googleapis.com/css2?${fams.join('&')}&display=swap`;
}

function defaults(slug = 'new-award') {
  return {
    slug,
    published: false,
    meta: { pageTitle: 'Vote for us', favicon: null },
    theme: {
      accent: '#D9B25F',
      accentInk: '#1A1408',
      background: '#121014',
      surface: '#1C1920',
      text: '#F3EFF5',
      muted: '#A39DAA',
    },
    design: { ...DESIGN_DEFAULTS },
    header: { show: false, logo: null, logoLink: '' },
    hero: {
      eyebrow: 'Awards season 2027',
      title: 'Cast your vote',
      subtitle: "We're nominated! Fan voting is open now, and it takes about a minute.",
    },
    awards: [defaultAward()],
    badges: [],
    historyDisplay: defaultHistoryDisplay(),
    share: { show: true, text: '', url: '' }, // empty text = "View our nominations here"; empty url = this vote page
  };
}

// One award show on a page. A page can have up to MAX_AWARDS of these.
const MAX_AWARDS = 6;

// One-off award badges (Badges tab): laurel wreath + medal or own emblem + nomination text.
// The builder draws them; `png` is the drawn badge stored for the vote page.
const MAX_BADGES = 12;
// Choice settings: [allowed values], first = default. Older badges get the defaults.
const PART_FINISH = ['match', 'gold', 'silver', 'bronze', 'custom']; // "match" = same as the main finish
const BADGE_OPTIONS = {
  mode: ['medal', 'image'],             // medal drawn from year/logo/lines, or the user's own emblem
  finish: ['gold', 'silver', 'bronze', 'custom'],
  leaves: ['11', '8', '14'],            // leaves per branch
  // laurels
  wreathStyle: ['classic', 'slim', 'round', 'pointed'],  // leaf shape
  wreathShape: ['classic', 'tall', 'short'],             // how far the branches reach around
  wreathWidth: ['normal', 'narrow', 'wide'],             // distance from the center
  leafSize: ['m', 's', 'l'],
  wreathFinish: PART_FINISH,
  // medal
  medalShape: ['circle', 'rosette', 'hexagon', 'shield'],
  medalFinish: PART_FINISH,
  medalFill: ['metal', 'color'],        // inner disc: metal, or a solid color
  yearSize: ['m', 's', 'l', 'xl'],      // medal text sizes: year ...
  titleSize: ['m', 's', 'l', 'xl'],     // ... the medal text / logo in the middle ...
  linesSize: ['m', 's', 'l', 'xl'],     // ... and the two lines (e.g. AWARD / NOMINEE)
  // nomination text
  textStyle: ['metal', 'color'],
  textSize: ['m', 's', 'l'],
  // behind the whole badge
  bgStyle: ['none', 'color'],
};
// Color settings and their defaults.
const BADGE_COLORS = {
  color: '#D9B25F', wreathColor: '#D9B25F', medalColor: '#D9B25F',
  medalBg: '#1C1920', medalTextColor: '#FFFFFF', textColor: '#FFFFFF', bgColor: '#121014',
};
// On/off settings and their defaults.
const BADGE_SWITCHES = { wreath: true, medalRing: true, textOutline: true };
function defaultBadge() {
  return {
    id: '',
    name: 'New badge',
    show: false,
    mode: 'medal',
    year: '2027',
    logo: null,          // logo inside the medal (e.g. the show's white wordmark)
    title: 'Award',      // medal text when there's no logo
    line1: 'AWARD',
    line2: 'NOMINEE',
    image: null,         // own emblem (mode "image")
    text: 'BEST\nCATEGORY',
    // every style setting at its default (main finish "gold", color used when finish is "custom", ...)
    ...Object.fromEntries(Object.entries(BADGE_OPTIONS).filter(([k]) => k !== 'mode').map(([k, v]) => [k, v[0]])),
    ...BADGE_COLORS,
    ...BADGE_SWITCHES,
    font: 'Archivo Black',
    medalFont: 'Montserrat',
    targets: [],         // "next to each award": the nomination rows it sits in, as "awardId:nominationId"
    png: null,
    pngCompact: null,    // same badge without the nomination text (used in nomination rows)
  };
}
function defaultAward() {
  return {
    id: '',              // permanent id, so badges stay with their award when awards are reordered
    name: 'Award',
    fullName: 'Award Show',
    year: '2027',
    color: '#D9B25F',       // this award's accent (tab, labels, buttons)
    ink: '#1A1408',         // text on this award's buttons
    emblem: null,           // large logo shown at the top of the page
    buttonLogo: null,       // small logo inside the award's picker button (2+ awards)
    ballotUrl: 'https://example.com/ballot',
    deadline: '',
    timeZone: 'America/Los_Angeles',
    nominations: [
      { category: 'Category', nominee: 'Nominee name', note: '' },
    ],
    showSteps: true,
    steps: [
      { text: 'Click **Cast your vote** to open the official ballot.', images: [] },
      { text: 'Sign in or create a free account if the ballot asks you to.', images: [] },
      { text: 'Find **your category** and select **our nominee**.', images: [] },
      { text: 'Submit your ballot. Thank you!', images: [] },
    ],
  };
}

// Brings a page saved by an older version up to date:
// one `award` + `hero.emblem` -> `awards: [...]`, and fills in design defaults.
function migrate(p) {
  if (!p || typeof p !== 'object') return p;
  const out = { ...p };
  if (!Array.isArray(out.awards)) {
    const a = out.award || {};
    out.awards = [{
      ...a,
      emblem: a.emblem ?? out.hero?.emblem ?? null,
      color: a.color || out.theme?.accent || '#D9B25F',
      ink: a.ink || out.theme?.accentInk || '#1A1408',
    }];
  }
  delete out.award;
  if (out.hero && 'emblem' in out.hero) { out.hero = { ...out.hero }; delete out.hero.emblem; }
  const awardIds = new Set();
  out.awards = out.awards.map((a, i) => {
    // Awards saved before ids existed get a fixed one from their position (kept once saved).
    let id = AWARD_ID_RE.test(a?.id || '') ? a.id : `a${i + 1}`;
    while (awardIds.has(id)) id = `${id}x`;
    awardIds.add(id);
    // Nominations get permanent ids too (badges can sit next to one).
    const nomIds = new Set();
    const nominations = (Array.isArray(a?.nominations) ? a.nominations : []).map((n, j) => {
      let nid = AWARD_ID_RE.test(n?.id || '') ? n.id : `n${j + 1}`;
      while (nomIds.has(nid)) nid = `${nid}x`;
      nomIds.add(nid);
      return { ...n, id: nid };
    });
    // A step's screenshots: [{ src, nom }], nom = the nomination it is for ('' = none).
    // Steps used to hold one address (image), then a list of addresses (images).
    const steps = (Array.isArray(a?.steps) ? a.steps : []).map((st) => {
      const { image: one, ...rest } = st || {};
      const images = Array.isArray(rest.images) ? rest.images : one ? [one] : [];
      return { ...rest, images: images.filter(Boolean).map((x) => (typeof x === 'string' ? { src: x, nom: '' } : x)) };
    });
    return { ...a, id, nominations, steps, showSteps: a?.showSteps !== false };
  });
  out.design = designOf(out);
  const hd = out.historyDisplay = { ...defaultHistoryDisplay(), ...(out.historyDisplay || {}) };
  // 'history' used to be the default, so it only counts as a choice on pages that show the awards history.
  if (hd.afterClose === 'history') hd.afterClose = hd.show || hd.showWinners ? 'only-history' : 'keep';
  if (hd.closedMessage === 'Thank you to everyone who voted. Here are our awards and nominations.') hd.closedMessage = defaultHistoryDisplay().closedMessage; // the old standard text
  // Badges made before newer style settings existed get those settings' defaults.
  out.badges = (Array.isArray(out.badges) ? out.badges : []).map((b) => {
    const merged = { ...defaultBadge(), ...b };
    // Badges from before a badge could sit next to several nominations pointed to one
    // (awardId + nomId, blank = first award / first nomination): turn that into a list of one.
    if (!Array.isArray(b?.targets)) {
      const a = out.awards.find((x) => x.id === b?.awardId) || out.awards[0];
      const n = a && (a.nominations.find((x) => x.id === b?.nomId) || a.nominations[0]);
      merged.targets = a && n ? [`${a.id}:${n.id}`] : [];
    }
    delete merged.awardId;
    delete merged.nomId;
    return merged;
  });
  return out;
}

// Name shown in the builder's page list.
const pageName = (p) => (p.awards || []).map((a) => a.fullName).filter(Boolean).join(' + ') || p.slug;

const bad = (msg) => Object.assign(new Error(msg), { status: 400 });

function str(v, max, label) {
  if (v == null) return '';
  if (typeof v !== 'string') throw bad(`${label} must be text.`);
  const s = v.trim();
  if (s.length > max) throw bad(`${label} is too long (max ${max} characters).`);
  return s;
}
function color(v, label) {
  if (!COLOR_RE.test(v || '')) throw bad(`${label} must be a color like #D9B25F.`);
  return v.toUpperCase();
}
function url(v, label, { optional = false } = {}) {
  const s = str(v, 2000, label);
  if (!s && optional) return '';
  let u;
  try { u = new URL(s); } catch { throw bad(`${label} must be a full web address starting with https://`); }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') throw bad(`${label} must start with https://`);
  return u.toString();
}
function image(v, label) {
  if (v == null || v === '') return null;
  if (typeof v === 'string' && MEDIA_RE.test(v)) return v;
  if (typeof v !== 'string' || !IMAGE_RE.test(v)) throw bad(`${label} must be a PNG, JPG, WebP, GIF or SVG image.`);
  if (v.length > MAX_IMAGE_CHARS) throw bad(`${label} is too large. Use an image under 2 MB.`);
  return v;
}
function timeZone(v) {
  const tz = str(v, 64, 'Time zone') || 'America/Los_Angeles';
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); } catch { throw bad(`Unknown time zone "${tz}".`); }
  return tz;
}

// Normalises and checks a page sent from the builder. Throws a 400 error with a readable message.
function validateAward(a, i, many) {
  a = a || {};
  const L = (label) => (many ? `Award ${i + 1}: ${label}` : label);
  const deadline = str(a.deadline, 16, L('Deadline'));
  if (deadline && !LOCAL_DT_RE.test(deadline)) throw bad(`${L('Deadline')} must be a date and time.`);
  const noms = Array.isArray(a.nominations) ? a.nominations : [];
  const steps = Array.isArray(a.steps) ? a.steps : [];
  if (noms.length > 30) throw bad(`${L('Nominations')}: up to 30.`);
  if (steps.length > 10) throw bad(`${L('Steps')}: up to 10.`);
  steps.forEach((st, j) => { if (st.images.length > MAX_STEP_IMAGES) throw bad(`${L(`Step ${j + 1} screenshots`)}: up to ${MAX_STEP_IMAGES}.`); });
  return {
    id: a.id, // set and de-duplicated by migrate()
    name: str(a.name, 40, L('Short award name')) || 'Award',
    fullName: str(a.fullName, 120, L('Full award name')) || 'Award Show',
    year: str(a.year, 12, L('Year')),
    color: color(a.color, L('Award color')),
    ink: color(a.ink, L('Award button text color')),
    emblem: image(a.emblem, L('Award logo')),
    buttonLogo: image(a.buttonLogo, L('Small logo')),
    ballotUrl: url(a.ballotUrl, L('Ballot link')),
    deadline,
    timeZone: timeZone(a.timeZone),
    nominations: noms.map((n, j) => ({
      id: n.id, // set and de-duplicated by migrate()
      category: str(n?.category, 120, L(`Nomination ${j + 1} category`)),
      nominee: str(n?.nominee, 160, L(`Nomination ${j + 1} nominee`)),
      models: str(n?.models, 200, L(`Nomination ${j + 1} model names`)), // optional, for scene nominations
      note: str(n?.note, 500, L(`Nomination ${j + 1} note`)),
      voteUrl: url(n?.voteUrl, L(`Nomination ${j + 1} voting link`), { optional: true }), // its own page on the ballot site
      won: !!n?.won, // shows a "Winner" tag on this nomination
    })),
    showSteps: a.showSteps !== false,
    steps: steps.map((st, j) => ({
      text: str(st?.text, 400, L(`Step ${j + 1}`)),
      images: st.images.map((x) => ({ src: image(x.src, L(`Step ${j + 1} screenshot`)), nom: noms.some((n) => n.id === x.nom) ? x.nom : '' })).filter((x) => x.src),
    })),
  };
}

// What this page shows from the shared awards history (see lib/history.js).
function defaultHistoryDisplay() {
  return {
    show: false,               // "Our awards" list (wins and nominations, past and recent)
    title: 'Our awards',
    showWinners: false,        // "Winning scenes" cards (entries marked Won)
    winnersTitle: 'Winning scenes',
    shows: [],                 // only these award shows; empty = all
    hideCurrent: true,         // leave out this page's own nominations while their award is still on the page
    // After an award's voting deadline passes:
    //   'keep'         = leave the page up, with "Voting closed" buttons; once all awards are closed, the title and message below replace the headline and intro
    //   'only-history' = remove everything about voting for it; once all awards are closed the page shows only the awards history
    afterClose: 'keep',
    closedTitle: 'Voting has closed',
    closedMessage: 'Thank you to everyone who voted.',
  };
}
function validateHistoryDisplay(h) {
  h = h || {};
  const shows = (Array.isArray(h.shows) ? h.shows : []).map((x) => str(x, 120, 'History show filter')).filter(Boolean);
  return {
    show: !!h.show,
    title: str(h.title, 80, 'Awards history title') || 'Our awards',
    showWinners: !!h.showWinners,
    winnersTitle: str(h.winnersTitle, 80, 'Winning scenes title') || 'Winning scenes',
    shows: [...new Set(shows)].slice(0, 50),
    hideCurrent: h.hideCurrent !== false,
    afterClose: h.afterClose === 'only-history' ? 'only-history' : 'keep',
    closedTitle: str(h.closedTitle, 80, 'Closed page title') || 'Voting has closed',
    closedMessage: str(h.closedMessage, 300, 'Closed page message'),
  };
}

function validateBadges(list) {
  const arr = Array.isArray(list) ? list : [];
  if (arr.length > MAX_BADGES) throw bad(`Up to ${MAX_BADGES} badges per page.`);
  const pick = (v, allowed) => (allowed.includes(v) ? v : allowed[0]);
  const ids = new Set();
  return arr.map((b, i) => {
    b = b || {};
    const L = (label) => `Badge ${i + 1}: ${label}`;
    let id = /^[a-z0-9]{1,24}$/.test(b.id || '') ? b.id : '';
    if (!id || ids.has(id)) id = Math.random().toString(36).slice(2, 10);
    ids.add(id);
    const png = image(b.png, L('Picture'));
    if (png && !(png.startsWith('data:image/png') || (MEDIA_RE.test(png) && png.endsWith('.png')))) throw bad(`${L('Picture')} must be a PNG.`);
    const pngCompact = image(b.pngCompact, L('Compact picture'));
    if (pngCompact && !(pngCompact.startsWith('data:image/png') || (MEDIA_RE.test(pngCompact) && pngCompact.endsWith('.png')))) throw bad(`${L('Compact picture')} must be a PNG.`);
    return {
      id,
      name: str(b.name, 60, L('Name')) || `Badge ${i + 1}`,
      show: !!b.show,
      mode: pick(b.mode, BADGE_OPTIONS.mode),
      year: str(b.year, 12, L('Year')),
      logo: image(b.logo, L('Medal logo')),
      title: str(b.title, 40, L('Medal text')),
      line1: str(b.line1, 30, L('Medal line 1')),
      line2: str(b.line2, 30, L('Medal line 2')),
      image: image(b.image, L('Emblem')),
      text: str(b.text, 200, L('Nomination text')),
      ...Object.fromEntries(Object.entries(BADGE_OPTIONS).filter(([k]) => k !== 'mode').map(([k, allowed]) => [k, pick(String(b[k]), allowed)])),
      ...Object.fromEntries(Object.entries(BADGE_COLORS).map(([k, def]) => [k, COLOR_RE.test(b[k] || '') ? b[k].toUpperCase() : def])),
      ...Object.fromEntries(Object.entries(BADGE_SWITCHES).map(([k, def]) => [k, typeof b[k] === 'boolean' ? b[k] : def])),
      font: HEADING_FONTS.includes(b.font) ? b.font : 'Archivo Black',
      medalFont: HEADING_FONTS.includes(b.medalFont) ? b.medalFont : 'Montserrat',
      targets: [...new Set((Array.isArray(b.targets) ? b.targets : []).filter((t) => TARGET_RE.test(String(t))))].slice(0, 100),
      png,
      pngCompact,
    };
  });
}

function validate(input) {
  if (!input || typeof input !== 'object') throw bad('Missing page data.');
  const p = migrate(input);
  const slug = str(p.slug, 64, 'Link name').toLowerCase();
  if (!SLUG_RE.test(slug)) throw bad('Link name can use lowercase letters, numbers and dashes, and must start and end with a letter or number.');
  const t = p.theme || {}, h = p.header || {}, hero = p.hero || {}, s = p.share || {};
  if (!p.awards.length) throw bad('A page needs at least one award.');
  if (p.awards.length > MAX_AWARDS) throw bad(`Up to ${MAX_AWARDS} awards per page.`);
  return {
    slug,
    published: !!p.published,
    meta: { pageTitle: str(p.meta?.pageTitle, 120, 'Browser tab title'), favicon: image(p.meta?.favicon, 'Browser tab icon') },
    theme: {
      accent: color(t.accent, 'Accent color'),
      accentInk: color(t.accentInk, 'Button text color'),
      background: color(t.background, 'Background color'),
      surface: color(t.surface, 'Card color'),
      text: color(t.text, 'Text color'),
      muted: color(t.muted, 'Secondary text color'),
    },
    design: designOf(p),
    header: {
      show: !!h.show,
      logo: image(h.logo, 'Header logo'),
      logoLink: url(h.logoLink, 'Logo link', { optional: true }),
    },
    hero: {
      eyebrow: str(hero.eyebrow, 80, 'Eyebrow'),
      title: str(hero.title, 120, 'Headline'),
      subtitle: str(hero.subtitle, 400, 'Intro'),
    },
    awards: p.awards.map((a, i) => validateAward(a, i, p.awards.length > 1)),
    badges: validateBadges(p.badges),
    historyDisplay: validateHistoryDisplay(p.historyDisplay),
    share: {
      show: !!s.show,
      title: str(s.title, 120, 'Share strip heading'),
      blurb: str(s.blurb, 300, 'Share strip line'),
      text: str(s.text, 260, 'Share text'),
      linkText: str(s.linkText, 100, 'Text before the link'), // empty = "View our nominations here"
      url: url(s.url, 'Shared link', { optional: true }),
      source: url(s.source, 'Site to get text from', { optional: true }), // only read for text; never shared
      image: image(s.image, 'Share card picture'), // the picture in link previews (X, apps)
      cardTitle: str(s.cardTitle, 200, 'Share card title'),
      cardText: str(s.cardText, 500, 'Share card text'),
    },
  };
}

// Offset of `tz` from UTC at instant `date`, in ms.
function tzOffsetMs(date, tz) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(date);
  const p = Object.fromEntries(parts.map((x) => [x.type, x.value]));
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute, +p.second) - date.getTime();
}

// "2026-12-31T23:59" wall-clock time in `tz` -> Date (UTC instant). Null if empty/invalid.
function deadlineInstant(local, tz) {
  const m = LOCAL_DT_RE.exec(local || '');
  if (!m) return null;
  const wall = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
  let t = wall - tzOffsetMs(new Date(wall), tz);
  t = wall - tzOffsetMs(new Date(t), tz); // second pass settles DST edges
  return new Date(t);
}

module.exports = {
  defaults, defaultAward, defaultBadge, MAX_BADGES, migrate, pageName, validate, deadlineInstant, designOf, fontsUrl,
  FONTS, HEADING_FONTS, BODY_FONTS, DESIGN_OPTIONS, MAX_AWARDS, SLUG_RE,
  // shared helpers (used by lib/history.js)
  str, url, image, bad,
};
