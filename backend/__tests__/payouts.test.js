const request = require('supertest');
const express = require('express');
const jwt = require('jsonwebtoken');
const axios = require('axios');
const { sequelize, User, Wallet, Withdrawal, CoinTransaction, PushReceipt } = require('../src/models');
const payouts = require('../src/services/withdrawalPayoutService');
const provider = require('../src/services/tossPayoutService');
const push = require('../src/services/pushNotificationService');
const app = express();
app.use(express.json());
app.use('/api/wallet', require('../src/routes/wallet'));
app.use('/api/admin', require('../src/routes/admin'));
let user, admin, adminToken, userToken;
beforeAll(async () => {
  await sequelize.sync({ force: true });
  user = await User.create({ username: 'payout-user', email: 'payout@example.com', password: 'test', poBalance: 100000 });
  admin = await User.create({ username: 'payout-admin', email: 'payout-admin@example.com', password: 'test', role: 'admin' });
  adminToken = jwt.sign({ userId: admin.id }, process.env.JWT_SECRET);
  userToken = jwt.sign({ userId: user.id }, process.env.JWT_SECRET);
  await Wallet.create({ userId: user.id, poBalance: 100000, totalPOWithdrawn: 0 });
});
beforeEach(() => {
  process.env.TOSS_PAYOUT_SECRET_KEY = 'test_payout_fixture';
  process.env.TOSS_PAYOUT_SECURITY_KEY = 'a1'.repeat(32);
});
afterEach(() => { jest.restoreAllMocks(); delete process.env.TOSS_PAYOUT_SECRET_KEY; delete process.env.TOSS_PAYOUT_SECURITY_KEY; });
afterAll(() => sequelize.close());
const auth = (r, token = adminToken) => r.set('Authorization', `Bearer ${token}`);
async function withdrawal(extra = {}) {
  return Withdrawal.create({ userId: user.id, amount: 10000, netAmount: 9000, status: 'APPROVED',
    bankInfo: { asset: 'PO', bankName: '국민은행', bankCode: '004', accountNumber: '123456789', accountHolder: '테스트', sellerId: 'seller-one' }, ...extra });
}
const seller = () => ({ id: 'seller-one', status: 'APPROVED', account: { bankCode: '004', accountNumber: '123456789', holderName: '테스트' }, metadata: { userId: user.id } });
const result = (body, status = 'REQUESTED') => ({ ...body, id: `payout-${body.refPayoutId}`, status });

test('provider sends encrypted contract, stable idempotency key and decodes the V2 envelope', async () => {
  const body = { refPayoutId: 'withdrawal-one', destination: 'seller-one', amount: { currency: 'KRW', value: 9000 }, scheduleType: 'EXPRESS', transactionDescription: 'HIPO' };
  const http = jest.spyOn(axios, 'request').mockImplementation(async config => {
    expect(config.url).toBe('https://api.tosspayments.com/v2/payouts');
    expect(config.headers['TossPayments-api-security-mode']).toBe('ENCRYPTION');
    expect(config.headers['Idempotency-Key']).toBe('payout-withdrawal-one');
    expect(config.timeout).toBe(15000);
    expect(config.data).not.toContain('seller-one');
    expect(provider.decrypt(config.data)).toEqual([body]);
    return { status: 200, data: provider.encrypt({ entityBody: { items: [result(body)] } }) };
  });
  expect((await provider.createPayout(body)).status).toBe('REQUESTED');
  expect(http).toHaveBeenCalledTimes(1);
});
test('modified ciphertext and wrong encryption keys are rejected', () => {
  const encrypted = provider.encrypt({ amount: 9000 });
  const parts = encrypted.split('.');
  const bytes = Buffer.from(parts[3], 'base64url'); bytes[0] ^= 1; parts[3] = bytes.toString('base64url');
  expect(() => provider.decrypt(parts.join('.'))).toThrow();
  process.env.TOSS_PAYOUT_SECURITY_KEY = 'b2'.repeat(32);
  expect(() => provider.decrypt(encrypted)).toThrow();
});
test.each([
  ['EXCEEDED_PAYOUT_BALANCE_AMOUNT', true], ['DUPLICATE_PAYOUT_REQUEST', false], ['PREVIOUS_REQUEST_IN_PROGRESS', false],
])('encrypted rejection is distinguished from ambiguous payment state: %s', async (code, definite) => {
  jest.spyOn(axios, 'request').mockResolvedValue({ status: 400, data: provider.encrypt({ error: { code } }) });
  await expect(provider.createPayout({ refPayoutId: 'error-test' })).rejects.toMatchObject({ definitelyRejected: definite });
});
test('definitive provider rejection returns PO and does not leave an unsent withdrawal stuck', async () => {
  const row = await withdrawal();
  const before = Number((await user.reload()).poBalance);
  jest.spyOn(provider, 'getSeller').mockResolvedValue(seller());
  jest.spyOn(provider, 'createPayout').mockRejectedValue(Object.assign(new Error('잔액 부족'), { definitelyRejected: true }));
  await payouts.submit(row.id, admin.id);
  expect((await row.reload()).status).toBe('REJECTED');
  expect(Number((await user.reload()).poBalance)).toBe(before + 10000);
});
test('missing credentials prevents external calls and leaves approved withdrawal untouched', async () => {
  delete process.env.TOSS_PAYOUT_SECURITY_KEY;
  const row = await withdrawal();
  const http = jest.spyOn(axios, 'request');
  const response = await auth(request(app).post(`/api/wallet/withdrawals/${row.id}/payout`)).send({});
  expect(response.status).toBe(503);
  expect((await row.reload()).status).toBe('APPROVED');
  expect(http).not.toHaveBeenCalled();
});
test('ordinary users cannot enroll, send, reconcile or inspect integration configuration', async () => {
  const row = await withdrawal();
  for (const action of ['seller', 'payout', 'reconcile']) {
    expect((await auth(request(app).post(`/api/wallet/withdrawals/${row.id}/${action}`), userToken).send({})).status).toBe(403);
  }
  expect((await auth(request(app).get('/api/admin/integrations'), userToken)).status).toBe(403);
  const response = await auth(request(app).get('/api/admin/integrations'));
  expect(response.status).toBe(200);
  expect(JSON.stringify(response.body)).not.toContain(process.env.TOSS_PAYOUT_SECRET_KEY);
  expect(response.body.verifiedLive).toBe(false);
});
test('seller enrollment derives account and identity from saved withdrawal, not request overrides', async () => {
  const row = await withdrawal({ bankInfo: { asset: 'PO', bankName: '국민은행', accountNumber: '123456789', accountHolder: '테스트' } });
  jest.spyOn(provider, 'findSeller').mockResolvedValue(null);
  const create = jest.spyOn(provider, 'registerSeller').mockImplementation(async body => ({ ...seller(), ...body }));
  const response = await auth(request(app).post(`/api/wallet/withdrawals/${row.id}/seller`)).send({ bankCode: '004', phone: '01012345678', accountNumber: '999', userId: admin.id });
  expect(response.status).toBe(200);
  expect(create.mock.calls[0][0].account.accountNumber).toBe('123456789');
  expect(create.mock.calls[0][0].individual.email).toBe(user.email);
  expect((await row.reload()).bankInfo.sellerId).toBe('seller-one');
  jest.spyOn(provider, 'getSeller').mockResolvedValue(seller());
  await payouts.registerSeller(row.id, {});
  expect(create).toHaveBeenCalledTimes(1);
});
test.each([
  { account: { bankCode: '004', accountNumber: '999', holderName: '테스트' } },
  { metadata: { userId: 'somebody-else' } },
  { status: 'KYC_REQUIRED' },
])('unverified or mismatched recipient cannot receive a payout: %j', async mismatch => {
  const row = await withdrawal();
  jest.spyOn(provider, 'getSeller').mockResolvedValue({ ...seller(), ...mismatch });
  const send = jest.spyOn(provider, 'createPayout');
  await expect(payouts.submit(row.id, admin.id)).rejects.toThrow();
  expect(send).not.toHaveBeenCalled();
  expect((await row.reload()).status).toBe('APPROVED');
});
test('simultaneous payout requests send once; repeated completion counts withdrawal once', async () => {
  const row = await withdrawal();
  const wallet = await Wallet.findOne({ where: { userId: user.id } });
  const before = Number(wallet.totalPOWithdrawn);
  jest.spyOn(provider, 'getSeller').mockResolvedValue(seller());
  const send = jest.spyOn(provider, 'createPayout').mockImplementation(async body => result(body, 'COMPLETED'));
  const attempts = await Promise.allSettled([payouts.submit(row.id, admin.id), payouts.submit(row.id, admin.id)]);
  expect(attempts.some(item => item.status === 'fulfilled')).toBe(true);
  expect(send).toHaveBeenCalledTimes(1);
  const body = send.mock.calls[0][0];
  await payouts.settle(row.id, result(body, 'COMPLETED'));
  expect((await row.reload()).status).toBe('COMPLETED');
  expect(Number((await wallet.reload()).totalPOWithdrawn)).toBe(before + 10000);
});
test('lost response stays processing and recovers by reference without sending again', async () => {
  const row = await withdrawal();
  jest.spyOn(provider, 'getSeller').mockResolvedValue(seller());
  const send = jest.spyOn(provider, 'createPayout').mockRejectedValue(new Error('timeout'));
  await expect(payouts.submit(row.id, admin.id)).rejects.toThrow('timeout');
  expect((await row.reload()).status).toBe('PROCESSING');
  const body = row.bankInfo.payout.request;
  jest.spyOn(provider, 'findPayout').mockResolvedValue(result(body, 'COMPLETED'));
  await payouts.submit(row.id, admin.id);
  expect(send).toHaveBeenCalledTimes(1);
  expect((await row.reload()).status).toBe('COMPLETED');
});
test('unknown payout cannot be manually completed, rejected, or sent again', async () => {
  const row = await withdrawal();
  jest.spyOn(provider, 'getSeller').mockResolvedValue(seller());
  const send = jest.spyOn(provider, 'createPayout').mockRejectedValue(new Error('timeout'));
  await expect(payouts.submit(row.id, admin.id)).rejects.toThrow();
  jest.spyOn(provider, 'findPayout').mockResolvedValue(null);
  await expect(payouts.submit(row.id, admin.id)).rejects.toThrow('재송금');
  for (const status of ['COMPLETED', 'REJECTED']) {
    const response = await auth(request(app).patch(`/api/wallet/withdrawals/${row.id}/process`)).send({ status, payoutReference: 'fake' });
    expect(response.status).toBe(400);
  }
  expect(send).toHaveBeenCalledTimes(1);
});
test('wrong amount response cannot complete a payout or alter withdrawn totals', async () => {
  const row = await withdrawal();
  jest.spyOn(provider, 'getSeller').mockResolvedValue(seller());
  jest.spyOn(provider, 'createPayout').mockImplementation(async body => ({ ...result(body, 'COMPLETED'), amount: { currency: 'KRW', value: 1 } }));
  await expect(payouts.submit(row.id, admin.id)).rejects.toThrow('일치');
  expect((await row.reload()).status).toBe('PROCESSING');
});
test('verified bank failure refunds reserved PO only once', async () => {
  const row = await withdrawal();
  const before = Number((await user.reload()).poBalance);
  jest.spyOn(provider, 'getSeller').mockResolvedValue(seller());
  const send = jest.spyOn(provider, 'createPayout').mockImplementation(async body => result(body, 'FAILED'));
  await payouts.submit(row.id, admin.id);
  await payouts.settle(row.id, result(send.mock.calls[0][0], 'FAILED'));
  expect((await row.reload()).status).toBe('REJECTED');
  expect(Number((await user.reload()).poBalance)).toBe(before + 10000);
  expect(await CoinTransaction.count({ where: { relatedId: row.id, transactionType: 'REFUND' } })).toBe(1);
});
test('delayed push receipt removes only the stale token, preserves new tokens, records delivery errors', async () => {
  const token = 'ExponentPushToken[receipt-fixture]';
  await user.update({ pushToken: token });
  await push.saveTickets([{ to: token }], [{ status: 'ok', id: 'receipt-one' }]);
  const receipt = await PushReceipt.findByPk('receipt-one');
  await receipt.update({ nextCheckAt: new Date(0) });
  jest.spyOn(push.expo, 'getPushNotificationReceiptsAsync').mockResolvedValue({ 'receipt-one': { status: 'error', details: { error: 'DeviceNotRegistered' } } });
  await push.checkReceipts();
  expect((await user.reload()).pushToken).toBeNull();
  expect((await receipt.reload()).status).toBe('ERROR');
  await receipt.update({ status: 'PENDING', nextCheckAt: new Date(0) });
  await user.update({ pushToken: 'ExponentPushToken[new-fixture]' });
  await push.checkReceipts();
  expect((await user.reload()).pushToken).toBe('ExponentPushToken[new-fixture]');
});
test('batch ticket errors remove invalid devices and missing receipts remain pending', async () => {
  const token = 'ExponentPushToken[batch-fixture]';
  await user.update({ pushToken: token });
  await push.saveTickets([{ to: token }], [{ status: 'error', details: { error: 'DeviceNotRegistered' } }]);
  expect((await user.reload()).pushToken).toBeNull();
  await push.saveTickets([{ to: token }], [{ status: 'ok', id: 'missing-receipt' }]);
  const receipt = await PushReceipt.findByPk('missing-receipt');
  await receipt.update({ nextCheckAt: new Date(0) });
  jest.spyOn(push.expo, 'getPushNotificationReceiptsAsync').mockResolvedValue({});
  await push.checkReceipts();
  expect((await receipt.reload()).status).toBe('PENDING');
  expect(new Date(receipt.nextCheckAt).getTime()).toBeGreaterThan(Date.now());
});
test('background reconciliation completes pending payouts but never initiates a bank transfer', async () => {
  const row = await withdrawal();
  const body = { refPayoutId: row.id, destination: 'seller-one', amount: { currency: 'KRW', value: 9000 } };
  await row.update({ status: 'PROCESSING', bankInfo: { ...row.bankInfo, payout: { id: 'scheduled-payout', request: body, status: 'REQUESTED' } } });
  jest.spyOn(provider, 'getPayout').mockResolvedValue({ ...result(body, 'COMPLETED'), id: 'scheduled-payout' });
  jest.spyOn(provider, 'findPayout').mockResolvedValue(null);
  jest.spyOn(push, 'checkReceipts').mockResolvedValue(0);
  const send = jest.spyOn(provider, 'createPayout');
  const errors = jest.spyOn(console, 'error').mockImplementation(() => {});
  await require('../src/jobs/integrationScheduler').runOnce();
  expect((await row.reload()).status).toBe('COMPLETED');
  expect(send).not.toHaveBeenCalled();
  errors.mockRestore();
});
