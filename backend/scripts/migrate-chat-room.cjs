// Apply separately before deploying room-aware readers. Preserve unclassified history.
const { sequelize } = require('../src/config/database');
const { DataTypes } = require('sequelize');
async function migrate(db) {
  const query = db.getQueryInterface();
  const columns = await query.describeTable('community_messages');
  if (columns.is_vip_room) return;
  await query.addColumn('community_messages', 'is_vip_room', { type: DataTypes.BOOLEAN, allowNull: true });
}
module.exports = migrate;
if (require.main === module) {
  migrate(sequelize).catch(error => { console.error(error.message); process.exitCode = 1; })
    .finally(() => sequelize.close());
}
