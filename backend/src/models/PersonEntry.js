const { DataTypes: D } = require('sequelize');
const count = () => ({ type: D.INTEGER, allowNull: false, defaultValue: 0 });
const uuid = () => ({ type: D.UUID, allowNull: false });
module.exports = (sequelize) =>
  sequelize.define(
    'PersonEntry',
    {
      id: { type: D.UUID, primaryKey: true, defaultValue: D.UUIDV4 },
      pageId: uuid(),
      userId: uuid(),
      sellerId: D.UUID,
      offerId: D.UUID,
      kind: D.STRING,
      key: { type: D.STRING, allowNull: false, unique: true },
      quantity: count(),
      price: count(),
      gross: count(),
      platform: count(),
      royalty: count(),
      proceeds: count(),
      profit: count(),
    },
    { underscored: true, indexes: [{ fields: ['page_id', 'created_at'] }, { fields: ['user_id'] }] },
  );
