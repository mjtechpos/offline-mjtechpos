const assert = require('node:assert'), crypto = require('node:crypto');
const { createLicence } = require('./licence.cjs');
const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
const make = s => { const d = Buffer.from(s); return d.toString('base64url') + '.' + crypto.sign(null, d, privateKey).toString('base64url'); };
const store = {}; let t = Date.parse('2027-01-01T12:00:00');
const l = createLicence({ get: k => store[k], set: (k, v) => { store[k] = v; }, publicKey, id: 'ABC', now: () => t });
const at = d => { t = Date.parse(d + 'T12:00:00'); return l.status().suspended; };
assert.equal(at('2027-01-08'), false);  // trial
assert.equal(at('2027-01-09'), true);
assert.throws(() => l.activate(make('OTHER|2027-02-01')));
l.activate(make('ABC|2027-02-01'));
assert.equal(at('2027-02-04'), false);  // 3 days of grace
assert.equal(at('2027-02-05'), true);
assert.equal(at('2027-01-10'), true);   // date turned back
assert.throws(() => l.activate(make('ABC|2027-02-01')));
console.log('licence checks passed');
