/**
 * The shop's host server: does for the local network what Supabase did online (accounts, shops, sync).
 * Plain Node (http + node:sqlite), no native modules. The rules mirror supabase/migrations.
 */
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const APPEND = ['sales', 'closed_shifts', 'stock_log', 'expenses', 'refunds', 'drawers', 'credit_payments']; // never changed once written
const MUTABLE = ['products', 'open_tabs', 'settings'];
const STOCK = ['stock', 'unitsSold', 'startingStock'];
const MAX_BODY = 25 * 1024 * 1024;
const fail = (message, code, status) => Object.assign(new Error(message), { code, status, expected: true });

const hashPw = pw => { const salt = crypto.randomBytes(16); return salt.toString('base64') + ':' + crypto.scryptSync(String(pw), salt, 32).toString('base64'); };
const checkPw = (pw, stored) => {
  if (!stored) return false;
  const [salt, hash] = stored.split(':');
  return crypto.timingSafeEqual(crypto.scryptSync(String(pw), Buffer.from(salt, 'base64'), 32), Buffer.from(hash, 'base64'));
};
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const num = x => (Number.isFinite(Number(x)) ? Number(x) : 0);
const isLoopback = a => a === '127.0.0.1' || a === '::1' || a === '::ffff:127.0.0.1';

function openStore(file) {
  const db = new DatabaseSync(file);
  db.exec(`PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL;
    CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL, name TEXT NOT NULL, pw TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS tokens (hash TEXT PRIMARY KEY, user_id TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS businesses (id TEXT PRIMARY KEY, name TEXT NOT NULL, type TEXT NOT NULL, pw TEXT);
    CREATE TABLE IF NOT EXISTS memberships (user_id TEXT NOT NULL, business_id TEXT NOT NULL, role TEXT NOT NULL, seq INTEGER, PRIMARY KEY (user_id, business_id));
    CREATE TABLE IF NOT EXISTS docs (tbl TEXT NOT NULL, store_id TEXT NOT NULL, id TEXT NOT NULL, body TEXT NOT NULL, deleted INTEGER NOT NULL DEFAULT 0,
      stamp TEXT NOT NULL, PRIMARY KEY (tbl, store_id, id));
    CREATE INDEX IF NOT EXISTS docs_pull ON docs (tbl, store_id, stamp);`);
  return db;
}

function createHost({ dataDir, webDir, port = 4800, host = '0.0.0.0', publicKey, computerId, now }) {
  fs.mkdirSync(dataDir, { recursive: true });
  const db = openStore(path.join(dataDir, 'host.db'));
  const q = (sql, ...p) => db.prepare(sql).all(...p);
  const one = (sql, ...p) => db.prepare(sql).get(...p);
  const run = (sql, ...p) => db.prepare(sql).run(...p);
  const tx = fn => { db.exec('BEGIN IMMEDIATE'); try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; } };

  // The code that resets an owner's password. Made once per installation; shown only on the host computer.
  if (!one(`SELECT 1 FROM meta WHERE key = 'recovery'`)) run(`INSERT INTO meta VALUES ('recovery', ?)`, crypto.randomBytes(5).toString('hex').toUpperCase());
  const recoveryCode = () => one(`SELECT value FROM meta WHERE key = 'recovery'`).value;

  const meta = k => one('SELECT value FROM meta WHERE key = ?', k)?.value;
  const setMeta = (k, v) => run('INSERT INTO meta VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', k, v);
  const licence = publicKey ? require('./licence.cjs').createLicence({ get: meta, set: setMeta, publicKey, id: computerId, now }) : null;

  // Every change gets a later time than the one before, even if the PC clock is put back: devices pull "newer than X".
  const stamp = () => {
    const last = Number(one(`SELECT value FROM meta WHERE key = 'clock'`)?.value || 0);
    const t = Math.max(Date.now(), last + 1);
    run(`INSERT INTO meta VALUES ('clock', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`, String(t));
    return new Date(t).toISOString();
  };

  const roleIn = (userId, businessId) => one('SELECT role FROM memberships WHERE user_id = ? AND business_id = ?', userId, businessId)?.role;
  const addMember = (userId, businessId, role) => run('INSERT INTO memberships VALUES (?, ?, ?, (SELECT COALESCE(MAX(seq), 0) + 1 FROM memberships))', userId, businessId, role);
  const session = user => {
    const token = crypto.randomBytes(32).toString('base64url');
    run('INSERT INTO tokens VALUES (?, ?)', sha(token), user.id);
    return { access_token: token, user: { id: user.id, email: user.email } };
  };
  const cleanEmail = e => String(e || '').trim().toLowerCase();
  const createUser = (email, password, name) => {
    email = cleanEmail(email);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw fail('That email address does not look right.');
    if (String(password || '').length < 6) throw fail('Password must be at least 6 characters.');
    if (one('SELECT 1 FROM users WHERE email = ?', email)) throw fail('That email already has an account.');
    const user = { id: crypto.randomUUID(), email };
    run('INSERT INTO users VALUES (?, ?, ?, ?)', user.id, email, String(name || '').trim() || email.split('@')[0], hashPw(password));
    return user;
  };

  // Slow down password guessing from a phone on the Wi-Fi.
  const attempts = new Map();
  const guard = key => { const a = attempts.get(key); if (a && a.n >= 5 && Date.now() < a.until) throw fail('Too many wrong tries. Wait 5 minutes.'); };
  const miss = key => { const a = attempts.get(key) || { n: 0, until: 0 }; const n = Date.now() > a.until && a.n >= 5 ? 1 : a.n + 1; attempts.set(key, { n, until: Date.now() + 5 * 60000 }); };

  // ───── calls that need no sign-in ─────
  const open = {
    ping: () => ({ app: 'mjtech-pos-host', hasShop: !!one('SELECT 1 FROM businesses') }),
    signup: ({ email, password, name }, req) => {
      if (!isLoopback(req.socket.remoteAddress)) throw fail('New shops can only be registered on the host computer.');
      return { session: session(createUser(email, password, name)) };
    },
    signin: ({ email, password }, req) => {
      const key = cleanEmail(email) + '|' + req.socket.remoteAddress;
      guard(key);
      const u = one('SELECT * FROM users WHERE email = ?', cleanEmail(email));
      if (!u || !checkPw(password, u.pw)) { miss(key); throw fail('Wrong email or password.'); }
      attempts.delete(key);
      return { session: session(u) };
    },
    recover: ({ email, code, password }, req) => {
      if (!isLoopback(req.socket.remoteAddress)) throw fail('Reset the owner password on the host computer.');
      guard('recover');
      if (String(code || '').trim().toUpperCase() !== recoveryCode()) { miss('recover'); throw fail('Wrong recovery code.'); }
      const u = one('SELECT u.* FROM users u JOIN memberships m ON m.user_id = u.id AND m.role = ? WHERE u.email = ?', 'owner', cleanEmail(email));
      if (!u) throw fail('No owner account with that email.');
      if (String(password || '').length < 6) throw fail('New password must be at least 6 characters.');
      run('UPDATE users SET pw = ? WHERE id = ?', hashPw(password), u.id);
      run('DELETE FROM tokens WHERE user_id = ?', u.id);
      return { session: session(u) };
    },
  };

  // ───── reading and writing records ─────
  function select(user, { table, columns, filters = [], order, limit }) {
    const eq = Object.fromEntries(filters.filter(f => f[0] === 'eq').map(f => [f[1], f[2]]));
    const gt = filters.find(f => f[0] === 'gt');
    if (table === 'profiles') {
      const where = eq.id ? ['u.id = ?', eq.id] : ['u.email = ?', eq.email];
      return q(`SELECT u.id, u.name, u.email FROM users u WHERE ${where[0]} AND (u.id = ? OR u.id IN (SELECT m2.user_id FROM memberships m1 JOIN memberships m2 ON m2.business_id = m1.business_id WHERE m1.user_id = ?))`, where[1], user.id, user.id);
    }
    if (table === 'memberships') {
      if (eq.user_id !== undefined) {
        return q('SELECT m.business_id, m.role, b.name, b.type FROM memberships m JOIN businesses b ON b.id = m.business_id WHERE m.user_id = ? ORDER BY m.seq', user.id)
          .map(r => ({ business_id: r.business_id, role: r.role, businesses: { name: r.name, business_type: r.type } }));
      }
      if (!roleIn(user.id, eq.business_id)) throw fail('Not allowed.', '42501');
      return q('SELECT m.user_id, m.role, u.email, u.name FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.business_id = ?', eq.business_id)
        .map(r => ({ user_id: r.user_id, role: r.role, profiles: { email: r.email, name: r.name } }));
    }
    if (![...APPEND, ...MUTABLE, 'stock_moves'].includes(table)) throw fail('Unknown table.', '42P01');
    if (!roleIn(user.id, eq.store_id)) throw fail('Not allowed.', '42501');
    const rows = q(`SELECT id, body, deleted, stamp FROM docs WHERE tbl = ? AND store_id = ? AND stamp > ? ORDER BY stamp LIMIT ?`,
      table, eq.store_id, gt ? String(gt[2]) : '', Math.min(limit || 1000, 1000));
    return rows.map(r => {
      const body = JSON.parse(r.body);
      if (APPEND.includes(table)) return { id: r.id, payload: body, received_at: r.stamp };
      if (table === 'stock_moves') return { id: r.id };
      return { id: r.id, data: body, deleted: !!r.deleted, updated_at: r.stamp };
    });
  }

  const getDoc = (tbl, store, id) => one('SELECT body FROM docs WHERE tbl = ? AND store_id = ? AND id = ?', tbl, store, id);
  const putDoc = (tbl, store, id, body, deleted = 0) => run(
    `INSERT INTO docs VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(tbl, store_id, id) DO UPDATE SET body = excluded.body, deleted = excluded.deleted, stamp = excluded.stamp`,
    tbl, store, id, JSON.stringify(body), deleted ? 1 : 0, stamp());

  function upsert(user, { table, rows }) {
    const list = Array.isArray(rows) ? rows : [rows];
    if (![...APPEND, ...MUTABLE, 'stock_moves'].includes(table)) throw fail('Unknown table.', '42P01');
    return tx(() => {
      for (const r of list) {
        const role = roleIn(user.id, r.store_id);
        if (!role || role === 'auditor') throw fail('Not allowed.', '42501');
        if (r.id === undefined || r.id === null) throw fail('A record has no id.', '23502');
        const id = String(r.id);
        const old = getDoc(table, r.store_id, id);
        if (APPEND.includes(table)) {
          if (!r.payload) throw fail('Empty record.', '23502');
          if (!old) putDoc(table, r.store_id, id, r.payload); // a retry changes nothing
        } else if (table === 'stock_moves') {
          if (old) continue;                                  // already applied
          putDoc(table, r.store_id, id, r);
          const product = getDoc('products', r.store_id, String(r.product_id));
          if (!product) continue;
          const data = JSON.parse(product.body);
          [['stock', r.d_stock], ['unitsSold', r.d_sold], ['startingStock', r.d_start]].forEach(([field, d]) => {
            if (num(d) !== 0) data[field] = Math.round((num(data[field]) + num(d)) * 1e6) / 1e6;
          });
          putDoc('products', r.store_id, String(r.product_id), data);
        } else if (table === 'products') {
          const data = { ...r.data };
          if (old) {                                          // only stock moves change stock
            const before = JSON.parse(old.body);
            for (const f of STOCK) { delete data[f]; if (before[f] !== undefined && before[f] !== null) data[f] = before[f]; }
          }
          putDoc(table, r.store_id, id, data);
        } else {
          putDoc(table, r.store_id, id, r.data ?? {}, r.deleted);
        }
      }
      return null;
    });
  }

  // ───── shops ─────
  const owns = (user, businessId, message) => { if (roleIn(user.id, businessId) !== 'owner') throw fail(message); };
  const rpcs = {
    create_business(user, { p_name, p_type }) {
      const name = String(p_name || '').trim();
      if (!name) throw fail('Enter the business name.');
      // only the first account on this computer, or someone who is already an owner, may open a shop
      const owned = one(`SELECT COUNT(*) AS n FROM memberships WHERE user_id = ? AND role = 'owner'`, user.id).n;
      if (!owned && one('SELECT 1 FROM businesses')) throw fail('This computer already has a shop. Ask the owner to add you under Team.');
      if (owned >= 2) throw fail('One account can have up to 2 shops.');
      const id = crypto.randomUUID();
      return tx(() => { run('INSERT INTO businesses (id, name, type) VALUES (?, ?, ?)', id, name, String(p_type || 'other')); addMember(user.id, id, 'owner'); return id; });
    },
    check_shop_password(user, { p_business, p_password }) {
      owns(user, p_business, 'Only the owner can open this shop this way.');
      const h = one('SELECT pw FROM businesses WHERE id = ?', p_business)?.pw;
      return !h ? 'unset' : checkPw(p_password, h) ? 'ok' : 'wrong';
    },
    set_shop_password(user, { p_business, p_password, p_account_password }) {
      owns(user, p_business, 'Only the owner can set this password.');
      if (String(p_password || '').length < 6) throw fail('Use at least 6 characters.');
      const login = one('SELECT pw FROM users WHERE id = ?', user.id).pw;
      if (checkPw(p_password, login)) throw fail('Use a password different from your sign-in password.');
      if (one('SELECT pw FROM businesses WHERE id = ?', p_business).pw && !checkPw(p_account_password || '', login)) throw fail('Your sign-in password is wrong.');
      const others = q(`SELECT b.pw FROM businesses b JOIN memberships m ON m.business_id = b.id WHERE m.user_id = ? AND m.role = 'owner' AND b.id <> ?`, user.id, p_business);
      if (others.some(o => checkPw(p_password, o.pw))) throw fail('Your other shop already uses that password.');
      run('UPDATE businesses SET pw = ? WHERE id = ?', hashPw(p_password), p_business);
      return null;
    },
    // no subscriptions or cloud deletion on a local host
    my_business_status: () => (licence ? [licence.status()] : []),
    my_shop_deletion: () => null,
    request_shop_deletion() { throw fail('Deleting a shop is not available on a local host.'); },
    cancel_shop_deletion() { throw fail('Deleting a shop is not available on a local host.'); },
  };

  // ───── Team screen (same as supabase/functions/manage-staff) ─────
  function manageStaff(caller, body) {
    const businessId = String(body.businessId || '');
    if (roleIn(caller.id, businessId) !== 'owner') throw fail('Only the owner can manage staff.');
    const role = r => (r === 'owner' || r === 'auditor' ? r : 'staff');
    const others = id => one('SELECT COUNT(*) AS n FROM memberships WHERE user_id = ? AND business_id <> ?', id, businessId).n;
    return tx(() => {
      if (body.action === 'create') {
        const existing = one('SELECT id FROM users WHERE email = ?', cleanEmail(body.email));
        if (existing) {
          if (roleIn(existing.id, businessId)) throw fail('That person is already in this business.');
          addMember(existing.id, businessId, role(body.role));
          return { ok: true, id: existing.id, existing: true };
        }
        const u = createUser(body.email, body.password, body.name);
        addMember(u.id, businessId, role(body.role));
        return { ok: true, id: u.id };
      }
      const id = String(body.id || '');
      const current = roleIn(id, businessId);
      if (!current) throw fail('That person is not in this business.');
      if (body.action === 'update') {
        if (body.role !== undefined) {
          if (id === caller.id && role(body.role) !== 'owner') throw fail('You cannot take the owner role away from yourself.');
          run('UPDATE memberships SET role = ? WHERE user_id = ? AND business_id = ?', role(body.role), id, businessId);
        }
        const name = typeof body.name === 'string' && body.name.trim();
        if (name || body.password !== undefined) {
          if (id !== caller.id && others(id) > 0) throw fail('This person also belongs to another business, so only they can change their name or password.');
          if (name) run('UPDATE users SET name = ? WHERE id = ?', name, id);
          if (body.password !== undefined) {
            if (String(body.password).length < 6) throw fail('Password must be at least 6 characters.');
            run('UPDATE users SET pw = ? WHERE id = ?', hashPw(body.password), id);
            run('DELETE FROM tokens WHERE user_id = ?', id);
          }
        }
        return { ok: true };
      }
      if (body.action === 'delete') {
        if (id === caller.id) throw fail('You cannot remove your own account.');
        if (current === 'owner' && one(`SELECT COUNT(*) AS n FROM memberships WHERE business_id = ? AND role = 'owner'`, businessId).n <= 1) throw fail('You cannot remove the last owner.');
        run('DELETE FROM memberships WHERE user_id = ? AND business_id = ?', id, businessId);
        if (others(id) === 0) { run('DELETE FROM tokens WHERE user_id = ?', id); run('DELETE FROM users WHERE id = ?', id); }
        return { ok: true };
      }
      throw fail('Unknown action.');
    });
  }

  const signedIn = {
    select,
    upsert,
    rpc: (user, { fn, args }) => { if (!Object.hasOwn(rpcs, fn)) throw fail('Unknown function.'); return rpcs[fn](user, args || {}); },
    staff: (user, body) => manageStaff(user, body),
    signout: (user, _b, token) => { run('DELETE FROM tokens WHERE hash = ?', sha(token)); return null; },
  };

  const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };
  function serveFile(req, res) {
    // the app's screens are only for the host computer itself; phones have the Android app
    if (!webDir || !isLoopback(req.socket.remoteAddress)) { res.writeHead(403); return res.end('Use the MjTech POS app to connect to this host.'); }
    const root = path.resolve(webDir);
    let file = path.resolve(root, '.' + new URL(req.url, 'http://x').pathname);
    if (file !== root && !file.startsWith(root + path.sep)) { res.writeHead(403); return res.end(); }
    if (file === root || !fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(root, 'index.html');
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    fs.createReadStream(file).pipe(res);
  }

  const server = http.createServer((req, res) => {
    const name = /^\/api\/(\w+)$/.exec(req.url || '')?.[1];
    if (!name) return serveFile(req, res);
    const send = (status, body) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
    // Other web pages open in a browser must not be able to call the host.
    const origin = req.headers.origin;
    if (req.method !== 'POST' || !String(req.headers['content-type'] || '').startsWith('application/json') || (origin && new URL(origin).host !== req.headers.host && !/^(https?|capacitor):\/\/localhost$/.test(origin))) return send(403, { error: { message: 'Not allowed.' } });
    const chunks = [];
    let size = 0;
    req.on('data', c => { size += c.length; if (size > MAX_BODY) req.destroy(); else chunks.push(c); });
    req.on('end', () => {
      try {
        const body = JSON.parse(Buffer.concat(chunks).toString() || '{}');
        if (Object.hasOwn(open, name)) return send(200, { data: open[name](body, req) });
        const token = String(req.headers.authorization || '').replace(/^Bearer /, '');
        const user = token && one('SELECT u.id, u.email FROM tokens t JOIN users u ON u.id = t.user_id WHERE t.hash = ?', sha(token));
        if (!user) return send(401, { error: { message: 'Your sign-in has expired. Sign in again.' } });
        if (!Object.hasOwn(signedIn, name)) return send(404, { error: { message: 'Unknown request.' } });
        send(200, { data: signedIn[name](user, body, token) });
      } catch (e) {
        if (!e.expected) console.error('[host]', e);
        send(e.status || 400, { error: { message: e.expected ? e.message : 'The host could not do that.', code: e.code } });
      }
    });
  });

  return {
    recoveryCode,
    shopNames: () => q('SELECT name FROM businesses ORDER BY rowid').map(r => r.name),
    licence,
    backup(file) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.rmSync(file, { force: true }); db.prepare('VACUUM INTO ?').run(file); },
    start: () => new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, host, () => resolve(server.address().port)); }),
    stop: () => new Promise(resolve => server.close(() => { db.close(); resolve(); })),
  };
}

module.exports = { createHost };
