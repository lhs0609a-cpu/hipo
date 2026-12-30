// Read-only check. Use the same PostgreSQL search path as the application.
const { sequelize } = require('../src/config/database');
const { QueryTypes } = require('sequelize');

async function checkSchema(db) {
  if (db.getDialect() !== 'postgres') throw new Error('POSTGRES_URL is required for the PostgreSQL release check');
  const [result] = await db.query(`
    SELECT EXISTS (
      SELECT 1 FROM pg_attribute
      WHERE attrelid = to_regclass('community_messages')
        AND attname = 'is_vip_room' AND NOT attisdropped
        AND atttypid = 'boolean'::regtype AND NOT attnotnull
    ) AS rooms,
    EXISTS (
      SELECT 1 FROM pg_attribute a
      JOIN pg_type t ON t.oid = a.atttypid
      WHERE a.attrelid = to_regclass('posts') AND a.attname = 'visibility_type'
        AND NOT a.attisdropped AND (
          (t.typtype = 'e' AND EXISTS (
            SELECT 1 FROM pg_enum WHERE enumtypid = t.oid AND enumlabel = 'FOLLOWERS_ONLY'
          )) OR t.typname = 'text' OR (t.typname = 'varchar' AND (a.atttypmod = -1 OR a.atttypmod >= 18))
        )
    ) AS followers
  `, { type: QueryTypes.SELECT });
  return result;
}

module.exports = checkSchema;
if (require.main === module) {
  checkSchema(sequelize).then(result => {
    console.log(JSON.stringify(result));
    if (!result.rooms || !result.followers) process.exitCode = 1;
  }).catch(() => {
    console.error('Cannot check schema. Verify POSTGRES_URL, connectivity and database permissions.');
    process.exitCode = 1;
  }).finally(() => sequelize.close());
}
