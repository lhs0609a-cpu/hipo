const { DataTypes: D } = require('sequelize');
const amount = () => ({ type: D.INTEGER, allowNull: false, defaultValue: 0 });
module.exports = (db) =>
  db.define(
    'FundingEntry',
    {
      id: { type: D.UUID, primaryKey: true, defaultValue: D.UUIDV4 },
      userId: { type: D.UUID, allowNull: false },
      requestKey: { type: D.STRING, unique: true, allowNull: false },
      kind: { type: D.STRING, allowNull: false },
      withdrawalId: D.UUID,
      paymentId: { type: D.INTEGER, unique: true },
      cashKRW: amount(),
      paidPO: amount(),
      pendingPO: amount(),
      outKRW: amount(),
      feeKRW: amount(),
    },
    { underscored: true, indexes: [{ fields: ['user_id', 'created_at'] }, { fields: ['withdrawal_id'] }] },
  );
