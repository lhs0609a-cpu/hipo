// Read-only inventory for migration rehearsals. Never emit account IDs or profile data.
const db = require('../src/models');
const { Op, Transaction } = require('sequelize');
async function inventory() {
  return db.sequelize.transaction(
    { isolationLevel: Transaction.ISOLATION_LEVELS.SERIALIZABLE },
    async (transaction) => {
      const opts = { transaction };
      const pages = await db.PersonPage.findAll({ attributes: ['id', 'info', 'ownerId', 'issued'], ...opts });
      const positions = await db.PersonPosition.findAll({
        attributes: ['pageId', 'shares', 'reserved'],
        ...opts,
      });
      const owners = new Set(pages.map((p) => p.ownerId).filter(Boolean));
      const stocks = await db.Stock.findAll({ attributes: ['userId', 'issuedShares'], ...opts });
      const held = new Map();
      for (const p of positions) held.set(p.pageId, (held.get(p.pageId) || 0) + p.shares);
      return {
        dialect: db.sequelize.getDialect(),
        pages: pages.length,
        legacy: stocks.length,
        legacyIssued: stocks.filter((s) => s.issuedShares > 0).length,
        linkedOwners: stocks.filter((s) => owners.has(s.userId)).length,
        missingExpiry: pages.filter(
          (p) => p.info?.marketAccess && !Number.isFinite(Date.parse(p.info.expiresAt)),
        ).length,
        overAllocated: pages.filter((p) => p.issued < (held.get(p.id) || 0)).length,
        invalidPositions: positions.filter((p) => p.reserved < 0 || p.reserved > p.shares || p.shares < 0)
          .length,
        legacyOpen: await db.StockOrder.count({ where: { status: ['PENDING', 'PARTIAL'] }, ...opts }),
        negativePO: await db.User.count({ where: { poBalance: { [Op.lt]: 0 } }, ...opts }),
        virtualPO: String((await db.User.sum('poBalance', opts)) || 0),
        poolPO: String((await db.PersonMarket.sum('pool', opts)) || 0),
      };
    },
  );
}
module.exports = inventory;
if (require.main === module)
  inventory()
    .then((r) => console.log(JSON.stringify(r, null, 2)))
    .catch((e) => {
      console.error(e.name);
      process.exitCode = 1;
    })
    .finally(() => db.sequelize.close());
