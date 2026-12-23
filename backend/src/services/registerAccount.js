const { User, Wallet, CoinTransaction } = require('../models');
// Only a new account receives this grant. Existing wallets are never recredited.
async function create(fields, transaction) {
  const amount = Number(process.env.INITIAL_PO_BALANCE || 10000);
  if (!Number.isSafeInteger(amount) || amount < 0 || amount > 2147483647)
    throw new Error('가입 PO 설정을 확인하세요.');
  const user = await User.create({ ...fields, poBalance: amount }, { transaction });
  await Wallet.create({ userId: user.id, poBalance: amount }, { transaction });
  if (amount)
    await CoinTransaction.create(
      {
        userId: user.id,
        amount,
        balanceAfter: amount,
        coinType: 'PO',
        transactionType: 'BONUS',
        source: 'OTHER',
        relatedId: user.id,
        description: '신규 가입 가상 PO',
      },
      { transaction },
    );
  return user;
}
module.exports = async (fields, existing) => {
  if (existing) return create(fields, existing);
  const transaction = await require('./tradingTransaction')();
  try {
    const user = await create(fields, transaction);
    await transaction.commit();
    return user;
  } catch (error) {
    if (!transaction.finished) await transaction.rollback();
    throw error;
  }
};
