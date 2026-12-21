const { DataTypes } = require('sequelize');
module.exports = sequelize => sequelize.define('PushReceipt', {
  id: { type: DataTypes.STRING, primaryKey: true },
  pushToken: { type: DataTypes.STRING, allowNull: false },
  status: { type: DataTypes.STRING, defaultValue: 'PENDING', allowNull: false },
  nextCheckAt: { type: DataTypes.DATE, allowNull: false },
  errorCode: { type: DataTypes.STRING },
}, { tableName: 'push_receipts', indexes: [{ fields: ['status', 'next_check_at'] }] });
