'use strict';
const fs = require('node:fs');
const path = require('node:path');
const mysql = require('mysql2/promise');
const root = path.join(__dirname, '..', 'data');
const database = process.env.AWARDS_DB_NAME;
const pool = database && mysql.createPool({
  database, user: process.env.AWARDS_DB_USER, password: process.env.AWARDS_DB_PASSWORD,
  socketPath: process.env.AWARDS_DB_SOCKET, host: process.env.AWARDS_DB_HOST || '127.0.0.1',
  charset: 'utf8mb4', connectionLimit: 6,
});
const layouts = {
  sessions: ['sessions.json', 'sessions'],
  users: ['users.json', 'users'], assets: ['assets/index.json', 'assets'], history: ['history.json', 'entries'],
};
function readFile(name, fallback) {
  try { return JSON.parse(fs.readFileSync(path.join(root, name), 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return fallback; throw error; }
}
function writeFile(name, value) {
  const file = path.join(root, name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file + '.tmp', JSON.stringify(value), { mode: 0o600 });
  fs.renameSync(file + '.tmp', file);
}
function localList(collection) {
  if (collection === 'pages') {
    const dir = path.join(root, 'pages');
    if (!fs.existsSync(dir)) return [];
    return fs.readdirSync(dir).filter(f => f.endsWith('.json')).map(f => readFile('pages/' + f));
  }
  const [file, field] = layouts[collection];
  const value = readFile(file, null);
  if (value === null) return [];
  if (!Array.isArray(value[field])) throw Error('Invalid legacy file ' + file);
  return collection === 'history' ? [value[field]] : value[field];
}
function key(collection, value) {
  if (collection === 'history') return 'shared';
  return collection === 'pages' ? value.slug : value.id;
}
function lookup(collection, value) {
  if (collection === 'users') return value.username;
  if (collection === 'assets') return value.hash;
  return null;
}
function decode(row) {
  return typeof row.document === 'string' ? JSON.parse(row.document) : row.document;
}
async function list(collection) {
  if (!pool) return localList(collection);
  const [rows] = await pool.execute('SELECT document FROM award_records WHERE collection=? ORDER BY id', [collection]);
  return rows.map(decode);
}
async function get(collection, id) {
  if (!pool) return localList(collection).find(v => key(collection, v) === id) || null;
  const [rows] = await pool.execute('SELECT document FROM award_records WHERE collection=? AND id=?', [collection, id]);
  return rows.length ? decode(rows[0]) : null;
}
async function byLookup(collection, value) {
  if (!pool) return localList(collection).find(row => lookup(collection, row) === value) || null;
  const [rows] = await pool.execute('SELECT document FROM award_records WHERE collection=? AND lookup_key=?', [collection, value]);
  return rows.length ? decode(rows[0]) : null;
}
async function count(collection) {
  if (!pool) return localList(collection).length;
  const [rows] = await pool.execute('SELECT COUNT(*) AS total FROM award_records WHERE collection=?', [collection]);
  return Number(rows[0].total);
}
async function ping() {
  if (pool) await pool.query('SELECT 1');
}
async function insert(connection, collection, value) {
  await connection.execute('INSERT INTO award_records (collection,id,lookup_key,document) VALUES (?,?,?,?)',
    [collection, key(collection, value), lookup(collection, value), JSON.stringify(value)]);
}
async function save(collection, value, oldId) {
  const id = key(collection, value);
  if (pool) {
    if (oldId == null) await insert(pool, collection, value);
    else await pool.execute('UPDATE award_records SET id=?,lookup_key=?,document=? WHERE collection=? AND id=?',
      [id, lookup(collection, value), JSON.stringify(value), collection, oldId]);
  } else if (collection === 'pages') {
    writeFile('pages/' + id + '.json', value);
    if (oldId && oldId !== id) fs.unlinkSync(path.join(root, 'pages', oldId + '.json'));
  } else {
    const [file, field] = layouts[collection];
    const values = collection === 'history' ? value : localList(collection).filter(v => v.id !== oldId).concat(value);
    writeFile(file, { [field]: values, updatedAt: new Date().toISOString() });
  }
}
async function remove(collection, id) {
  if (pool) await pool.execute('DELETE FROM award_records WHERE collection=? AND id=?', [collection, id]);
  else if (collection === 'pages') fs.unlinkSync(path.join(root, 'pages', id + '.json'));
  else {
    const [file, field] = layouts[collection];
    writeFile(file, { [field]: localList(collection).filter(v => v.id !== id), updatedAt: new Date().toISOString() });
  }
}

// The builder runs one instance. Serialize compound writes after body parsing, including
// the asset usage check and page renames, while ordinary reads proceed independently.
let pending = Promise.resolve();
function write(action) {
  const result = pending.then(action);
  pending = result.catch(() => {});
  return result;
}

async function initialize(objects) {
  if (!pool || await get('migration', 'legacy-v1')) return;
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    for (const collection of ['pages', 'users', 'history', 'assets']) {
      for (const value of localList(collection)) {
        if (collection === 'assets') {
          const name = objects.filename(value);
          const bytes = fs.readFileSync(path.join(root, 'assets', 'files', name));
          await objects.importFile(name, bytes, value);
        }
        await insert(connection, collection, value);
      }
    }
    await insert(connection, 'migration', { id: 'legacy-v1' });
    await connection.commit();
  } catch (error) { await connection.rollback(); throw error; }
  finally { connection.release(); }
}
module.exports = { list, get, byLookup, count, ping, save, remove, initialize, write, root };
