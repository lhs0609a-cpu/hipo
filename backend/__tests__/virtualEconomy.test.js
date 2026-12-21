const express = require('express');
const request = require('supertest');
const app = express();
app.use(express.json());
app.use('/payment', require('../src/routes/payment'));
const controller = require('../src/controllers/poWalletController');
app.post('/charge', controller.chargePO);
app.post('/withdraw', controller.convertPOToCash);
app.post('/process', controller.processWithdrawal);
beforeEach(() => { process.env.REAL_MONEY_ENABLED = 'false'; });
afterEach(() => { process.env.REAL_MONEY_ENABLED = 'true'; });
test.each(['/payment/charge/request', '/payment/charge/confirm', '/charge', '/withdraw', '/process'])('virtual mode rejects real-money path %s before any state change', async path => {
  const result = await request(app).post(path).send({ amount: 10000 });
  expect(result.status).toBe(403);
  expect(result.body.code).toBe('VIRTUAL_ECONOMY_ONLY');
});
test('default is virtual and hosted checkout is also blocked', async () => {
  delete process.env.REAL_MONEY_ENABLED;
  expect(require('../src/services/economyMode').enabled()).toBe(false);
  expect((await request(app).get('/payment/checkout?ticket=anything')).status).toBe(403);
});
test('direct payout submission and seller enrollment cannot bypass virtual mode', async () => {
  const service = require('../src/services/withdrawalPayoutService');
  await expect(service.submit('anything', 'admin')).rejects.toMatchObject({ status: 403 });
  await expect(service.registerSeller('anything', {})).rejects.toMatchObject({ status: 403 });
});
