const { FundingEntry: Entry, Payment, Wallet, Withdrawal } = require('../models');
const RATE = 100,
  MIN_PO = 100,
  FEE_PERCENT = 10;
function ensure(ok, message, status = 409) {
  if (!ok) throw Object.assign(new Error(message), { status });
}
function quote(po) {
  ensure(Number.isSafeInteger(po) && po >= 1 && po * RATE < 1000000000, '전환 금액을 확인하세요.', 400);
  const gross = po * RATE,
    fee = Math.floor((gross * FEE_PERCENT) / 100);
  return { gross, fee, net: gross - fee };
}
function requestKey(userId, key) {
  ensure(typeof key === 'string' && /^[a-zA-Z0-9_-]{12,80}$/.test(key), '요청 번호가 필요합니다.', 400);
  return 'request:' + userId + ':' + key;
}
// This ledger never sources liquidity from User.poBalance, creator accruals or promotional credits.
async function verifyFunding(userId, transaction) {
  const sources = await Entry.findAll({ where: { userId, kind: 'payment' }, transaction });
  const funds = await balance(userId, transaction);
  const principal = sources.reduce((n, e) => n + e.cashKRW, 0);
  ensure(
    Number.isSafeInteger(principal) &&
      principal === funds.cashKRW + RATE * (funds.paidPO + funds.pendingPO) + funds.outKRW + funds.feeKRW,
    '결제 원금과 원장 합계가 달라 지급을 보류합니다.',
  );
  if (!sources.length) return funds;
  const confirmed = await Payment.findAll({
    where: { id: sources.map((e) => e.paymentId), userId, status: 'COMPLETED' },
    transaction,
    attributes: ['id', 'amount', 'paymentKey'],
  });
  const byId = new Map(confirmed.map((p) => [p.id, p]));
  for (const source of sources) {
    const payment = byId.get(source.paymentId);
    ensure(
      payment?.paymentKey && payment.amount === source.cashKRW && source.requestKey === receiptKey(payment),
      '결제 원금 확인이 필요해 환전을 보류했어요.',
    );
  }
  return funds;
}
const receiptKey = (p) =>
  'payment:' + require('crypto').createHash('sha256').update(p.paymentKey).digest('hex');
async function confirmed(payment, t) {
  ensure(
    t &&
      payment.status === 'COMPLETED' &&
      payment.paymentKey &&
      Number.isSafeInteger(payment.amount) &&
      payment.amount > 0,
    '결제 확인이 필요합니다.',
  );
  await Entry.create(
    {
      userId: payment.userId,
      kind: 'payment',
      paymentId: payment.id,
      requestKey: receiptKey(payment),
      cashKRW: payment.amount,
    },
    { transaction: t },
  );
}
async function balance(userId, t) {
  const { sequelize } = Entry;
  const attrs = ['cashKRW', 'paidPO', 'pendingPO', 'outKRW', 'feeKRW'];
  const sums = await Entry.findOne({
    where: { userId },
    attributes: attrs.map((k) => [sequelize.fn('SUM', sequelize.col(Entry.rawAttributes[k].field)), k]),
    raw: true,
    transaction: t,
  });
  const values = Object.fromEntries(attrs.map((k) => [k, Number(sums?.[k] || 0)]));
  ensure(
    Object.values(values).every((v) => Number.isSafeInteger(v) && v >= 0),
    '정산 원장 확인이 필요합니다.',
  );
  return { ...values, krwPerPO: RATE, minPO: MIN_PO, feePercent: FEE_PERCENT };
}
async function summary(userId, transaction) {
  let info,
    blocked = false;
  try {
    info = await verifyFunding(userId, transaction);
  } catch (e) {
    if (e.status !== 409) throw e;
    info = await balance(userId, transaction);
    blocked = true;
  }
  const history = await Entry.findAll({
    transaction,
    where: { userId },
    attributes: ['id', 'kind', 'createdAt', 'cashKRW', 'paidPO', 'outKRW', 'feeKRW'],
    order: [['createdAt', 'DESC']],
    limit: 15,
  });
  const pending = info.pendingPO
    ? await Withdrawal.findAll({
        transaction,
        where: { userId, status: ['PENDING', 'APPROVED', 'PROCESSING'] },
        attributes: ['id', 'status', 'amount', 'netAmount', 'bankInfo'],
        order: [['createdAt', 'DESC']],
      })
    : [];
  return {
    ...info,
    history,
    blocked,
    withdrawablePO: blocked ? 0 : info.paidPO,
    requests: pending
      .filter((r) => r.bankInfo?.funded)
      .map(({ id, status, amount, netAmount }) => ({ id, status, amount, netAmount })),
  };
}
async function post(userId, key, changes, t) {
  ensure(t, '원장 거래가 필요합니다.');
  const request = requestKey(userId, key);
  ensure(
    !(await Entry.findOne({ where: { requestKey: request }, transaction: t })),
    '이미 처리한 요청입니다. 지갑을 확인하세요.',
  );
  const available = await verifyFunding(userId, t);
  ensure(available.cashKRW + (changes.cashKRW || 0) >= 0, '확인된 결제 원금이 부족해요.', 400);
  ensure(available.paidPO + changes.paidPO >= 0, '환전 가능한 유료 PO가 부족해요.', 400);
  await Entry.create({ ...changes, userId, requestKey: request }, { transaction: t });
  return available.paidPO + changes.paidPO;
}
async function convert(user, amount, key, t) {
  const { gross } = quote(amount);
  const paid = await post(user.id, key, { kind: 'convert', cashKRW: -gross, paidPO: amount }, t);
  ensure(Number(user.balance) >= gross, '결제 원금이 부족해요.', 400);
  await user.update({ balance: Number(user.balance) - gross }, { transaction: t });
  return paid;
}
async function hold(row, key, t) {
  const po = Number(row.amount);
  ensure(po >= MIN_PO, '최소 환전 수량은 ' + MIN_PO + ' PO입니다.', 400);
  return post(row.userId, key, { kind: 'hold', paidPO: -po, pendingPO: po, withdrawalId: row.id }, t);
}
async function reserved(row, t, verify = true) {
  const opt = { where: { userId: row.userId, withdrawalId: row.id }, transaction: t };
  const entries = await Entry.findAll(opt);
  const held = entries[0];
  const po = Number(row.amount),
    { net, fee } = quote(po);
  ensure(
    entries.length === 1 &&
      held.kind === 'hold' &&
      held.paidPO === -po &&
      held.pendingPO === po &&
      row.bankInfo?.funded === true &&
      row.bankInfo?.krwPerPO === RATE &&
      po >= MIN_PO &&
      Number(row.netAmount) === net &&
      Number(row.feeAmount) === fee,
    '지급 재원과 환전 신청 내역이 일치하지 않습니다.',
  );
  const snapshot = verify ? await verifyFunding(row.userId, t) : await balance(row.userId, t);
  ensure(snapshot.pendingPO >= po, '예약 금액이 부족합니다.');
}
async function finish(row, t, paid) {
  await reserved(row, t, false);
  const po = Number(row.amount);
  await Entry.create(
    {
      userId: row.userId,
      requestKey: 'finish:' + row.id,
      withdrawalId: row.id,
      kind: paid ? 'complete' : 'release',
      pendingPO: -po,
      paidPO: paid ? 0 : po,
      outKRW: paid ? Number(row.netAmount) : 0,
      feeKRW: paid ? Number(row.feeAmount) : 0,
    },
    { transaction: t },
  );
  if (paid) {
    const [wallet] = await Wallet.findOrCreate({ where: { userId: row.userId }, transaction: t });
    await wallet.increment('totalPOWithdrawn', { by: po, transaction: t });
  }
}
module.exports = {
  summary,
  RATE,
  FEE_PERCENT,
  MIN_PO,
  quote,
  confirmed,
  balance,
  convert,
  hold,
  reserved,
  finish,
};
