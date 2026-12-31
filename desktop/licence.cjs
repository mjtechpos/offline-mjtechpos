/** Monthly licence codes, checked offline. A code is signed with the seller's private key and names one computer. */
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');

const GRACE_DAYS = 3, TRIAL_DAYS = 7, DAY = 86400000;
const day = t => { const d = new Date(t); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };

function computerId() {
  let raw = '';
  try {
    raw = process.platform === 'win32'
      ? execFileSync('reg', ['query', 'HKLM\\SOFTWARE\\Microsoft\\Cryptography', '/v', 'MachineGuid', '/reg:64'], { encoding: 'utf8', windowsHide: true }).trim().split(/\s+/).pop()
      : fs.readFileSync('/etc/machine-id', 'utf8').trim();
  } catch { raw = require('node:os').hostname(); }
  return crypto.createHash('sha256').update('mjtech:' + raw).digest('hex').slice(0, 12).toUpperCase();
}

/** Returns the paid-until date in a genuine code for this computer, or null. */
function readCode(code, publicKey, id) {
  try {
    const [body, sig] = String(code).replace(/\s+/g, '').split('.');
    const data = Buffer.from(body, 'base64url');
    if (!crypto.verify(null, data, publicKey, Buffer.from(sig, 'base64url'))) return null;
    const [forId, until] = data.toString().split('|');
    return forId === id && /^\d{4}-\d\d-\d\d$/.test(until) ? until : null;
  } catch { return null; }
}

/** get/set store small values in the host database. */
function createLicence({ get, set, publicKey, id, now = Date.now }) {
  // the latest time ever seen, so putting the PC date back does not extend a licence
  const today = () => { const t = Math.max(now(), Number(get('seen') || 0)); set('seen', String(t)); return t; };
  if (!get('installed')) set('installed', String(now()));
  const status = () => {
    const t = today();
    const paid = readCode(get('licence'), publicKey, id);
    const until = paid || day(Number(get('installed')) + TRIAL_DAYS * DAY);
    const grace = paid ? GRACE_DAYS : 0;
    const lastDay = day(Date.parse(until + 'T12:00:00') + grace * DAY);
    return { paid_until: until, grace_days: grace, suspended: day(t) > lastDay, trial: !paid };
  };
  const activate = code => {
    const until = readCode(code, publicKey, id);
    if (!until) throw new Error('This code is not valid for this computer.');
    const old = readCode(get('licence'), publicKey, id);
    if (old && until <= old) throw new Error(`The current code already runs to ${old}.`);
    set('licence', String(code).replace(/\s+/g, ''));
    set('seen', String(now())); // a new payment also clears a wrongly set PC date
    return until;
  };
  return { id, status, activate };
}

module.exports = { createLicence, readCode, computerId };
