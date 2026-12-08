'use strict';
// Builder accounts, stored with the builder records. Passwords are kept as scrypt hashes only.
//   admin: everything, plus the Users screen and deleting vote pages
//   user:  make and edit vote pages, badges and the awards history
//   advanced: whether a User may switch to Advanced mode (design, badges, page history settings).
//             Admins always can; Users without it only get Simple mode (the Fields tab).
// The .env login is the owner account: always an admin, never stored here, and can't be changed in the builder
// (so there is always a way in).
const records = require('./records');
const crypto = require('crypto');
const { bad } = require('./page');

const LEVELS = ['admin', 'user'];
const MAX_USERS = 200;
const USERNAME_RE = /^[a-z0-9][a-z0-9._@-]{1,39}$/;
const MIN_PASSWORD = 10;
const MAX_PASSWORD = 200;

function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  return { salt, hash: crypto.scryptSync(String(password), salt, 64).toString('hex') };
}

// What the builder sees: never the hash or salt.
const pub = (u) => ({ id: u.id, username: u.username, name: u.name || '', level: u.level, advanced: u.level === 'admin' || !!u.advanced, disabled: !!u.disabled, createdAt: u.createdAt, lastLogin: u.lastLogin || null });

function checkPassword(pw) {
  pw = String(pw || '');
  if (pw.length < MIN_PASSWORD) throw bad(`Passwords need at least ${MIN_PASSWORD} characters.`);
  if (pw.length > MAX_PASSWORD) throw bad('That password is too long.');
  return pw;
}

function checkUsername(name, users, ownerName, exceptId) {
  const u = String(name || '').trim().toLowerCase();
  if (!USERNAME_RE.test(u)) throw bad('Usernames are 2–40 characters: letters, numbers, dots, dashes, underscores or @.');
  if (u === String(ownerName || '').trim().toLowerCase()) throw bad('That username is taken.');
  if (users.some((x) => x.username === u && x.id !== exceptId)) throw bad('That username is taken.');
  return u;
}

const level = (l) => { if (!LEVELS.includes(l)) throw bad('Pick Admin or User.'); return l; };
const displayName = (n) => String(n || '').trim().slice(0, 80);

async function list() { return (await records.list('users')).map(pub); }
async function get(id) { const u = await records.get('users', id); return u ? pub(u) : null; }

async function create({ username, name, password, level: lv, advanced }, ownerName) {
  const users = await records.list('users');
  if (users.length >= MAX_USERS) throw bad(`Up to ${MAX_USERS} accounts.`);
  const u = {
    id: crypto.randomBytes(6).toString('hex'),
    username: checkUsername(username, users, ownerName),
    name: displayName(name),
    level: level(lv || 'user'),
    advanced: !!advanced,
    ...hashPassword(checkPassword(password)),
    disabled: false,
    createdAt: new Date().toISOString(),
    lastLogin: null,
  };
  await records.save('users', u);
  return pub(u);
}

// changes: { name?, level?, advanced?, disabled?, password? }
async function update(id, changes, ownerName) {
  const users = await records.list('users');
  const u = users.find((x) => x.id === id);
  if (!u) throw Object.assign(new Error('Account not found.'), { status: 404 });
  if ('username' in changes && changes.username !== u.username) u.username = checkUsername(changes.username, users, ownerName, id);
  if ('name' in changes) u.name = displayName(changes.name);
  if ('level' in changes) u.level = level(changes.level);
  if ('advanced' in changes) u.advanced = !!changes.advanced;
  if ('disabled' in changes) u.disabled = !!changes.disabled;
  if (changes.password) Object.assign(u, hashPassword(checkPassword(changes.password)));
  await records.save('users', u, u.id);
  return pub(u);
}

async function remove(id) {
  if (!await records.get('users', id)) throw Object.assign(new Error('Account not found.'), { status: 404 });
  await records.remove('users', id);
}

// Returns the account for a correct username + password, or null. Always does the same amount of work,
// so a wrong username can't be told apart from a wrong password by timing.
const DUMMY = hashPassword('not-a-real-password');
async function verify(username, password) {
  const name = String(username || '').trim().toLowerCase();
  const u = await records.byLookup('users', name);
  const rec = u || DUMMY;
  const got = crypto.scryptSync(String(password || ''), rec.salt, 64);
  const ok = crypto.timingSafeEqual(got, Buffer.from(rec.hash, 'hex'));
  if (!u || !ok || u.disabled) return null;
  u.lastLogin = new Date().toISOString();
  await records.save('users', u, u.id);
  return pub(u);
}

// Signed-in account changing its own password.
async function changeOwnPassword(id, current, next) {
  const u = await records.get('users', id);
  if (!u) throw Object.assign(new Error('Account not found.'), { status: 404 });
  const got = crypto.scryptSync(String(current || ''), u.salt, 64);
  if (!crypto.timingSafeEqual(got, Buffer.from(u.hash, 'hex'))) throw bad('Your current password is wrong.');
  Object.assign(u, hashPassword(checkPassword(next)));
  await records.save('users', u, u.id);
}

module.exports = { list, get, create, update, remove, verify, changeOwnPassword, LEVELS, MIN_PASSWORD };
