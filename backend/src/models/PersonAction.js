const { DataTypes: D } = require('sequelize');
const count = () => ({ type: D.INTEGER, allowNull: false, defaultValue: 0 }),
  uuid = () => ({ type: D.UUID, allowNull: false }),
  id = { type: D.UUID, primaryKey: true, defaultValue: D.UUIDV4 };
module.exports = (db) =>
  db.define(
    'PersonAction',
    {
      id,
      pageId: uuid(),
      userId: uuid(),
      storyId: D.UUID,
      kind: D.STRING,
      text: D.TEXT,
      uniqueKey: { type: D.STRING, unique: true },
    },
    { underscored: true, indexes: [{ fields: ['page_id', 'created_at'] },{fields:['user_id','kind','page_id']},{fields:['kind','page_id','user_id']}] },
  );
