const enabled = () => process.env.NODE_ENV === 'test' && process.env.REAL_MONEY_ENABLED === 'true';
const message = 'HIPO는 현재 가상 PO로 이용합니다. 현금 결제·환전·은행 지급은 제공하지 않습니다.';
function requireRealMoney(req, res, next) {
  if (!enabled()) return res.status(403).json({ code: 'VIRTUAL_ECONOMY_ONLY', error: message });
  next();
}
function assertRealMoney() {
  if (!enabled()) throw Object.assign(new Error(message), { status: 403 });
}
module.exports = { enabled, requireRealMoney, assertRealMoney, message };
