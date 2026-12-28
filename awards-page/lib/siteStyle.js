'use strict';
// "Match a site's look" (Design tab): reads a site's page and main stylesheets and turns them into
// the vote page's own Design settings: page colors, heading/body fonts (from the builder's list),
// heading letters, and a logo for the header. It never copies the site's CSS itself; the vote page
// keeps its own layout. Fetching uses the same safety rules as the Share strip's link reader.
const { fetchSafe, decode, fail, TIMEOUT_MS } = require('./linkPreview');
const { FONTS, BODY_FONTS } = require('./page');
const { iconData } = require('./icon');

const MAX_SHEETS = 5;
const SHEET_BYTES = 600 * 1024;
const LOGO_BYTES = 2 * 1024 * 1024;
const ICON_BYTES = 1024 * 1024;

// ---------- colors ----------
const NAMED = { black: '#000000', white: '#FFFFFF', red: '#FF0000', green: '#008000', blue: '#0000FF', yellow: '#FFFF00',
  orange: '#FFA500', purple: '#800080', pink: '#FFC0CB', gray: '#808080', grey: '#808080', navy: '#000080', teal: '#008080',
  maroon: '#800000', gold: '#FFD700', silver: '#C0C0C0', crimson: '#DC143C', tomato: '#FF6347', coral: '#FF7F50',
  orangered: '#FF4500', hotpink: '#FF69B4', deeppink: '#FF1493', royalblue: '#4169E1', dodgerblue: '#1E90FF',
  whitesmoke: '#F5F5F5', gainsboro: '#DCDCDC', darkgray: '#A9A9A9', lightgray: '#D3D3D3', dimgray: '#696969' };
const hex2 = (n) => Math.round(Math.max(0, Math.min(255, n))).toString(16).padStart(2, '0').toUpperCase();
const toHex = ([r, g, b]) => '#' + hex2(r) + hex2(g) + hex2(b);
function hslToRgb(h, s, l) {
  h = ((h % 360) + 360) % 360 / 360;
  if (!s) return [l * 255, l * 255, l * 255];
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q;
  const f = (t) => { t = (t + 1) % 1; return 255 * (t < 1 / 6 ? p + (q - p) * 6 * t : t < 1 / 2 ? q : t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p); };
  return [f(h + 1 / 3), f(h), f(h - 1 / 3)];
}
// Parses one CSS color. Returns '#RRGGBB', or null if it isn't a solid enough color.
function parseColor(v) {
  v = String(v || '').trim().toLowerCase();
  if (NAMED[v]) return NAMED[v];
  let m = /^#([0-9a-f]{3,8})$/.exec(v);
  if (m) {
    let x = m[1];
    if (x.length === 3 || x.length === 4) x = x.split('').map((c) => c + c).join('');
    if (x.length !== 6 && x.length !== 8) return null;
    if (x.length === 8 && parseInt(x.slice(6), 16) < 128) return null; // mostly see-through
    return '#' + x.slice(0, 6).toUpperCase();
  }
  m = /^(rgba?|hsla?)\(\s*([^)]*)\)$/.exec(v);
  if (!m) return null;
  const parts = m[2].split(/[\s,/]+/).filter(Boolean);
  if (parts.length < 3) return null;
  const alpha = parts[3] != null ? (parts[3].endsWith('%') ? parseFloat(parts[3]) / 100 : parseFloat(parts[3])) : 1;
  if (!(alpha >= 0.5)) return null;
  const num = (s, max) => (s.endsWith('%') ? parseFloat(s) / 100 * max : parseFloat(s));
  if (m[1].startsWith('rgb')) {
    const rgb = parts.slice(0, 3).map((s) => num(s, 255));
    return rgb.some(isNaN) ? null : toHex(rgb);
  }
  const h = parseFloat(parts[0]), s = parseFloat(parts[1]) / 100, l = parseFloat(parts[2]) / 100;
  return [h, s, l].some(isNaN) ? null : toHex(hslToRgb(h, s, l));
}
const rgbOf = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
function lum(hex) {
  const [r, g, b] = rgbOf(hex).map((c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
function satLight(hex) {
  const [r, g, b] = rgbOf(hex).map((c) => c / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2;
  const s = max === min ? 0 : (max - min) / (1 - Math.abs(2 * l - 1));
  return { s, l };
}
const colorful = (hex) => { const { s, l } = satLight(hex); return s >= 0.35 && l >= 0.18 && l <= 0.82; };
const mix = (a, b, t) => toHex(rgbOf(a).map((c, i) => c + (rgbOf(b)[i] - c) * t));
const inkFor = (bg) => (contrast(bg, '#FFFFFF') >= contrast(bg, '#111111') ? '#FFFFFF' : '#111111');

// ---------- CSS reading ----------
// Splits CSS into rules (in order) and works out the page-wide variables. Like the browser, a later
// rule wins over an earlier one, so a site's own CSS beats a framework (Bootstrap etc.) loaded before it.
const ROOT_SEL = /^(:root|html|body|:host)$/;
// Removes @media blocks that don't apply to a normal visit: dark mode (most people see the default
// light look), print, and forced colors.
function dropMediaBlocks(css) {
  let out = '', i = 0;
  const re = /@media\b([^{]*)\{/gi;
  let m;
  while ((m = re.exec(css))) {
    if (!/prefers-color-scheme\s*:\s*dark|\bprint\b|forced-colors/i.test(m[1])) continue;
    let depth = 1, j = re.lastIndex;
    while (j < css.length && depth) { if (css[j] === '{') depth++; else if (css[j] === '}') depth--; j++; }
    out += css.slice(i, m.index);
    i = j; re.lastIndex = j;
  }
  return out + css.slice(i);
}
const DARK_SEL = /\bdark\b|night/i; // e.g. [data-bs-theme=dark], html.dark, .skin-theme-clientpref-night
function readCss(css) {
  css = dropMediaBlocks(css.replace(/\/\*[\s\S]*?\*\//g, ''));
  const rules = [];
  for (const [, sel, body] of css.matchAll(/([^{}@;]+)\{([^{}]*)\}/g)) {
    const decls = {}, local = {};
    for (const [, k, v] of body.matchAll(/(--[\w-]+|[a-z-]+)\s*:\s*([^;]+)/gi)) {
      const val = v.replace(/!important/i, '').trim();
      if (k.startsWith('--')) local[k] = val; else decls[k.toLowerCase()] = val;
    }
    const sels = sel.split(',').map((x) => x.trim().toLowerCase()).filter((x) => x && !DARK_SEL.test(x));
    if (sels.length) rules.push({ sels, decls, local });
  }
  // Variables: page-wide ones (on :root/html/body), last one wins; others only fill gaps (first one).
  const vars = {}, rootVars = {};
  for (const r of rules) {
    const isRoot = r.sels.some((x) => ROOT_SEL.test(x));
    for (const [k, v] of Object.entries(r.local)) { if (isRoot) rootVars[k] = v; else if (!(k in vars)) vars[k] = v; }
  }
  Object.assign(vars, rootVars);
  return { vars, rules, css };
}
function resolveVars(v, vars, depth = 0) {
  if (depth > 6) return v;
  return String(v || '').replace(/var\(\s*(--[\w-]+)\s*(?:,\s*([^()]*(?:\([^()]*\))?[^()]*))?\)/g,
    (m, name, fb) => resolveVars(vars[name] ?? fb ?? '', vars, depth + 1));
}
// First solid color in a value like "#fff url(x.png) no-repeat" or "linear-gradient(...)".
function colorIn(v, vars) {
  v = resolveVars(v, vars);
  for (const tok of v.match(/#[0-9a-f]{3,8}\b|(?:rgba?|hsla?)\([^)]*\)|\b[a-z]+\b/gi) || []) {
    const c = parseColor(tok);
    if (c) return c;
  }
  return null;
}
const sel = (s, re) => s.sels.some((x) => re.test(x));

// Default colors of common frameworks: a site using Bootstrap carries these even when its brand is red.
const FRAMEWORK = new Set(['#0D6EFD', '#0B5ED7', '#0A58CA', '#6610F2', '#6F42C1', '#D63384', '#DC3545', '#BB2D3B', '#FD7E14',
  '#FFC107', '#198754', '#157347', '#20C997', '#0DCAF0', '#31D2F2', '#007BFF', '#0069D9', '#28A745', '#17A2B8', '#6C757D',
  '#3B82F6', '#2563EB', '#EF4444', '#10B981', '#F59E0B', '#6366F1', '#8B5CF6', '#EC4899', '#01D2E8']);

function pickColors({ vars, rules, css }, themeColor) {
  const ruleVars = (r) => ({ ...vars, ...r.local });
  // Page background and text: the last html/body rule that sets them wins (the cascade).
  const found = {};
  for (const r of rules) {
    if (!sel(r, ROOT_SEL)) continue;
    const bg = colorIn(r.decls['background-color'] || r.decls.background, ruleVars(r));
    const fg = colorIn(r.decls.color, ruleVars(r));
    if (bg) found.background = bg;
    if (fg) found.text = fg;
  }
  // Theme variables by name (most design systems have some of these).
  const byName = (re, test = () => true) => {
    for (const [name, val] of Object.entries(vars).reverse()) if (re.test(name)) { const c = colorIn(val, vars); if (c && test(c)) return c; }
    return null;
  };
  if (!found.background) found.background = byName(/^--(bs-body-bg|body-bg|bg|background|bg-color|background-color|color-bg|color-background|page-bg)$/i);
  if (!found.text) found.text = byName(/^--(bs-body-color|body-color|text|text-color|foreground|fg|color-text|color-foreground)$/i);

  // How often each colorful color is used: the brand color is usually the most used one.
  const counts = {};
  for (const tok of css.match(/#[0-9a-f]{3,8}\b|(?:rgba?|hsla?)\([^)]*\)/gi) || []) {
    const c = parseColor(tok);
    if (c && colorful(c) && !FRAMEWORK.has(c)) counts[c] = (counts[c] || 0) + 1;
  }
  const ranked = Object.entries(counts).sort((a, b) => b[1] - a[1]);
  const top = ranked[0]?.[1] || 0;
  const used = (c) => !FRAMEWORK.has(c) && (counts[c] || 0) >= Math.max(2, top * 0.25); // used often enough to be the brand
  const accents = [];
  for (const r of rules) {
    if (!sel(r, /(^|[\s>+~])(button|\.btn|\.button|\.cta|\[type=["']?submit["']?\]|\.wp-block-button__link)([^\w-]|$)/)) continue;
    const c = colorIn(r.decls['background-color'] || r.decls.background, ruleVars(r));
    if (c && colorful(c) && used(c)) accents.push({ c, ink: colorIn(r.decls.color, ruleVars(r)) });
  }
  const accentVar = byName(/^--(primary|primary-color|color-primary|accent|accent-color|color-accent|brand|brand-color|color-brand|main-color|theme-color|highlight)$/i, (c) => colorful(c) && !FRAMEWORK.has(c));
  const linkColor = rules.filter((r) => sel(r, /^a$/)).map((r) => colorIn(r.decls.color, ruleVars(r))).filter((c) => c && colorful(c) && used(c)).pop();
  const frequent = ranked.map(([c]) => c);
  const tc = themeColor && parseColor(themeColor);

  let { background, text } = found;
  if (!background && text) background = lum(text) < 0.3 ? '#FFFFFF' : '#111111';
  if (!background && tc && !colorful(tc)) background = tc; // a plain theme color is usually the page/header color
  if (!background) background = '#FFFFFF';
  if (!text || contrast(text, background) < 3) text = inkFor(background) === '#FFFFFF' ? '#F5F5F5' : '#161616';
  // Accent: the first candidate that stands out from the background (3:1), else the first one made lighter/darker until it does.
  const candidates = [...new Set([...accents.map((x) => x.c), accentVar, tc && colorful(tc) ? tc : null, linkColor, ...frequent.slice(0, 3)].filter(Boolean))];
  let accent = candidates.find((c) => contrast(c, background) >= 3) || null;
  if (!accent && candidates[0]) {
    const toward = lum(background) < 0.3 ? '#FFFFFF' : '#000000';
    for (let t = 0.1; t <= 0.9 && !accent; t += 0.1) { const c = mix(candidates[0], toward, t); if (contrast(c, background) >= 3) accent = c; }
  }
  const dark = lum(background) < 0.3;
  const surface = mix(background, dark ? '#FFFFFF' : '#000000', dark ? 0.07 : 0.04);
  const muted = mix(text, background, 0.38);
  const btnInk = accents.find((x) => x.c === accent)?.ink;
  const accentInk = accent ? (btnInk && contrast(btnInk, accent) >= 3 ? btnInk : inkFor(accent)) : null;
  return { accent, accentInk, background, surface, text, muted };
}

// ---------- fonts ----------
const SIMILAR = [
  [/bebas|league gothic|impact|anton/i, 'Bebas Neue', null],
  [/condensed|narrow|oswald|barlow|compressed|teko|fjalla/i, 'Oswald', null],
  [/playfair|didot|bodoni|times|georgia|garamond|serif display|merriweather|lora|libre baskerville|cormorant|^serif$/i, 'Playfair Display', null],
  [/proxima|gotham|avenir|futura|montserrat|nunito|museo/i, 'Montserrat', 'Montserrat'],
  [/poppins|circular|gilroy|sofia|product sans|google sans|manrope|outfit|urbanist/i, 'Poppins', 'Poppins'],
  [/helvetica|arial|inter|sf pro|system-ui|-apple-system|segoe|roboto|graphik|neue|sans-serif/i, 'Inter', 'Inter'],
];
// Font names from a font-family stack, without weight/style suffixes ("Montserrat-Regular" -> "Montserrat").
const WEIGHT = /[\s_-]+(thin|hairline|extralight|ultralight|light|regular|normal|book|medium|semibold|demibold|bold|extrabold|ultrabold|black|heavy|italic|oblique|variable|var)$/i;
const names = (stack) => String(stack || '').split(',').map((s) => {
  let n = decode(s.trim().replace(/^["']|["']$/g, ''));
  for (let i = 0; i < 3 && WEIGHT.test(n); i++) n = n.replace(WEIGHT, '');
  return n.trim();
}).filter(Boolean);
// Best match for a font-family stack: exact if the font is in the builder's list, otherwise a similar one.
function matchFont(stack, role) {
  const allowed = role === 'body' ? BODY_FONTS : Object.keys(FONTS);
  const list = names(stack);
  for (const n of list) { const hit = allowed.find((f) => f.toLowerCase() === n.toLowerCase()); if (hit) return { found: n, use: hit, exact: true }; }
  for (const n of list) {
    for (const [re, head, body] of SIMILAR) if (re.test(n)) { const use = role === 'body' ? body : head; if (use) return { found: list[0], use, exact: false }; }
  }
  return list.length ? { found: list[0], use: null, exact: false } : null;
}
function pickFonts({ vars, rules }, googleFamilies) {
  // Last matching rule wins, as in the browser.
  const fam = (re) => rules.filter((r) => sel(r, re)).map((r) => resolveVars(r.decls['font-family'] || '', { ...vars, ...r.local })).filter(Boolean).pop()
    || rules.filter((r) => sel(r, re)).map((r) => (/^(?:[^/]*\/)?[\d.]+\w*\s+(.+)$/.exec(resolveVars(r.decls.font || '', { ...vars, ...r.local })) || [])[1]).filter(Boolean).pop();
  const bodyStack = fam(/^(html|body|:root)$/) || vars['--font-body'] || vars['--body-font'] || vars['--bs-body-font-family'] || vars['--font-sans'] || '';
  const headStack = fam(/^(h1|h2|\.h1|\.title|\.heading|h1\.[\w-]+)$/) || vars['--font-heading'] || vars['--heading-font'] || vars['--font-display'] || '';
  const upper = rules.some((r) => sel(r, /^(h1|h2)$/) && /uppercase/i.test(r.decls['text-transform'] || ''));
  let body = matchFont(bodyStack, 'body'), heading = matchFont(headStack || bodyStack, 'heading');
  // Fonts loaded from Google Fonts are a strong hint when the CSS names are hard to read.
  if ((!body || !body.use) && googleFamilies[0]) body = matchFont(googleFamilies.join(','), 'body') || body;
  if ((!heading || !heading.use) && googleFamilies.length) heading = matchFont([...googleFamilies].reverse().join(','), 'heading') || heading;
  return { body, heading, headingCase: upper ? 'upper' : null };
}

// ---------- HTML reading ----------
const attrsOf = (tag) => {
  const a = {};
  for (const [, k, , v1, v2, v3] of tag.matchAll(/([a-z:_-]+)\s*=\s*("([^"]*)"|'([^']*)'|([^\s"'>]+))/gi)) a[k.toLowerCase()] = decode(v1 ?? v2 ?? v3 ?? '');
  return a;
};
function readHtml(html, base) {
  const abs = (u) => { try { return new URL(u, base).toString(); } catch { return null; } };
  const sheets = [], google = [], styles = [], icons = [];
  let themeColor = null, siteName = '', icon = null, logo = null;
  for (const tag of html.match(/<link\b[^>]*>/gi) || []) {
    const a = attrsOf(tag), rel = (a.rel || '').toLowerCase();
    if (rel.includes('stylesheet') && a.href && !/print/i.test(a.media || '')) {
      const u = abs(a.href);
      if (!u) continue;
      if (/fonts\.googleapis\.com/i.test(u)) for (const m of u.matchAll(/family=([^&:]+)/g)) google.push(...decodeURIComponent(m[1].replace(/\+/g, ' ')).split('|').map((f) => f.split(':')[0]));
      else sheets.push(u);
    }
    if (/apple-touch-icon/.test(rel) && a.href) icon = icon || abs(a.href);
    // Browser tab icons. SVG is sharp at any size; otherwise the biggest one the site offers.
    if (/(^|\s)(icon|apple-touch-icon(-precomposed)?)(\s|$)/.test(rel) && a.href) {
      const touch = rel.includes('apple');
      const url = abs(a.href), svg = /svg/i.test(a.type || '') || /\.svg(\?|$)/i.test(a.href);
      if (url) icons.push({ url, size: svg ? Infinity : parseInt(a.sizes, 10) || (touch ? 180 : 32) });
    }
  }
  for (const m of html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)) styles.push(m[1]);
  for (const m of styles.join('\n').matchAll(/@import\s+(?:url\()?["']?([^"')\s;]+)/gi)) {
    const u = abs(m[1]);
    if (u && /fonts\.googleapis\.com/i.test(u)) for (const f of u.matchAll(/family=([^&:]+)/g)) google.push(decodeURIComponent(f[1].replace(/\+/g, ' ')));
    else if (u) sheets.push(u);
  }
  for (const tag of html.match(/<meta\b[^>]*>/gi) || []) {
    const a = attrsOf(tag), key = (a.name || a.property || '').toLowerCase();
    if (key === 'theme-color' && !themeColor) themeColor = a.content;
    if (key === 'og:site_name' && !siteName) siteName = a.content;
  }
  // Logo: an <img> that says "logo" (in the header first), else the touch icon.
  const header = (/<header\b[\s\S]*?<\/header>/i.exec(html) || [''])[0];
  for (const scope of [header, html]) {
    for (const tag of scope.match(/<img\b[^>]*>/gi) || []) {
      const a = attrsOf(tag);
      const src = a.src && !a.src.startsWith('data:image/gif') ? a.src : (a['data-src'] || '');
      if (src && /logo/i.test([a.class, a.id, a.alt, src].join(' '))) { logo = abs(src); break; }
    }
    if (logo) break;
  }
  return { sheets: [...new Set(sheets)].slice(0, MAX_SHEETS), google: [...new Set(google.map((g) => g.trim()))], styles, themeColor, siteName, logo: logo || icon,
    icons: [...new Set([...icons.sort((a, b) => (a.size === b.size ? 0 : b.size - a.size)).map((i) => i.url).slice(0, 4), abs('/favicon.ico')])] };
}

// The first of the site's tab icons that can be read, as { data }.
async function readIcon(urls, deadline) {
  for (const u of urls) {
    try {
      const data = iconData(u.startsWith('data:') ? Buffer.from(await (await fetch(u)).arrayBuffer()) : (await fetchSafe(u, { kind: 'icon', maxBytes: ICON_BYTES, deadline })).body);
      if (data) return { data };
    } catch {}
    if (Date.now() > deadline) break;
  }
  return null;
}

// ---------- the whole read ----------
async function readSiteStyle(raw, { icon: wantIcon = false } = {}) {
  const deadline = Date.now() + TIMEOUT_MS + 6000;
  let page;
  try { page = await fetchSafe(raw, { kind: 'html', deadline }); }
  catch (e) { throw /reach/.test(e.message) ? fail('Couldn’t reach that site. Check the link; some sites block automatic reading.') : e; }
  const html = page.body.toString('utf8');
  const info = readHtml(html, page.url);
  const iconRead = wantIcon ? readIcon(info.icons, deadline) : null; // at the same time as the rest
  const sheetTexts = await Promise.all(info.sheets.map((u) =>
    fetchSafe(u, { kind: 'css', maxBytes: SHEET_BYTES, deadline }).then((r) => r.body.toString('utf8')).catch(() => '')));
  const css = readCss([...sheetTexts, ...info.styles].join('\n'));
  const theme = pickColors(css, info.themeColor);
  const fonts = pickFonts(css, info.google);
  let logo = null;
  if (info.logo) {
    try {
      if (info.logo.startsWith('data:image/')) logo = { data: info.logo };
      else {
        const r = await fetchSafe(info.logo, { kind: 'image', maxBytes: LOGO_BYTES, deadline });
        logo = { data: `data:${r.type};base64,${r.body.toString('base64')}` };
      }
    } catch { logo = null; }
  }
  return { url: page.url, siteName: info.siteName || new URL(page.url).hostname.replace(/^www\./, ''), theme, fonts, logo, icon: await iconRead, sheetsRead: sheetTexts.filter(Boolean).length };
}

module.exports = { readSiteStyle, parseColor, readCss, pickColors, pickFonts, matchFont, readHtml };
