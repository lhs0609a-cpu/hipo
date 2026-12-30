// Exercise a newly created isolated database across real process boundaries.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const phase = process.argv[2];
if (!phase) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hipo-restart-'));
  const env = { ...process.env, NODE_ENV:'test', DB_STORAGE:path.join(dir,'test.sqlite'),
    POSTGRES_URL:'',DATABASE_URL:'',JWT_SECRET:randomUUID(),REAL_MONEY_ENABLED:'false',
    TEST_TIME:String(Date.now()) };
  for (const task of ['prepare','migrate','migrate','before','interrupted','after']) {
    const args = task === 'migrate' ? [path.join(__dirname,'migrate-integrations.js')] : [__filename,task];
    const result = spawnSync(process.execPath,args,{env,windowsHide:true,encoding:'utf8',timeout:180000});
    if (result.error) throw result.error;
    if (result.status !== (task === 'interrupted' ? 73 : 0)) throw Error(task + ' failed ' + result.stderr.slice(-1200));
    console.log('PASS',task);
  }
  fs.unlinkSync(env.DB_STORAGE);
  fs.rmdirSync(dir);
} else {
  assert.equal(process.env.NODE_ENV,'test');
  assert.match(path.basename(path.dirname(process.env.DB_STORAGE)),/^hipo-restart-[A-Za-z0-9]{6}$/);
  const db = require('../src/models');
  const otp = require('speakeasy');
  const challenge = require('../src/services/loginChallenge');
  async function run() {
    assert.equal(db.sequelize.getDialect(),'sqlite');
    if (phase === 'prepare') {
      // Simulate existing users from the last release before adding session revocation.
      db.User.removeAttribute('sessionVersion');
      db.User.removeAttribute('closedAt');
      await db.sequelize.sync();
      await db.LoginGuard.drop();
      await db.AccountRecovery.drop();
      await db.GoogleLink.drop();
      await db.ProfilePhoto.drop();
      await db.PostPhoto.drop();
      for (const username of ['accepted','blocked']) await db.User.create({
        username,email:username+'@example.test',password:'fixture',
        twoFactorEnabled:true,twoFactorSecret:otp.generateSecret().base32,
      });
      return;
    }
    const accepted = await db.User.findOne({where:{username:'accepted'}});
    const blocked = await db.User.findOne({where:{username:'blocked'}});
    assert.equal(await db.PostPhoto.count(), 0);
    assert.equal(accepted.sessionVersion, 0);
    assert.equal(accepted.closedAt, null);
    if (phase === 'interrupted') {
      await db.sequelize.query('PRAGMA journal_mode=WAL');
      await db.GoogleLink.create({ userId: accepted.id, subject: 'b'.repeat(64) });
      await db.ProfilePhoto.create({ userId: accepted.id, bytes: Buffer.from('private-photo') });
      // Commit a recovery record, then exit after consuming it but before committing
      // the associated password and session changes. Never close the connection here.
      await db.AccountRecovery.create({ userId: accepted.id, digest: 'a'.repeat(64),
        expiresAt: new Date(Date.now() + 86400000) });
      const transaction = await db.sequelize.transaction();
      for (const model of [db.GoogleLink, db.ProfilePhoto])
        assert.equal(await model.destroy({ where: { userId: accepted.id }, transaction }), 1);
      assert.equal(await db.AccountRecovery.destroy({ where: { userId: accepted.id }, transaction }), 1);
      await accepted.update({ password: 'uncommitted', sessionVersion: 1 }, { transaction });
      process.exit(73);
    }
    let now = Number(process.env.TEST_TIME);
    Date.now = () => now;
    const login = (u,code) => challenge.finish(challenge.begin(u),code);
    const code = u => otp.totp({secret:u.twoFactorSecret,encoding:'base32',time:Math.floor(now/1000)});
    if (phase === 'before') {
      assert.ok(await login(accepted,code(accepted)));
      for(let i=0;i<5;i++) assert.equal(await login(blocked,'wrong'),null);
    } else {
      assert.equal(accepted.password, 'fixture');
      assert.equal((await db.GoogleLink.findByPk(accepted.id)).subject, 'b'.repeat(64));
      const photo = await db.ProfilePhoto.findOne({ where: { userId: accepted.id } });
      assert.equal(photo.bytes.toString(), 'private-photo');
      assert.equal((await db.AccountRecovery.findByPk(accepted.id)).digest, 'a'.repeat(64));
      const { QueryTypes } = require('sequelize');
      assert.deepEqual(await db.sequelize.query('PRAGMA quick_check', { type: QueryTypes.SELECT }), [{ quick_check: 'ok' }]);
      assert.deepEqual(await db.sequelize.query('PRAGMA foreign_key_check', { type: QueryTypes.SELECT }), []);
      assert.equal(await login(accepted,code(accepted)),null);
      assert.equal(await login(blocked,code(blocked)),null);
      now += 301000;
      assert.ok(await login(blocked,code(blocked)));
      assert.ok(await login(accepted,code(accepted)));
    }
  }
  run().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>db.sequelize.close());
}
