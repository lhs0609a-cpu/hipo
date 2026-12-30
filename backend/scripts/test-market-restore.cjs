// Reopen a backup in a second process. All writes are confined to disposable SQLite files.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { randomUUID } = require('node:crypto');
const { spawn } = require('node:child_process');

async function run() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hipo-restore-'));
  const source = path.join(dir, 'source.sqlite');
  const restored = path.join(dir, 'restored.sqlite');
  function stage(name, file) {
    return new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [__filename, name], {
        cwd: dir, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
        env: { ...process.env, NODE_ENV: 'test', DB_STORAGE: file, DATABASE_URL: '', POSTGRES_URL: '',
          JWT_SECRET: randomUUID(), REAL_MONEY_ENABLED: 'false' },
      });
      let snapshot, timeout, failure, ready = false, output = '', killed = false;
      const started = Date.now();
      function deadline(phase, ms) {
        clearTimeout(timeout);
        timeout = setTimeout(() => {
          failure = new Error(name + ' ' + phase + ' exceeded ' + ms + 'ms');
          child.kill('SIGKILL');
        }, ms);
      }
      deadline('module loading', 480000);
      child.on('error', error => { failure = error; });
      for (const stream of [child.stdout, child.stderr])
        stream.on('data', data => { output = (output + data).slice(-4096); });
      child.on('message', msg => {
        if (msg === 'ready' && !ready) {
          ready = true;
          console.log(name, 'loaded in', Date.now() - started, 'ms');
          deadline('database checks', 120000);
        } else if (ready && msg.snapshot) {
          snapshot = msg.snapshot;
          if (name === 'seed' && msg.beforeCommit) killed = child.kill('SIGKILL');
        }
      });
      child.once('close', (code, signal) => {
        clearTimeout(timeout);
        if (failure) return reject(failure);
        const expected = name === 'seed' ? killed && signal === 'SIGKILL' : code === 0;
        if (!snapshot || !expected) return reject(new Error(name + ' exited ' + (signal || code) + ' ' + output));
        resolve(snapshot);
      });
    });
  }
  try {
    const before = await stage('seed', source);
    // Copy only durable files. SQLite must rebuild its shared-memory index.
    assert.ok(fs.statSync(source + '-wal').size > 32);
    for (const suffix of ['', '-wal'])
      fs.copyFileSync(source + suffix, restored + suffix, fs.constants.COPYFILE_EXCL);
    const after = await stage('restore', restored);
    assert.deepEqual(after, before);
    console.log('PASS SQLite SIGKILL and WAL recovery, order audit, partial fills, cancellation receipts and consistent wallet and market snapshots');
  } finally {
    for (const file of [source, restored]) {
      for (const suffix of ['', '-wal', '-shm', '-journal']) fs.rmSync(file + suffix, { force: true });
    }
    fs.rmdirSync(dir);
  }
}
async function stage(mode) {
  assert(['seed', 'restore'].includes(mode));
  assert.equal(process.env.NODE_ENV, 'test');
  assert.equal(path.dirname(process.cwd()), path.resolve(os.tmpdir()));
  assert(path.basename(process.cwd()).startsWith('hipo-restore-'));
  assert.equal(process.env.DB_STORAGE, path.join(process.cwd(), mode === 'seed' ? 'source.sqlite' : 'restored.sqlite'));
  const db = require('../src/models');
  assert.equal(db.sequelize.getDialect(), 'sqlite');
  assert.equal(db.sequelize.options.storage, process.env.DB_STORAGE);
  const inventory = require('./market-preflight.cjs');
  const request = require('supertest')(require('../server'));
  process.send('ready');
  if (mode === 'seed') await db.sequelize.query('PRAGMA journal_mode=WAL');
  else {
    const query = sql => db.sequelize.query(sql, { type: require('sequelize').QueryTypes.SELECT });
    assert.deepEqual(await query('PRAGMA integrity_check'), [{integrity_check:'ok'}]);
    assert.deepEqual(await query('PRAGMA foreign_key_check'), []);
  }
  const submit = async (user, url, data, expected = 200) => {
    const token = require('jsonwebtoken').sign({ userId: user.id }, process.env.JWT_SECRET);
    const res = await request[data ? 'post' : 'get']('/api/virtual/people/' + url)
      .set('Authorization', 'Bearer ' + token).send(data);
    assert.equal(res.status, expected, JSON.stringify(res.body).slice(0, 200));
    return res.body;
  };
  const buy = { kind: 'buy', key: 'restore-test-bid', price: 90, quantity: 2 };
  const ask = { key: 'restore-test-offer', price: 110, quantity: 2 };
  if (mode === 'seed') {
    await db.sequelize.sync();
    for (const username of ['owner', 'buyer', 'seller']) {
      const user = await db.User.create({ username, email: username + '@example.test', password: 'test', poBalance: 10000 });
      await db.Wallet.create({ userId: user.id, poBalance: 10000 });
      if (username === 'owner') await db.PersonPage.create({
        name: 'Example', handle: 'https://example.test/owner', ownerId: user.id, state: 'active', issued: 3,
        info: { batch: true, marketAccess: true, expiresAt: new Date(Date.now() + 86400000).toISOString() },
      });
    }
  }
  const page = await db.PersonPage.findOne();
  const user = username => db.User.findOne({ where: { username } });
  const buyer = await user('buyer'), seller = await user('seller');
  const url = page.id + '/';
  if (mode === 'seed') {
    await db.PersonPosition.create({ pageId: page.id, userId: seller.id, shares: 3 });
    await submit(seller, url + 'offer', ask);
    await submit(buyer, url + 'buy', buy);
  }
  const snapshot = await inventory();
  assert.equal(snapshot.reservationMismatch, 0);
  assert.equal(snapshot.shareMismatch, 0);
  assert.equal(snapshot.invalidOpenOrders, 0);
  assert.equal(snapshot.walletMismatch, 0);
  assert.equal(snapshot.reservedPO, '180');
  assert.equal(snapshot.reservedShares, 2);
  assert.equal(snapshot.virtualPO, '29820');
  if (mode === 'seed') {
    const bid = await db.PersonBid.findOne({ where: {state:'open'} });
    // Stop in the real cancellation path after the refund, before COMMIT.
    const { Transaction } = require('sequelize');
    const commit = Transaction.prototype.commit;
    Transaction.prototype.commit = async function (...args) {
      const options = {transaction:this};
      if ((await db.PersonBid.findByPk(bid.id, options)).state === 'open')
        return commit.apply(this, args);
      assert.equal(this.options.type, Transaction.TYPES.IMMEDIATE);
      assert.equal((await db.User.findByPk(buyer.id, options)).poBalance, 10000);
      assert.equal((await db.Wallet.findOne({where:{userId:buyer.id}, ...options})).poBalance, 10000);
      process.send({snapshot, beforeCommit:true});
      return new Promise(() => {});
    };
    await submit(buyer, url + 'cancel', {bidId:bid.id});
    assert.fail('Cancellation bypassed the crash point');
  }
  if (mode === 'restore') {
    const bid = await submit(buyer, url + 'order-result/' + buy.key);
    const offer = await submit(seller, url + 'order-result/' + ask.key);
    assert.equal(bid.remaining, 2);
    assert.equal(offer.remaining, 2);
    const row = await db.PersonBid.findByPk(bid.id);
    await row.update({ remaining: 3 });
    assert.equal((await inventory()).invalidOpenOrders, 1, 'remaining exceeds submitted quantity');
    await row.update({ remaining: 2, price: 95 });
    assert.equal((await inventory()).invalidOpenOrders, 1, 'bid price drift');
    await row.update({ price: 90 });
    const receiptRow = await db.PersonEntry.findOne({where:{kind:'bid',offerId:bid.id}});
    await receiptRow.update({offerId:null});
    assert.equal((await inventory()).invalidOpenOrders, 1, 'open bid without a receipt');
    await receiptRow.update({offerId:bid.id});
    const wallet = await db.Wallet.findOne({ where: { userId: buyer.id } });
    await wallet.update({ poBalance: 10000 });
    assert.equal((await inventory()).walletMismatch, 1);
    await wallet.update({ poBalance: 9820 });
    const sellReceipt = await db.PersonEntry.findOne({ where: { kind: 'offer', offerId: offer.id } });
    await sellReceipt.update({ quantity: 3 });
    assert.equal((await inventory()).invalidOpenOrders, 1);
    await sellReceipt.update({ quantity: 2 });
    assert.deepEqual(await inventory(), snapshot);
    await submit(buyer, url + 'buy', buy, 409);
    await submit(seller, url + 'offer', ask, 409);
    assert.deepEqual(await inventory(), snapshot);
    const position = await db.PersonPosition.findOne({ where: { userId: seller.id } });
    await position.update({ reserved: 1 });
    assert.equal((await inventory()).reservationMismatch, 1);
    await position.update({ reserved: 2 });
    // Commit a cancellation between the wallet's account and open-bid reads.
    await db.sequelize.query('PRAGMA journal_mode=WAL');
    let cancelled = false;
    db.PersonBid.addHook('beforeFind', 'cancel-during-read', async options => {
      if (cancelled || options.where?.userId !== buyer.id) return;
      cancelled = true;
      await submit(buyer, url + 'cancel', { bidId: bid.id });
    });
    const readBalance = async () => {
      const token = require('jsonwebtoken').sign({ userId: buyer.id }, process.env.JWT_SECRET);
      const response = await request.get('/api/wallet/balance').set('Authorization', 'Bearer ' + token).timeout(10000);
      assert.equal(response.status, 200);
      return response.body;
    };
    const during = await readBalance();
    db.PersonBid.removeHook('beforeFind', 'cancel-during-read');
    assert.ok(cancelled);
    assert.equal(during.totalBalance, 10000, 'wallet must not lose PO during cancellation');
    assert.equal(during.availableBalance + during.reservedBalance, 10000);
    const afterCancel = await readBalance();
    assert.equal(afterCancel.availableBalance, 10000);
    assert.equal(afterCancel.reservedBalance, 0);
    await submit(buyer, url + 'cancel', { bidId: bid.id }, 409);
    const released = await submit(seller, url + 'cancel', { offerId: offer.id });
    assert.deepEqual([released.cancelled, released.refundedPO], [2, 0]);
    assert.match(released.message, /미체결 2주/);
    const receipt = await submit(buyer, url + 'order-result/' + buy.key);
    assert.equal(receipt.cancelled, 2);
    assert.equal(receipt.remaining + receipt.filled, 0);
    const end = await inventory();
    assert.equal(end.reservedPO, '0');
    assert.equal(end.reservedShares, 0);
    assert.equal(end.virtualPO, '30000');
    assert.equal(end.walletMismatch + end.reservationMismatch + end.openOffers + end.openBids, 0);
    assert.equal((await buyer.reload()).poBalance, 10000);
    // A limit order fills one share below the limit, then the buyer cancels the rest.
    await page.update({ info: { ...page.info, batch: false } });
    await submit(seller, url + 'offer', { key: 'partial-sale-key', price: 80, quantity: 1 });
    const partial = await submit(buyer, url + 'buy', { ...buy, key: 'partial-buy-key', acknowledgedPrice: 80 });
    assert.equal(partial.filled, 1);
    assert.equal(partial.remaining, 1);
    const reserved = await readBalance();
    assert.equal(reserved.availableBalance, 9830);
    assert.equal(reserved.reservedBalance, 90);
    assert.equal(reserved.totalBalance, 9920);
    let raced = false;
    db.PersonBid.addHook('beforeFind', 'cancel-during-detail', async options => {
      if (raced || options.where?.pageId !== page.id) return;
      raced = true;
      const refund = await submit(buyer, url + 'cancel', { bidId: partial.id });
      assert.deepEqual([refund.id, refund.state, refund.cancelled, refund.refundedPO],
        [partial.id, 'cancelled', 1, 90]);
      assert.match(refund.message, /미체결 1주.*90 PO/);
    });
    const detail = await submit(buyer, page.id);
    db.PersonBid.removeHook('beforeFind', 'cancel-during-detail');
    assert.ok(raced);
    assert.equal(detail.position.shares, 1);
    assert.equal(detail.available + detail.mine.reduce((n, b) => n + b.price * b.remaining, 0),
      9920, 'detail must not lose reserved PO during cancellation');
    const result = await submit(buyer, url + 'order-result/partial-buy-key');
    assert.deepEqual([result.filled, result.cancelled, result.remaining], [1, 1, 0]);
    const final = await readBalance();
    assert.equal(final.availableBalance, 9920);
    assert.equal(final.reservedBalance, 0);
    await submit(buyer, url + 'cancel', { bidId: partial.id }, 409);
    const refreshed = await submit(buyer, page.id);
    assert.equal(refreshed.mine.length, 0);
    assert.equal(refreshed.available, 9920);
    assert.equal(refreshed.position.cost, 80);
    assert.equal((await position.reload()).shares, 2);
    const audit = await inventory();
    assert.equal(audit.shareMismatch + audit.walletMismatch + audit.reservationMismatch, 0);
    assert.equal(Number(audit.virtualPO) + Number(audit.poolPO) + Number(audit.platformPO), 30000);
  }
  await db.sequelize.close();
  process.send({snapshot});
}
if (!process.argv[2]) run().catch(error => { console.error(error); process.exitCode = 1; });
else stage(process.argv[2]).catch(error => { console.error(error); process.exit(1); });
