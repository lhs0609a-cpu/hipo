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
test('news feed respects real holdings and hides private content from anonymous readers', async () => {
  const { Holding, Post } = require('../src/models');
  const issuer = await User.findOne({ where: { email: 'google@example.com' } });
  const stock = await Stock.create({ userId: issuer.id, totalShares: 100000, issuedShares: 0, sharePrice: 100 });
  const post = await Post.create({ userId: issuer.id, content: 'shareholder content', visibilityType: 'MINIMUM_SHARES', minimumShares: 3 });
  expect((await request(app).get(`/api/posts/${post.id}`)).status).toBe(403);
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
});
test('push registration validates tokens and supports unregistering on logout', async () => {
  expect((await auth(request(app).post('/api/users/push-token')).send({ pushToken: 'invalid' })).status).toBe(400);
  expect((await auth(request(app).post('/api/users/push-token')).send({ pushToken: 'ExponentPushToken[test-device]', platform: 'android' })).status).toBe(200);
  expect((await user.reload()).pushToken).toBe('ExponentPushToken[test-device]');
  expect((await auth(request(app).post('/api/users/push-token')).send({ pushToken: null })).status).toBe(200);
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
  expect((await user.reload()).pushToken).toBeNull();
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
