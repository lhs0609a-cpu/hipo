const { DataTypes } = require('sequelize');

module.exports = sequelize => sequelize.define('PostPhoto', {
  id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
  userId: { type: DataTypes.UUID, allowNull: false, references: { model: 'users', key: 'id' }, onDelete: 'CASCADE' },
  postId: { type: DataTypes.UUID, unique: true, references: { model: 'posts', key: 'id' }, onDelete: 'CASCADE' },
  bytes: { type: DataTypes.BLOB, allowNull: false },
}, { tableName: 'post_photos', underscored: true, indexes: [{ fields: ['user_id'] }] });
