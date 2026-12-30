// Invoked only by the isolated loopback harness.
const assert = require('node:assert/strict');
const { setTimeout: sleep } = require('node:timers/promises');
module.exports = async ({db,request,report,save,id,token,password,n,sql}) => {
  const page = await db.PersonPage.create({
    name:'Soak', handle:'https://example.test/soak', ownerId:id(1), state:'active', issued:3,
    info:{batch:true,marketAccess:true,expiresAt:new Date(Date.now()+86400000).toISOString()},
  });
  await db.PersonPosition.create({pageId:page.id,userId:id(2),shares:3});
  const url='virtual/people/'+page.id+'/';
  const start=performance.now(), duration=process.argv.includes('--long') ? 900000 : 300000;
  report.durationMs=duration;
  report.deadlineMs=10000;
  let reads=0, failed=0, calls=0;
  const stats={}, errors={};
  async function api(route,...args) {
    calls++;
    const r=await request(route,...args);
    if(r.status!==200) throw new Error(route.split('/').pop()+' HTTP '+r.status);
    return r.data;
  }
  async function worker(name,delay,work) {
    const times=stats[name]??=[];
    for(let i=1;performance.now()-start<duration;i++){
      const t=performance.now();
      try { await work(i); }
      catch(e) {
        const code=name+' '+(e.code||e.message.slice(0,50));
        errors[code]=(errors[code]||0)+1;
        if(++failed<4) console.error(code,e.stack.split('\n').slice(-4));
      }
      times.push(Math.round(performance.now()-t));
      if(failed>=10) break;
      await sleep(delay);
    }
  }
  function checkpoint(){
    report.seconds=Math.round((performance.now()-start)/1000);
    report.calls=calls;
    report.distinctReadUsers=Math.min(n-1000,reads);
    report.failed=failed;
    report.errors=errors;
    report.phases=Object.entries(stats).map(([label,values])=>{
      const sorted=values.slice().sort((a,b)=>a-b);
      const q=f=>sorted[Math.ceil(f*values.length)-1];
      return {label,count:values.length,p95ms:q(.95),p99ms:q(.99),maxms:q(1)};
    });
    save();
    console.log(report.seconds,calls,failed);
  }
  const lag=require('node:perf_hooks').monitorEventLoopDelay({resolution:20});
  lag.enable();
  const timer=setInterval(checkpoint,30000);
  try {
    await Promise.all([
      ...Array.from({length:10},()=>worker('read',18,async()=>{
        const j=1001+(reads++%(n-1000));
        if(j%2) assert.equal((await api('auth/me',token(j))).user.id,id(j));
        else assert.equal((await api('wallet/balance',token(j))).availableBalance,10000);
      })),
      worker('login-session',2500,async i=>{
        const j=501+i%500;
        const login=await api('auth/login',null,{email:'qa'+j+'@example.test',password});
        assert.ok(login.token);
        assert.equal((await api('auth/me',login.token)).user.id,id(j));
      }),
      worker('order-cancel',750,async i=>{
        const auth=token(3+i%498), key='soak-order-'+i;
        await api(url+'buy',auth,{kind:'buy',key,price:90,quantity:2});
        const bid=await api(url+'order-result/'+key,auth);
        assert.ok(bid.id);
        const held=await api('wallet/balance',auth);
        assert.equal(held.reservedBalance,180);
        assert.equal(held.availableBalance,9820);
        await api(url+'cancel',auth,{bidId:bid.id});
        const refunded=await api('wallet/balance',auth);
        assert.equal(refunded.reservedBalance,0);
        assert.equal(refunded.availableBalance,10000);
      })
    ]);
  } finally { clearInterval(timer); lag.disable(); report.maxLoopDelayMs=Math.round(lag.max/1e6); checkpoint(); }
  const [rows]=await sql('SELECT COUNT(*) users,SUM(u.po_balance) po,COUNT(CASE WHEN w.user_id IS NULL OR w.po_balance<>10000 OR u.po_balance<>10000 THEN 1 END) drift FROM users u LEFT JOIN wallets w ON w.user_id=u.id');
  report.audit=rows[0];
  report.inventory=await require('./market-preflight.cjs')();
  save();
  assert.deepEqual(report.audit,{users:n,po:n*10000,drift:0});
  for(const k of ['walletMismatch','missingWallet','negativePO','invalidOpenOrders','reservationMismatch','orphanPositions','shareMismatch','invalidPositions','openBids']) assert.equal(report.inventory[k],0,k);
  assert.equal(failed,0);
  assert.ok(performance.now()-start>=duration);
  report.finished=new Date();
  save();
};
