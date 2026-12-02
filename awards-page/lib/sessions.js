'use strict';
const crypto = require('node:crypto');
const records = require('./records');
const HOUR = 60 * 60 * 1000;
const digest = token => crypto.createHash('sha256').update(token).digest('hex');
const valid = token => typeof token === 'string' && /^[a-f0-9]{64}$/.test(token);

// Bind the environment owner session to its current login as well as its token.
function ownerTag(token, owner) {
  return crypto.createHmac('sha256', token).update(JSON.stringify([owner.username, owner.password])).digest('hex');
}
async function create(uid, remember, owner) {
  const token = crypto.randomBytes(32).toString('hex');
  const lifetime = remember ? 30 * 24 * HOUR : 12 * HOUR;
  const session = { id: digest(token), uid, expires: Date.now() + lifetime };
  if (uid === 'owner') session.ownerTag = ownerTag(token, owner);
  await records.save('sessions', session);
  return { token, maxAge: lifetime / 1000 };
}
async function find(token, owner) {
  if (!valid(token)) return null;
  const session = await records.get('sessions', digest(token));
  if (!session || session.expires <= Date.now()) return null;
  if (session.uid === 'owner' && session.ownerTag !== ownerTag(token, owner)) return null;
  return session;
}
async function revoke(token) {
  if (valid(token)) await records.remove('sessions', digest(token));
}
async function revokeUser(uid, keepToken) {
  const keep = valid(keepToken) ? digest(keepToken) : null;
  for (const session of await records.list('sessions')) {
    if (session.uid === uid && session.id !== keep) await records.remove('sessions', session.id);
  }
}
async function prune() {
  for (const session of await records.list('sessions')) {
    if (session.expires <= Date.now()) await records.remove('sessions', session.id);
  }
}
module.exports = { create, find, revoke, revokeUser, prune };
