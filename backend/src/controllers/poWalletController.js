const funding = require('../services/fundedWallet');
const { User, Wallet, Withdrawal, CoinTransaction, PersonBid } = require('../models');
const { Op } = require('sequelize');
const readMarketSnapshot = require('../services/readMarketSnapshot');
const tradingTransaction = require('../services/tradingTransaction');
const { account, changeBalance, positiveAmount } = require('../services/poAccountService');

const failure = (res, error) => res.status(error.status || 500).json({ error: error.message });
const invalid = (message) => Object.assign(new Error(message), { status: 400 });

exports.getWalletBalance = async (req, res) => {
  try {
    // A cancellation can commit between reads. Keep all components on one snapshot.
    const { user, availableBalance, reservedBalance, wallet, bids, todayDividend, funded } =
      await readMarketSnapshot(async transaction => {
        const userId = req.user.id;
        const balances = await account(userId, transaction);
        const wallet = await Wallet.findOne({ where: { userId }, transaction });
        const bids = await PersonBid.findAll({
          where: { userId, state: 'open' }, attributes: ['remaining', 'price'], transaction,
        });
        const dayStart = new Date(Math.floor((Date.now() + 32400000) / 86400000) * 86400000 - 32400000);
        const todayDividend = await CoinTransaction.sum('amount', { transaction,
          where: { userId, transactionType: 'EARN', source: 'STOCK_DIVIDEND', createdAt: { [Op.gte]: dayStart } },
        }) || 0;
        const funded = await funding.summary(userId, transaction);
        return { ...balances, wallet, bids, todayDividend, funded };
      });
    const balance = Number(user.poBalance);
    // Primary and secondary person bids debit PO immediately. Never deduct them again.
    const personReserved = bids.reduce((total, bid) => total + bid.remaining * bid.price, 0);
    res.json({
      todayDividend,balance,
      poBalance: balance,
      availableBalance,
      reservedBalance: reservedBalance + personReserved,
      personReserved,
      totalBalance: balance + personReserved,
      cashBalance: funded.blocked ? 0 : funded.cashKRW,
      funded,
      wallet: {
        balance,
        poBalance: balance,
        availableBalance,
        reservedBalance: reservedBalance + personReserved,
        personReserved,
        totalBalance: balance + personReserved,
        totalEarned: Number(wallet?.totalPOEarned || 0),
        totalWithdrawn: Number(wallet?.totalPOWithdrawn || 0),
      },
    });
  } catch (error) {
    failure(res, error);
  }
};

// Verified payment completion credits User.balance. Exchange that cash exactly once.
exports.chargePO = async (req, res) => {
  if (!require('../services/economyMode').enabled())
    return res
      .status(403)
      .json({ code: 'VIRTUAL_ECONOMY_ONLY', error: require('../services/economyMode').message });
  const t = await tradingTransaction();
  try {
    const { amount } = req.body;
    positiveAmount(amount);
    const { user } = await account(req.user.id, t);
    const paidPO = await funding.convert(user, amount, req.body.requestId, t);
    const { cashKRW } = await funding.balance(user.id, t);
    await t.commit();
    res.json({
      message: '결제 원금을 유료 PO로 전환했습니다.',
      charged: amount,
      bonus: 0,
      total: amount,
      paidPO,
      newBalance: user.poBalance,
      cashBalance: cashKRW,
    });
  } catch (error) {
    if (!t.finished) await t.rollback();
    failure(res, error);
  }
};
exports.depositCoins = exports.chargePO;

exports.convertPOToCash = async (req, res) => {
  if (!require('../services/economyMode').enabled())
    return res
      .status(403)
      .json({ code: 'VIRTUAL_ECONOMY_ONLY', error: require('../services/economyMode').message });
  const t = await tradingTransaction();
  try {
    const { amount, bankName, accountNumber, accountHolder } = req.body;
    positiveAmount(amount);
    if (amount < funding.MIN_PO) throw invalid('최소 환전 수량은 ' + funding.MIN_PO + ' PO입니다.');
    if (
      ![bankName, accountNumber, accountHolder].every(
        (value) => typeof value === 'string' && value.trim().length > 0 && value.length <= 100,
      )
    ) {
      throw invalid('은행명, 계좌번호, 예금주를 입력해주세요');
    }
    const { fee, net } = funding.quote(amount);
    const withdrawal = await Withdrawal.create(
      {
        userId: req.user.id,
        amount,
        feePercentage: funding.FEE_PERCENT,
        feeAmount: fee,
        netAmount: net,
        bankInfo: {
          bankName,
          accountNumber,
          accountHolder,
          asset: 'PO',
          funded: true,
          krwPerPO: funding.RATE,
        },
        status: 'PENDING',
      },
      { transaction: t },
    );
    const paidPO = await funding.hold(withdrawal, req.body.requestId, t);
    await t.commit();
    res
      .status(201)
      .json({ message: '환전 신청을 접수했어요.', withdrawal, amount, fee, netAmount: net, paidPO });
  } catch (error) {
    if (!t.finished) await t.rollback();
    failure(res, error);
  }
};
exports.requestWithdrawal = exports.convertPOToCash;

exports.processWithdrawal = async (req, res) => {
  if (!require('../services/economyMode').enabled())
    return res
      .status(403)
      .json({ code: 'VIRTUAL_ECONOMY_ONLY', error: require('../services/economyMode').message });
  const admin = await User.findByPk(req.user.id);
  if (admin?.role !== 'admin') return res.status(403).json({ error: '관리자 권한이 필요합니다' });
  const t = await tradingTransaction();
  try {
    const { status, rejectionReason, payoutReference } = req.body;
    if (!['APPROVED', 'REJECTED', 'COMPLETED'].includes(status)) throw invalid('유효하지 않은 상태입니다');
    const withdrawal = await Withdrawal.findByPk(req.params.withdrawalId, {
      transaction: t,
      lock: t.LOCK.UPDATE,
    });
    if (
      !withdrawal ||
      withdrawal.bankInfo?.payout ||
      (status === 'COMPLETED'
        ? withdrawal.status !== 'APPROVED'
        : status === 'REJECTED'
          ? !['PENDING', 'APPROVED'].includes(withdrawal.status)
          : withdrawal.status !== 'PENDING')
    )
      throw invalid('처리 가능한 환전 신청을 찾을 수 없습니다');
    if (withdrawal.bankInfo?.asset !== 'PO') throw invalid('기존 환전 신청은 원장 확인 후 처리해야 합니다');
    if (
      status === 'COMPLETED' &&
      (typeof payoutReference !== 'string' || !payoutReference.trim() || payoutReference.length > 200)
    )
      throw invalid('실제 은행 이체 확인 번호를 입력해주세요');
    if (withdrawal.bankInfo.funded) {
      if (status === 'APPROVED') await funding.reserved(withdrawal, t);
      else {
        if (status === 'COMPLETED') await funding.reserved(withdrawal, t);
        await funding.finish(withdrawal, t, status === 'COMPLETED');
      }
    } else if (status === 'REJECTED') {
      const { balance } = await changeBalance(withdrawal.userId, Number(withdrawal.amount), t, {
        record: false,
      });
      await CoinTransaction.create(
        {
          userId: withdrawal.userId,
          coinType: 'PO',
          transactionType: 'REFUND',
          source: 'WITHDRAWAL',
          amount: Number(withdrawal.amount),
          balanceAfter: balance,
          relatedId: withdrawal.id,
          description: '환전 거절 환불',
        },
        { transaction: t },
      );
    } else throw invalid('기존 환전 신청은 재원 확인 전 지급할 수 없습니다.');
    await withdrawal.update(
      {
        status,
        rejectionReason: status === 'REJECTED' ? rejectionReason || '관리자 거절' : null,
        bankInfo: {
          ...withdrawal.bankInfo,
          processedBy: admin.id,
          ...(status === 'COMPLETED'
            ? { payoutReference: payoutReference.trim(), paidAt: new Date().toISOString() }
            : {}),
        },
        processedAt: status === 'APPROVED' ? null : new Date(),
      },
      { transaction: t },
    );
    await t.commit();
    res.json({
      message:
        status === 'COMPLETED'
          ? '은행 지급 확인이 기록되었습니다'
          : status === 'APPROVED'
            ? '환전이 승인되었습니다. 은행 지급은 아직 완료되지 않았습니다'
            : '환전 신청이 거절되고 PO가 반환되었습니다',
      withdrawal,
    });
  } catch (error) {
    if (!t.finished) await t.rollback();
    failure(res, error);
  }
};
