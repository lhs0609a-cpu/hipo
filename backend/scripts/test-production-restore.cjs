// Run on the app host. Source connection is read-only. No jobs or external API calls.
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const assert = require('node:assert/strict');
const sqlite = require('sqlite3');
const query = (db, sql) => new Promise((resolve, reject) => {
  db.all(sql, (err, rows) => err ? reject(err) : resolve(rows));
});
const close = db => new Promise((resolve, reject) => db.close(err => err ? reject(err) : resolve()));
async function restoreCheck(source) {
  assert.equal(process.env.REAL_MONEY_ENABLED, 'false');
  assert.equal(fs.realpathSync(source), '/data/database.sqlite');
  process.umask(0o077);
  const dir = fs.mkdtempSync('/tmp/hipo-dr-');
  const bak = path.join(dir, 'copy.sqlite');
  const restored = path.join(dir, 'restored.sqlite');
  const start = Date.now();
  const live = new sqlite.Database(source, sqlite.OPEN_READONLY);
  try {
    await query(live, "VACUUM INTO '" + bak + "'");
    const startRestore = Date.now();
    fs.copyFileSync(bak, restored, fs.constants.COPYFILE_EXCL);
    const env = {
      PATH: process.env.PATH, DB_STORAGE: restored, NODE_ENV: 'production', DB_SYNC: 'none',
      VERCEL: '1', REAL_MONEY_ENABLED: 'false', JWT_SECRET: require('node:crypto').randomUUID(),
    };
    const run = args => {
      const child = spawnSync(process.execPath, args, {
        cwd: '/app', env, encoding: 'utf8', timeout: 60000, windowsHide: true,
      });
      assert.equal(child.status, 0, 'Isolated restore failed at ' + args[0]);
      return child.stdout;
    };
    run(['scripts/migrate-integrations.js']);
    const counts = JSON.parse(run(['scripts/market-preflight.cjs']));
    for (const name of ['walletMismatch','missingWallet','negativePO','invalidOpenOrders',
      'reservationMismatch','orphanPositions','shareMismatch','invalidPositions']) assert.equal(counts[name], 0, name);
    const clone = new sqlite.Database(restored, sqlite.OPEN_READONLY);
    try {
      assert.deepEqual(await query(clone, 'PRAGMA integrity_check'), [{ integrity_check: 'ok' }]);
      assert.equal((await query(clone, 'PRAGMA foreign_key_check')).length, 0);
    } finally { await close(clone); }
    const response = run(['-e', `
      const app = require('./server');
      const db = require('./src/models');
      const server = app.listen(0, '127.0.0.1', async () => {
        try {
          const res = await fetch('http://127.0.0.1:' + server.address().port + '/health');
          if (!res.ok || (await res.json()).economyMode !== 'virtual') throw Error();
          await db.User.count();
          await db.Wallet.count();
          console.log('RESTORED_OK');
        } finally { server.close(); await db.sequelize.close(); }
      });
    `]);
    assert(response.includes('RESTORED_OK'));
    const end = Date.now();
    await query(live, "ATTACH DATABASE '" + restored + "' AS restored");
    const [diff] = await query(live, `SELECT
      (SELECT count(*) FROM (SELECT * FROM main.coin_transactions EXCEPT SELECT * FROM restored.coin_transactions)) AS missingLedger,
      (SELECT count(*) FROM (SELECT * FROM restored.coin_transactions EXCEPT SELECT * FROM main.coin_transactions)) AS extraLedger,
      (SELECT count(*) FROM (SELECT user_id,po_balance FROM main.wallets EXCEPT SELECT user_id,po_balance FROM restored.wallets)) AS changedWallets,
      (SELECT count(*) FROM (SELECT user_id,po_balance FROM restored.wallets EXCEPT SELECT user_id,po_balance FROM main.wallets)) AS reverseWallets`);
    console.log(JSON.stringify({observedAt:new Date(),backupMs:startRestore-start,restoreMs:end-startRestore,
      snapshotAgeUpperBoundMs:Date.now()-start, ...diff}));
    if (Object.values(diff).some(Boolean)) process.exitCode = 2;
  } finally {
    await close(live);
    for (const file of [bak,restored])
      for (const suffix of ['', '-wal', '-shm', '-journal']) fs.rmSync(file + suffix, {force:true});
    fs.rmdirSync(dir);
  }
}
restoreCheck(process.env.DB_STORAGE).catch(e => { console.error(e.code || e.name, e.message.slice(0,110)); process.exitCode=1; });
