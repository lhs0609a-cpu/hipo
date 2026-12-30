// Offline migration rehearsal. Supply a trusted previous server source directory.
// Never use a live DB or start the previous HTTP service against upgraded storage.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {randomUUID} = require('node:crypto');
const {spawnSync} = require('node:child_process');

function main(previous) {
  assert.ok(previous, 'Expected path to previous server source');
  const old = path.resolve(previous);
  assert.ok(fs.existsSync(path.join(old,'src/models/User.js')));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'hipo-compat-'));
  const file = path.join(dir,'fixture.sqlite');
  const env = { ...process.env, NODE_PATH:path.resolve(__dirname,'../node_modules'),
    NODE_ENV:'test', DB_STORAGE:file, DB_SYNC:'none', POSTGRES_URL:'', DATABASE_URL:'',
    JWT_SECRET:randomUUID(), REAL_MONEY_ENABLED:'false' };
  try {
    for(const name of ['legacy-create','migrate','upgrade','legacy-write','migrate','verify']) {
      const args = name==='migrate' ? [path.join(__dirname,'migrate-integrations.js')]
        : [__filename,'--fixture',name,old];
      const r=spawnSync(process.execPath,args,{cwd:dir,env,windowsHide:true,timeout:240000,encoding:'utf8'});
      if(r.error) throw r.error;
      assert.equal(r.status,0,r.stderr.slice(-1200));
      console.log('PASS',name);
    }
    console.log('Data round trip only. Block legacy HTTP rollback: missing sessionVersion and closedAt.');
  } finally {
    for (const suffix of ['', '-wal', '-shm', '-journal']) fs.rmSync(file+suffix,{force:true});
    fs.rmdirSync(dir);
  }
}
async function fixture(name,old) {
  assert.equal(process.env.NODE_ENV,'test');
  assert.equal(path.dirname(process.cwd()),path.resolve(os.tmpdir()));
  assert.match(path.basename(process.cwd()),/^hipo-compat-[a-z0-9]{6}$/i);
  assert.equal(process.env.DB_STORAGE,path.join(process.cwd(),'fixture.sqlite'));
  const legacy=name.startsWith('legacy-');
  const db=require(path.join(legacy?old:path.resolve(__dirname,'..'),'src/models'));
  const {sequelize,User,Wallet}=db;
  assert.equal(sequelize.getDialect(),'sqlite');
  assert.equal(sequelize.options.storage,process.env.DB_STORAGE);
  const username='compatqa';
  try {
    if(legacy){
      assert.ok(!User.rawAttributes.sessionVersion && !User.rawAttributes.closedAt);
      if(name==='legacy-create'){
        await sequelize.sync();
        const user=await User.create({username,email:'compat@example.test',password:randomUUID(),poBalance:10000});
        await Wallet.create({userId:user.id,poBalance:10000});
        return;
      }
    }
    const user=await User.findOne({where:{username}});
    assert.equal(user.poBalance,10000);
    assert.equal((await Wallet.findOne({where:{userId:user.id}})).poBalance,10000);
    if(name==='legacy-write') {
      await user.update({displayName:'roundtrip'});
      return;
    }
    if(name==='upgrade') {
      assert.equal(user.sessionVersion,0);
      assert.equal(user.closedAt,null);
      await user.update({sessionVersion:3});
      await db.AccountRecovery.create({userId:user.id,digest:'a'.repeat(64),expiresAt:new Date(Date.now()+60000)});
      return;
    }
    assert.equal(name,'verify');
    assert.equal(user.displayName,'roundtrip');
    assert.equal(user.sessionVersion,3);
    assert.equal((await db.AccountRecovery.findByPk(user.id)).digest,'a'.repeat(64));
    const query=sql=>sequelize.query(sql,{type:require('sequelize').QueryTypes.SELECT});
    assert.deepEqual(await query('PRAGMA integrity_check'),[{integrity_check:'ok'}]);
    assert.deepEqual(await query('PRAGMA foreign_key_check'),[]);
  } finally { await sequelize.close(); }
}
if(process.argv[2]==='--fixture') fixture(process.argv[3],process.argv[4]).catch(e=>{console.error(e);process.exitCode=1;});
else main(process.argv[2]);
