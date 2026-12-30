// Read-only inventory for migration rehearsals. Never emit account IDs or profile data.
const db = require('../src/models');
const { Op, Transaction } = require('sequelize');
async function inventory() {
  // The in-memory browser fixture shares its only connection with market refreshes.
  if (db.sequelize.getDialect() === 'sqlite' && db.sequelize.options.storage === ':memory:')
    return require('../src/services/readMarketSnapshot')(collect);
  return db.sequelize.transaction(
    { isolationLevel: Transaction.ISOLATION_LEVELS.SERIALIZABLE },
    collect,
  );
  async function collect(transaction) {
      const opts = { transaction };
      const pages = await db.PersonPage.findAll({ attributes: ['id', 'info', 'ownerId', 'issued'], ...opts });
      const positions = await db.PersonPosition.findAll({
        attributes: ['pageId', 'userId', 'shares', 'reserved'],
        ...opts,
      });
      const owners = new Set(pages.map((p) => p.ownerId).filter(Boolean));
      const stocks = await db.Stock.findAll({ attributes: ['userId', 'issuedShares'], ...opts });
      const held = new Map();
      for (const p of positions) held.set(p.pageId, (held.get(p.pageId) || 0) + p.shares);
      const asks = await db.PersonOffer.findAll({
        where: { state: 'open' },
        attributes: ['id', 'pageId', 'sellerId', 'remaining', 'quantity', 'price'],
        ...opts,
      });
      // Compare each account separately. Equal totals can conceal two wrong reservations.
      const reservations = new Map(positions.map(p => [p.pageId + ':' + p.userId, p.reserved]));
      for (const ask of asks) {
        const key = ask.pageId + ':' + ask.sellerId;
        reservations.set(key, (reservations.get(key) || 0) - ask.remaining);
      }
      const bids = await db.PersonBid.findAll({
        where: { state: 'open' },
        attributes: ['id', 'pageId', 'userId', 'remaining', 'price'],
        ...opts,
      });
      // Compare balances in the database without materializing every wallet and user.
      const [[balances]] = await db.sequelize.query(
        `SELECT COUNT(CASE WHEN w.user_id IS NULL THEN 1 END) AS missing,
          COUNT(CASE WHEN w.po_balance <> u.po_balance THEN 1 END) AS mismatched
         FROM users u LEFT JOIN wallets w ON w.user_id = u.id`, opts);
      const orders = [...asks, ...bids];
      const accountIds = [...new Set([...positions, ...orders].map(p => p.sellerId || p.userId))];
      const userIds = new Set();
      for (let i = 0; i < accountIds.length; i += 500) {
        const rows = await db.User.findAll({ where: { id: accountIds.slice(i, i + 500) },
          attributes: ['id'], raw: true, ...opts });
        for (const row of rows) userIds.add(row.id);
      }
      // Bids store the original quantity only on their submission receipt.
      const receipts = new Map();
      const ids = [...new Set(orders.map(o => o.id))];
      for (let i = 0; i < ids.length; i += 500) {
        const rows = await db.PersonEntry.findAll({
          where: { kind: ['bid', 'offer'], offerId: ids.slice(i, i + 500) },
          attributes: ['kind', 'offerId', 'pageId', 'userId', 'price', 'quantity'], raw: true, ...opts });
        for (const row of rows) {
          const key = row.kind + ':' + row.offerId;
          receipts.set(key, receipts.has(key) ? null : row);
        }
      }
      const pageIds = new Set(pages.map(p => p.id));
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
        openOffers: asks.length,
        openBids: bids.length,
        reservedShares: positions.reduce((n, p) => n + p.reserved, 0),
        reservationMismatch: [...reservations.values()].filter(n => n !== 0).length,
        invalidOpenOrders: orders.filter(order => {
          const account = order.sellerId || order.userId;
          const entry = receipts.get((order.sellerId ? 'offer:' : 'bid:') + order.id);
          return !pageIds.has(order.pageId) || !userIds.has(account) || !entry ||
            entry.pageId !== order.pageId || entry.userId !== account || entry.price !== order.price ||
            order.remaining <= 0 || order.price <= 0 || order.remaining > entry.quantity ||
            (order.sellerId && order.quantity !== entry.quantity);
        }).length,
        orphanPositions: positions.filter(p => !pageIds.has(p.pageId) || !userIds.has(p.userId)).length,
        walletMismatch: Number(balances.mismatched),
        missingWallet: Number(balances.missing),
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
  }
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
