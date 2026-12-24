const { DataTypes: D } = require('sequelize');
module.exports = (db) =>
  db.define(
    'MarketMessage',
    {
      id: { type: D.UUID, primaryKey: true, defaultValue: D.UUIDV4 },
      symbol: { type: D.STRING(60), allowNull: false },
      userId: { type: D.UUID, allowNull: false },
      kind: { type: D.STRING(15), allowNull: false },
      parent: D.UUID,
      body: D.TEXT,
      uniqueKey: { type: D.STRING, unique: true },
    },
    { underscored: true, indexes: [{fields:['user_id','created_at']},{ fields: ['symbol', 'kind', 'created_at'] }, { fields: ['parent'] }] },
  );
