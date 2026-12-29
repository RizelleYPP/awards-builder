'use strict';
function imageSlots(page) {
  const out = [];
  const label = page.awards.length > 1;
  page.awards.forEach((a) => {
    const n = a.fullName || a.name || 'Award';
    out.push([a, 'emblem', `${n} logo`, 'logos'], [a, 'buttonLogo', `${n} button logo`, 'logos']);
    (a.steps || []).forEach((s, j) => (s.images || []).forEach((_, k) => out.push([s.images, k, `${label ? a.name + ' ' : ''}How to vote step ${j + 1}${k ? ` (${k + 1})` : ''}`, 'screenshots'])));
  });
  out.push([page.header, 'logo', 'Site logo', 'logos'], [page.meta, 'favicon', 'Browser tab icon', 'logos']);
  if (page.share) out.push([page.share, 'image', 'Share card picture', 'thumbnails']);
  (page.badges || []).forEach((b) => out.push([b, 'logo', `${b.name} medal logo`, 'logos'], [b, 'image', `${b.name} emblem`, 'badges'], [b, 'png', `${b.name} badge`, 'badges'], [b, 'pngCompact', `${b.name} compact badge`, 'badges']));
  return out.filter(([o, k]) => o && typeof o[k] === 'string' && o[k].startsWith('data:'));
}
function historySlots(entries) {
  const out = [];
  for (const e of entries) {
    const n = e.title || e.category || 'Entry';
    out.push([e, 'badge', `${n} badge`, 'badges'], [e, 'thumb', `${n} thumbnail`, 'thumbnails']);
  }
  return out.filter(([o, k]) => typeof o[k] === 'string' && o[k].startsWith('data:'));
}
module.exports = { imageSlots, historySlots };
