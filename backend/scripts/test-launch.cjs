const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
Object.assign(process.env, {
  NODE_ENV: 'test',
  DB_STORAGE: ':memory:',
  POSTGRES_URL: '',
  DATABASE_URL: '',
  JWT_SECRET: randomUUID(),
  REAL_MONEY_ENABLED: 'false',
});
const request = require('supertest')(require('../server'));
const db = require('../src/models');
const ex = require('../src/services/personExchange');
async function main() {
  assert.equal(db.sequelize.options.storage, ':memory:');
  await db.sequelize.sync();
  const users = [];
  for (const username of ['owner', 'buyer', 'staff'])
    users.push(
      await db.User.create({
        username,
        email: username + '@example.test',
        password: 'test',
        role: username === 'staff' ? 'admin' : 'user',
        poBalance: 10000,
      }),
    );
  const [owner, buyer] = users;
  const page = await db.PersonPage.create({
    name: '뷔',
    ownerId: owner.id,
    handle: 'https://example.com/artist',
    state: 'active',
    info: { marketAccess: false, expiresAt: new Date(Date.now() + 86400000).toISOString(), batch: true },
  });
  const url = '/virtual/people/' + page.id;
  const call = async (i, path, body, status = 200) => {
    const token = require('jsonwebtoken').sign({ userId: users[i].id }, process.env.JWT_SECRET);
    const res = await request[body ? 'post' : 'get']('/api' + path)
      .set('Authorization', 'Bearer ' + token)
      .send(body);
    assert.equal(res.status, status, path + ' ' + JSON.stringify(res.body).slice(0, 180));
    return res.body;
  };
  const pageId = page.id;
  const root = '/virtual/people';
  const consent = (enabled) => ({ enabled, terms: 'content-v1' });
  await call(1, url + '/content-consent', consent(true), 403);
  await call(0, url + '/content-consent', consent(true));
  await call(1, url + '/fans', { kind: 'interest', enabled: true });
  await call(1, root + '/pulse/track', { kind: 'visit', pageId });
  await call(1, root + '/pulse/track', { kind: 'visit', pageId });
  assert.equal((await call(2, root + '/review')).pulse.visitors, 1);
  for (const quantity of [5, 3]) await call(1, url + '/demand', { quantity });
  assert.equal((await call(1, url)).demand.quantity, 3);
  const daily = (await call(1, url)).daily;
  const vote = { date: daily.today.date, choice: 0 };
  await call(1, url + '/daily', { ...vote, date: '2000-01-01' }, 409);
  await call(1, url + '/daily', { ...vote, choice: 7 }, 400);
  const voted = await call(1, url + '/daily', vote);
  assert.equal(voted.participated, 1);
  assert.equal(voted.today.choice, '0');
  await call(1, url + '/daily', vote, 409);
  assert.equal((await call(2, url)).daily.today.choice, null);
  const tomorrow = await require('../src/services/fanDaily')(page, buyer.id, {}, null, null, Date.now() + ex.day);
  assert.equal(tomorrow.yesterday.counts[0], 1);
  assert.equal(tomorrow.today.choice, null);
  const poll = { title: '다음 소식', body: '고르세요', kind: 'poll', options: 'A\nB' };
  await call(0, url + '/stories', { ...poll, minimum: 1 }, 403);
  await call(0, url + '/settings', { expand: true }, 403);
  const story = await call(0, url + '/stories', poll);
  await call(1, url + '/stories/' + story.id, { kind: 'vote', text: '0' });
  assert.equal((await call(1, url + '/studio')).feed[0].counts[0], 1);
  const home = await call(1, root + '/pulse');
  assert.equal(home.pages[0].following, true);
  assert.equal(home.pages[0].news[0].title, poll.title);
  const rules = (await call(0, url + '/studio')).policy;
  const closed = { ...rules, features: { ...rules.features, poll: 'off' }, daily: false };
  await call(1, url + '/studio-policy', closed, 403);
  await call(0, url + '/studio-policy', closed);
  await call(0, url + '/studio-policy', closed, 409);
  assert.equal((await call(1, url)).daily, null);
  await call(1, url + '/daily', vote, 403);
  assert.equal((await call(1, url + '/studio')).feed.length, 0);
  assert.equal((await call(1, root + '/pulse')).pages[0].news.length, 0);
  await call(1, url + '/stories/' + story.id, { kind: 'comment', text:'test' }, 403);
  await call(0, url + '/content-consent', consent(false));
  await call(1, url + '/studio', null, 403);
  assert.equal((await call(1, root + '/pulse')).pages[0].news.length, 0);
  const open = {
    marketAccess: true,
    expiresAt: new Date(Date.now() + 3 * ex.day).toISOString(),
    batch: true,
    primaryLimit: 10,
    allocation: 'rounds',
  };
  await page.update({ info: open });
  const m = await ex.market(page, {});
  await m.update({ cap: 3, opensAt: new Date(Date.now() + ex.day), nextAt: new Date(Date.now() + ex.day) });
  const buy = () => ({ kind: 'issue', price: 100, quantity: 3, key: randomUUID() });
  for (const i of [1, 2]) await call(i, url + '/buy', buy());
  assert.equal((await call(1, url)).marketDepth.pending, 6);
  await m.update({ opensAt: new Date(Date.now() - 5), nextAt: new Date(Date.now() - 5) });
  await ex.tick();
  assert.equal((await page.reload()).issued, 3);
  assert.equal((await buyer.reload()).poBalance, 9800);
  assert.equal((await users[2].reload()).poBalance, 9900);
  assert.equal(await db.PersonBid.count({ where: { state: 'open' } }), 0);
  await call(0, url + '/stories', { ...poll, minimum: 1 }, 403);
  const tiers = rules.tiers.map((t,i) => i===1 ? {name:'단골',minimum:2} : t);
  const custom = { ...rules, tiers, lounge:'tier0', features:{...rules.features,poll:'tier1'}, comments:false };
  await call(0, url + '/studio-policy', custom);
  await call(2, url + '/fans', {kind:'interest', enabled:true});
  const exclusive = await call(0, url + '/stories', poll);
  const notices = await db.Notification.findAll({where:{message:'주주라운지에 새 글이 올라왔어요.'}});
  assert.deepEqual(notices.map(x=>x.userId), [buyer.id]);
  const access = require('../src/services/studioPolicy');
  const rule = match => access.gate({...custom, lounge:'tier1', loungeDays:10, match}, {kind:'post',minimum:1}, true);
  assert.equal(access.allowed(rule('any'), {shares:1,days:10}), true);
  assert.equal(access.allowed(rule('all'), {shares:1,days:10}), false);
  assert.equal(access.allowed(rule('any'), {shares:0,days:30}), false);
  const studio = await call(1, url + '/studio');
  assert.equal(studio.viewer.level, '단골');
  assert.equal(studio.feed.find(x=>x.id===exclusive.id).body, poll.body);
  assert.equal((await call(2, url + '/studio')).feed.find(x=>x.id===exclusive.id).locked, true);
  await call(2, url + '/stories/' + exclusive.id, {kind:'vote',text:'1'}, 403);
  await call(1, url + '/stories/' + exclusive.id, {kind:'comment',text:'test'}, 403);
  await call(1, url + '/stories/' + exclusive.id, {kind:'vote',text:'1'});
  const handle = 'https://example.com/jin';
  await call(1, root + '/', { handle, job: '가수', bio: '소개', source: handle, name: '진' });
  const application = await db.PersonReview.findOne({ where: { kind: 'new' } });
  await call(2, root + '/moderate/' + application.id, { action: 'approve', note: '확인', wikiSlug: 'jin' });
  assert.equal((await call(1, root + '/wiki/jin')).pageId, application.pageId);
  const v = await call(1, root + '/wiki/visibility/all');
  assert(!v.native.includes(application.pageId));
  assert(v.native.includes(page.id));
  const split = ex.allocate(
    [
      { id: 'a1', userId: 'a', remaining: 4 },
      { id: 'a2', userId: 'a', remaining: 1 },
      { id: 'b', userId: 'b', remaining: 2 },
    ],
    2,
  );
  assert.deepEqual(
    [...split],
    [
      ['a1', 1],
      ['b', 1],
    ],
  );
  const code = (await call(0, '/viral/referral/code')).referralCode;
  await call(1, '/viral/referral/apply', { code }, 400);
  const id = application.pageId;
  await call(1, root + '/' + id + '/fans', { kind: 'invite', enabled: true });
  await call(1, root + '/' + id + '/outreach', { status: 'sent' }, 403);
  await call(2, root + '/' + id + '/outreach', { status: 'reviewing' });
  assert.equal((await call(2, root + '/review')).pulse.outreach[0].status, 'reviewing');
  console.log('LAUNCH PASS');
}
main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => db.sequelize.close());
