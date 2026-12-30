const { DataTypes } = require('sequelize');

module.exports = sequelize => sequelize.define('ProfilePhoto', {
  id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
  userId: { type: DataTypes.UUID, allowNull: false, references: { model: 'users', key: 'id' }, onDelete: 'CASCADE' },
  bytes: { type: DataTypes.BLOB, allowNull: false },
}, { tableName: 'profile_photos', underscored: true, indexes: [{ fields: ['user_id'] }] });
