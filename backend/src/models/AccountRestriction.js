const { DataTypes } = require('sequelize');
module.exports = (sequelize) =>
  sequelize.define(
    'AccountRestriction',
    {
      userId: { type: DataTypes.UUID, primaryKey: true },
      adminId: { type: DataTypes.UUID, allowNull: false },
      reason: { type: DataTypes.STRING, allowNull: false },
      active: { type: DataTypes.BOOLEAN, allowNull: false },
    },
    { tableName: 'account_restrictions', underscored: true },
  );
