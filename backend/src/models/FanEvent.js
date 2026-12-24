const { DataTypes: D } = require('sequelize');
module.exports = (db) =>
  db.define(
    'FanEvent',
    {
      id: { type: D.UUID, defaultValue: D.UUIDV4, primaryKey: true },
      userId: { type: D.UUID, allowNull: false },
      pageId: D.UUID,
      kind: { type: D.STRING(24), allowNull: false },
      key: { type: D.STRING, unique: true, allowNull: false },
      day: { type: D.INTEGER, allowNull: false },
      data: { type: D.JSON, allowNull: false, defaultValue: {} },
    },
    {
      underscored: true,
      indexes: [
        { fields: ['user_id', 'kind'] },
        { fields: ['kind', 'day'] },
        { fields: ['page_id', 'kind'] },
      ],
    },
  );
