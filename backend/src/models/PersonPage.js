const { DataTypes: D } = require('sequelize');
const count = () => ({ type: D.INTEGER, allowNull: false, defaultValue: 0 });
module.exports = (sequelize) =>
  sequelize.define(
    'PersonPage',
    {
      id: { type: D.UUID, primaryKey: true, defaultValue: D.UUIDV4 },
      handle: { type: D.STRING(255), allowNull: false, unique: true },
      name: D.STRING(80),
      info: D.JSON,
      version: count(),
      state: { type: D.STRING, defaultValue: 'pending' },
      ownerId: { type: D.UUID, unique: true },
      issued: count(),
      price: { type: D.INTEGER, defaultValue: 100 },
      escrow: count(),
      platform: count(),
      paid: count(),
    },
    { underscored: true, indexes: [{ fields: ['state'] }] },
  );
