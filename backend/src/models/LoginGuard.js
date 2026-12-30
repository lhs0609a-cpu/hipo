const { DataTypes } = require('sequelize');

// Never store a submitted code or a pending login challenge here.
module.exports = sequelize => sequelize.define('LoginGuard', {
  userId: {
    type: DataTypes.UUID, primaryKey: true,
    references: { model: 'users', key: 'id' }, onDelete: 'CASCADE',
  },
  lastStep: { type: DataTypes.BIGINT, allowNull: false, defaultValue: -1 },
  failures: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
  resetAt: { type: DataTypes.DATE, allowNull: true },
}, { tableName: 'login_guards', underscored: true });
