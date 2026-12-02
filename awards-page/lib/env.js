'use strict';
// Reads .env without any package. Keys in the file are matched case-insensitively.
// The login comes from the .env file (username= / password=). On hosts where you
// can't upload a .env file, ADMIN_USERNAME / ADMIN_PASSWORD environment variables
// work too. Plain USERNAME from the environment is ignored on purpose: Windows sets it.
const fs = require('fs');
const path = require('path');

function parse(text) {
  const out = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const i = line.indexOf('=');
    if (i < 1) continue;
    const key = line.slice(0, i).trim().toLowerCase();
    let val = line.slice(i + 1).trim();
    if (val.length > 1 && ((val[0] === '"' && val.endsWith('"')) || (val[0] === "'" && val.endsWith("'")))) {
      val = val.slice(1, -1);
    }
    out[key] = val;
  }
  return out;
}

function load(root) {
  const file = path.join(root, '.env');
  const envFileFound = fs.existsSync(file);
  const f = envFileFound ? parse(fs.readFileSync(file, 'utf8')) : {};
  const pe = process.env;
  return {
    username: f.username || pe.ADMIN_USERNAME || '',
    password: f.password || pe.ADMIN_PASSWORD || '',
    port: Number(f.port || pe.PORT) || 3000,
    baseUrl: (f.base_url || pe.BASE_URL || '').replace(/\/+$/, ''),
    cookieSecure: /^(1|true|yes)$/i.test(f.cookie_secure || pe.COOKIE_SECURE || ''),
    envFileFound,
  };
}

module.exports = { load };
