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
    'LoginGuard',
    'AccountRecovery', 'GoogleLink', 'ProfilePhoto', 'PostPhoto', 'CommentLimit',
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
    'FanEvent',
    'StudioRecord',
  ];
  await db.sequelize.transaction(async (transaction) => {
    if (existing.has(db.User.tableName)) {
      const qi = db.sequelize.getQueryInterface();
      const columns = await qi.describeTable(db.User.tableName, { transaction });
      for (const name of ['sessionVersion', 'closedAt']) {
        const { field, type, allowNull, defaultValue } = db.User.rawAttributes[name];
        if (!columns[field]) await qi.addColumn(db.User.tableName, field, {
          type, allowNull: allowNull !== false, ...(defaultValue !== undefined && { defaultValue }),
        }, { transaction });
      }
    }
    for (const name of tables) {
      const model = db[name];
      if (!existing.has(model.tableName)) await model.sync({ transaction });
    }
    for(const name of ['PersonAction','WikiEntry','MarketMessage','CoinTransaction']){
      const model=db[name];
      if(!existing.has(model.tableName))continue;
      const qi=db.sequelize.getQueryInterface();
      const indexes=await qi.showIndex(model.tableName,{transaction});
      for(const idx of model.options.indexes){
        if(idx.unique||!idx.name||indexes.some(x=>x.name===idx.name))continue;
        await qi.addIndex(model.tableName,idx.fields,{name:idx.name,transaction});
      }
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
