// Isolated synthetic population. No target URL or database override is accepted.
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { randomUUID, createSecretKey } = require('node:crypto');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const jwt = require('jsonwebtoken');
const dir = path.join(require('node:os').tmpdir(), 'hipo-local-population');
fs.mkdirSync(dir, {recursive:true});
const run = fs.mkdtempSync(path.join(dir, 'run-'));
const file = path.join(run, 'synthetic.sqlite');
Object.assign(process.env, { NODE_ENV:'test', DB_STORAGE:file, POSTGRES_URL:'', DATABASE_URL:'',
  REAL_MONEY_ENABLED:'false', JWT_SECRET:randomUUID(), INITIAL_PO_BALANCE:'10000', DB_SYNC:'none' });
const app = require('../server');
const db = require('../src/models');
const password = randomUUID();
const key = createSecretKey(Buffer.from(process.env.JWT_SECRET));
const n = 100000;
const uid = i => '00000000-0000-4000-8000-' + String(i).padStart(12,'0');
const agent = new http.Agent({keepAlive:true, maxSockets:64});
let server;
function request(route, token, body, method = body ? 'POST' : 'GET') {
  return new Promise((resolve,reject) => {
    const headers = {};
    if (token) headers.authorization = 'Bearer ' + token;
    if (body) headers['content-type']='application/json';
    const req = http.request({hostname:'127.0.0.1', port:server.address().port, agent, method,
      path:'/api/'+route, headers}, res => {
      let data = '';
      res.setEncoding('utf8');
      res.on('data', x => data += x);
      res.on('error',reject);
      res.on('end',()=>{try{resolve({status:res.statusCode, data:JSON.parse(data)})}catch(e){reject(e)}});
    });
    const deadline = setTimeout(()=>req.destroy(Object.assign(new Error('timeout'),{code:'ETIMEDOUT'})),10000);
    req.once('close',()=>clearTimeout(deadline));
    req.on('error',reject);
    req.end(body ? JSON.stringify(body) : undefined);
  });
}
const report = { started:new Date(), population:n, node:process.version, phases:[] };
function save() {
  fs.writeFileSync(path.join(run,'report.json'), JSON.stringify(report,null,2));
}
async function phase(label, count, parallel, work) {
  let next=0, done=0, failed=0;
  const samples=[], errors={};
  const start=performance.now();
  const record=()=>{
    const sorted=samples.slice().sort((a,b)=>a-b);
    const ms=performance.now()-start;
    const q=f=>Math.round(sorted[Math.ceil(f*sorted.length)-1]||0);
    report.current={label,parallel,done,failed,errors,seconds:+(ms/1000).toFixed(2),rps:Math.round(done*1000/ms),
      p50ms:q(.5),p95ms:q(.95),p99ms:q(.99),maxms:q(1),rssMB:Math.round(process.memoryUsage().rss/1048576)};
    save();
  };
  await Promise.all(Array.from({length:parallel}, async()=>{
    while(next<count){
      const i=++next, t=performance.now();
      try { await work(i); }
      catch(e) {
        failed++;
        const code=e.code||e.name;
        errors[code]=(errors[code]||0)+1;
        if(failed<3)console.error(label,i,code,e.message.slice(0,100));
      }
      samples.push(performance.now()-t);
      if (++done%(count<1000 ? 100 : 5000)===0)record();
    }
  }));
  record();
  console.log(JSON.stringify(report.current));
  report.phases.push(report.current);delete report.current;save();
  if(failed)process.exitCode=1;
}
async function main() {
  console.log(run);
  assert.equal(db.sequelize.getDialect(),'sqlite');
  assert.equal(db.sequelize.options.storage,file);
  await db.sequelize.query('PRAGMA journal_mode=WAL');
  await db.sequelize.sync();
  const sql = s => db.sequelize.query(s);

  server=app.listen(0,'127.0.0.1');await once(server,'listening');
  const first=await request('auth/register',null,{username:'qa1',email:'qa1@example.test',password});
  assert.equal(first.status,201);
  const id1=first.data.user.id;
  const id=i=>i===1?id1:uid(i);
  const token=i=>jwt.sign({userId:id(i)},key,{expiresIn:'30m'});
  // Copy the real registration defaults. No real account data enters the database.
  await sql('CREATE TABLE population AS WITH RECURSIVE seq(i) AS (SELECT 2 UNION ALL SELECT i+1 FROM seq WHERE i<100000) SELECT i, printf(\'00000000-0000-4000-8000-%012d\', i) AS uid FROM seq');
  for (const [table,values] of [
    ['users',{id:'p.uid',username:"'qa'||p.i",email:"'qa'||p.i||'@example.test'",display_name:"'qa'||p.i",referral_code:'NULL'}],
    ['wallets',{id:'p.uid',user_id:'p.uid'}],
    ['coin_transactions',{id:'p.uid',user_id:'p.uid',related_id:'p.uid'}],
  ]) {
    const [cols]=await sql('PRAGMA table_info('+table+')');
    const names=cols.map(c=>c.name);
    const expressions=names.map(k=>values[k] || 's."'+k+'"');
    await sql('INSERT INTO '+table+' ("'+names.join('","')+'") SELECT '+expressions.join(',')+
      ' FROM (SELECT * FROM '+table+' LIMIT 1) s CROSS JOIN population p');
    console.log('seeded',table);
  }
  await sql('DROP TABLE population');
  const [counts]=await sql('SELECT (SELECT count(*) FROM users) users,(SELECT count(*) FROM wallets) wallets,(SELECT count(*) FROM coin_transactions) grants,(SELECT sum(po_balance) FROM users) po');
  report.seed=counts[0];save();
  assert.deepEqual(report.seed,{users:n,wallets:n,grants:n,po:n*10000});
  if (process.argv.includes('--soak')) {
    return require('./soak-population.cjs')({db,request,report,save,id,token,password,n,sql});
  }
  if (process.argv.includes('--peak')) {
    // Keep the target fixed to this process's loopback server and synthetic accounts.
    report.deadlineMs = 10000;
    await phase('login-burst',96,24,async i=>{
      const index=i*997;
      const login=await request('auth/login',null,{email:'qa'+index+'@example.test',password});
      assert.equal(login.status,200);
      assert.equal(login.data.user.id,id(index));
      const session=await request('auth/me',login.data.token);
      assert.equal(session.status,200);
      assert.equal(session.data.user.id,id(index));
    });
    await phase('mixed-wallet-sessions',10000,24,async i=>{
      const index=i*10;
      const r=await request(i%2?'wallet/balance':'auth/me',token(index));
      assert.equal(r.status,200);
      if(i%2){
        assert.equal(r.data.availableBalance,10000);
        assert.equal(r.data.reservedBalance,0);
      } else assert.equal(r.data.user.id,id(index));
    });
    const [audit]=await sql(`SELECT COUNT(*) AS users, SUM(u.po_balance) AS po,
      COUNT(CASE WHEN w.user_id IS NULL OR w.po_balance<>10000 OR u.po_balance<>10000 THEN 1 END) AS drift
      FROM users u LEFT JOIN wallets w ON w.user_id=u.id`);
    report.audit=audit[0]; save();
    assert.deepEqual(report.audit,{users:n,po:n*10000,drift:0});
    assert.equal(report.phases.some(p=>p.failed),false);
    report.finished=new Date();save();
    return;
  }
  if (process.argv.includes('--recovery')) {
    report.deadlineMs = 10000;
    await phase('password-login',48,12,async i=>{
      const j=i*2017;
      const r=await request('auth/login',null,{email:'qa'+j+'@example.test',password});
      assert.equal(r.status,200);
      assert.equal(r.data.user.id,id(j));
      assert.ok(r.data.token);
    });
    const page=await db.PersonPage.create({
      name:'Recovery', handle:'https://example.test/recovery', ownerId:id(1), state:'active', issued:3,
      info:{batch:true,marketAccess:true,expiresAt:new Date(Date.now()+86400000).toISOString()},
    });
    await db.PersonPosition.create({pageId:page.id,userId:id(2),shares:3});
    const url='virtual/people/'+page.id+'/';
    const ask=await request(url+'offer',token(2),{key:'recovery-offer',price:110,quantity:2});
    assert.equal(ask.status,200);
    const bid=i=>request(url+'buy',token(i+2),{kind:'buy',key:'recovery-bid-'+i,price:90,quantity:2});
    await phase('open-bids',32,8,async i=>assert.equal((await bid(i)).status,200));
    const retries=await Promise.all(Array.from({length:8},()=>bid(33)));
    report.submissions=retries.map(r=>r.status).sort();
    save();
    assert.deepEqual(report.submissions,[200,...Array(7).fill(409)]);
    await phase('wallet-with-open-bids',528,16,async i=>{
      const r=await request('wallet/balance',token(3+(i-1)%33));
      assert.equal(r.status,200);
      for (const view of [r.data,r.data.wallet]) {
        assert.equal(view.availableBalance,9820);
        assert.equal(view.reservedBalance,180);
        assert.equal(view.totalBalance,10000);
      }
    });
    const inventory=require('./market-preflight.cjs');
    const before=await inventory();
    assert.equal(before.openBids,33);
    assert.equal(before.openOffers,1);
    assert.equal(before.reservedShares,2);
    assert.equal(before.reservedPO,'5940');
    assert.equal(before.virtualPO,String(n*10000-5940));
    for (const name of ['walletMismatch','missingWallet','negativePO','invalidOpenOrders',
      'reservationMismatch','orphanPositions','shareMismatch','invalidPositions']) assert.equal(before[name],0,name);
    const target=path.join(run,'snapshot.sqlite');
    const start=performance.now();
    await sql('VACUUM INTO '+db.sequelize.escape(target));
    report.copyMs=Math.round(performance.now()-start);
    const restart=performance.now();
    const child=require('node:child_process').spawnSync(process.execPath,
      [path.join(__dirname,'restore-population.cjs')],{cwd:run,windowsHide:true,timeout:180000,
        encoding:'utf8',env:{...process.env,DB_STORAGE:target}});
    if(child.error)throw child.error;
    assert.equal(child.status,0,child.stderr);
    report.restoreAndAuditMs=Math.round(performance.now()-restart);
    report.recovery=JSON.parse(child.stdout.split('RESULT ').pop());
    assert.deepEqual(report.recovery.before,before);
    assert.deepEqual(await inventory(),before);
    assert.equal(report.phases.some(p=>p.failed),false);
    report.finished=new Date();save();
    return;
  }
  if (process.argv.includes('--settings-only')) {
    const route = 'users/notification-settings';
    const keys = ['social','trading','dividend','system','priceAlert'];
    report.deadlineMs = 10000;
    // One account per hundred, in groups of four. Each device changes a different key.
    await phase('concurrent-preferences',1000,4,async i=>{
      const t = token(i*100);
      const replies = await Promise.all(keys.map(k=>request(route,t,{settings:{[k]:false}},'PUT')));
      replies.forEach((r,index)=>{
        assert.equal(r.status,200);
        assert.equal(r.data.settings[keys[index]],false);
      });
      const check = await request(route,t);
      assert.equal(check.status,200);
      assert.deepEqual(check.data.settings,Object.fromEntries(keys.map(k=>[k,false])));
    });
    const mismatch = keys.map(k=>
      `json_extract(notification_settings,'$.${k}') IS NOT (cast(substr(username,3) AS integer)%100!=0)`
    ).join(' OR ');
    const [rows] = await sql(`SELECT count(*) AS users,sum(po_balance) AS po,
      sum(CASE WHEN ${mismatch} THEN 1 ELSE 0 END) AS mismatches FROM users`);
    report.audit=rows[0]; save();
    assert.deepEqual(report.audit,{users:n,po:n*10000,mismatches:0});
    report.finished=new Date();save();
    return;
  }
  await phase('authenticated-session',n,48,async i=>{
    const r=await request('auth/me',token(i));
    assert.equal(r.status,200);
    assert.equal(r.data.user.id,id(i));
    assert.equal(r.data.user.poBalance,10000);
    assert.equal(r.data.user.username,'qa'+i);
  });
  await phase('password-login',48,4,async i=>{
    const j=i*2017;
    const r=await request('auth/login',null,{email:'qa'+j+'@example.test',password});
    assert.equal(r.status,200);assert.equal(r.data.user.id,id(j));
  });
  const tasks=[
    ['wallet/transactions',r=>r.transactions.length===1&&r.transactions[0].amount===10000],
    ['notifications',r=>r.unreadCount===0],
    ['users/notification-settings',r=>r.settings.social===true],
    ['watchlist',r=>r.watchlist.length===0],
    ['wallet/balance',r=>r.availableBalance===10000&&r.totalBalance===10000&&r.reservedBalance===0],
  ];
  for(const [route,valid] of tasks) await phase(route,500,16,async i=>{
    const r=await request(route,token(i*197));
    assert.equal(r.status,200);assert.ok(valid(r.data));
  });
  // Independent user journeys, evenly split across the population.
  await phase('mixed-actions',n,32,async i=>{
    const t=token(i);
    if(i%10===0){
      const settings={social:false};
      const w=await request('users/notification-settings',t,{settings},'PUT');
      assert.equal(w.status,200);
      const check=await request('users/notification-settings',t);
      assert.equal(check.data.settings.social,false);
    }else if(i%10===1){
      const profile=await request('users/'+id(i-1||n),t);
      assert.equal(profile.status,200);
      assert.equal(profile.data.user.id,id(i-1||n));
      assert.ok(!('email' in profile.data.user) && !('poBalance' in profile.data.user));
    }else{
      const [route,valid]=tasks[(i%10-2)%tasks.length];
      const r=await request(route,t);
      assert.equal(r.status,200);assert.ok(valid(r.data));
      if(route==='wallet/transactions')assert.equal(r.data.transactions[0].userId,id(i));
    }
  });
  const [audit]=await sql("SELECT count(*) users, sum(po_balance) po, sum(CASE WHEN json_extract(notification_settings,'$.social')=0 THEN 1 ELSE 0 END) muted FROM users");
  report.audit=audit[0];save();
  assert.deepEqual(report.audit,{users:n,po:n*10000,muted:10000});
  report.finished=new Date();save();
}
main().catch(e=>{console.error(e.name,e.message.slice(0,350),e.stack.split('\n').slice(1,3));process.exitCode=1})
  .finally(async()=>{agent.destroy();if(server)server.close();await db.sequelize.close()});
