const { Transaction } = require('sequelize');
const { sequelize } = require('../models');

// Balances, positions and pending orders must describe the same committed state.
module.exports = async function readMarketSnapshot(read) {
  // In-memory SQLite shares a single connection for all transactions, including
  // reads. Use the same queue as order submission to avoid nested BEGIN/COMMIT.
  if (sequelize.getDialect() === 'sqlite' && sequelize.options.storage === ':memory:') {
    const transaction = await require('./tradingTransaction')();
    try {
      const result = await read(transaction);
      await transaction.commit();
      return result;
    } catch (error) {
      if (!transaction.finished) await transaction.rollback();
      throw error;
    }
  }
  return sequelize.transaction({
    readOnly: true,
    isolationLevel: sequelize.getDialect() === 'sqlite'
      ? Transaction.ISOLATION_LEVELS.SERIALIZABLE : Transaction.ISOLATION_LEVELS.REPEATABLE_READ,
  }, read);
};
