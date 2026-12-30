const { DataTypes } = require('sequelize');

module.exports = sequelize => sequelize.define('GoogleLink', {
  userId: { type: DataTypes.UUID, primaryKey: true, references: { model: 'users', key: 'id' }, onDelete: 'CASCADE' },
  subject: { type: DataTypes.STRING(64), allowNull: false, unique: true },
  challenge: { type: DataTypes.STRING(64), unique: true },
  session: DataTypes.STRING(64),
  action: DataTypes.STRING(20),
  proof: DataTypes.STRING(64),
  expiresAt: DataTypes.DATE,
}, { tableName: 'google_links', underscored: true });
