const { DataTypes: D } = require('sequelize');
module.exports = (db) =>
  db.define(
    'PersonDeadline',
    {
      pageId: { type: D.UUID, primaryKey: true },
      due: { type: D.DATE, allowNull: false },
    },
    { underscored: true, indexes: [{ fields: ['due'] }] },
  );
