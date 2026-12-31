const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHost } = require('./server.cjs');

test('accounts, roles and stock on the host', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mjh-'));
  const host = createHost({ dataDir: dir, port: 0, host: '127.0.0.1' });
  const port = await host.start();
  const call = async (name, body, token, headers = {}) => {
    const r = await fetch(`http://127.0.0.1:${port}/api/${name}`, { method: 'POST', body: JSON.stringify(body),
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers } });
    return { status: r.status, ...(await r.json()) };
  };
  const owner = (await call('signup', { email: 'o@x.com', password: 'secret1', name: 'Owner' })).data.session;
  const O = owner.access_token;
  const shop = (await call('rpc', { fn: 'create_business', args: { p_name: 'Shop', p_type: 'shop' } }, O)).data;
  const staffId = (await call('staff', { action: 'create', businessId: shop, email: 's@x.com', password: 'secret2', role: 'staff' }, O)).data.id;
  const S = (await call('signin', { email: 's@x.com', password: 'secret2' })).data.session.access_token;
  await call('staff', { action: 'create', businessId: shop, email: 'a@x.com', password: 'secret3', role: 'auditor' }, O);
  const A = (await call('signin', { email: 'a@x.com', password: 'secret3' })).data.session.access_token;

  const up = (table, rows, t) => call('upsert', { table, rows }, t);
  const get = (table, t, filters = []) => call('select', { table, filters: [['eq', 'store_id', shop], ...filters] }, t);

  await up('products', [{ store_id: shop, id: 'p1', data: { id: 'p1', name: 'Cola', price: 10, stock: 20, unitsSold: 0, startingStock: 20 } }], O);
  const cursor = (await get('products', S)).data[0].updated_at;
  const move = { store_id: shop, id: 'm1', product_id: 'p1', d_stock: -3, d_sold: 3, d_start: 0 };
  await up('stock_moves', [move], S);
  await up('stock_moves', [move], S); // retried: counts once
  await up('products', [{ store_id: shop, id: 'p1', data: { id: 'p1', name: 'Cola 500', price: 11, stock: 999 } }], S);
  const p = (await get('products', O, [['gt', 'updated_at', cursor]])).data[0].data;
  assert.deepStrictEqual([p.name, p.stock, p.unitsSold], ['Cola 500', 17, 3]);

  await up('sales', { store_id: shop, id: 's1', payload: { id: 's1', total: 30 } }, S);
  await up('sales', { store_id: shop, id: 's1', payload: { id: 's1', total: 999 } }, S);
  assert.strictEqual((await get('sales', O)).data[0].payload.total, 30);

  assert.ok((await up('sales', { store_id: shop, id: 's2', payload: {} }, A)).error, 'auditor cannot write');
  assert.ok((await call('staff', { action: 'create', businessId: shop, email: 'b@x.com', password: 'secret4' }, S)).error, 'staff cannot add people');
  assert.ok((await call('select', { table: 'sales', filters: [['eq', 'store_id', 'other']] }, S)).error);
  assert.strictEqual((await get('sales', 'nonsense')).status, 401);
  assert.strictEqual((await call('ping', {}, null, { Origin: 'https://evil.example' })).status, 403);

  await call('staff', { action: 'delete', businessId: shop, id: staffId }, O);
  assert.strictEqual((await get('sales', S)).status, 401, 'removed staff are signed out');

  assert.ok((await call('recover', { email: 'o@x.com', code: 'WRONG', password: 'newpass1' })).error);
  assert.ok((await call('recover', { email: 'o@x.com', code: host.recoveryCode(), password: 'newpass1' })).data.session);
  assert.strictEqual((await get('sales', O)).status, 401);
  host.backup(path.join(dir, 'copy.db'));
  assert.ok(fs.statSync(path.join(dir, 'copy.db')).size > 0);
  await host.stop();
});
