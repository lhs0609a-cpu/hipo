const { DataTypes: D } = require('sequelize');
const count = () => ({ type: D.INTEGER, allowNull: false, defaultValue: 0 });
const uuid = () => ({ type: D.UUID, allowNull: false });
module.exports = (sequelize) =>
  sequelize.define(
    'PersonPosition',
    {
      id: { type: D.UUID, primaryKey: true, defaultValue: D.UUIDV4 },
      pageId: uuid(),
      userId: uuid(),
      shares: count(),
      reserved: count(),
      cost: count(),
      realized: count(),
    },
    { underscored: true, indexes: [{ unique: true, fields: ['page_id', 'user_id'] }] },
  );
