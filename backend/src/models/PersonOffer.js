const { DataTypes: D } = require('sequelize');
const count = () => ({ type: D.INTEGER, allowNull: false, defaultValue: 0 });
const uuid = () => ({ type: D.UUID, allowNull: false });
module.exports = (sequelize) =>
  sequelize.define(
    'PersonOffer',
    {
      id: { type: D.UUID, primaryKey: true, defaultValue: D.UUIDV4 },
      pageId: uuid(),
      sellerId: uuid(),
      price: count(),
      quantity: count(),
      remaining: count(),
      state: { type: D.STRING, defaultValue: 'open' },
    },
    { underscored: true, indexes: [{ fields: ['page_id', 'state', 'price'] }] },
  );
