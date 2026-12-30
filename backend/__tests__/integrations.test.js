const request = require('supertest');
const express = require('express');
const jwt = require('jsonwebtoken');
const axios = require('axios');
const { sequelize, User, Stock, Payment, Wallet, WalletTransaction } = require('../src/models');
const toss = require('../src/services/tossPaymentService');
const identity = require('../src/services/googleIdentity');
const state = require('../src/services/oauthState');
const news = require('../src/services/newsService');
const app = express();
app.use(express.json());
app.use('/api/notifications', require('../src/routes/notification'));
app.use('/api/bookmarks', require('../src/routes/bookmark'));
app.use('/api/search', require('../src/routes/search'));
app.use('/api/auth', require('../src/routes/auth'));
app.use('/api/payment', require('../src/routes/payment'));
app.use('/api/news', require('../src/routes/news'));
app.use('/api/posts', require('../src/routes/post'));
app.use('/api/wallet', require('../src/routes/wallet'));
app.use('/api/users', require('../src/routes/user'));
app.use('/api/admin', require('../src/routes/admin'));
app.get('/state', state.start, (req, res) => res.json({ state: req.oauthState }));
app.get('/state/verify', state.verify, (req, res) => res.json({ mobile: req.oauthMobile }));
let user, token;
beforeAll(async () => {
  await sequelize.sync({ force: true });
  user = await User.create({ email: 'integration@example.com', username: 'integration', password: 'test', balance: 0 });
  token = jwt.sign({ userId: user.id }, process.env.JWT_SECRET);
});
afterAll(async () => { await sequelize.close(); });
afterEach(() => { jest.restoreAllMocks(); news.clearCache(); delete process.env.NAVER_CLIENT_ID; delete process.env.NAVER_CLIENT_SECRET; delete process.env.NEWS_API_KEY; });
const auth = req => req.set('Authorization', `Bearer ${token}`);
test('profiles expose only public attributes to visitors and never serialize authentication secrets', async () => {
  const { Follow } = require('../src/models');
  const author = await User.create({ username: 'privacyfixture', email: 'privacyfixture@example.test',
    password: 'fixture', poBalance: 1234, pushToken: 'fixture', tradingPin: 'fixture', twoFactorSecret: 'fixture' });
  const view = '/api/users/' + author.id;
  const relation = await Follow.create({ followerId: user.id, followingId: author.id });
  const guest = await request(app).get(view).expect(200);
  const follower = await auth(request(app).get(view)).expect(200);
  for (const res of [guest, follower]) {
    for (const field of ['email','poBalance','balance','realName','notificationSettings','referralCode',
      'pushToken','password','tradingPin','twoFactorSecret','dailyTradeLimit','identityVerified']) {
      expect(Object.hasOwn(res.body.user,field)).toBe(false);
    }
    expect(res.body.user.username).toBe('privacyfixture');
    expect(res.headers['cache-control']).toContain('no-store');
  }
  await relation.destroy();
  expect(guest.body.user.isFollowing).toBe(false);
  expect(follower.body.user.isFollowing).toBe(true);
  const token = jwt.sign({ userId: author.id }, process.env.JWT_SECRET);
  for (const req of [request(app).get(view), request(app).get('/api/auth/me'),
    request(app).put('/api/users/me').send({ bio: 'checked' })]) {
    const res = await req.set('Authorization', 'Bearer ' + token).expect(200);
    expect(res.body.user).toMatchObject({ email: author.email, poBalance: 1234 });
    for (const field of ['password','tradingPin','twoFactorSecret','pushToken']) {
      expect(Object.hasOwn(res.body.user,field)).toBe(false);
    }
  }
});
test('signup and login normalize consistently and a duplicate signup gets one wallet', async () => {
  const body = {email:' Mixed@Example.Test ',username:' qaMixed ',password:'test-account'};
  const register = value => request(app).post('/api/auth/register').send(value);
  await register({...body, username:'   '}).expect(400);
  await register({...body, password:1234567}).expect(400);
  const results = await Promise.all([register(body),register(body)]);
  expect(results.map(r=>r.status).sort()).toEqual([201,400]);
  const login = await request(app).post('/api/auth/login').send(body).expect(200);
  expect(login.body.user).toMatchObject({username:'qaMixed',email:'mixed@example.test'});
  const where = { userId:login.body.user.id };
  expect(await Wallet.count({where})).toBe(1);
  expect(await require('../src/models').CoinTransaction.count({where})).toBe(1);
});
test('a second factor is mandatory before creating a session and cannot be reused', async () => {
  const otp = require('speakeasy');
  const secret = otp.generateSecret().base32;
  const body = {username:'qaOtp',email:'qaotp@example.test',password:'fixture-pass'};
  const account = await request(app).post('/api/auth/register').send(body).expect(201);
  const userId = account.body.user.id;
  await User.update({twoFactorEnabled:true,twoFactorSecret:secret},{where:{id:userId}});
  const login = () => request(app).post('/api/auth/login').send(body).expect(202);
  const first = await login();
  expect(first.body.token).toBeUndefined();
  const verify = (challenge,code) => request(app).post('/api/auth/login/verify').send({challenge,code});
  const {challenge} = first.body;
  expect(challenge).toBeTruthy();
  await verify(challenge).expect(401);
  await verify(challenge,'wrong').expect(401);
  const code = otp.totp({secret,encoding:'base32'});
  const ok = await verify(challenge,code).expect(200);
  expect(jwt.verify(ok.body.token,process.env.JWT_SECRET).userId).toBe(userId);
  await verify(challenge,code).expect(401);
  await verify((await login()).body.challenge,code).expect(401);
});
test('profile paging is stable and loads reactions in two queries per page', async () => {
  const { Post, Like, Bookmark } = require('../src/models');
  const author = await User.create({username:'qaPaged',email:'paged@example.test',password:'fixture'});
  const createdAt = new Date('2026-01-01T00:00:00Z');
  const records = await Post.bulkCreate(Array.from({length:12},(_,i)=>({
    userId:author.id, content:'page-'+i, createdAt,
  })));
  const ids = records.map(p=>p.id).sort().reverse();
  await Like.create({postId:ids[0],userId:user.id});
  await Bookmark.create({postId:ids[1],userId:user.id});
  await Like.create({postId:ids[2],userId:author.id});
  const likes = jest.spyOn(Like,'findAll');
  const marks = jest.spyOn(Bookmark,'findAll');
  const route = '/api/users/'+author.id+'/posts?limit=10&page=';
  const first = (await auth(request(app).get(route+'1')).expect(200)).body.posts;
  expect(likes).toHaveBeenCalledTimes(1);
  expect(marks).toHaveBeenCalledTimes(1);
  expect(first[0]).toMatchObject({isLiked:true,isBookmarked:false});
  expect(first[1]).toMatchObject({isLiked:false,isBookmarked:true});
  expect(first[2]).toMatchObject({isLiked:false,isBookmarked:false});
  const second = (await auth(request(app).get(route+'2')).expect(200)).body.posts;
  expect([...first,...second].map(p=>p.id)).toEqual(ids);
  await Bookmark.destroy({where:{postId:ids[1]}});
});
test('creator categories use occupation and rank active accounts before limiting', async () => {
  const create = (username,occupation,marketCap) => User.create({
    username,email:username+'@example.test',password:'fixture',trustLevel:'gold',
    occupation,marketCap,isCreator:true,
  });
  await create('qaIdle','가수',99999);
  const singer = await create('qaSinger','가수',123);
  const relation = await require('../src/models').Follow.create({followerId:user.id,followingId:singer.id});
  try {
    const result = await request(app).get('/api/users/trending/categories?limit=1').expect(200);
    const categories = result.body.categories;
    expect(categories['뮤지션'].users.map(u=>u.id)).toEqual([singer.id]);
    expect(categories['뮤지션'].users[0].followersCount).toBe(1);
    for (const key of ['미술가','운동선수','기업가','배우'])
      expect(categories[key].users.some(u=>u.id===singer.id)).toBe(false);
    await request(app).get('/api/users/trending/categories?limit=-1').expect(400);
    await request(app).get('/api/users/'+singer.id+'/posts?page=0').expect(400);
    await request(app).get('/api/users/'+singer.id+'/posts?limit=50000').expect(400);
  } finally { await relation.destroy(); }
});
test('simultaneous notification changes preserve all independent switches', async () => {
  const person = await User.create({username:'qaSwitch',email:'switch@example.test',password:'fixture'});
  const header = 'Bearer ' + jwt.sign({userId:person.id},process.env.JWT_SECRET);
  const endpoint = '/api/users/notification-settings';
  const entries = ['social','system','trading','priceAlert','dividend'];
  await Promise.all(entries.map(key => request(app).put(endpoint).set('Authorization',header)
    .send({settings:{[key]:false}}).expect(200)));
  const response = await request(app).get(endpoint).set('Authorization',header).expect(200);
  expect(response.body.settings).toEqual(Object.fromEntries(entries.map(k => [k,false])));
});
test('restricted accounts get no session or successful login history', async () => {
  const { AccountRestriction, LoginHistory } = require('../src/models');
  const body = {username:'qaPaused',email:'paused@example.test',password:'fixture-pass'};
  const account = await request(app).post('/api/auth/register').send(body).expect(201);
  const userId = account.body.user.id;
  const restriction = await AccountRestriction.create({userId,adminId:user.id,active:true,reason:'fixture'});
  const expired = await request(app).get('/api/auth/me').set('Authorization','Bearer '+account.body.token).expect(403);
  expect(expired.body.code).toBe('ACCOUNT_RESTRICTED');
  const login = () => request(app).post('/api/auth/login').send(body);
  const denied = await login();
  expect(denied.status).toBe(403);
  expect(denied.body.token).toBeUndefined();
  expect(await LoginHistory.count({where:{userId}})).toBe(0);
  await restriction.update({active:false});
  await login().expect(200);
});
test('independent login workers share OTP replay and retry limits', async () => {
  const otp = require('speakeasy');
  const secret = otp.generateSecret().base32;
  const account = await User.create({username:'qaWorkers',email:'workers@example.test',
    password:'fixture',twoFactorEnabled:true,twoFactorSecret:secret});
  const challenges = require('../src/services/loginChallenge');
  const a = challenges.createWorker();
  const b = challenges.createWorker();
  const code = otp.totp({secret,encoding:'base32'});
  const results = await Promise.all([a.finish(a.begin(account),code),b.finish(b.begin(account),code)]);
  expect(results.filter(Boolean)).toHaveLength(1);
  const fresh = challenges.createWorker();
  expect(await fresh.finish(fresh.begin(account),code)).toBeNull();
  const other = await User.create({username:'qaTries',email:'tries@example.test',
    password:'fixture',twoFactorEnabled:true,twoFactorSecret:secret});
  for (let i=0;i<5;i++) expect(await a.finish(a.begin(other),'wrong')).toBeNull();
  expect(await b.finish(b.begin(other),code)).toBeNull();
});
test('Google callback waits for a second factor on mobile and web', async () => {
  const passport = require('../src/config/passport');
  const otp = require('speakeasy');
  const secret = otp.generateSecret().base32;
  const account = await User.create({username:'qaThirdParty', email:'oauth-qa@example.test',
    password:'fixture', twoFactorEnabled:true, twoFactorSecret:secret});
  const profile = {id:'fixture',emails:[{verified:true,value:account.email}]};
  const resolved = await identity(profile);
  expect(resolved.lastLoginAt).toBeFalsy();
  jest.spyOn(passport, '_strategy').mockReturnValue({});
  jest.spyOn(passport, 'authenticate').mockImplementation((_, options, callback) =>
    () => callback(null, resolved));
  for (const platform of ['native','web']) {
    const start = await request(app).get('/state').query({platform}).expect(200);
    const response = await request(app).get('/api/auth/google/callback')
      .query({state:start.body.state}).set('Cookie',start.headers['set-cookie'][0].split(';')[0]).expect(302);
    const target = new URL(response.headers.location);
    expect(target.hash).toMatch(/^#auth_challenge=[a-f0-9-]{36}$/);
    if (platform === 'native') expect(target.protocol).toBe('hipo:');
  }
  expect(await require('../src/models').LoginHistory.count({where:{userId:account.id}})).toBe(0);
});
test('PO history keeps tied entries in a stable order and rejects invalid page bounds', async () => {
  const { CoinTransaction } = require('../src/models');
  const reader = await User.create({ email: 'ledger@example.com', username: 'ledgerreader', password: 'test' });
  const readerToken = jwt.sign({ userId: reader.id }, process.env.JWT_SECRET);
  const page = query => request(app).get('/api/wallet/transactions')
    .set('Authorization', 'Bearer ' + readerToken).query(query);
  const row = { userId: reader.id, coinType: 'PO', transactionType: 'EARN', source: 'OTHER', amount: 1, createdAt: new Date(123456) };
  const rows = await CoinTransaction.bulkCreate([1,2,3].map(balanceAfter => ({ ...row, balanceAfter })));
  const first = await page({ limit: 2 }).expect(200);
  const second = await page({ limit: 2, offset: 2 }).expect(200);
  expect(first.headers['cache-control']).toContain('no-store');
  expect(first.body.pagination.total).toBe(3);
  const other = await auth(request(app).get('/api/wallet/transactions')).expect(200);
  expect(other.body.transactions.some(item => rows.some(row => row.id === item.id))).toBe(false);
  expect([...first.body.transactions, ...second.body.transactions].map(item => item.id))
    .toEqual(rows.map(item => item.id).sort().reverse());
  await page({ limit: -1 }).expect(400);
  await page({ offset: '3abc' }).expect(400);
});
test('notification preferences preserve untouched switches and reject invalid updates', async () => {
  const path = '/api/users/notification-settings';
  const save = settings => auth(request(app).put(path)).send({ settings });
  await save({ trading: false, social: false }).expect(200);
  await save({ social: true }).expect(200);
  for (const bad of [null, {}, [], { system: 'false' }, { typo: true }, { trading: true, priceAlert: 0 }]) {
    await save(bad).expect(400);
  }
  const res = await auth(request(app).get(path)).expect(200);
  expect(res.body.settings).toMatchObject({ trading: false, social: true });
  expect(res.headers['cache-control']).toContain('no-store');
  await save({ trading: true }).expect(200);
});
test('Google callback opens the app, preserves a configured subpath and uses the native scheme on mobile', () => {
  expect(state.returnTarget(false, 'https://hipo.test/')).toBe('https://hipo.test/app');
  expect(state.returnTarget(false, 'https://hipo.test/app?target=people#old')).toBe('https://hipo.test/app?target=people');
  expect(state.returnTarget(true)).toBe('hipo://auth');
});
test('notification history handles ties, new arrivals and private cursors', async () => {
  const { Notification } = require('../src/models');
  const other = await User.create({ email: 'alerts@example.com', username: 'alerts', password: 'test' });
  const row = { userId: user.id, type: 'system', title: 'test', message: 'body', createdAt: new Date(100000) };
  const rows = await Notification.bulkCreate([row, row, row]);
  const foreign = await Notification.create({ ...row, userId: other.id });
  const list = query => auth(request(app).get('/api/notifications')).query(query);
  const first = (await list({ limit: 2 }).expect(200)).body;
  expect(first).toMatchObject({ hasMore: true, unreadCount: 3 });
  expect(first.notifications[0]).not.toHaveProperty('post');
  expect(first.notifications[0]).not.toHaveProperty('comment');
  await Notification.create({ ...row, createdAt: new Date() });
  const last = (await list({ limit: 2, before: first.notifications[1].id }).expect(200)).body;
  expect(last).toMatchObject({ hasMore: false, unreadCount: 4 });
  expect([...first.notifications, ...last.notifications].map(n => n.id).sort()).toEqual(rows.map(n => n.id).sort());
  await list({ before: foreign.id }).expect(400);
  await list({ limit: -1 }).expect(400);
  const stale = { accountId: other.id };
  await auth(request(app).put('/api/notifications/read-all')).send(stale).expect(409);
  await auth(request(app).put('/api/notifications/' + rows[0].id + '/read')).send(stale).expect(409);
  await list(stale).expect(409);
  await auth(request(app).get('/api/notifications/unread-count')).query(stale).expect(409);
  expect((await list({accountId:user.id})).body.unreadCount).toBe(4);
  await auth(request(app).put('/api/notifications/read-all')).expect(200);
  expect((await list({})).body.unreadCount).toBe(0);
  expect((await foreign.reload()).isRead).toBe(false);
});
const create = () => auth(request(app).post('/api/payment/charge/request')).send({ amount: 1000, platform: 'native' });
const approved = (key, order, amount) => ({ success: true, data: { paymentKey: key, orderId: order, totalAmount: amount, currency: 'KRW', status: 'DONE', method: '카드' } });

test('hosted mobile checkout verifies provider response and callback replay credits only once', async () => {
  const spy = jest.spyOn(toss, 'confirmPayment').mockImplementation(async (...args) => approved(...args));
  const created = await create();
  expect(created.status).toBe(200);
  const url = new URL(created.body.checkoutUrl);
  const page = await request(app).get(url.pathname + url.search);
  expect(page.status).toBe(200);
  expect(page.text).toContain('requestPayment');
  expect(page.headers['content-security-policy']).toContain('nonce-');
  const query = { ticket: url.searchParams.get('ticket'), result: 'success', paymentKey: 'hosted-key', orderId: created.body.orderId, amount: '1000' };
  const before = (await user.reload()).balance;
  const paid = await request(app).get('/api/payment/checkout/result').query(query);
  expect(paid.text).toContain('충전 완료');
  expect(paid.text).toContain('hipo://payment');
  expect((await user.reload()).balance).toBe(before + 1000);
  await request(app).get('/api/payment/checkout/result').query(query);
  expect((await user.reload()).balance).toBe(before + 1000);
  expect(spy).toHaveBeenCalledTimes(1);
  expect(await WalletTransaction.count({ where: { paymentId: created.body.payment.id } })).toBe(1);
});
test.each([
  { status: 'WAITING_FOR_DEPOSIT' }, { totalAmount: 10 }, { orderId: 'other' }, { paymentKey: 'other' }, { currency: 'USD' },
])('unverified provider payment cannot credit the wallet: %j', async mismatch => {
  const created = await create();
  const before = (await user.reload()).balance;
  jest.spyOn(toss, 'confirmPayment').mockImplementation(async (...args) => { const result = approved(...args); Object.assign(result.data, mismatch); return result; });
  const response = await auth(request(app).post('/api/payment/charge/confirm')).send({ orderId: created.body.orderId, paymentKey: 'verify-key', amount: 1000 });
  expect(response.status).toBe(409);
  expect((await user.reload()).balance).toBe(before);
  expect((await Payment.findByPk(created.body.payment.id)).status).toBe('PENDING');
});
test('missing payment credentials rejects before creating an order', async () => {
  jest.spyOn(toss, 'isConfigured').mockReturnValue(false);
  const before = await Payment.count();
  expect((await create()).status).toBe(503);
  expect(await Payment.count()).toBe(before);
});
test('checkout rejects expired and non-checkout tokens, and tokens cannot authenticate as users', async () => {
  expect((await request(app).get('/api/payment/checkout').query({ ticket: token })).status).toBe(403);
  const expired = jwt.sign({ scope: 'checkout', owner: user.id }, process.env.JWT_SECRET, { expiresIn: -1 });
  expect((await request(app).get('/api/payment/checkout').query({ ticket: expired })).status).toBe(403);
  const created = await create();
  const ticket = new URL(created.body.checkoutUrl).searchParams.get('ticket');
  expect((await request(app).get('/api/payment/my-balance').set('Authorization', `Bearer ${ticket}`)).status).toBe(401);
});
test('Google identity rejects unverified email, resolves username collision and credits one wallet without issuing stock', async () => {
  await expect(identity({ id: 'google-1', emails: [{ value: 'spoof@example.com', verified: false }] })).rejects.toThrow();
  const profile = { id: 'google-1', displayName: user.username, emails: [{ value: 'GOOGLE@example.com', verified: true }] };
  const google = await identity(profile);
  expect(google.email).toBe('google@example.com');
  expect(google.username).not.toBe(user.username);
  expect(google.password).toMatch(/^\$2/);
  expect(await Stock.count({ where: { userId: google.id } })).toBe(0);
  expect((await identity(profile)).id).toBe(google.id);
  expect(Number((await Wallet.findOne({where:{userId:google.id}})).poBalance)).toBe(Number(google.poBalance));
  expect(await require('../src/models').CoinTransaction.count({where:{userId:google.id,transactionType:'BONUS'}})).toBe(1);
  const spy = jest.spyOn(User.prototype, 'update').mockRejectedValueOnce(new Error('database unavailable'));
  await expect(identity({ ...profile, emails: [{ value: 'rollback@example.com', verified: true }] })).rejects.toThrow();
  expect(await User.count({ where: { email: 'rollback@example.com' } })).toBe(0);
  spy.mockRestore();
});
test('OAuth callback state must match its browser cookie', async () => {
  const started = await request(app).get('/state?platform=native');
  const cookie = started.headers['set-cookie'][0].split(';')[0];
  expect((await request(app).get('/state/verify').query({ state: started.body.state })).status).toBe(403);
  const result = await request(app).get('/state/verify').set('Cookie', cookie).query({ state: started.body.state });
  expect(result.status).toBe(200);
  expect(result.body.mobile).toBe(true);
});
test('news provider failure falls back without unsupported language; results are cached', async () => {
  process.env.NAVER_CLIENT_ID = 'fixture'; process.env.NAVER_CLIENT_SECRET = 'fixture'; process.env.NEWS_API_KEY = 'fixture';
  const spy = jest.spyOn(axios, 'get').mockRejectedValueOnce(new Error('timeout')).mockResolvedValueOnce({ data: { status: 'ok', articles: [{ title: 'News', url: 'https://example.com/news', source: { name: 'source' } }, { title: 'bad', url: 'javascript:alert(1)' }] } });
  expect((await news.search('creator')).length).toBe(1);
  expect(spy.mock.calls[1][1].params).not.toHaveProperty('language');
  await news.search('creator');
  expect(spy).toHaveBeenCalledTimes(2);
});
test('news distinguishes unavailable integration from an empty search', async () => {
  expect((await auth(request(app).get(`/api/news/search/${user.id}`))).status).toBe(503);
  expect((await auth(request(app).post('/api/news/batch')).send({ userIds: Array(21).fill(user.id) })).status).toBe(400);
  const response = await auth(request(app).get('/api/news/my-creators?type=following'));
  expect(response.status).toBe(200);
  expect(response.body.articles).toEqual([]);
  expect(response.body.creators).toEqual([]);
});

test('withdrawal approval is distinct from bank completion, requires a receipt and cannot repeat', async () => {
  const { Withdrawal, Wallet } = require('../src/models');
  await Wallet.create({ userId: user.id, poBalance: 0 });
  const withdrawal = await require('../testFixtures/funded').held(user.id,{ bankInfo: { asset: 'PO', accountNumber: '123' }, status: 'PENDING' });
  const url = `/api/wallet/withdrawals/${withdrawal.id}/process`;
  expect((await auth(request(app).patch(url)).send({ status: 'APPROVED' })).status).toBe(403);
  await user.update({ role: 'admin' });
  expect((await auth(request(app).patch(url)).send({ status: 'COMPLETED', payoutReference: 'receipt' })).status).toBe(400);
  expect((await auth(request(app).patch(url)).send({ status: 'APPROVED' })).status).toBe(200);
  expect(Number((await Wallet.findOne({ where: { userId: user.id } })).totalPOWithdrawn)).toBe(0);
  expect((await auth(request(app).patch(url)).send({ status: 'COMPLETED' })).status).toBe(400);
  expect((await auth(request(app).patch(url)).send({ status: 'COMPLETED', payoutReference: 'BANK-RECEIPT-001' })).status).toBe(200);
  expect((await withdrawal.reload()).bankInfo.payoutReference).toBe('BANK-RECEIPT-001');
  expect(Number((await Wallet.findOne({ where: { userId: user.id } })).totalPOWithdrawn)).toBe(100);
  expect((await auth(request(app).patch(url)).send({ status: 'COMPLETED', payoutReference: 'BANK-RECEIPT-001' })).status).toBe(400);
  await user.update({ role: 'user' });
});
test('invalid audiences cannot publish and a follower loses access on unfollow', async () => {
  const { Follow, Post } = require('../src/models');
  const content = 'private follower message';
  const createPost = fields => auth(request(app).post('/api/posts')).send({ content, ...fields });
  await createPost({ contentTier: 'UNKNOWN' }).expect(400);
  await createPost({ visibilityType: 'SHAREHOLDERS_ONLY', contentTier: 'PUBLIC' }).expect(400);
  await createPost({ contentTier: 'CUSTOM', minShareCount: 1.5 }).expect(400);
  expect(await Post.count({ where: { content } })).toBe(0);
  const { body: { post } } = await createPost({ contentTier: 'FOLLOWERS' }).expect(201);
  const reader = await User.create({ email: 'follower@example.com', username: 'follower', password: 'test' });
  const readerToken = jwt.sign({ userId: reader.id }, process.env.JWT_SECRET);
  const read = () => request(app).get('/api/posts/' + post.id).set('Authorization', 'Bearer ' + readerToken);
  await read().expect(403);
  const follow = await Follow.create({ followerId: reader.id, followingId: user.id });
  expect((await read().expect(200)).body.content).toBe(content);
  await follow.destroy();
  await read().expect(403);
});
test('private posts disappear from search and lock in profiles and bookmarks after a sale', async () => {
  const { Holding, Post } = require('../src/models');
  const author = await User.create({ email: 'reader@example.com', username: 'author', password: 'test' });
  const stock = await Stock.create({ userId: author.id, totalShares: 1000, issuedShares: 0, sharePrice: 100 });
  const holding = await Holding.create({ holderId: user.id, stockId: stock.id, shares: 5, averagePrice: 100 });
  const post = await Post.create({ userId: author.id, content: 'holders-only-preview', imageUrl: 'private.jpg',
    visibilityType: 'MINIMUM_SHARES', minimumShares: 5 });
  const search = '/api/search?type=posts&q=holders-only-preview';
  const profile = '/api/users/' + author.id + '/posts';
  const toggle = () => auth(request(app).post('/api/bookmarks/' + post.id));
  await toggle().expect(200);
  expect((await request(app).get(search).expect(200)).body.posts).toEqual([]);
  expect((await request(app).get(profile).expect(200)).body.posts[0].content).toBe('');
  for (const path of [profile, '/api/bookmarks', search]) {
    expect((await auth(request(app).get(path)).expect(200)).body.posts[0].content).toBe(post.content);
  }
  await holding.update({ shares: 4 });
  expect((await auth(request(app).get(search)).expect(200)).body.posts).toEqual([]);
  for (const path of [profile, '/api/bookmarks']) {
    const result = await auth(request(app).get(path)).expect(200);
    expect(result.body.posts[0]).toMatchObject({ contentLocked: true, content: '', imageUrl: null, comments: [] });
  }
  await toggle().expect(200);
  await toggle().expect(403);
});
test('news feed respects real holdings and hides private content from anonymous readers', async () => {
  const { Holding, Post } = require('../src/models');
  const issuer = await User.findOne({ where: { email: 'google@example.com' } });
  const stock = await Stock.create({ userId: issuer.id, totalShares: 100000, issuedShares: 0, sharePrice: 100 });
  const post = await Post.create({ userId: issuer.id, content: 'shareholder content', visibilityType: 'MINIMUM_SHARES', minimumShares: 3 });
  expect((await request(app).get(`/api/posts/${post.id}`)).status).toBe(403);
  const comments = `/api/posts/${post.id}/comments`;
  const like = `/api/posts/${post.id}/like`;
  const comment = await require('../src/models').Comment.create({ postId: post.id, userId: user.id, content: 'restricted reply' });
  await request(app).get(comments).expect(403);
  await auth(request(app).get(comments)).expect(403);
  await auth(request(app).post(comments)).send({ content: 'blocked' }).expect(403);
  await auth(request(app).put(`/api/posts/comments/${comment.id}`)).send({ content: 'blocked' }).expect(403);
  await auth(request(app).post(like)).expect(403);
  const publicFeed = await request(app).get('/api/posts');
  expect(publicFeed.body.posts.find(p => p.id === post.id).content).toBe('');
  await Holding.create({ holderId: user.id, stockId: stock.id, shares: 3, averagePrice: 100 });
  const feed = await auth(request(app).get('/api/posts?feedType=invested'));
  expect(feed.status).toBe(200);
  expect(feed.body.posts.find(p => p.id === post.id).content).toBe('shareholder content');
  const investmentNews = await auth(request(app).get('/api/posts/news'));
  expect(investmentNews.status).toBe(200);
  expect(investmentNews.body.news.find(p => p.id === post.id).content).toBe('shareholder content');
  expect((await auth(request(app).get(`/api/posts/${post.id}`))).status).toBe(200);
  expect((await auth(request(app).get(comments)).expect(200)).body.comments[0].content).toBe('restricted reply');
  expect((await auth(request(app).post(like)).expect(200)).body.likesCount).toBe(1);
  expect((await auth(request(app).post(like)).expect(200)).body.likesCount).toBe(0);
});
test('push registration validates tokens and supports unregistering on logout', async () => {
  expect((await auth(request(app).post('/api/users/push-token')).send({ pushToken: 'invalid' })).status).toBe(400);
  expect((await auth(request(app).post('/api/users/push-token')).send({ pushToken: 'ExponentPushToken[test-device]', platform: 'android' })).status).toBe(200);
  expect((await user.reload()).pushToken).toBe('ExponentPushToken[test-device]');
  expect((await auth(request(app).post('/api/users/push-token')).send({ pushToken: null })).status).toBe(200);
  expect((await user.reload()).pushToken).toBeNull();
});

test('a device moves between accounts and stale logout cannot detach another device', async () => {
  const old = await User.create({ username: 'previous', email: 'previous@example.test', password: 'test',
    pushToken: 'ExponentPushToken[shared]', pushPlatform: 'android' });
  const update = data => auth(request(app).post('/api/users/push-token')).send(data);
  const pushToken = old.pushToken;
  await update({ pushToken, accountId: old.id }).expect(409);
  await update({ pushToken, accountId: user.id, platform: 'android' }).expect(200);
  expect((await old.reload()).pushToken).toBeNull();
  expect(old.pushPlatform).toBeNull();
  await update({ pushToken: null, expectedPushToken: 'ExponentPushToken[different]' }).expect(200);
  expect((await user.reload()).pushToken).toBe(pushToken);
  await update({ pushToken: null, expectedPushToken: pushToken }).expect(200);
  expect((await user.reload()).pushToken).toBeNull();
});
test('push respects user preferences and removes unregistered devices', async () => {
  const push = require('../src/services/pushNotificationService');
  await user.update({ pushToken: 'ExponentPushToken[test-device]', notificationSettings: { social: false } });
  const spy = jest.spyOn(push.expo, 'sendPushNotificationsAsync').mockResolvedValue([{ status: 'error', details: { error: 'DeviceNotRegistered' } }]);
  await push.sendToUser(user.id, 'title', 'body', { type: 'social' });
  expect(spy).not.toHaveBeenCalled();
  await push.sendToUser(user.id, 'title', 'body', { type: 'system' });
  expect(spy).toHaveBeenCalledTimes(1);
  expect(spy.mock.calls[0][0][0].data.recipientId).toBe(user.id);
  expect((await user.reload()).pushToken).toBeNull();
});
test('batch notification data is scoped to each destination account', async () => {
  const push = require('../src/services/pushNotificationService');
  const second = await User.create({ username: 'pushsecond', email: 'pushsecond@example.test',
    password: 'test', pushToken: 'ExponentPushToken[second]' });
  await user.update({ pushToken: 'ExponentPushToken[first]' });
  const spy = jest.spyOn(push.expo, 'sendPushNotificationsAsync').mockResolvedValue([]);
  await push.sendToUsers([user.id, second.id], 'title', 'body', { screen: 'Wallet', recipientId: 'wrong' });
  const messages = spy.mock.calls[0][0];
  expect(messages).toHaveLength(2);
  for (const account of [user, second]) {
    expect(messages.find(m => m.to === account.pushToken).data).toEqual({
      screen: 'Wallet', recipientId: account.id,
    });
  }
});
test('ambiguous payment approval recovers through a provider lookup', async () => {
  jest.spyOn(axios, 'post').mockRejectedValueOnce(new Error('timeout'));
  jest.spyOn(axios, 'get').mockResolvedValueOnce({ data: approved('key', 'order', 1000).data });
  const result = await toss.confirmPayment('key', 'order', 1000);
  expect(result.success).toBe(true);
  expect(result.data.orderId).toBe('order');
});
test('administrator dashboard, IPO review, anomaly feed and announcements use real records', async () => {
  expect((await auth(request(app).get('/api/admin/dashboard'))).status).toBe(403);
  await user.update({ role: 'admin' });
  const dashboard = await auth(request(app).get('/api/admin/dashboard'));
  expect(dashboard.status).toBe(200);
  expect(dashboard.body.totalUsers).toBe(await User.count());
  const stock = await Stock.findOne();
  await stock.update({ status: 'ipo_pending' });
  const pending = await auth(request(app).get('/api/admin/ipo/pending'));
  expect(pending.status).toBe(200);
  expect(pending.body.pendingIPOs.some(p => p.id === stock.id)).toBe(true);
  const path = `/api/admin/ipo/${stock.id}/review`;
  expect((await auth(request(app).post(path)).send({ approved: true, initialPrice: -1, lockupDays: 30 })).status).toBe(400);
  expect((await auth(request(app).post(path)).send({ approved: true, initialPrice: 100, lockupDays: 30 })).status).toBe(200);
  expect((await stock.reload()).ipoApproved).toBe(true);
  expect((await auth(request(app).post(path)).send({ approved: true, initialPrice: 100, lockupDays: 30 })).status).toBe(409);
  expect((await auth(request(app).get('/api/admin/anomaly-alerts'))).status).toBe(200);
  const announcement = await auth(request(app).post('/api/admin/announcements')).send({ title: 'Notice', content: 'Service update' });
  expect(announcement.status).toBe(201);
  expect((await require('../src/models').Post.findByPk(announcement.body.announcement.id)).content).toContain('Service update');
});
test('dividend, price, message and trade events dispatch push even without a socket connection', async () => {
  const push = require('../src/services/pushNotificationService');
  const spy = jest.spyOn(push, 'sendToUser').mockResolvedValue(null);
  const socket = require('../src/config/socket');
  socket.sendDividendNotification(user.id, { amount: 5, creatorName: 'creator' });
  socket.sendStockAlert(user.id, { message: 'target reached' });
  socket.sendMessageToUser(user.id, { id: 'message' });
  require('../src/services/orderMatchingService').emitTradeExecuted({ id: 'trade' }, user, user, { id: 'stock', userId: user.id }, 2, 100);
  expect(spy.mock.calls.map(call => call[3].type)).toEqual(['dividend', 'priceAlert', 'social', 'trading', 'trading']);
});

test('a notification draft from another account cannot change the current user', async () => {
  const path = '/api/users/notification-settings';
  await auth(request(app).get(path).query({ accountId: require('crypto').randomUUID() })).expect(409);
  const before = (await auth(request(app).get(path).query({ accountId: user.id })).expect(200)).body.settings;
  const settings = { social: !before.social };
  for (const accountId of [require('crypto').randomUUID(), null, '']) {
    await auth(request(app).put(path)).send({ accountId, settings }).expect(409);
  }
  expect((await auth(request(app).get(path)).expect(200)).body.settings).toEqual(before);
  await auth(request(app).put(path)).send({ accountId: user.id, settings }).expect(200);
  expect((await auth(request(app).get(path))).body.settings.social).toBe(settings.social);
  await auth(request(app).put(path)).send({ accountId: user.id, settings: {social: before.social} }).expect(200);
});
