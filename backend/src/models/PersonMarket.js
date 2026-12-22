const { DataTypes: D } = require('sequelize');
const count = () => ({ type: D.INTEGER, allowNull: false, defaultValue: 0 }),
  uuid = () => ({ type: D.UUID, allowNull: false }),
  id = { type: D.UUID, primaryKey: true, defaultValue: D.UUIDV4 };
module.exports = (db) =>
  db.define(
    'PersonMarket',
    {
      pageId: { type: D.UUID, primaryKey: true },
      opensAt: D.DATE,
      nextAt: D.DATE,
      rate: { ...count(), defaultValue: require('../services/personRewards').RATE },
      pool: count(),
      carry: count(),
      cycle: { type: D.STRING, defaultValue: 'month' },
      since: D.DATE,
      due: D.DATE,
      cap: { type: D.INTEGER, defaultValue: 100 },
      expandedAt: D.DATE,
      perks: D.JSON,
    },
    { underscored: true },
  );
