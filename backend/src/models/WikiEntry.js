const { DataTypes: D } = require('sequelize');
module.exports = (db) =>
  db.define(
    'WikiEntry',
    {
      id: { type: D.UUID, primaryKey: true, defaultValue: D.UUIDV4 },
      slug: { type: D.STRING(96), allowNull: false },
      kind: { type: D.STRING(16), allowNull: false },
      state: { type: D.STRING(16), allowNull: false },
      authorId: { type: D.UUID, allowNull: false },
      reviewerId: D.UUID,
      base: D.INTEGER,
      version: D.INTEGER,
      data: { type: D.JSON, allowNull: false },
      note: D.TEXT,
      uniqueKey: { type: D.STRING, unique: true },
      rewardKey: { type: D.STRING, unique: true },
    },
    {
      underscored: true,
      indexes: [{fields:['author_id','kind','state']},{ fields: ['slug', 'kind', 'state'] }, { unique: true, fields: ['slug', 'version'] }],
    },
  );
