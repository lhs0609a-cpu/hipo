// Child of test-population.cjs --recovery. Only the synthetic copy may be modified.
const assert = require('node:assert/strict');
const path = require('node:path');
const jwt = require('jsonwebtoken');
async function restore() {
  assert.equal(process.env.NODE_ENV, 'test');
  assert.equal(process.env.REAL_MONEY_ENABLED, 'false');
  assert.equal(path.dirname(process.cwd()), path.join(require('node:os').tmpdir(), 'hipo-local-population'));
  assert.match(path.basename(process.cwd()), /^run-[a-z0-9]{6}$/i);
  assert.equal(process.env.DB_STORAGE, path.join(process.cwd(), 'snapshot.sqlite'));
  const db = require('../src/models');
  assert.equal(db.sequelize.getDialect(), 'sqlite');
  assert.equal(db.sequelize.options.storage, process.env.DB_STORAGE);
  const inventory = require('./market-preflight.cjs');
  const client = require('supertest')(require('../server'));
  const { QueryTypes } = require('sequelize');
  const query = sql => db.sequelize.query(sql, { type: QueryTypes.SELECT });
  assert.deepEqual(await query('PRAGMA quick_check'), [{ quick_check: 'ok' }]);
  assert.deepEqual(await query('PRAGMA foreign_key_check'), []);
  const before = await inventory();
  const bids = await db.PersonBid.findAll({ where: { state: 'open' } });
  const ask = await db.PersonOffer.findOne({ where: { state: 'open' } });
  assert.equal(bids.length, 33);
  async function cancel(order) {
    const token = jwt.sign({ userId: order.sellerId || order.userId }, process.env.JWT_SECRET);
    const send = () => client.post('/api/virtual/people/' + order.pageId + '/cancel')
      .set('Authorization', 'Bearer ' + token).timeout(10000)
      .send(order.sellerId ? { offerId: order.id } : { bidId: order.id });
    const replies = await Promise.all([send(), send()]);
    assert.deepEqual(replies.map(r => r.status).sort(), [200, 409]);
  }
  for (let i = 0; i < bids.length; i += 4) await Promise.all(bids.slice(i, i + 4).map(cancel));
  await cancel(ask);
  const after = await inventory();
  assert.deepEqual(after, { ...before, openOffers: 0, openBids: 0, reservedShares: 0,
    reservedPO: '0', virtualPO: '1000000000' });
  const [accounts] = await query(`SELECT COUNT(*) AS checked,
    COUNT(CASE WHEN u.po_balance = 10000 AND w.po_balance = 10000 THEN 1 END) AS correct
    FROM users u LEFT JOIN wallets w ON u.id = w.user_id`);
  assert.deepEqual(accounts, { checked: 100000, correct: 100000 });
  await db.sequelize.close();
  console.log('RESULT ' + JSON.stringify({ before, after, accounts, duplicateCancelPairs: bids.length + 1 }));
}
restore().catch(error => { console.error(error); process.exit(1); });
