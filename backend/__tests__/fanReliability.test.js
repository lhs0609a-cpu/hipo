process.env.REAL_MONEY_ENABLED = 'false';
const {randomUUID}=require('node:crypto');
const jwt=require('jsonwebtoken');
const db=require('../src/models');
const request=require('supertest')(require('../server'));
const dir=require('../src/services/personDirectory');
const {today}=require('../src/services/fanGames');
const anniversary=require('../src/services/anniversary');
const root='/api/virtual/people';
let owner,fan,admin,page,p;
function send(user,url,body){
 const r=request[body?'post':'get'](url);
 if(user) r.set('Authorization','Bearer '+jwt.sign({userId:user.id},process.env.JWT_SECRET));
 return r.send(body);
}
const save=(user,kind,extras={})=>send(user,root+'/home/save',{kind,...extras});
beforeAll(async()=>{
 expect(db.sequelize.options.storage).toBe(':memory:');
 await db.sequelize.sync();
 [owner,fan,admin]=await db.User.bulkCreate(['owner','fan','admin'].map(username=>({username,role:username==='admin'?'admin':'user',password:'fixture',email:username+'@example.test'})));
 const e=dir.entries[0];
 page=await db.PersonPage.create({...e,ownerId:owner.id,state:'active',info:{...e.info,marketAccess:true,expiresAt:new Date(Date.now()+86400000).toISOString()}});
 p=root+'/'+page.id;
});
afterAll(()=>db.sequelize.close());
test('poll projection error rolls back before commit, retries count only once',async()=>{
 const payload={title:'QA',endsAt:new Date(Date.now()+86400000).toISOString(),options:['A','B']};
 const log=jest.spyOn(console,'error').mockImplementation(()=>{});
 try{
 jest.spyOn(db.Poll,'findByPk').mockRejectedValueOnce(Error('read failure'));
 await send(owner,'/api/polls',payload).expect(500);
 expect(await db.Poll.count()).toBe(0);
 await send(owner,'/api/polls',payload).expect(201);
 const option=await db.PollOption.findOne();
 const url='/api/polls/'+option.pollId;
 await send(fan,url).expect(200);
 const vote={optionIds:[option.id]};
 await send(fan,url+'/vote',{optionIds:[option.id+1000]}).expect(400);
 const original=db.Poll.findByPk.getMockImplementation();
 db.Poll.findByPk.mockImplementationOnce(original).mockRejectedValueOnce(Error('read failure'));
 await send(fan,url+'/vote',vote).expect(500);
 expect(await db.PollVote.count()).toBe(0);
 expect((await option.reload()).votesCount).toBe(0);
 const responses=await Promise.all([send(fan,url+'/vote',vote),send(fan,url+'/vote',vote)]);
 expect(responses.map(r=>r.status).sort()).toEqual([200,400]);
 expect((await option.reload()).votesCount).toBe(1);
 }finally{log.mockRestore();jest.restoreAllMocks()}
});
test('authenticated read projections and missing community status',async()=>{
 for(const path of ['/qa/my-questions','/qa/users/'+owner.id+'/questions','/polls','/video-calls/bookings'])await send(fan,'/api'+path).expect(200);
 const id=randomUUID();
 for(const suffix of ['members','messages','notices','stats'])await send(fan,'/api/shareholder-community/'+id+'/'+suffix).expect(404);
 await send(fan,'/api/chat/'+id+'/level/me').expect(404);
 const room=await db.ShareholderCommunity.create({name:'Q',creatorId:owner.id});
 await send(fan,'/api/chat/'+room.id+'/vice-admins').expect(200);
});
test('batch results stay per-account, duplicate chat and checks are idempotent',async()=>{
 const checks=await Promise.all(Array.from({length:20},()=>save(fan,'check')));
 expect(checks.filter(x=>x.body.created).length).toBe(1);
 const key=randomUUID(),message={text:'응원합니다',key};
 const responses=await Promise.all([send(fan,p+'/club/chat',message),send(fan,p+'/club/chat',message),send(owner,p+'/club/chat',message)]);
 expect(responses.map(r=>r.status)).toEqual([200,200,200]);
 expect(await db.MarketMessage.count()).toBe(2);
 await send(fan,p+'/club/chat',{key,text:'변경'}).expect(409);
 const date=new Date(today()*86400000).toISOString().slice(0,10);
 const votes=await Promise.all([send(fan,p+'/daily',{date,choice:1}),send(owner,p+'/daily',{date,choice:2}),send(admin,p+'/daily',{date,choice:99})]);
 expect(votes.map(r=>r.status)).toEqual([200,200,400]);
 expect(votes.slice(0,2).map(r=>r.body.today.choice)).toEqual(['1','2']);
 await send(fan,p+'/daily',{date,choice:1}).expect(409);
 const feed=(await send(fan,root+'/home/feed')).body;
 expect(feed.stats.doneByPage[page.id]).toEqual(['daily']);
 await save(fan,'exit',{reason:'complex'}).expect(200);
 expect((await send(admin,root+'/home/report')).body.reasons.complex).toBe(1);
});
test('closed rooms allow unsubscription and restricted rooms stay hidden',async()=>{
 const {code}=(await save(owner,'room',{open:true})).body;
 await save(fan,'friend',{code}).expect(200);
 await save(owner,'room',{open:false}).expect(200);
 await send(null,root+'/home/visit/'+code).expect(404);
 await save(fan,'friend',{code,enabled:false}).expect(200);
 await save(owner,'room',{open:true});
 expect((await send(fan,root+'/home/feed')).body.friends).toHaveLength(0);
 await db.AccountRestriction.create({userId:owner.id,adminId:admin.id,reason:'QA',active:true});
 await send(null,root+'/home/visit/'+code).expect(404);
 await db.AccountRestriction.destroy({where:{userId:owner.id}});
});
test('order result reconciles a lost response for the submitting user only',async()=>{
 const key=randomUUID();
 const order=await send(fan,p+'/buy',{key,kind:'issue',price:100,quantity:1}).expect(200);
 const url=p+'/order-result/'+key;
 expect((await send(fan,url).expect(200)).body.id).toBe(order.body.id);
 await send(admin,url).expect(404);
});
test('anniversaries require a complete valid date',()=>{
 expect(anniversary('2013년 그룹 데뷔')).toBeNull();
 expect(anniversary('2025-02-29')).toBeNull();
 expect(anniversary('블랙핑크 · 2016.08.08 그룹 데뷔').date).toBe('08-08');
 expect(anniversary('MLB 첫 출전 · 2005-07-04').label).toBe('첫 출전 기념일');
 expect(anniversary('2008년 9월 23일 미니 1집').date).toBe('09-23');
});
