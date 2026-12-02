'use strict';
// Pages are stored as one JSON file each in data/pages/<slug>.json (no database).
const fs = require('fs');
const path = require('path');
const { validate, migrate, pageName, deadlineInstant, SLUG_RE } = require('./page');

const DIR = path.join(__dirname, '..', 'data', 'pages');
fs.mkdirSync(DIR, { recursive: true });

const fileFor = (slug) => {
  if (!SLUG_RE.test(slug)) throw Object.assign(new Error('Invalid link name'), { status: 400 });
  return path.join(DIR, slug + '.json');
};

function list() {
  return fs.readdirSync(DIR)
    .filter((f) => f.endsWith('.json'))
    .map((f) => {
      try {
        const p = migrate(JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8')));
        return {
          slug: p.slug,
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
      } catch { return null; }
    })
    .filter(Boolean)
    .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
}

function get(slug) {
  if (!SLUG_RE.test(slug)) return null;
  const f = fileFor(slug);
  if (!fs.existsSync(f)) return null;
  return migrate(JSON.parse(fs.readFileSync(f, 'utf8')));
}

const exists = (slug) => SLUG_RE.test(slug) && fs.existsSync(fileFor(slug));

function write(page) {
  const f = fileFor(page.slug);
  const tmp = f + '.' + process.pid + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(page, null, 2));
  fs.renameSync(tmp, f);
}

// Saves a page. `oldSlug` is the slug it was loaded under (for renames); null when creating.
function save(input, oldSlug) {
  const page = validate(input);
  if (page.slug !== oldSlug && exists(page.slug)) {
    throw Object.assign(new Error(`The link name "${page.slug}" is already used by another page.`), { status: 409 });
  }
  page.createdAt = (oldSlug && get(oldSlug)?.createdAt) || new Date().toISOString();
  page.updatedAt = new Date().toISOString();
  write(page);
  if (oldSlug && oldSlug !== page.slug && exists(oldSlug)) fs.unlinkSync(fileFor(oldSlug));
  return page;
}

function remove(slug) {
  if (!exists(slug)) return false;
  fs.unlinkSync(fileFor(slug));
  return true;
}

module.exports = { list, get, exists, save, remove };
