const { DataTypes: D } = require('sequelize');
const count = () => ({ type: D.INTEGER, allowNull: false, defaultValue: 0 }),
  uuid = () => ({ type: D.UUID, allowNull: false }),
  id = { type: D.UUID, primaryKey: true, defaultValue: D.UUIDV4 };
module.exports = (db) =>
  db.define(
    'PersonStory',
    {
      id,
      pageId: uuid(),
      title: D.STRING,
      body: D.TEXT,
      kind: D.STRING,
      minimum: count(),
      days: count(),
      options: D.JSON,
      mime: D.STRING,
      followers: D.BOOLEAN,
      hidden: { type: D.BOOLEAN, defaultValue: false },
    },
    { underscored: true, indexes: [{ fields: ['page_id', 'created_at'] }] },
  );
