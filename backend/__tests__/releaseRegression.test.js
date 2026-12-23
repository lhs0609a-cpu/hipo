process.env.REAL_MONEY_ENABLED = 'false';
const request = require('supertest');
const app = require('../server');
const db = require('../src/models');
let alice, artist, staff, stock;
const call = (url, method = 'get', body, user = alice) =>
  request(app)
    [method]('/api' + url)
    .set(
      'Authorization',
      'Bearer ' + require('jsonwebtoken').sign({ userId: user.id }, process.env.JWT_SECRET),
    )
    .send(body);
beforeAll(async () => {
  if (db.sequelize.options.storage !== ':memory:') throw Error('Use isolated SQLite');
  await db.sequelize.sync();
  [alice, artist, staff] = await Promise.all(
    ['alice', 'artist', 'staff'].map((username) =>
      db.User.create({
        username,
        email: username + '@example.test',
        password: 'sandbox',
        role: username === 'staff' ? 'admin' : 'user',
        poBalance: 10000,
      }),
    ),
  );
  stock = await db.Stock.create({ userId: artist.id, sharePrice: 125, previousClose: 100, issuedShares: 25 });
  await db.Holding.create({ stockId: stock.id, holderId: alice.id, shares: 25, averagePrice: 100 });
});
afterAll(() => db.sequelize.close());
test('search, creator card, rank and dividends agree', async () => {
  expect((await call('/search?q=artist').expect(200)).body.stocks[0].sharePrice).toBe(125);
  expect((await call('/search?q=unknown').expect(200)).body.stocks).toEqual([]);
  expect(
    (await call('/viral/share/card', 'get', undefined, artist).expect(200)).body.shareData.currentPrice,
  ).toBe(125);
  expect((await call('/viral/friends/ranking').expect(200)).body.rankings.find((r) => r.isMe)).toMatchObject({
    currentValue: 3125,
    profit: 625,
    profitPercent: 25,
  });
  await call('/dividend/expected').expect(200);
  await call('/dividend/schedule').expect(200);
});
test('mission creates one reward', async () => {
  await call('/daily-missions/checkin', 'post', {}).expect(200);
  await call('/daily-missions/checkin', 'post', {}).expect(400);
  await call('/viral/attendance/check-in', 'post', {}).expect(400);
  expect((await call('/daily-missions/today').expect(200)).body.mission.loginCompleted).toBe(true);
  expect(await db.CoinTransaction.count({ where: { userId: alice.id, source: 'ATTENDANCE' } })).toBe(1);
});
test('open ended sale and inventory boundary', async () => {
  const m = await db.Merchandise.create({
    creatorId: artist.id,
    name: 'poster',
    price: 10,
    totalStock: 2,
    availableStock: 2,
    status: 'PUBLIC_SALE',
    publicSaleStartsAt: new Date(0),
  });
  const buy = (quantity) =>
    call('/merchandises/' + m.id + '/purchase', 'post', { quantity, shippingAddress: 'test' });
  await buy(-1).expect(400);
  await buy(1).expect(201);
  expect((await m.reload()).status).toBe('PUBLIC_SALE');
  await buy(1).expect(201);
  expect((await m.reload()).status).toBe('SOLD_OUT');
  await buy(1).expect(400);
});
test('community join is idempotent and leave refreshes count', async () => {
  const community = await db.ShareholderCommunity.create({
    creatorId: artist.id,
    minSharesRequired: 1,
    name: 'fan club',
    description: 'music',
  });
  const path = '/communities/' + community.id;
  for (let i = 0; i < 2; i++)
    expect((await call(path + '/join', 'post', {}).expect(200)).body.memberCount).toBe(1);
  expect((await call(path).expect(200)).body.community.isJoined).toBe(true);
  expect((await call(path + '/leave', 'delete').expect(200)).body.memberCount).toBe(0);
});
test('story views are unique', async () => {
  await call('/stories', 'post', { imageUrl: 'https://example.test/pic.jpg' }).expect(201);
  const story = await db.Story.findOne();
  for (let i = 0; i < 2; i++) await call('/stories/' + story.id, 'get', undefined, artist).expect(200);
  expect((await story.reload()).viewsCount).toBe(1);
});
test('external live participation and exit', async () => {
  const { body } = await call(
    '/live-streams',
    'post',
    { title: 'hello', streamUrl: 'https://example.test/live' },
    artist,
  ).expect(201);
  const path = '/live-streams/' + body.id;
  for (let i = 0; i < 2; i++)
    expect((await call(path + '/join', 'post', {}).expect(200)).body.viewerCount).toBe(1);
  await call(path + '/leave', 'post', {}).expect(200);
  await call(path + '/end', 'post', {}, artist).expect(200);
  await call(path + '/join', 'post', {}).expect(409);
});
test('NFT listing debits buyer once and preserves total PO', async () => {
  const nft = await db.NFT.create({ creatorId: artist.id, ownerId: artist.id, name: 'art' });
  const path = '/nfts/' + nft.id;
  await call(path + '/sell', 'post', { price: 100 }, artist).expect(200);
  const item = (await call('/nfts').expect(200)).body.nfts[0];
  const before = (await alice.reload()).poBalance;
  const buy = (price) => call(path + '/buy', 'post', { price, listingId: item.listing.id });
  await buy(99).expect(409);
  await buy(100).expect(200);
  await buy(100).expect(409);
  expect((await alice.reload()).poBalance).toBe(before - 100);
  expect((await artist.reload()).poBalance).toBe(10100);
  expect((await nft.reload()).ownerId).toBe(alice.id);
});
test('admin controls restrict and restore access and stock status', async () => {
  await call('/admin/users', 'get', undefined, staff).expect(200);
  await call('/admin/stocks', 'get', undefined, staff).expect(200);
  for (const status of ['suspended', 'active'])
    await call('/admin/stocks/' + stock.id + '/status', 'patch', { status, reason: 'test' }, staff).expect(
      200,
    );
  for (const action of ['restrict', 'restore']) {
    await call('/admin/users/' + alice.id + '/sanction', 'post', { action, reason: 'test' }, staff).expect(
      200,
    );
    await call('/wallet/balance').expect(action === 'restrict' ? 403 : 200);
  }
});

test('virtual person orders reconcile without touching funded balances in paid mode', async () => {
  const page = await db.PersonPage.create({
    handle: 'https://example.test/artist',
    name: 'artist',
    info: { name: 'artist' },
    state: 'active',
  });
  const path = '/virtual/people/' + page.id;
  const wallet = async () => (await call('/wallet/balance').expect(200)).body;
  process.env.REAL_MONEY_ENABLED = 'true';
  try {
    await call('/people').expect(403);
    const before = await wallet();
    await call(path + '/buy', 'post', { price: 100, quantity: 10, kind: 'issue', key: 'test-order-1000' }).expect(403);
    expect((await wallet()).availableBalance).toBe(before.availableBalance);
    await page.update({ ownerId: artist.id, info: { ...page.info, marketAccess: true, expiresAt: new Date(Date.now()+365*86400000).toISOString() } });
    await db.PersonMarket.create({ pageId: page.id, since: new Date(), opensAt: new Date(Date.now()+86400000) });
    const { body: order } = await call(path + '/buy', 'post', {
      price: 100,
      quantity: 10,
      kind: 'issue',
      key: 'test-order-1000',
    }).expect(200);
    const held = await wallet();
    expect(held.reservedBalance).toBe(1000);
    expect(held.totalBalance).toBe(before.totalBalance);
    expect(held.availableBalance).toBe(before.availableBalance - 1000);
    expect(held.funded).toEqual(before.funded);
    expect(
      (await call('/virtual/people').expect(200)).body.pages.find((p) => p.id === page.id).remaining,
    ).toBe(90);
    expect((await call(path).expect(200)).body.page.remaining).toBe(90);
    await call(path + '/cancel', 'post', { bidId: order.id }).expect(200);
    const after = await wallet();
    expect(after.availableBalance).toBe(before.availableBalance);
    expect(after.reservedBalance).toBe(0);
    expect(after.funded).toEqual(before.funded);
  } finally {
    process.env.REAL_MONEY_ENABLED = 'false';
  }
});
