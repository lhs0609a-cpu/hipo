const { DataTypes: D } = require('sequelize');
module.exports = (db) =>
  db.define(
    'PersonActivity',
    {
      id: { type: D.UUID, primaryKey: true, defaultValue: D.UUIDV4 },
      userId: { type: D.UUID, allowNull: false },
      pageId: D.UUID,
      kind: { type: D.STRING(24), allowNull: false },
      value: D.INTEGER,
      key: { type: D.STRING, allowNull: false, unique: true },
    },
    {
      underscored: true,
      indexes: [
        { fields: ['kind', 'created_at'] },
        { fields: ['page_id', 'kind'] },
        { fields: ['user_id', 'updated_at'] },
      ],
    },
  );
