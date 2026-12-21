// Isolated browser fixture: providers are simulated, no external calls or funds.
process.env.NODE_ENV = 'test';
process.env.REAL_MONEY_ENABLED = 'true';
process.env.DB_STORAGE = ':memory:';
process.env.POSTGRES_URL = '';
process.env.JWT_SECRET = 'local-integration-review-only';
process.env.TOSS_CLIENT_KEY = 'test_ck_fixture';
process.env.TOSS_SECRET_KEY = 'test_sk_fixture';
process.env.API_URL = 'http://127.0.0.1:5661';
process.env.FRONTEND_URL = 'http://127.0.0.1:5662';
if (process.env.REVIEW_AUTOMATIC_PAYOUT === '1') {
  process.env.TOSS_PAYOUT_SECRET_KEY = 'test_payout_review';
  process.env.TOSS_PAYOUT_SECURITY_KEY = 'ab'.repeat(32);
  const provider = require('../src/services/tossPayoutService');
  const sellers = new Map();
  const payouts = new Map();
  provider.findSeller = async ref => [...sellers.values()].find(item => item.refSellerId === ref) || null;
  provider.registerSeller = async body => { const seller = { ...body, id: `s-${body.refSellerId}`, status: 'APPROVAL_REQUIRED' }; sellers.set(seller.id, seller); return seller; };
  provider.getSeller = async id => ({ ...sellers.get(id), status: 'APPROVED' });
  provider.createPayout = async body => { const payout = { ...body, id: `p-${body.refPayoutId}`, status: 'REQUESTED' }; payouts.set(payout.id, payout); return payout; };
  provider.getPayout = async id => ({ ...payouts.get(id), status: 'COMPLETED' });
  provider.findPayout = async ref => [...payouts.values()].find(item => item.refPayoutId === ref) || null;
}
const fs = require('fs');
const path = require('path');
const jwt = require('jsonwebtoken');
const express = require('express');
const models = require('../src/models');
(async () => {
  if (models.sequelize.options.storage !== ':memory:') throw new Error('Memory database required');
  await models.sequelize.sync({ force: true });
  const user = await models.User.create({ username: 'IntegrationAdmin', email: 'browser@example.com', password: 'unused', role: 'admin', poBalance: 10000 });
  await models.Wallet.create({ userId: user.id, poBalance: 10000 });
  await models.Stock.create({ userId: user.id, sharePrice: 100 });
  await models.Withdrawal.create({ userId: user.id, amount: 10000, feeAmount: 1000, netAmount: 9000, status: 'PENDING', bankInfo: { asset: 'PO', bankName: '테스트 은행', accountNumber: '123-456', accountHolder: '테스트' } });
  const app = require('../server');
  require('../src/config/passport').use({ name: 'google', authenticate(req, options) {
    if (options.scope) this.redirect(`${process.env.API_URL}/api/auth/google/callback?state=${encodeURIComponent(options.state)}`);
    else this.success(user);
  } });
  require('../src/services/tossPaymentService').confirmPayment = async (paymentKey, orderId, amount) => ({ success: true, data: { paymentKey, orderId, totalAmount: amount, currency: 'KRW', status: 'DONE', method: '카드' } });
  const token = jwt.sign({ userId: user.id }, process.env.JWT_SECRET);
  const fixturePath = path.resolve(__dirname, '../../tmp/integration-session.json');
  fs.mkdirSync(path.dirname(fixturePath), { recursive: true });
  fs.writeFileSync(fixturePath, JSON.stringify({ token, user: { id: user.id, username: user.username, role: 'admin' } }));
  app.listen(5661, '127.0.0.1', () => console.log('Integration API on 5661'));
  const web = express();
  const dist = path.resolve(__dirname, '../../frontend/dist');
  web.use(express.static(dist));
  web.get('*', (req, res) => res.sendFile(path.join(dist, 'index.html')));
  web.listen(5662, '127.0.0.1', () => console.log('Integration web on 5662'));
})().catch(error => { console.error(error); process.exit(1); });
