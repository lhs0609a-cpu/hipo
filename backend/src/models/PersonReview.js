const { DataTypes: D } = require('sequelize');
const count = () => ({ type: D.INTEGER, allowNull: false, defaultValue: 0 });
const uuid = () => ({ type: D.UUID, allowNull: false });
module.exports = (sequelize) =>
  sequelize.define(
    'PersonReview',
    {
      id: { type: D.UUID, primaryKey: true, defaultValue: D.UUIDV4 },
      pageId: uuid(),
      authorId: uuid(),
      kind: D.STRING,
      state: { type: D.STRING, defaultValue: 'pending' },
      version: count(),
      data: D.JSON,
      reviewerId: D.UUID,
      note: D.STRING,
    },
    { underscored: true, indexes: [{ fields: ['state', 'page_id'] }] },
  );
