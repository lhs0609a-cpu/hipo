const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
Object.assign(process.env, {
  NODE_ENV: 'test',
  DB_STORAGE: ':memory:',
  DATABASE_URL: '',
  POSTGRES_URL: '',
  JWT_SECRET: randomUUID(),
  REAL_MONEY_ENABLED: 'false',
});
const db = require('../src/models');
const ex = require('../src/services/personExchange');
async function run() {
  assert.equal(db.sequelize.options.storage, ':memory:');
  await db.sequelize.sync();
  const create = (name, days, state = 'active') =>
    db.PersonPage.create({
      name,
      handle: name,
      ownerId: randomUUID(),
      state,
      info: {
        marketAccess: true,
        batch: false,
        liquidityCheckedAt: new Date(Date.now() - ex.day * 2),
        expiresAt: new Date(Date.now() + days * ex.day),
      },
    });
  const broken = await create('first', -3);
  const paused = await create('second', -2, 'paused');
  const live = await create('live', 3);
  assert.equal(await db.PersonDeadline.count(), 3);
  db.PersonPage.addHook('beforeUpdate', 'simulateFailure', (p) => {
    if (p.id === broken.id) throw new Error('intentional rollback');
  });
  await ex.tick();
  assert.equal(ex.health().failedMarkets, 1);
  assert.equal((await paused.reload()).info.closure, 'expired');
  assert.equal((await live.reload()).info.batch, true);
  assert.equal((await broken.reload()).info.marketAccess, true);
  db.PersonPage.removeHook('beforeUpdate', 'simulateFailure');
  await ex.tick();
  assert.equal(ex.health().failedMarkets, 0);
  assert.equal((await broken.reload()).info.closure, 'expired');
  assert.equal(await db.PersonDeadline.count(), 1);
  console.log('SCHEDULER PASS');
}
run()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => db.sequelize.close());
