'use strict';
const siteKey = process.env.AWARDS_HCAPTCHA_SITE_KEY || '';
const secret = process.env.AWARDS_HCAPTCHA_SECRET || '';
const configured = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(siteKey) && Boolean(secret);

async function verify(token, ip) {
  if (!configured) return 'unavailable';
  if (!token || token.length > 16384) return 'captcha';
  const body = new URLSearchParams({ sitekey: siteKey, secret, response: token });
  if (ip) body.set('remoteip', ip);
  try {
    const response = await fetch('https://api.hcaptcha.com/siteverify', {
      method: 'POST', body, signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) return 'unavailable';
    const result = await response.json();
    return result.success === true ? null : 'captcha';
  } catch { return 'unavailable'; }
}
module.exports = { siteKey: configured ? siteKey : '', verify };
