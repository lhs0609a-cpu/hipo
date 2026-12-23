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
      const bids = await db.PersonBid.findAll({
        where: { state: 'open' },
        attributes: ['remaining', 'price'],
        ...opts,
      });
      const wallets = new Map(
        (await db.Wallet.findAll({ attributes: ['userId', 'poBalance'], ...opts })).map((w) => [
          w.userId,
          w.poBalance,
        ]),
      );
      const users = await db.User.findAll({ attributes: ['id', 'poBalance'], ...opts });
      const grants = await db.PersonReview.findAll({
        where: { state: 'approved', kind: ['new', 'edit', 'event'] },
        attributes: ['id', 'pageId', 'data'],
        ...opts,
      });
      const claims = new Set(
        (await db.PersonEntry.findAll({ where: { kind: 'contribution' }, attributes: ['key'], ...opts })).map(
          (e) => e.key,
        ),
      );
      const pending = new Map();
      for (const g of grants)
        if (g.data.grant && !claims.has('discovery:' + g.id))
          pending.set(g.pageId, (pending.get(g.pageId) || 0) + g.data.grant.quantity);
      return {
        walletMismatch: users.filter(
          (u) => wallets.has(u.id) && Number(wallets.get(u.id)) !== Number(u.poBalance),
        ).length,
        missingWallet: users.filter((u) => !wallets.has(u.id)).length,
        unclaimedShares: [...pending.values()].reduce((n, x) => n + x, 0),
        shareMismatch: pages.filter((p) => p.issued !== (held.get(p.id) || 0) + (pending.get(p.id) || 0))
          .length,
        reservedPO: bids.reduce((n, b) => n + BigInt(b.remaining) * BigInt(b.price), 0n).toString(),
        platformPO: String((await db.PersonPage.sum('platform', opts)) || 0),
        escrowPO: String((await db.PersonPage.sum('escrow', opts)) || 0),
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
