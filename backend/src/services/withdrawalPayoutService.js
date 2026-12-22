const funding = require('./fundedWallet');
const crypto = require('crypto');
const { Withdrawal, User, Wallet, CoinTransaction } = require('../models');
const transaction = require('./tradingTransaction');
const { changeBalance } = require('./poAccountService');
const provider = require('./tossPayoutService');
const fail = (message, status = 409) => {
  throw Object.assign(new Error(message), { status });
};
const normalize = (value) => String(value || '').replace(/[\s-]/g, '');

async function locked(id, action) {
  const t = await transaction();
  try {
    const row = await Withdrawal.findByPk(id, { transaction: t, lock: t.LOCK.UPDATE });
    if (!row) fail('환전 신청을 찾을 수 없습니다', 404);
    if (row.bankInfo?.asset !== 'PO') fail('기존 환전 신청은 원장을 확인해야 합니다');
    const result = await action(row, t);
    await t.commit();
    return result;
  } catch (error) {
    if (!t.finished) await t.rollback();
    throw error;
  }
}
function verifySeller(row, seller, bankCode) {
  if (
    !seller?.id ||
    seller.metadata?.userId !== row.userId ||
    normalize(seller.account?.accountNumber) !== normalize(row.bankInfo.accountNumber) ||
    normalize(seller.account?.holderName) !== normalize(row.bankInfo.accountHolder) ||
    String(seller.account?.bankCode).padStart(3, '0') !== String(bankCode).padStart(3, '0')
  ) {
    fail('수취인과 환전 신청 계좌가 일치하지 않습니다');
  }
}
async function registerSeller(id, input) {
  require('./economyMode').assertRealMoney();
  if (!provider.isConfigured()) fail('지급대행 서비스를 설정해주세요', 503);
  const snapshot = await locked(id, async (row, t) => {
    if (!['PENDING', 'APPROVED'].includes(row.status) || row.bankInfo.payout)
      fail('수취인을 변경할 수 없는 신청입니다');
    await funding.reserved(row, t);
    if (row.bankInfo.sellerRequest) return row.toJSON();
    const bankCode = String(input.bankCode || '').trim();
    const phone = normalize(input.phone);
    if (!/^\d{3}$/.test(bankCode) || !/^\d{8,15}$/.test(phone))
      fail('은행 코드 3자리와 수취인 전화번호를 입력해주세요', 400);
    const accountNumber = normalize(row.bankInfo.accountNumber);
    if (!/^\d{1,14}$/.test(accountNumber) || row.bankInfo.accountHolder.length > 50)
      fail('지급대행 계좌 정보를 확인해주세요', 400);
    const user = await User.findByPk(row.userId, { transaction: t });
    const refSellerId = crypto
      .createHash('sha256')
      .update(`${row.userId}:${bankCode}:${accountNumber}`)
      .digest('hex')
      .slice(0, 20);
    const sellerRequest = {
      refSellerId,
      businessType: 'INDIVIDUAL',
      individual: { name: row.bankInfo.accountHolder.trim(), email: user.email, phone },
      account: { bankCode, accountNumber, holderName: row.bankInfo.accountHolder.trim() },
      metadata: { userId: row.userId },
    };
    await row.update({ bankInfo: { ...row.bankInfo, bankCode, sellerRequest } }, { transaction: t });
    return row.toJSON();
  });
  const body = snapshot.bankInfo.sellerRequest;
  // A stable reference recovers registration after a lost response, including across restarts.
  const seller = snapshot.bankInfo.sellerId
    ? await provider.getSeller(snapshot.bankInfo.sellerId)
    : (await provider.findSeller(body.refSellerId)) || (await provider.registerSeller(body));
  verifySeller(snapshot, seller, body.account.bankCode);
  return locked(id, async (row, t) => {
    if (!['PENDING', 'APPROVED'].includes(row.status) || row.bankInfo.payout)
      fail('신청 상태가 변경되었습니다');
    await row.update(
      { bankInfo: { ...row.bankInfo, sellerId: seller.id, sellerStatus: seller.status } },
      { transaction: t },
    );
    return row;
  });
}
async function settle(id, payout) {
  return locked(id, async (row, t) => {
    const sent = row.bankInfo.payout;
    if (
      !sent ||
      !payout?.id ||
      payout.refPayoutId !== sent.request.refPayoutId ||
      payout.destination !== sent.request.destination ||
      payout.amount?.currency !== 'KRW' ||
      Number(payout.amount?.value) !== Number(row.netAmount) ||
      (sent.id && payout.id !== sent.id)
    ) {
      fail('지급 결과의 수취인·금액·요청 번호가 일치하지 않습니다');
    }
    if (row.status !== 'PROCESSING') return row;
    const failed = ['FAILED', 'CANCELED', 'DELETED', 'REJECTED'].includes(payout.status);
    const completed = payout.status === 'COMPLETED';
    if (row.bankInfo.funded && (completed || failed)) await funding.finish(row, t, completed);
    else if (completed)
      await Wallet.increment('totalPOWithdrawn', {
        by: Number(row.amount),
        where: { userId: row.userId },
        transaction: t,
      });
    if (failed && !row.bankInfo.funded) {
      const { balance } = await changeBalance(row.userId, Number(row.amount), t, { record: false });
      await CoinTransaction.create(
        {
          userId: row.userId,
          coinType: 'PO',
          transactionType: 'REFUND',
          source: 'WITHDRAWAL',
          amount: Number(row.amount),
          balanceAfter: balance,
          relatedId: row.id,
          description: '은행 지급 실패·취소 PO 반환',
        },
        { transaction: t },
      );
    }
    await row.update(
      {
        status: completed ? 'COMPLETED' : failed ? 'REJECTED' : 'PROCESSING',
        processedAt: completed || failed ? new Date() : null,
        rejectionReason: failed ? `은행 지급 ${payout.status}` : null,
        bankInfo: {
          ...row.bankInfo,
          ...(completed ? { payoutReference: payout.id, paidAt: new Date().toISOString() } : {}),
          payout: {
            ...sent,
            id: payout.id,
            status: payout.status,
            checkedAt: new Date().toISOString(),
            lastError: null,
          },
        },
      },
      { transaction: t },
    );
    return row;
  });
}
async function reconcile(id) {
  const row = await Withdrawal.findByPk(id);
  if (!row) fail('환전 신청을 찾을 수 없습니다', 404);
  const sent = row.bankInfo?.payout;
  if (!sent) fail('자동 지급 요청이 없습니다');
  if (row.status !== 'PROCESSING') return row;
  const payout = sent.id
    ? await provider.getPayout(sent.id)
    : await provider.findPayout(sent.request.refPayoutId);
  if (!payout) fail('제공자 지급 결과가 아직 확인되지 않습니다. 중복 송금을 막기 위해 재송금은 보류합니다');
  return settle(id, payout);
}
async function submit(id, adminId, input = {}) {
  require('./economyMode').assertRealMoney();
  if (!provider.isConfigured()) fail('지급대행 서비스를 설정해주세요', 503);
  const row = await Withdrawal.findByPk(id);
  if (!row) fail('환전 신청을 찾을 수 없습니다', 404);
  if (row.bankInfo?.payout) return reconcile(id);
  if (row.status !== 'APPROVED' || !row.bankInfo?.sellerId) fail('승인 및 수취인 등록을 먼저 완료해주세요');
  await funding.reserved(row);
  const seller = await provider.getSeller(row.bankInfo.sellerId);
  verifySeller(row, seller, row.bankInfo.bankCode);
  if (!['APPROVED', 'PARTIALLY_APPROVED'].includes(seller.status))
    fail('수취인의 본인인증 또는 KYC 심사가 필요합니다');
  const snapshot = await locked(id, async (current, t) => {
    if (current.status !== 'APPROVED' || current.bankInfo.payout) fail('이미 처리 중인 지급입니다');
    if (current.bankInfo.sellerId !== seller.id) fail('수취인 정보가 변경되었습니다');
    await funding.reserved(current, t);
    const amount = Number(current.netAmount);
    if (!Number.isSafeInteger(amount) || amount <= 0 || amount >= 1000000000)
      fail('지급 가능 금액을 확인해주세요', 400);
    const payoutDate = input.payoutDate;
    if (
      payoutDate &&
      (!/^\d{4}-\d{2}-\d{2}$/.test(payoutDate) ||
        !Number.isFinite(Date.parse(payoutDate)) ||
        Date.parse(payoutDate) <= Date.now() ||
        Date.parse(payoutDate) > Date.now() + 366 * 86400000)
    )
      fail('예약 지급일은 미래 1년 이내 날짜여야 합니다', 400);
    const request = {
      refPayoutId: current.id,
      destination: seller.id,
      scheduleType: payoutDate ? 'SCHEDULED' : 'EXPRESS',
      ...(payoutDate ? { payoutDate } : {}),
      amount: { currency: 'KRW', value: amount },
      transactionDescription: 'HIPO',
      metadata: { withdrawalId: current.id },
    };
    await current.update(
      {
        status: 'PROCESSING',
        bankInfo: {
          ...current.bankInfo,
          payout: {
            request,
            status: 'SUBMITTING',
            submittedAt: new Date().toISOString(),
            submittedBy: adminId,
          },
        },
      },
      { transaction: t },
    );
    return current.toJSON();
  });
  // Commit intent BEFORE any network request. A crash never permits a second send.
  try {
    return await settle(id, await provider.createPayout(snapshot.bankInfo.payout.request));
  } catch (error) {
    if (error.definitelyRejected)
      return locked(id, async (current, t) => {
        if (current.status !== 'PROCESSING' || current.bankInfo.payout.id) return current;
        if (current.bankInfo.funded) await funding.finish(current, t, false);
        else {
          const { balance } = await changeBalance(current.userId, Number(current.amount), t, {
            record: false,
          });
          await CoinTransaction.create(
            {
              userId: current.userId,
              coinType: 'PO',
              transactionType: 'REFUND',
              source: 'WITHDRAWAL',
              amount: Number(current.amount),
              balanceAfter: balance,
              relatedId: current.id,
              description: '지급대행 접수 거절 PO 반환',
            },
            { transaction: t },
          );
        }
        await current.update(
          {
            status: 'REJECTED',
            rejectionReason: error.message,
            processedAt: new Date(),
            bankInfo: {
              ...current.bankInfo,
              payout: { ...current.bankInfo.payout, status: 'REJECTED', lastError: error.message },
            },
          },
          { transaction: t },
        );
        return current;
      });
    await locked(id, async (current, t) => {
      if (current.status === 'PROCESSING')
        await current.update(
          {
            bankInfo: {
              ...current.bankInfo,
              payout: { ...current.bankInfo.payout, lastError: error.message },
            },
          },
          { transaction: t },
        );
    });
    throw error;
  }
}
module.exports = { registerSeller, submit, reconcile, settle };
