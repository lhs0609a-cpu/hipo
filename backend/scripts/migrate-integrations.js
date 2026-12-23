require('dotenv').config();
const db = require('../src/models');

// The Fly app runs this on the attached volume before opening its HTTP port.
async function main() {
  const existing = new Set(await db.sequelize.getQueryInterface().showAllTables());
  const tables = [
    'PushReceipt',
    'AccountRestriction',
    'FundingEntry',
    'LiveViewer',
    'LoginHistory',
    'NftListing',
    'PersonPage',
    'PersonMarket',
    'PersonAction',
    'PersonAsset',
    'PersonBid',
    'PersonEntry',
    'PersonOffer',
    'PersonPosition',
    'PersonReview',
    'PersonStory',
    'MarketMessage',
    'WikiEntry',
    'PersonDeadline',
    'PersonActivity',
    'StudioRecord',
  ];
  await db.sequelize.transaction(async (transaction) => {
    for (const name of tables) {
      const model = db[name];
      if (!existing.has(model.tableName)) await model.sync({ transaction });
    }
    if (!existing.has(db.PersonDeadline.tableName)) {
      const rows = await db.PersonPage.findAll({
        where: { ownerId: { [require('sequelize').Op.ne]: null } },
        transaction,
      });
      for (const page of rows) await require('../src/services/deadlines').sync(page, { transaction });
    }
  });
  console.log('Integration and discovery storage ready.');
}
main()
  .catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  })
  .finally(() => db.sequelize.close());
