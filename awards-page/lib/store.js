'use strict';
const { imageSlots } = require('./imageSlots');
const assets = require('./assets');
const records = require('./records');
const { validate, migrate, pageName, deadlineInstant, SLUG_RE } = require('./page');

async function all() {
  return (await records.list('pages')).map(migrate);
}
async function list() {
  return (await all()).map(summary).sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
}
function summary(p) {
  return {
    slug: p.slug,
    owner: p.owner || '', // account id of whoever made it ('owner' = the .env login); empty = admins only
    name: pageName(p),
    awardCount: p.awards.length,
    published: !!p.published,
    updatedAt: p.updatedAt || null,
    createdAt: p.createdAt || null,
    // For the dashboard: each award's voting deadline (as an exact time) and counts.
    awards: p.awards.map((a) => {
      const d = deadlineInstant(a.deadline, a.timeZone || 'America/Los_Angeles');
      return {
        name: a.fullName || a.name || 'Award',
        color: a.color || null,
        deadline: d ? d.toISOString() : null,
        nominations: (a.nominations || []).length,
      };
    }),
    badgeCount: p.badges.length,
    badgesShown: p.badges.filter((b) => b.show).length,
  };
}
async function get(slug) {
  if (!SLUG_RE.test(slug)) return null;
  const page = await records.get('pages', slug);
  return page ? migrate(page) : null;
}
async function exists(slug) { return !!(await get(slug)); }

// Saves a page. `oldSlug` is the slug it was loaded under (for renames); null when creating.
// `owner` (account id) is set when a page is made; edits keep the page's existing owner.
async function save(input, oldSlug, owner) {
  const page = validate(input);
  if (page.slug !== oldSlug && await exists(page.slug)) {
    throw Object.assign(new Error(`The link name "${page.slug}" is already used by another page.`), { status: 409 });
  }
  await assets.storeImages(imageSlots(page));
  const before = oldSlug ? await get(oldSlug) : null;
  page.createdAt = before?.createdAt || new Date().toISOString();
  page.owner = owner !== undefined ? String(owner || '') : (before?.owner || '');
  page.updatedAt = new Date().toISOString();
  await records.save('pages', page, oldSlug);
  await prepareShareCard(page);
  return page;
}

// The library image a page is shared with: its share card picture, else the header logo, else the first award's logo.
function sharePicture(page) {
  const pick = [page.share?.image, page.header?.logo, ...page.awards.map((a) => a.emblem)].find((u) => typeof u === 'string' && assets.MEDIA_RE.test(u));
  return pick ? assets.MEDIA_RE.exec(pick)[1] : null;
}
// Makes the page's wide share picture. If that fails, the page is shared with the original picture instead.
async function prepareShareCard(page) {
  const id = page.published && sharePicture(page);
  if (!id) return;
  try { await assets.makeShareCard(id, page.theme.background); }
  catch (error) { console.error('Share picture not made:', error.code || error.name, String(error.message).slice(0, 200)); }
}

async function remove(slug) {
  if (!await exists(slug)) return false;
  await records.remove('pages', slug);
  return true;
}

module.exports = { all, list, get, exists, save, remove, sharePicture, prepareShareCard };
