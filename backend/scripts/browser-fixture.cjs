// Local-only server for the browser tests. No persistent database or live accounts.
const { randomUUID } = require('node:crypto');
const assert = require('node:assert/strict');
Object.assign(process.env, {
  GOOGLE_CLIENT_ID: 'local-fixture', GOOGLE_CLIENT_SECRET: 'local-fixture',
  GOOGLE_CALLBACK_URL: 'https://hipo.test/api/auth/google/callback',
  NODE_ENV: 'test', DB_STORAGE: ':memory:', DATABASE_URL: '', POSTGRES_URL: '',
  REAL_MONEY_ENABLED: 'false', JWT_SECRET: randomUUID(), INITIAL_PO_BALANCE: '10000',
});
const app = require('../server');
const db = require('../src/models');

const startupTimer = setTimeout(() => {
  console.error('Browser fixture startup timeout');
  process.exit(1);
}, 60000);
async function start() {
  assert.equal(db.sequelize.getDialect(), 'sqlite');
  assert.equal(db.sequelize.options.storage, ':memory:');
  await db.sequelize.sync();
  // Only transport to the provider is simulated. Exercise the actual Passport callback.
  const strategy = require('../src/config/passport')._strategy('google');
  const profile = { id: 'local-google-id', emails: [{ verified: true, value: 'social-only@example.test' }] };
  strategy._oauth2.getOAuthAccessToken = (code, params, done) => done(null, 'fixture', null, {});
  strategy.userProfile = (token, done) => done(null, profile);
  const authenticate = strategy.authenticate;
  strategy.authenticate = function (req, options) {
    if (options.state) return this.redirect('/api/auth/google/callback?code=fixture&state=' + encodeURIComponent(options.state));
    return authenticate.call(this, req, options);
  };
  if (process.env.HIPO_FIXTURE_REVIEWER_PASSWORD) {
    await require('../src/services/registerAccount')({ email: 'moderator@example.test', username: 'fixture-admin', role: 'admin',
      password: await require('bcryptjs').hash(process.env.HIPO_FIXTURE_REVIEWER_PASSWORD, 10) });
    const owner = await require('../src/services/registerAccount')({
      email: 'owner@example.test', username: 'market-owner', password: 'disabled' });
    const market = await db.PersonPage.create({
      name: '거래 확인', handle: 'https://example.test/market', state: 'active', ownerId: owner.id,
      info: { marketAccess: true, batch: false, expiresAt: new Date(Date.now() + 86400000).toISOString() },
    });
    const exchange = require('../src/services/personExchange');
    const schedule = await exchange.market(market, {});
    const opensAt = new Date(Date.now() + 3600000);
    await schedule.update({ opensAt, nextAt: opensAt });
    console.log('MARKET ' + market.id);
    process.stdin.on('data', async data => {
      if (data.toString().trim() === 'open') {
        // Advance the test auction only after the browser observed its reservation.
        const transaction = await require('../src/services/tradingTransaction')();
        try {
          const due = new Date(Date.now() - 100);
          await schedule.reload({ transaction });
          await schedule.update({ opensAt: due, nextAt: due }, { transaction });
          await exchange.advance(market, schedule, { transaction });
          assert.equal(schedule.opensAt, null);
          await transaction.commit();
        } catch (error) {
          if (!transaction.finished) await transaction.rollback();
          throw error;
        }
        console.log('MARKET OPEN');
        return;
      }
      if (data.toString().trim() !== 'audit') return;
      const audit = await require('./market-preflight.cjs')();
      assert.equal(audit.shareMismatch + audit.walletMismatch + audit.reservationMismatch +
        audit.openOffers + audit.openBids + audit.missingWallet, 0);
      // Admin, issuer, password account, Google-only account and reporter.
      assert.equal(await db.User.count(), 5);
      assert.equal(await db.User.count({ where: { closedAt: { [db.sequelize.Sequelize.Op.ne]: null } } }), 2);
      assert.equal(await db.GoogleLink.count(), 0);
      assert.equal(Number(audit.virtualPO) + Number(audit.poolPO) + Number(audit.platformPO), 5 * 10000);
      assert.equal((await market.reload()).issued, 3);
      const trade = await db.PersonEntry.findOne({ where: { pageId: market.id, kind: 'buy' } });
      assert.deepEqual([trade.quantity, trade.gross, trade.proceeds, trade.royalty, trade.platform], [1, 80, 78, 1, 1]);
      console.log('AUDIT OK');
    });
  }
  db.User.afterCreate(async (user, options) => {
    if (user.email !== 'browser@example.com') return;
    // Ten offsetting pairs create a second page without changing the test balance.
    await db.CoinTransaction.bulkCreate(Array.from({ length: 20 }, (_, i) => ({
      userId: user.id, coinType: 'PO', source: 'OTHER', description: '테스트 원장 ' + i,
      transactionType: i % 2 ? 'SPEND' : 'EARN', amount: i % 2 ? -1 : 1,
      balanceAfter: i % 2 ? 0 : 1, createdAt: new Date(Date.now() - (20 - i) * 60000),
    })), { transaction: options.transaction });
    await db.Notification.bulkCreate(Array.from({ length: 21 }, (_, i) => ({
      userId: user.id, type: 'system', title: '테스트 알림 ' + i,
      message: '브라우저 테스트', createdAt: new Date(Date.now() - (21 - i) * 60000),
    })), { transaction: options.transaction });
  });
  const page = await db.PersonPage.create({
    name: '테스트 작가', handle: 'https://example.org/artist', state: 'active',
    info: { job: '작가', bio: '테스트 소개', marketAccess: false, batch: true },
  });
  const server = app.listen(0, '127.0.0.1', () => {
    clearTimeout(startupTimer);
    console.log('READY ' + server.address().port + ' ' + page.id);
  });
  process.stdin.resume();
  process.stdin.on('end', () => server.close(() => process.exit(0)));
}
start().catch(error => { console.error(error.message); process.exit(1); });
