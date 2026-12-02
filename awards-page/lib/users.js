'use strict';
// Builder accounts, stored in data/users.json (no database). Passwords are kept as scrypt hashes only.
//   admin: everything, plus the Users screen and deleting vote pages
//   user:  make and edit vote pages, badges and the awards history
// The .env login is the owner account: always an admin, never stored here, and can't be changed in the builder
// (so there is always a way in).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { bad } = require('./page');

const FILE = path.join(__dirname, '..', 'data', 'users.json');
const LEVELS = ['admin', 'user'];
const MAX_USERS = 200;
const USERNAME_RE = /^[a-z0-9][a-z0-9._@-]{1,39}$/;
const MIN_PASSWORD = 10;
const MAX_PASSWORD = 200;

function read() {
  try {
    const data = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    return Array.isArray(data.users) ? data.users : [];
  } catch { return []; }
}

function write(users) {
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  const tmp = FILE + '.' + process.pid + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify({ users, updatedAt: new Date().toISOString() }, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, FILE);
}

function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  return { salt, hash: crypto.scryptSync(String(password), salt, 64).toString('hex') };
}

// What the builder sees: never the hash or salt.
const pub = (u) => ({ id: u.id, username: u.username, name: u.name || '', level: u.level, disabled: !!u.disabled, createdAt: u.createdAt, lastLogin: u.lastLogin || null });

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

function list() { return read().map(pub); }
function get(id) { const u = read().find((x) => x.id === id); return u ? pub(u) : null; }

function create({ username, name, password, level: lv }, ownerName) {
  const users = read();
  if (users.length >= MAX_USERS) throw bad(`Up to ${MAX_USERS} accounts.`);
  const u = {
    id: crypto.randomBytes(6).toString('hex'),
    username: checkUsername(username, users, ownerName),
    name: displayName(name),
    level: level(lv || 'user'),
    ...hashPassword(checkPassword(password)),
    disabled: false,
    createdAt: new Date().toISOString(),
    lastLogin: null,
  };
  users.push(u);
  write(users);
  return pub(u);
}

// changes: { name?, level?, disabled?, password? }
function update(id, changes, ownerName) {
  const users = read();
  const u = users.find((x) => x.id === id);
  if (!u) throw Object.assign(new Error('Account not found.'), { status: 404 });
  if ('username' in changes && changes.username !== u.username) u.username = checkUsername(changes.username, users, ownerName, id);
  if ('name' in changes) u.name = displayName(changes.name);
  if ('level' in changes) u.level = level(changes.level);
  if ('disabled' in changes) u.disabled = !!changes.disabled;
  if (changes.password) Object.assign(u, hashPassword(checkPassword(changes.password)));
  write(users);
  return pub(u);
}

function remove(id) {
  const users = read();
  const next = users.filter((x) => x.id !== id);
  if (next.length === users.length) throw Object.assign(new Error('Account not found.'), { status: 404 });
  write(next);
}

// Returns the account for a correct username + password, or null. Always does the same amount of work,
// so a wrong username can't be told apart from a wrong password by timing.
const DUMMY = hashPassword('not-a-real-password');
function verify(username, password) {
  const name = String(username || '').trim().toLowerCase();
  const users = read();
  const u = users.find((x) => x.username === name);
  const rec = u || DUMMY;
  const got = crypto.scryptSync(String(password || ''), rec.salt, 64);
  const ok = crypto.timingSafeEqual(got, Buffer.from(rec.hash, 'hex'));
  if (!u || !ok || u.disabled) return null;
  u.lastLogin = new Date().toISOString();
  write(users);
  return pub(u);
}

// Signed-in account changing its own password.
function changeOwnPassword(id, current, next) {
  const users = read();
  const u = users.find((x) => x.id === id);
  if (!u) throw Object.assign(new Error('Account not found.'), { status: 404 });
  const got = crypto.scryptSync(String(current || ''), u.salt, 64);
  if (!crypto.timingSafeEqual(got, Buffer.from(u.hash, 'hex'))) throw bad('Your current password is wrong.');
  Object.assign(u, hashPassword(checkPassword(next)));
  write(users);
}

module.exports = { list, get, create, update, remove, verify, changeOwnPassword, LEVELS, MIN_PASSWORD };
