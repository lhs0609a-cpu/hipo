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
  const pageId = page.id;
  const wiki = '/virtual/people/wiki/v';
  const policy = { pageId, handle: page.handle, locked: false };
  const code = (await call(0, '/viral/referral/code')).referralCode;
  const wallet = await db.Wallet.create({ userId: buyer.id, poBalance: 10000 });
  await call(1, '/viral/referral/apply', { code });
  await call(1, '/referrals/register', { referralCode: code }, 400);
  await call(2, '/referrals/register', { referralCode: code }, 201);
  assert.equal((await buyer.reload()).poBalance, 11000);
  assert.equal((await wallet.reload()).poBalance, 11000);
  assert.equal(await db.CoinTransaction.count({ where: { userId: buyer.id } }), 1);
  const dynamic = await call(1, '/virtual/people/wiki/' + pageId);
  assert.equal(dynamic.pageId, pageId);
  await call(1, url + '/fans', { kind: 'interest', enabled: true });
  const m = await ex.market(page, {});
  const opening = Date.now() + 600000;
  await m.update({ opensAt: new Date(opening), nextAt: new Date(opening), due: new Date(Date.now() - 1) });
  await call(2, url + '/state', { state: 'paused' });
  await ex.tick();
  await call(2, url + '/state', { state: 'active' });
  assert.equal((await call(0, url)).phase, 'opening');
  assert.equal(+(await m.reload()).nextAt, opening);
  await m.update({ opensAt: new Date(Date.now() - 1), nextAt: new Date(Date.now() - 1) });
  await ex.tick();
  assert.equal(await db.Notification.count({ where: { userId: buyer.id, type: 'person_open' } }), 1);
  const buy = () => ({ kind: 'issue', key: randomUUID(), quantity: 1, price: 100 });
  await call(1, url + '/buy', buy());
  for (const path of ['/wallet/balance', '/wallet/po/balance']) {
    const balances = await call(1, path);
    assert.equal(balances.reservedBalance, 100);
    assert.equal(balances.totalBalance, 11000);
  }
  await call(1, url + '/offer', { key: randomUUID(), price: 120, quantity: 1 }, 409);
  await call(2, wiki + '/policy', { ...policy, hidden: true });
  await call(1, url, null, 404);
  await call(1, wiki + '/discuss', { kind: 'talk', text: 'test' }, 410);
  assert.equal((await buyer.reload()).poBalance, 11000);
  await call(2, wiki + '/policy', { ...policy, hidden: false, note: 'reviewed' });
  assert.equal((await call(1, url)).page.marketAccess, true);
  await call(1, wiki + '/discuss', { kind: 'report', text: 'report' });
  const report = await db.WikiEntry.findOne({ where: { kind: 'report' } });
  await call(2, wiki + '/moderate', { id: report.id, approve: true, note: 'ok' });
  await call(2, wiki + '/policy', { ...policy, hidden: false, note: 'reviewed' });
  await call(1, wiki);
  await db.PersonReview.create({
    pageId,
    kind: 'edit',
    state: 'approved',
    authorId: buyer.id,
    data: { grant: { quantity: 1, unlockAt: new Date(Date.now() + 86400000).toISOString() } },
  });
  for (let n = 1; n <= 2; n++) {
    await call(1, url + '/buy', buy());
    await m.update({ nextAt: new Date(Date.now() - 1) });
    await ex.tick();
    assert.equal((await wallet.reload()).poBalance, 11500 - 100 * n);
    assert.equal((await buyer.reload()).poBalance, wallet.poBalance);
  }
  assert.equal((await call(2, '/virtual/people/review')).signals[0].role, 'author');
  assert.equal(await db.Referral.count({ where: { referredUserId: buyer.id, status: 'COMPLETED' } }), 1);
  await page.increment('issued');
  const item = await call(0, url + '/sandbox', {
    action: 'membership',
    title: 'pass',
    amount: 50,
    content: 'ok',
  });
  const order = await call(1, url + '/sandbox', { action: 'buy', id: item.id, key: randomUUID() });
  await call(0, url + '/revoke', {});
  assert.equal((await db.StudioRecord.findByPk(order.id)).state, 'cancelled');
  await call(2, url + '/finalize', { note: 'done' });
  assert.equal(await db.PersonPosition.sum('shares', { where: { pageId } }), 3);
  const other = await db.PersonPage.create({
    name: 'other',
    ownerId: buyer.id,
    handle: 'https://example.com/b',
    state: 'active',
    info: {},
  });
  const p2 = '/virtual/people/' + other.id;
  const application = {
    kind: 'license',
    simulation: true,
    identityUse: true,
    terms: 'virtual-v1',
    reference: 'test-12345',
  };
  await call(1, p2 + '/review', application);
  await call(1, p2 + '/revoke', {});
  await call(2, p2 + '/finalize', { note: 'done' }, 409);
  await call(1, p2 + '/review', application);
  console.log('TRANSITION PASS');
}
main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => db.sequelize.close());
