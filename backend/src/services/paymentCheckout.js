const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const { Payment, User } = require('../models');
const toss = require('./tossPaymentService');

const escape = value => String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const apiOrigin = () => (process.env.API_URL || 'http://localhost:5555').replace(/\/$/, '');
function checkoutUrl(payment, mobile) {
  const ticket = jwt.sign({ scope: 'checkout', orderId: payment.orderId, owner: payment.userId, mobile: Boolean(mobile) }, process.env.JWT_SECRET, { expiresIn: '30m' });
  return `${apiOrigin()}/api/payment/checkout?ticket=${encodeURIComponent(ticket)}`;
}
async function authenticateCheckout(req, res, next) {
  try {
    const claim = jwt.verify(req.query.ticket, process.env.JWT_SECRET);
    if (claim.scope !== 'checkout') throw new Error('scope');
    const payment = await Payment.findOne({ where: { orderId: claim.orderId, userId: claim.owner } });
    if (!payment) throw new Error('order');
    req.checkout = { claim, payment };
    req.user = await User.findByPk(claim.owner);
    if (!req.user) throw new Error('user');
    next();
  } catch (_) { res.status(403).send('결제 링크가 만료되었거나 유효하지 않습니다. 앱에서 다시 요청해주세요.'); }
}
function page(res, body, script = '') {
  const nonce = crypto.randomBytes(18).toString('base64');
  res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'Content-Security-Policy': `default-src 'self'; script-src 'self' https://js.tosspayments.com 'nonce-${nonce}'; connect-src 'self' https://*.tosspayments.com; frame-src https://*.tosspayments.com; style-src 'unsafe-inline'; img-src 'self' data: https://*.tosspayments.com` });
  res.type('html').send(`<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>HIPO 결제</title><body style="font-family:sans-serif;max-width:480px;margin:60px auto;padding:24px;line-height:1.7"><h1>HIPO.</h1>${body}${script ? `<script src="https://js.tosspayments.com/v1/payment"></script><script nonce="${nonce}">${script}</script>` : ''}</body></html>`);
}
function installCheckout(router, confirm) {
  router.get('/checkout', authenticateCheckout, (req, res) => {
    const { payment } = req.checkout;
    if (!toss.isConfigured()) return res.status(503).send('결제 서비스가 설정되지 않았습니다.');
    if (!['PENDING', 'FAILED'].includes(payment.status)) return page(res, '<p>이미 처리된 결제입니다.</p>');
    const callback = `${apiOrigin()}/api/payment/checkout/result?ticket=${encodeURIComponent(req.query.ticket)}`;
    const options = JSON.stringify({ amount: payment.amount, orderId: payment.orderId, orderName: 'HIPO 잔액 충전', customerName: req.user.username, successUrl: `${callback}&result=success`, failUrl: `${callback}&result=fail` }).replace(/</g, '\\u003c');
    page(res, `<p>${payment.amount.toLocaleString()}원 결제 · 보너스 포함 ${payment.totalAmount.toLocaleString()}원 충전</p><button id="pay">카드로 결제하기</button><p id="error" role="alert"></p>`, `document.getElementById('pay').onclick=async()=>{const b=document.getElementById('pay');b.disabled=true;try{await TossPayments(${JSON.stringify(toss.getClientKey())}).requestPayment('카드',${options});}catch(e){document.getElementById('error').textContent=e.message||'결제 요청에 실패했습니다';b.disabled=false;}};`);
  });
  router.get('/checkout/result', authenticateCheckout, async (req, res) => {
    const { payment, claim } = req.checkout;
    const back = claim.mobile ? 'hipo://payment' : (process.env.FRONTEND_URL || 'http://localhost:8081');
    const finish = (success, message) => page(res, `<h2>${success ? '충전 완료' : '충전 확인'}</h2><p>${escape(message)}</p><a href="${escape(back)}">HIPO로 돌아가기</a>`);
    if (req.query.result !== 'success') {
      return finish(false, req.query.message || '결제가 취소되었습니다. 앱에서 다시 요청할 수 있습니다.');
    }
    req.body = { orderId: payment.orderId, amount: Number(req.query.amount), paymentKey: req.query.paymentKey };
    if (req.query.orderId !== payment.orderId) return res.status(400).send('주문 정보가 일치하지 않습니다.');
    return confirm(req, { status() { return this; }, json(data) { finish(data.success, data.message || data.error); } });
  });
}
module.exports = { checkoutUrl, installCheckout };
