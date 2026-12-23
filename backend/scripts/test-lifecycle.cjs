const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
Object.assign(process.env, {
  NODE_ENV: 'test',
  DB_STORAGE: ':memory:',
  POSTGRES_URL: '',
  DATABASE_URL: '',
  JWT_SECRET: randomUUID(),
  REAL_MONEY_ENABLED: 'false',
});
const request = require('supertest')(require('../server'));
const db = require('../src/models');
const ex = require('../src/services/personExchange');
async function main() {
  assert.equal(db.sequelize.options.storage, ':memory:');
  await db.sequelize.sync();
  const users = [];
  for (const username of ['owner', 'buyer', 'staff'])
    users.push(
      await db.User.create({
        username,
        email: username + '@example.test',
        password: 'test',
        role: username === 'staff' ? 'admin' : 'user',
        poBalance: 10000,
      }),
    );
  const [owner, buyer] = users;
  const page = await db.PersonPage.create({
    name: '뷔',
    ownerId: owner.id,
    handle: 'https://example.com/artist',
    state: 'active',
    info: { marketAccess: true, expiresAt: new Date(Date.now() + 86400000).toISOString(), batch: true },
  });
  const url = '/virtual/people/' + page.id;
  const call = async (i, path, body, status = 200) => {
    const token = require('jsonwebtoken').sign({ userId: users[i].id }, process.env.JWT_SECRET);
    const res = await request[body ? 'post' : 'get']('/api' + path)
      .set('Authorization', 'Bearer ' + token)
      .send(body);
    assert.equal(res.status, status, path + ' ' + JSON.stringify(res.body).slice(0, 180));
    return res.body;
  };
  await call(1, '/stock-market/orders/buy', {}, 410);
  const act = (i, action, data, status) => call(i, url + '/sandbox', { action, ...data }, status);
  const item = { title: 'test', content: 'unlocked', amount: 500 };
  const member = await act(0, 'membership', item);
  const exclusive = await act(0, 'exclusive', item);
  const content = async () => (await call(1, url)).sandbox.products.find((r) => r.id === member.id).content;
  assert.equal(await content(), null);
  const order = await act(1, 'buy', { id: member.id, key: randomUUID() });
  assert.equal(await content(), item.content);
  await act(1, 'buy', { id: member.id, key: randomUUID() }, 409);
  await act(1, 'cancel', order);
  assert.equal(await content(), null);
  await act(2, 'settle', order, 409);
  const sale = await act(1, 'buy', { id: exclusive.id, key: randomUUID() });
  await act(0, 'settle', sale, 403);
  await act(2, 'settle', sale);
  await act(2, 'settle', sale, 409);
  assert.equal((await call(0, url)).sandbox.settled, 500);
  await act(0, 'accept', await act(1, 'brand', item));
  assert.equal((await buyer.reload()).poBalance, 10000);
  assert.equal((await owner.reload()).poBalance, 10000);
  await call(1, url + '/buy', { kind: 'issue', key: randomUUID(), price: 100, quantity: 1 });
  assert.equal((await buyer.reload()).poBalance, 9900);
  const outstanding = await act(1, 'buy', { id: member.id, key: randomUUID() });
  await page.update({ info: { ...page.info, expiresAt: '2000-01-01T00:00:00Z' } });
  await call(1, url + '/buy', { kind: 'issue', key: randomUUID(), price: 100, quantity: 1 }, 403);
  await ex.tick();
  await ex.tick();
  assert.equal((await buyer.reload()).poBalance, 10000);
  const history = (await call(1, '/virtual/people/portfolio')).sandboxOrders;
  assert.equal(history.rows.find((o) => o.id === outstanding.id).state, 'cancelled');
  assert.equal(await db.StudioRecord.count({ where: { kind: 'journal' } }), 6);
  assert.equal((await page.reload()).info.closure, 'expired');
  await call(2, url + '/finalize', { note: '잔액 확인' });
  await call(2, url + '/finalize', { note: '중복' }, 409);
  const duplicate = await db.PersonPage.create({
    name: page.name,
    handle: page.handle + '2',
    state: 'active',
    info: {},
  });
  const dupUrl = '/virtual/people/' + duplicate.id;
  await call(1, dupUrl + '/fans', { kind: 'interest', enabled: true });
  const discussion = await db.WikiEntry.create({
    slug: duplicate.id,
    kind: 'talk',
    state: 'active',
    authorId: buyer.id,
    data: {},
  });
  await call(2, dupUrl + '/merge', { targetId: page.id, handle: page.handle, note: 'review' }, 409);
  await discussion.destroy();
  await call(2, dupUrl + '/merge', { targetId: page.id, handle: page.handle, note: '공식 채널 확인' });
  await call(1, dupUrl, null, 404);
  assert.equal((await call(1, url)).fans.interests, 1);
  const stock = await db.Stock.create({ userId: owner.id });
  const old = await db.StockOrder.create({
    targetUserId: owner.id,
    userId: buyer.id,
    stockId: stock.id,
    orderType: 'BUY',
    quantity: 1,
    pricePerShare: 100,
    limitPrice: 100,
    totalAmount: 100,
    engineVersion: 2,
    status: 'PENDING',
    orderMode: 'limit',
  });
  await ex.releaseLegacyOrders();
  assert.equal((await old.reload()).status, 'CANCELLED');
  assert.equal((await buyer.reload()).poBalance, 10000);
  const wiki = '/virtual/people/wiki/v';
  await call(2, wiki + '/policy', { pageId: page.id, handle: page.handle, locked: false });
  await call(1, wiki + '/discuss', { kind: 'report', text: '권리 침해' });
  const report = await db.WikiEntry.findOne({ where: { kind: 'report' } });
  await call(2, wiki + '/moderate', { id: report.id, approve: true, note: '처리 완료' });
  await call(1, wiki + '?version=1', null, 410);
  await call(1, url, null, 404);
  await call(2, url + '/state', { state: 'active' }, 409);
  const list = await call(1, '/virtual/people/wiki/visibility/all');
  assert(!list.visible.includes('v'));
  assert(list.visible.includes('jin'));
  const reportTotals = await require('./market-preflight.cjs')();
  assert.equal(reportTotals.linkedOwners, 1);
  assert.equal(reportTotals.legacyOpen, 0);
  console.log('LIFECYCLE PASS');
}
main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => db.sequelize.close());
