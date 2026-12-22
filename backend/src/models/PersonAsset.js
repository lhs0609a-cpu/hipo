const { DataTypes: D } = require('sequelize');
const count = () => ({ type: D.INTEGER, allowNull: false, defaultValue: 0 }),
  uuid = () => ({ type: D.UUID, allowNull: false }),
  id = { type: D.UUID, primaryKey: true, defaultValue: D.UUIDV4 };
module.exports = (db) =>
  db.define(
    'PersonAsset',
    { id: { type: D.UUID, primaryKey: true }, bytes: D.BLOB('long') },
    { underscored: true },
  );
