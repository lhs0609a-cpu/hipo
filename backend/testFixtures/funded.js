const { randomUUID } = require('crypto');
const { sequelize, Payment, User, Withdrawal } = require('../src/models');
const funding = require('../src/services/fundedWallet');
async function fund(userId, amount = 10000) {
  if (sequelize.getDialect() !== 'sqlite' || sequelize.options.storage !== ':memory:')
    throw Error('Memory database only');
  return sequelize.transaction(async (t) => {
    const payment = await Payment.create(
      {
        userId,
        orderId: randomUUID(),
        paymentKey: randomUUID(),
        status: 'COMPLETED',
        amount,
        totalAmount: amount,
        paymentMethod: 'CARD',
      },
      { transaction: t },
    );
    await funding.confirmed(payment, t);
    const u = await User.findByPk(userId, { transaction: t });
    await u.update({ balance: Number(u.balance || 0) + amount }, { transaction: t });
    return payment;
  });
}
async function held(userId, data) {
  await fund(userId);
  return sequelize.transaction(async (t) => {
    const u = await User.findByPk(userId, { transaction: t });
    await funding.convert(u, 100, randomUUID(), t);
    const row = await Withdrawal.create(
      {
        ...data,
        userId,
        amount: 100,
        feePercentage: 10,
        feeAmount: 1000,
        netAmount: 9000,
        bankInfo: { ...data.bankInfo, funded: true, krwPerPO: 100 },
      },
      { transaction: t },
    );
    await funding.hold(row, randomUUID(), t);
    return row;
  });
}
module.exports = { fund, held };
