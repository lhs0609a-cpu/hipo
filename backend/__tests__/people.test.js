process.env.DB_STORAGE = ':memory:';
process.env.POSTGRES_URL = '';
process.env.REAL_MONEY_ENABLED = 'false';
const request = require('supertest');
const jwt = require('jsonwebtoken');
const {
  sequelize,
  User,
  PersonPage,
  PersonReview,
  PersonPosition,
  PersonEntry,
  PersonOffer,
  CoinTransaction,
  Stock,
  StockOrder,
} = require('../src/models');
const app = require('express')();
app.use(require('express').json());
app.use('/people', require('../src/routes/people'));
const { PersonMarket, PersonBid } = require('../src/models');
const engine = require('../src/services/personExchange');
async function closeBatch(id) {
  await PersonMarket.update({ nextAt: new Date(Date.now() - 10) }, { where: { pageId: id } });
  await engine.tick();
}
const detail = (u, id) =>
  request(app)
    .get('/people/' + id)
    .set('Authorization', tok(u));
let admin,
  a,
  b,
  c,
  d,
  seq = 0;
const tok = (u) => 'Bearer ' + jwt.sign({ userId: u.id }, process.env.JWT_SECRET);
const send = (u, path, body) =>
  request(app)
    .post('/people' + path)
    .set('Authorization', tok(u))
    .send(body);
const key = () => 'request-no-' + (++seq).toString().padStart(5, '0');
const profile = () => ({
  name: '가상 작가',
  bio: '첫 번째 작품',
  job: '작가',
  source: 'https://example.com/news',
  handle: 'https://example.com/profile/' + key(),
});
const approve = (r, challenge) =>
  send(admin, '/moderate/' + r.id, { action: 'approve', note: '공식 채널 대조', challenge });
async function publish() {
  const data = profile();
  await send(a, '', data).expect(200);
  const page = await PersonPage.findOne({ where: { handle: data.handle } });
  const r = await PersonReview.findOne({ where: { pageId: page.id } });
  await approve(r).expect(200);
  return page.id;
}
const issue = (id, u, quantity) =>
  send(u, '/' + id + '/buy', { key: key(), kind: 'issue', price: 100, quantity });
beforeAll(async () => {
  if (sequelize.getDialect() !== 'sqlite' || sequelize.options.storage !== ':memory:')
    throw Error('Memory only');
  await sequelize.sync();
  [admin, a, b, c, d] = await Promise.all(
    ['admin', 'alice', 'bo', 'cee', 'dee'].map((username) =>
      User.create({
        username,
        email: username + '@example.com',
        password: 'test',
        role: username === 'admin' ? 'admin' : 'user',
        poBalance: 10000,
      }),
    ),
  );
});
afterAll(() => sequelize.close());

test('public directory hides pending edits and private challenges, rejects invalid sources and duplicate official accounts', async () => {
  const p = profile();
  await send(a, '', { ...p, source: 'javascript:bad' }).expect(400);
  await send(a, '', p).expect(200);
  await send(a, '', { ...p, handle: p.handle + '/' }).expect(409);
  await request(app)
    .get('/people')
    .expect(200)
    .expect((r) => expect(r.body.pages).toHaveLength(0));
  const r = await PersonReview.findOne();
  await send(a, '/moderate/' + r.id, { action: 'approve' }).expect(403);
  await approve(r).expect(200);
  for (const u of [a, b])
    await send(u, '/' + r.pageId + '/review', { ...p, kind: 'edit', version: 1, bio: '수정' }).expect(200);
  const edits = await PersonReview.findAll({ where: { kind: 'edit' } });
  await approve(edits[0]).expect(200);
  await approve(edits[1]).expect(409);
  const { body } = await request(app)
    .get('/people/' + r.pageId)
    .expect(200);
  expect(body.history).toHaveLength(2);
  expect(body.page.bio).toBe('수정');
});
test('initial sale, partial resale, seller profit, release on claim, post-verification fees and conservation', async () => {
  const id = await publish(),
    url = '/' + id;
  await issue(id, a, 10).expect(200);
  await closeBatch(id);
  await send(a, url + '/offer', { key: key(), quantity: 5, price: 150 }).expect(200);
  await send(a, url + '/offer', { key: key(), quantity: 6, price: 150 }).expect(400);
  const offer = await PersonOffer.findOne({ where: { pageId: id } });
  const buy = { key: key(), kind: 'buy', quantity: 2, price: 150, offerId: offer.id };
  await send(a, url + '/buy', buy).expect(409);
  await send(b, url + '/buy', { ...buy, price: 101 }).expect(409);
  await send(b, url + '/buy', buy).expect(409);
  buy.acknowledgedPrice = 100;
  const result = await send(b, url + '/buy', buy).expect(200);
  expect(result.body.remaining).toBe(2);
  expect((await PersonPage.findByPk(id)).price).toBe(100);
  await closeBatch(id);
  expect((await PersonEntry.findOne({ where: { pageId: id, kind: 'buy' } })).toJSON()).toMatchObject({
    gross: 300,
    royalty: 3,
    platform: 3,
    proceeds: 294,
  });
  await send(b, url + '/buy', buy).expect(409);
  const pos = await PersonPosition.findOne({ where: { userId: a.id, pageId: id } });
  expect(pos.toJSON()).toMatchObject({ shares: 8, reserved: 3, cost: 800, realized: 94 });
  const page = await PersonPage.findByPk(id);
  expect(page.escrow).toBe(993);
  await send(c, url + '/review', { kind: 'claim' }).expect(200);
  const claim = await PersonReview.findOne({ where: { pageId: id, kind: 'claim' } });
  const anon = await request(app).get('/people' + url);
  expect(JSON.stringify(anon.body)).not.toContain(claim.data.challenge);
  await approve(claim, 'wrong').expect(409);
  await approve(claim, claim.data.challenge).expect(200);
  await approve(claim, claim.data.challenge).expect(409);
  expect((await c.reload()).poBalance).toBe(10993);
  expect((await PersonOffer.findByPk(offer.id)).state).toBe('cancelled');
  await send(a, url + '/offer', { key: key(), quantity: 5, price: 150 }).expect(200);
  const second = await PersonOffer.findOne({ where: { pageId: id, state: 'open' } });
  await send(b, url + '/buy', { ...buy, offerId: second.id, key: key() }).expect(200);
  expect((await c.reload()).poBalance).toBe(10993);
  await closeBatch(id);
  expect((await detail(a, id)).body.phase).toBe('live');
  expect((await c.reload()).poBalance).toBe(10996);
  await send(a, url + '/cancel', { offerId: second.id }).expect(200);
  expect((await pos.reload()).reserved).toBe(0);
  expect((await page.reload()).escrow).toBe(0);
  expect((await a.reload()).poBalance + (await b.reload()).poBalance + c.poBalance + page.platform).toBe(
    30000,
  );
  expect(await PersonEntry.count({ where: { pageId: id, kind: 'claim' } })).toBe(1);
  expect(await CoinTransaction.sum('amount')).toBe(-page.platform);
});
test('reservation accounting, concurrent sellout, moderation and real-money isolation', async () => {
  const id = await publish();
  const stock = await Stock.create({ userId: d.id });
  const order = await StockOrder.create({
    targetUserId: d.id,
    userId: b.id,
    stockId: stock.id,
    orderType: 'BUY',
    quantity: 93,
    pricePerShare: 100,
    limitPrice: 100,
    totalAmount: 9300,
    engineVersion: 2,
    status: 'PENDING',
    orderMode: 'limit',
  });
  await issue(id, b, 2).expect(400);
  await order.destroy();
  await issue(id, d, 99).expect(200);
  const attempts = await Promise.all([issue(id, a, 1), issue(id, b, 1)]);
  expect(attempts.map((r) => r.status).sort()).toEqual([200, 409]);
  await send(admin, '/' + id + '/state', { state: 'paused' }).expect(200);
  await issue(id, a, 1).expect(404);
  await send(admin, '/' + id + '/state', { state: 'active' }).expect(200);
  process.env.REAL_MONEY_ENABLED = 'true';
  try {
    await request(app).get('/people').expect(403);
  } finally {
    process.env.REAL_MONEY_ENABLED = 'false';
  }
});

test('official page ownership is exclusive and admin review never reveals the proof code', async () => {
  const id = await publish();
  for (const u of [a, b]) await send(u, '/' + id + '/review', { kind: 'claim' }).expect(200);
  const claims = await PersonReview.findAll({ where: { pageId: id, kind: 'claim' } });
  const adminList = await request(app).get('/people/review').set('Authorization', tok(admin)).expect(200);
  expect(JSON.stringify(adminList.body)).not.toContain(claims[0].data.challenge);
  await approve(claims[0], claims[0].data.challenge).expect(200);
  await approve(claims[1], claims[1].data.challenge).expect(409);
  await issue(id, { id: claims[0].authorId }, 1).expect(400);
  const other = await publish();
  await send({ id: claims[0].authorId }, '/' + other + '/review', { kind: 'claim' }).expect(409);
});

test('moderated takedown blocks trades and preserves the option to cancel a listing', async () => {
  const id = await publish();
  await issue(id, a, 2).expect(200);
  await closeBatch(id);
  await send(a, '/' + id + '/offer', { key: key(), quantity: 2, price: 95 }).expect(200);
  await issue(id, b, 1).expect(409);
  await send(b, '/' + id + '/review', { kind: 'report', reason: '자료 확인 요청' }).expect(200);
  const report = await PersonReview.findOne({ where: { pageId: id, kind: 'report' } });
  await approve(report).expect(200);
  await request(app)
    .get('/people/' + id)
    .expect(404);
  const portfolio = await request(app).get('/people/portfolio').set('Authorization', tok(a)).expect(200);
  const offer = portfolio.body.offers.find((x) => x.pageId === id);
  await send(b, '/' + id + '/buy', {
    key: key(),
    kind: 'buy',
    quantity: 1,
    price: 95,
    offerId: offer.id,
  }).expect(404);
  await send(a, '/' + id + '/cancel', { offerId: offer.id }).expect(200);
  expect((await PersonPosition.findOne({ where: { pageId: id, userId: a.id } })).reserved).toBe(0);
});
test('book crosses only on schedule, modification rolls back, and live execution returns improved price', async () => {
  const id = await publish(),
    url = '/' + id;
  await issue(id, a, 6).expect(200);
  expect((await detail(a, id)).body.position).toBeNull();
  await closeBatch(id);
  const offer = (qty, price) => send(a, url + '/offer', { key: key(), quantity: qty, price });
  const bid = (price, replace) =>
    send(b, url + '/buy', { kind: 'buy', quantity: 3, price, key: key(), replace });
  await offer(2, 85).expect(200);
  await offer(2, 90).expect(200);
  const initial = (await b.reload()).poBalance;
  const pending = await bid(80).expect(200);
  await bid(101, pending.body.id).expect(409);
  expect((await b.reload()).poBalance).toBe(initial - 240);
  await send(b, url + '/buy', {
    key: key(),
    kind: 'buy',
    price: 95,
    quantity: 3,
    acknowledgedPrice: 85,
    replace: pending.body.id,
  }).expect(200);
  expect((await detail(a, id)).body.estimate).toMatchObject({ price: 95, volume: 3 });
  await closeBatch(id);
  expect((await b.reload()).poBalance).toBe(initial - 285);
  expect((await PersonPosition.findOne({ where: { pageId: id, userId: b.id } })).shares).toBe(3);
  const sell = await PersonOffer.findOne({ where: { pageId: id, state: 'open' } });
  await send(a, url + '/cancel', { offerId: sell.id }).expect(200);
  const cash = (await b.reload()).poBalance;
  const hold = await bid(75).expect(200);
  await send(b, url + '/cancel', { bidId: hold.body.id }).expect(200);
  expect((await b.reload()).poBalance).toBe(cash);
});
test('studio enforces holder access, file revocation on sale, exact pool payout and live matching', async () => {
  const id = await publish(),
    url = '/' + id;
  await issue(id, a, 4).expect(200);
  await closeBatch(id);
  await send(d, url + '/review', { kind: 'claim' }).expect(200);
  const claim = await PersonReview.findOne({ where: { pageId: id, kind: 'claim' } });
  await approve(claim, claim.data.challenge).expect(200);
  await send(a, url + '/follow', {}).expect(200);
  await closeBatch(id);
  const story = { title: '팬 전용', body: 'private-message', minimum: 4 };
  await send(a, url + '/stories', story).expect(403);
  const posted = await request(app)
    .post('/people' + url + '/upload')
    .set('Authorization', tok(d))
    .field(story)
    .attach('asset', Buffer.from('89504e470d0a1a0a', 'hex'), 'art.png')
    .expect(200);
  const media = url + '/media/' + posted.body.id;
  const get = (u, path) =>
    request(app)
      .get('/people' + path)
      .set('Authorization', tok(u));
  await get(b, media).expect(403);
  expect((await get(b, url + '/studio')).text).not.toContain('private-message');
  expect((await get(a, url + '/studio')).text).toContain('private-message');
  const token = (await get(a, media)).body.ticket;
  const asset = '/people' + url + '/file/' + posted.body.id + '?ticket=' + token;
  await request(app).get(asset).expect(200);
  await send(d, url + '/settings', { rate: 100, cycle: 'manual', perks: [] }).expect(400);
  await PersonMarket.update({ rate: 100, carry: 99 }, { where: { pageId: id } });
  expect((await get(d, url + '/studio')).body.rate).toBe(30);
  await send(d, url + '/settings', { cycle: 'manual', perks: [] }).expect(200);
  const previous = (await d.reload()).poBalance;
  const before = (await b.reload()).poBalance;
  await send(a, url + '/offer', { price: 80, quantity: 2, key: key() }).expect(200);
  await send(b, url + '/buy', {
    price: 90,
    quantity: 2,
    key: key(),
    kind: 'buy',
    acknowledgedPrice: 80,
  }).expect(200);
  expect((await b.reload()).poBalance).toBe(before - 160);
  await request(app).get(asset).expect(403);
  expect((await PersonMarket.findByPk(id)).toJSON()).toMatchObject({ pool: 0, carry: 60, rate: 30 });
  await send(d, url + '/settings', { pay: true }).expect(400);
  await issue(id, b, 1).expect(200);
  expect((await PersonMarket.findByPk(id)).toJSON()).toMatchObject({ pool: 30, carry: 30 });
  expect((await d.reload()).poBalance).toBe(previous + 71);
  await d.update({ poBalance: 0 });
  await send(d, url + '/settings', { pay: true }).expect(200);
  expect((await d.reload()).poBalance).toBe(0);
  await send(d, url + '/settings', { pay: true }).expect(400);
  expect(await PersonEntry.sum('gross', { where: { pageId: id, kind: 'reward' } })).toBe(30);
  expect((await PersonMarket.findByPk(id)).pool).toBe(0);
});
test('weighted distribution uses held time, closes on schedule and does not repeat', async () => {
  const id = await publish(),
    now = Date.now(),
    start = now - 100000;
  const page = await PersonPage.findByPk(id);
  await page.update({ ownerId: admin.id });
  const m = await PersonMarket.create({
    pageId: id,
    cycle: 'quarter',
    since: new Date(start),
    due: new Date(now),
    pool: 90,
  });
  for (const [u, offset] of [
    [a, 0],
    [b, 50000],
  ]) {
    await PersonEntry.create({
      kind: 'issue',
      pageId: id,
      userId: u.id,
      quantity: 1,
      price: 100,
      key: key(),
      createdAt: new Date(start + offset),
    });
  }
  await engine.tick();
  await engine.tick();
  const paid = await PersonEntry.findAll({ where: { pageId: id, kind: 'reward' } });
  expect(paid.map((r) => r.gross).sort()).toEqual([30, 60]);
  expect(paid.find((r) => r.userId === a.id).gross).toBe(60);
  expect(+(await m.reload()).due).toBeGreaterThan(now);
});
test('eligibility for polls, duplicates, follows and owner deletion', async () => {
  const owner = await User.create({ username: 'creator2', email: 'creator2@example.com', password: 'test' });
  const page = await PersonPage.findByPk(await publish());
  await page.update({ ownerId: owner.id });
  const url = '/' + page.id;
  const poll = await send(owner, url + '/stories', {
    kind: 'poll',
    title: '음악',
    body: '선택',
    options: '봄\n겨울',
    followers: true,
  }).expect(200);
  const path = url + '/stories/' + poll.body.id;
  await send(b, path, { kind: 'vote', text: '0' }).expect(403);
  await send(b, url + '/follow', {}).expect(200);
  await send(b, path, { kind: 'vote', text: '0' }).expect(200);
  await send(b, path, { kind: 'vote', text: '1' }).expect(409);
  await send(b, path, { kind: 'hide' }).expect(403);
  await send(owner, path, { kind: 'hide' }).expect(200);
  await send(b, path, { kind: 'comment', text: '반갑습니다' }).expect(404);
});

test('the fixed share never exceeds current earnings or creates a deficit', () => {
  const { split } = require('../src/services/personRewards');
  for (let carry = 0; carry < 100; carry++) {
    for (const earned of [0, 1, 2, 3, 10, 100, 999999]) {
      const r = split(earned, { rate: 30, carry });
      expect(r.creator).toBeGreaterThanOrEqual(0);
      expect(r.creator + r.reward).toBe(earned);
      expect(r.reward * 100 + r.carry).toBe(earned * 30 + carry);
    }
  }
  expect(() => split(-1, { rate: 30, carry: 0 })).toThrow();
});

test('discovery credits reserve unissued supply, mature once and never move the price', async () => {
  const data = profile();
  await send(a, '', data).expect(200);
  const page = await PersonPage.findOne({ where: { handle: data.handle } });
  const id = page.id,
    path = '/' + id;
  const registration = await PersonReview.findOne({ where: { pageId: id } });
  const reward = (r) =>
    send(admin, '/moderate/' + r.id, { action: 'approve', reward: true, note: '공개 출처 확인' });
  await reward(registration).expect(200);
  await reward(registration).expect(409);
  const get = async () =>
    (
      await request(app)
        .get('/people' + path + '/growth')
        .expect(200)
    ).body;
  expect((await get()).founder.id).toBe(a.id);
  expect((await detail(a, id)).body.page.remaining).toBe(97);
  const claim = (u) => send(u, path + '/contribution', { reviewId: registration.id });
  await claim(a).expect(409);
  await claim(b).expect(409);
  const grant = (await registration.reload()).data.grant;
  await registration.update({
    data: { ...registration.data, grant: { ...grant, unlockAt: new Date(0).toISOString() } },
  });
  const attempts = await Promise.all([claim(a), claim(a)]);
  expect(attempts.map((x) => x.status).sort()).toEqual([200, 409]);
  const snapshot = (await detail(a, id)).body;
  expect(snapshot.position.shares).toBe(3);
  expect(snapshot.page.remaining).toBe(97);
  expect(snapshot.trades).toEqual([]);
  expect(snapshot.page.price).toBe(100);
  expect((await engine.holdings(page, {}, Date.now() - 60000, Date.now() + 10)).get(a.id).shares).toBe(3);
  const partner = await PersonPage.create({ handle:profile().handle, name:'작곡가 하람', info:{name:'작곡가 하람'},state:'active' });
  await send(b, path + '/review', { ...data,kind:'edit',version:1 }).expect(409);
  const edit = { ...data, kind: 'edit', works: '첫 작품', related:'협업 · 작곡가 하람', version: 1 };
  await send(b, path + '/review', edit).expect(200);
  await reward(await PersonReview.findOne({ where: { pageId: id, kind: 'edit' } })).expect(200);
  expect((await get()).percent).toBe(60);
  expect((await get()).related[0].id).toBe(partner.id);
  await partner.update({state:'paused'});
  expect((await get()).related).toEqual([]);
  expect((await get()).slots).toBe(9);
  const event = {
    kind: 'event',
    title: '첫 공연',
    date: '2025-02-10',
    metric: '구독자',
    count: '500',
    source: data.source,
  };
  await send(c, path + '/review', { ...event, date: '2025-02-30' }).expect(400);
  await send(c, path + '/review', event).expect(200);
  expect((await get()).events).toHaveLength(0);
  const findPending = () => PersonReview.findOne({ where: { pageId: id, kind: 'event', state: 'pending' } });
  await reward(await findPending()).expect(200);
  expect((await get()).events[0]).toMatchObject({ title: event.title, count: 500 });
  await send(d, path + '/review', event).expect(200);
  await reward(await findPending()).expect(409);
  const hub = async () =>
    (await request(app).get('/people/discovery').set('Authorization', tok(a)).expect(200)).body;
  expect((await hub()).credits.find((x) => x.id === registration.id).claimed).toBe(true);
  await send(admin, path + '/state', { state: 'paused' }).expect(200);
  await request(app)
    .get('/people' + path + '/growth')
    .expect(404);
  expect((await hub()).records.some((x) => x.id === id)).toBe(false);
});
test('pending initial buys have priority over contribution grants', async () => {
  const id = await publish();
  const extra = await User.create({
    username: 'extra' + key(),
    email: key() + '@example.test',
    password: 'pass',
    poBalance: 10000,
  });
  await issue(id, extra, 100).expect(200);
  await send(c, '/' + id + '/review', { ...profile(), version: 1, kind: 'edit', awards: '출판상' }).expect(
    200,
  );
  const review = await PersonReview.findOne({ where: { pageId: id, kind: 'edit' } });
  await send(admin, '/moderate/' + review.id, { action: 'approve', reward: true, note: '출처 확인' }).expect(
    200,
  );
  expect((await review.reload()).data.grant).toBeUndefined();
  expect((await detail(extra, id)).body.page.remaining).toBe(0);
});
