const { DataTypes: D } = require('sequelize');
const count = () => ({ type: D.INTEGER, allowNull: false, defaultValue: 0 }),
  uuid = () => ({ type: D.UUID, allowNull: false }),
  id = { type: D.UUID, primaryKey: true, defaultValue: D.UUIDV4 };
module.exports = (db) =>
  db.define(
    'PersonBid',
    {
      id,
      pageId: uuid(),
      userId: uuid(),
      price: count(),
      remaining: count(),
      primarySale: D.BOOLEAN,
      state: { type: D.STRING, defaultValue: 'open' },
    },
    { underscored: true, indexes: [{ fields: ['page_id', 'created_at'] }] },
  );
