const { DataTypes } = require('sequelize');

module.exports = sequelize => sequelize.define('AccountRecovery', {
  userId: { type: DataTypes.UUID, primaryKey: true, references: { model: 'users', key: 'id' }, onDelete: 'CASCADE' },
  digest: { type: DataTypes.STRING(64), allowNull: false, unique: true },
  expiresAt: { type: DataTypes.DATE, allowNull: false },
}, { tableName: 'account_recoveries', underscored: true });
