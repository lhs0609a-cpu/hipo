const { DataTypes } = require('sequelize');
module.exports = (sequelize) =>
  sequelize.define(
    'LiveViewer',
    {
      streamId: { type: DataTypes.INTEGER, primaryKey: true },
      userId: { type: DataTypes.UUID, primaryKey: true },
    },
    { tableName: 'live_viewers', underscored: true },
  );
