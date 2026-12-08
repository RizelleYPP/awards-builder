'use strict';
// Shared awards history: past and recent results (wins and nominations), entered once in the
// builder's "Awards history" screen and shown on any vote page that turns it on.
const { historySlots } = require('./imageSlots');
const assets = require('./assets');
const records = require('./records');
const crypto = require('crypto');
const { str, url, image, bad } = require('./page');

const MAX_ENTRIES = 500;
const RESULTS = ['won', 'nominated'];
const ID_RE = /^[a-z0-9]{1,24}$/;

function newId() { return crypto.randomBytes(5).toString('hex'); }

function defaultEntry() {
  return { id: '', year: String(new Date().getFullYear()), show: '', category: '', title: '', result: 'won', url: '', badge: null, thumb: null };
}

// Entries saved before badges and thumbnails were separate had one "image", which was used for badges.
function migrate(e) {
  if (!e || !('image' in e)) return e;
  const { image, ...rest } = e;
  return { ...rest, badge: rest.badge ?? image ?? null, thumb: rest.thumb ?? null };
}

async function read() {
  return ((await records.get('history', 'shared')) || []).map(migrate);
}

// Newest first; within a year, wins before nominations, then by show and category.
function sorted(entries) {
  return [...entries].sort((a, b) =>
    String(b.year).localeCompare(String(a.year), undefined, { numeric: true })
    || (a.result === b.result ? 0 : a.result === 'won' ? -1 : 1)
    || String(a.show).localeCompare(String(b.show))
    || String(a.category).localeCompare(String(b.category)));
}

function validate(list) {
  if (!Array.isArray(list)) throw bad('Missing history entries.');
  if (list.length > MAX_ENTRIES) throw bad(`Up to ${MAX_ENTRIES} history entries.`);
  const ids = new Set();
  return list.map((e, i) => {
    e = migrate(e || {});
    const L = (label) => `History entry ${i + 1}: ${label}`;
    let id = ID_RE.test(e.id || '') ? e.id : newId();
    while (ids.has(id)) id = newId();
    ids.add(id);
    const out = {
      id,
      year: str(e.year, 12, L('Year')),
      show: str(e.show, 120, L('Award show')),
      category: str(e.category, 160, L('Category')),
      title: str(e.title, 200, L('Scene or title')),
      result: RESULTS.includes(e.result) ? e.result : 'won',
      url: url(e.url, L('Link'), { optional: true }),
      badge: image(e.badge, L('Badge')),         // shown in "Our awards"
      thumb: image(e.thumb, L('Scene thumbnail')), // shown on "Winning scenes" cards
    };
    if (!out.title && !out.category) throw bad(`History entry ${i + 1}: add a scene/title or a category.`);
    return out;
  });
}

async function list() { return sorted(await read()); }

// Adds a page's current nominations to the history. An entry already there (same year, show,
// category and nominee) is updated instead of added twice: its result and link follow the page,
// and it only gets the page's badge if it has none yet. Scene thumbnails are never touched.
async function importEntries(incoming) {
  const key = (e) => [e.year, e.show, e.category, e.title].map((x) => String(x || '').trim().toLowerCase()).join('|');
  const current = await read();
  const byKey = new Map(current.map((e) => [key(e), e]));
  let added = 0, updated = 0;
  for (const raw of validate(incoming)) {
    const found = byKey.get(key(raw));
    if (found) {
      found.result = raw.result;
      if (raw.url) found.url = raw.url;
      if (!found.badge && raw.badge) found.badge = raw.badge;
      updated++;
    } else {
      current.push(raw);
      byKey.set(key(raw), raw);
      added++;
    }
  }
  return { entries: await save(current), added, updated };
}

async function save(entries) {
  const clean = sorted(validate(entries));
  await assets.storeImages(historySlots(clean));
  const previous = await records.get('history', 'shared');
  await records.save('history', clean, previous ? 'shared' : null);
  return clean;
}

// A short fingerprint of the saved list, so a save from an out-of-date copy can be spotted.
function version(entries) { return require('node:crypto').createHash('sha1').update(JSON.stringify(entries)).digest('hex').slice(0, 16); }

module.exports = { list, save, importEntries, defaultEntry, version, MAX_ENTRIES };
