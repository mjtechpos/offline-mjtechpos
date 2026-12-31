// Seller's tool. Keep ~/.mjtech-licence/private.pem secret and backed up: never commit or share it.
//   node tools/licence.cjs setup
//   node tools/licence.cjs make <COMPUTER-ID> <YYYY-MM-DD>
const crypto = require('node:crypto'), fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const dir = path.join(os.homedir(), '.mjtech-licence'), keyFile = path.join(dir, 'private.pem');
const [cmd, id, until] = process.argv.slice(2);
if (cmd === 'setup') {
  if (!fs.existsSync(keyFile)) {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(keyFile, crypto.generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
  }
  const pub = crypto.createPublicKey(fs.readFileSync(keyFile)).export({ type: 'spki', format: 'pem' });
  fs.writeFileSync(path.join(__dirname, '../desktop/licence-public.cjs'), `module.exports = ${JSON.stringify(pub)};\n`);
  console.log('Done. Private key:', keyFile);
} else if (cmd === 'make' && /^[0-9A-F]{12}$/i.test(id || '') && /^\d{4}-\d\d-\d\d$/.test(until || '')) {
  const data = Buffer.from(`${id.toUpperCase()}|${until}`);
  console.log(data.toString('base64url') + '.' + crypto.sign(null, data, fs.readFileSync(keyFile)).toString('base64url'));
} else console.log('Use: setup   or   make <COMPUTER-ID> <YYYY-MM-DD>');
