// Add only the five independent virtual-market tables. Never alter or drop existing tables.
const db = require('../src/models');
(async () => {
  const t = await db.sequelize.transaction();
  try {
    for (const name of ['PersonPage', 'PersonPosition', 'PersonOffer', 'PersonEntry', 'PersonReview']) {
      await db[name].sync({ transaction: t });
    }
    await t.commit();
    console.log('Person market tables ready');
  } catch (error) {
    if (!t.finished) await t.rollback();
    throw error;
  } finally {
    await db.sequelize.close();
  }
})().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
