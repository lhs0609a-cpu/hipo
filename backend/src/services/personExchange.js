const rewards = require('./personRewards');
const { Op } = require('sequelize');
const { randomUUID } = require('crypto');
const {
  PersonMarket: Market,
  PersonPage: Page,
  PersonBid: Bid,
  PersonOffer: Offer,
  PersonEntry: Entry,
  PersonPosition: Position,
} = require('../models');
const { changeBalance } = require('./poAccountService');
const transaction = require('./tradingTransaction');
const max = 2147483647,
  hour = 3600000,
  day = 24 * hour;
function check(ok, message, status = 400) {
  if (!ok) throw Object.assign(new Error(message), { status });
}
function nextBatch(t = Date.now()) {
  return new Date((Math.floor(t / (3 * hour)) + 1) * 3 * hour);
}
function authorized(page) {
  return (
    !!page.ownerId &&
    page.state === 'active' &&
    page.info?.marketAccess === true &&
    Date.parse(page.info.expiresAt) > Date.now()
  );
}
function requireAccess(page) {
  check(authorized(page), '본인 인증과 이용 계약 확인 후 모의 마켓이 열립니다.', 403);
}
function phase(page, m) {
  return !authorized(page) ? 'wiki' : m?.opensAt ? 'opening' : page.info.batch ? 'batch' : 'live';
}
function periodEnd(cycle, t = Date.now()) {
  if (cycle === 'manual') return null;
  const d = new Date(t + 9 * hour),
    step = cycle === 'month' ? 1 : 3;
  return new Date(
    Date.UTC(d.getUTCFullYear(), (Math.floor(d.getUTCMonth() / step) + 1) * step, 1) - 9 * hour,
  );
}
async function market(page, opt) {
  const [m] = await Market.findOrCreate({
    where: { pageId: page.id },
    defaults: { since: new Date(), due: authorized(page) ? periodEnd('month') : null },
    ...opt,
  });
  return m;
}
async function book(pageId, opt = {}) {
  const where = { pageId, state: 'open' };
  const list = (model, order) =>
    model.findAll({
      where,
      order: [
        ['price', order],
        ['createdAt', 'ASC'],
        ['id', 'ASC'],
      ],
      ...opt,
    });
  const buys = await list(Bid, 'DESC');
  return {
    bids: buys.filter((b) => !b.primarySale),
    issues: buys.filter((b) => b.primarySale),
    asks: await list(Offer, 'ASC'),
  };
}
// Orders on opposite sides from one account are rejected on entry.
function indicative({ bids, asks }, last) {
  const levels = new Map();
  let demand = 0,
    supply = 0,
    best = null;
  for (const [side, rows] of [
    ['buy', bids],
    ['sell', asks],
  ])
    for (const r of rows) {
      const v = levels.get(r.price) || { buy: 0, sell: 0 };
      v[side] += r.remaining;
      levels.set(r.price, v);
      if (side === 'buy') demand += r.remaining;
    }
  for (const price of [...levels.keys()].sort((a, b) => a - b)) {
    const level = levels.get(price);
    supply += level.sell;
    const volume = Math.min(demand, supply),
      gap = Math.abs(demand - supply);
    if (
      volume &&
      (!best ||
        volume > best.volume ||
        (volume === best.volume &&
          (gap < best.gap || (gap === best.gap && Math.abs(price - last) < Math.abs(best.price - last)))))
    )
      best = { price, volume, gap };
    demand -= level.buy;
  }
  return best;
}
async function cancel(row, opt) {
  if (row.sellerId) {
    const pos = await Position.findOne({ where: { userId: row.sellerId, pageId: row.pageId }, ...opt });
    check(pos?.reserved >= row.remaining, '예약 수량 오류', 409);
    await pos.decrement('reserved', { by: row.remaining, ...opt });
  } else
    await changeBalance(row.userId, row.price * row.remaining, opt.transaction, {
      relatedId: row.id,
      description: '인물 주문 예약금 반환',
    });
  await row.update({ state: 'cancelled' }, opt);
}
async function clear(page, opt) {
  const { bids, issues, asks } = await book(page.id, opt);
  for (const row of [...bids, ...issues, ...asks]) await cancel(row, opt);
}
function adjustment(userId, amount, entry, description, opt) {
  return changeBalance(userId, amount, opt.transaction, { relatedId: entry.id, description });
}
async function fill(page, m, bid, offer, price, quantity, opt) {
  requireAccess(page);
  const pageId = page.id,
    userId = bid.userId,
    key = 'fill:' + randomUUID();
  check(!offer || userId !== offer.sellerId, '자전거래 금지', 409);
  check(!bid.primarySale || page.issued + quantity <= m.cap, '발행 한도 초과', 409);
  const diff = (bid.price - price) * quantity;
  check(diff >= 0, '지정가 초과', 409);
  if (diff) await adjustment(userId, diff, bid, page.name + ' 매수 차액 반환', opt);
  await bid.update(
    { remaining: bid.remaining - quantity, state: bid.remaining === quantity ? 'filled' : 'open' },
    opt,
  );
  const gross = quantity * price,
    platform = Math.round(gross / 100);
  const royalty = offer ? platform : gross - platform;
  const proceeds = gross - platform - royalty;
  check(
    page.platform + platform <= max && page.paid + page.escrow + royalty <= max,
    '누적 한도에 도달했습니다.',
  );
  const entry = await Entry.create(
    {
      key,
      pageId,
      userId,
      offerId: offer?.id,
      sellerId: offer?.sellerId,
      kind: offer ? 'buy' : 'issue',
      quantity,
      price,
      gross,
      royalty,
      platform,
      proceeds,
    },
    opt,
  );
  if (offer) {
    const seller = await Position.findOne({ where: { userId: offer.sellerId, pageId }, ...opt });
    check(
      seller && seller.reserved >= quantity && seller.shares >= seller.reserved,
      '보유 수량을 확인하세요.',
      409,
    );
    const basis = Math.round((seller.cost * quantity) / seller.shares);
    const profit = proceeds - basis;
    check(Math.abs(seller.realized + profit) <= max, '실현손익 누적 한도에 도달했습니다.');
    await seller.update(
      {
        shares: seller.shares - quantity,
        reserved: seller.reserved - quantity,
        cost: seller.cost - basis,
        realized: seller.realized + profit,
      },
      opt,
    );
    await entry.update({ profit }, opt);
    await offer.update(
      { remaining: offer.remaining - quantity, state: offer.remaining === quantity ? 'filled' : 'open' },
      opt,
    );
    await adjustment(
      offer.sellerId,
      proceeds,
      entry,
      page.name + ' 매도 · 수수료 ' + (platform + royalty) + ' PO',
      opt,
    );
  }
  await require('../controllers/viralController').onReferredUserFirstTrade(userId, opt.transaction);
  const [position] = await Position.findOrCreate({ where: { userId, pageId }, ...opt });
  await position.update({ shares: position.shares + quantity, cost: position.cost + gross }, opt);

  let creator = 0;
  if (page.ownerId) {
    const split = rewards.split(royalty, m);
    creator = split.creator;
    if (creator) await adjustment(page.ownerId, creator, entry, page.name + ' 인물 적립 PO', opt);
    await m.update({ rate: rewards.RATE, pool: m.pool + split.reward, carry: split.carry }, opt);
  }
  await page.update(
    {
      issued: page.issued + (offer ? 0 : quantity),
      price: offer ? price : page.price,
      platform: page.platform + platform,
      escrow: page.escrow + (page.ownerId ? 0 : royalty),
      paid: page.paid + creator,
    },
    opt,
  );
}
// One share per account per round. Initial application time breaks ties.
function allocate(orders, capacity) {
  const groups = new Map(),
    result = new Map();
  for (const o of orders) {
    if (!groups.has(o.userId)) groups.set(o.userId, []);
    groups.get(o.userId).push(o);
  }
  let more = true;
  while (capacity > 0 && more) {
    more = false;
    for (const list of groups.values()) {
      const o = list.find((x) => (result.get(x.id) || 0) < x.remaining);
      if (!o) continue;
      more = true;
      result.set(o.id, (result.get(o.id) || 0) + 1);
      if (--capacity === 0) break;
    }
  }
  return result;
}
async function match(page, m, opt, auction, incoming) {
  requireAccess(page);
  const orders = await book(page.id, opt);
  const allocation =
    m.opensAt && page.info.allocation === 'rounds' ? allocate(orders.issues, m.cap - page.issued) : null;
  for (const bid of orders.issues) {
    const quantity = allocation ? allocation.get(bid.id) || 0 : bid.remaining;
    if (quantity) await fill(page, m, bid, null, 100, quantity, opt);
    if (bid.remaining) await cancel(bid, opt);
  }
  const cross = auction ? indicative(orders, page.price) : null;
  let i = 0,
    j = 0;
  while (i < orders.bids.length && j < orders.asks.length) {
    const b = orders.bids[i],
      a = orders.asks[j];
    if (b.price < a.price || (auction && (!cross || b.price < cross.price || a.price > cross.price))) break;
    const price = auction ? cross.price : incoming === a.id ? b.price : a.price;
    await fill(page, m, b, a, price, Math.min(b.remaining, a.remaining), opt);
    if (!b.remaining) i++;
    if (!a.remaining) j++;
  }
  return orders.bids.some((b) => b.remaining) || orders.asks.some((a) => a.remaining);
}
// Integral of the actual share balance over time, including sales and opening balances.
async function holdings(page, opt, from, to) {
  const rows = await Entry.findAll({
    where: { pageId: page.id, kind: ['issue', 'buy', 'contribution'], createdAt: { [Op.lte]: new Date(to) } },
    order: [
      ['createdAt', 'ASC'],
      ['id', 'ASC'],
    ],
    ...opt,
  });
  const users = new Map();
  function add(id, n, time) {
    const u = users.get(id) || { shares: 0, weight: 0, since: null };
    if (!u.shares && n > 0) u.since = time;
    u.shares += n;
    u.weight += n * (to - Math.max(from, time));
    if (!u.shares) u.since = null;
    users.set(id, u);
  }
  for (const r of rows) {
    add(r.userId, r.quantity, +r.createdAt);
    if (r.sellerId) add(r.sellerId, -r.quantity, +r.createdAt);
  }
  return users;
}
async function distribute(page, m, opt, end) {
  requireAccess(page);
  return allocatePool(page, m, opt, end);
}
async function allocatePool(page, m, opt, end) {
  const since = +m.since;
  let total = 0n,
    amount = m.pool;
  check(Number.isSafeInteger(amount) && amount >= 0, '적립 잔액을 확인하세요.', 409);
  const rows = [];
  if (amount > 0 && end > since) {
    for (const [userId, h] of await holdings(page, opt, since, end)) {
      if (userId !== page.ownerId && h.weight > 0) {
        const weight = BigInt(h.weight);
        total += weight;
        rows.push({ userId, weight });
      }
    }
  }
  if (rows.length) {
    let rest = amount;
    for (const r of rows) {
      const units = BigInt(amount) * r.weight;
      r.n = Number(units / total);
      r.remainder = units % total;
      rest -= r.n;
    }
    rows.sort((a, b) =>
      a.remainder === b.remainder ? a.userId.localeCompare(b.userId) : a.remainder > b.remainder ? -1 : 1,
    );
    for (const r of rows) {
      const gross = r.n + (rest > 0 ? 1 : 0);
      if (rest > 0) rest--;
      if (!gross) continue;
      const entry = await Entry.create(
        {
          pageId: page.id,
          userId: r.userId,
          kind: 'reward',
          gross,
          key: 'reward:' + page.id + ':' + since + ':' + r.userId,
        },
        opt,
      );
      await adjustment(r.userId, gross, entry, page.name + ' 보유 시간 리워드', opt);
    }
    await Entry.create(
      {
        pageId: page.id,
        userId: page.ownerId,
        kind: 'distribution',
        gross: amount,
        key: 'dist:' + page.id + ':' + since,
      },
      opt,
    );
  }
  await m.update({ since: new Date(end), due: periodEnd(m.cycle, end), pool: rows.length ? 0 : amount }, opt);
  return rows.length ? amount : 0;
}
async function advance(page, m, opt, time = Date.now()) {
  if (!authorized(page)) {
    if (page.info?.marketAccess && !(Date.parse(page.info.expiresAt) > Date.now())) {
      await page.update(
        {
          info: {
            ...page.info,
            marketAccess: false,
            closure: 'expired',
            closedAt: page.info.expiresAt || new Date(time).toISOString(),
          },
        },
        opt,
      );
      await require('../models').PersonReview.update(
        { state: 'expired' },
        { where: { pageId: page.id, kind: ['license', 'listing'], state: 'approved' }, ...opt },
      );
    }
    await clear(page, opt);
    if (page.state === 'paused' && page.info?.marketAccess && !page.info.closure) {
      // Freeze scheduling without losing the earliest permitted opening.
      if (m.nextAt || m.due) await m.update({ nextAt: null, due: null }, opt);
      return;
    }
    if (page.info?.closure) await require('../routes/studioSandbox').cancelOutstanding(page.id, opt);
    if (page.info?.closure && m.pool)
      await allocatePool(
        page,
        m,
        opt,
        Math.min(time, Date.parse(page.info.closedAt || page.info.expiresAt) || time),
      );
    if (m.nextAt || m.opensAt || m.due) await m.update({ nextAt: null, opensAt: null, due: null }, opt);
    return;
  }
  while (m.due && +m.due <= time) await distribute(page, m, opt, +m.due);
  if (!m.nextAt || +m.nextAt > time) return;
  const remaining = await match(page, m, opt, true);
  if (page.info.switchAfterBatch) {
    const metrics = await liquidity(page.id, opt);
    await page.update(
      {
        info: {
          ...page.info,
          batch: !metrics.eligible,
          switchAfterBatch: false,
          liquidityCheckedAt: new Date().toISOString(),
        },
      },
      opt,
    );
  }
  if (m.opensAt) {
    const { Notification } = require('../models');
    const { interest } = await require('./personFans').members(page.id, null, opt);
    const positions = await Position.findAll({ where: { pageId: page.id, shares: { [Op.gt]: 0 } }, ...opt });
    const ids = new Set([...interest, ...positions.map((r) => r.userId)]);
    if (ids.size)
      await Notification.bulkCreate(
        [...ids].map((userId) => ({
          userId,
          type: 'person_open',
          title: page.name + ' 정규마켓 개장',
          message: page.info.batch ? '3시간마다 일괄 체결합니다.' : '실시간 모의 주문이 시작됐어요.',
          relatedId: page.id,
        })),
        opt,
      );
  }
  await m.update({ opensAt: null, nextAt: page.info.batch && remaining ? nextBatch(time) : null }, opt);
}
// Pre-contract installations can have live orders without a scheduled next auction.
async function releaseLegacyOrders() {
  // v2 reserves by query only. Earlier versions require a ledger reconciliation.
  const t = await transaction();
  try {
    await require('../models').StockOrder.update(
      { status: 'CANCELLED', cancelledAt: new Date(), cancelReason: '인물 마켓 통합' },
      { where: { engineVersion: 2, status: ['PENDING', 'PARTIAL'] }, transaction: t },
    );
    await t.commit();
  } catch (error) {
    if (!t.finished) await t.rollback();
    throw error;
  }
  const query = { where: { state: 'open' }, attributes: ['pageId'], group: ['pageId'] };
  const orders = [...(await Bid.findAll(query)), ...(await Offer.findAll(query))];
  for (const pageId of new Set(orders.map((row) => row.pageId))) {
    const t = await transaction();
    try {
      const opt = { transaction: t };
      const page = await Page.findByPk(pageId, opt);
      if (page && !authorized(page)) await clear(page, opt);
      await t.commit();
    } catch (error) {
      if (!t.finished) await t.rollback();
      failed(pageId, error);
    }
  }
}
async function liquidity(pageId, opt) {
  const trades = await Entry.findAll({
    where: { pageId, kind: 'buy', createdAt: { [Op.gte]: new Date(Date.now() - 7 * day) } },
    attributes: ['userId', 'sellerId'],
    ...opt,
  });
  const participants = new Set(trades.flatMap((t) => [t.userId, t.sellerId]).filter(Boolean)).size;
  const pairs = new Map();
  for (const t of trades) {
    const k = [t.userId, t.sellerId].sort().join('/');
    pairs.set(k, (pairs.get(k) || 0) + 1);
  }
  let highest = 0;
  for (const n of pairs.values()) highest = Math.max(n, highest);
  const topPairPercent = trades.length ? Math.ceil((100 * highest) / trades.length) : 0;
  return {
    participants,
    trades: trades.length,
    pairs: pairs.size,
    topPairPercent,
    eligible: participants >= 30 && trades.length >= 100 && topPairPercent <= 50,
  };
}
async function scheduleBatch(page, m, opt) {
  const { bids, issues, asks } = await book(page.id, opt);
  await m.update(
    { nextAt: m.opensAt || (bids.length + issues.length + asks.length ? nextBatch() : null) },
    opt,
  );
}
const failures = new Map();
const stats = { lastTick: null, lastScan: null, lastError: null, reconciled: false };
function failed(id, e) {
  failures.set(id, Date.now());
  stats.lastError = Date.now();
  console.error('Person market cycle', id, e.message);
}
function health() {
  return {
    ...stats,
    failedMarkets: failures.size,
    ready:
      stats.reconciled &&
      !!stats.lastScan &&
      Date.now() - stats.lastScan < 150000 &&
      !!stats.lastTick &&
      Date.now() - stats.lastTick < 60000 &&
      !failures.size,
  };
}
let nextExpiryScan = 0;
async function tick() {
  const deadlines = new Set(failures.keys());
  if (Date.now() >= nextExpiryScan) {
    const duePages = await require('../models').PersonDeadline.findAll({
      where: { due: { [Op.lte]: new Date() } },
      attributes: ['pageId'],
      order: [['due', 'ASC']],
    });
    for (const { pageId } of duePages) deadlines.add(pageId);
    stats.lastScan = Date.now();
    nextExpiryScan = Date.now() + 60000;
  }
  const now = new Date();
  const due = await Market.findAll({
    where: { [Op.or]: [{ nextAt: { [Op.lte]: now } }, { due: { [Op.lte]: now } }] },
    attributes: ['pageId'],
  });
  const ids = new Set([...deadlines, ...due.map((r) => r.pageId)]);
  for (const id of ids) {
    const t = await transaction(),
      opt = { transaction: t };
    try {
      const page = await Page.findByPk(id, opt);
      if (page) {
        const m = await market(page, opt);
        if (
          authorized(page) &&
          page.info.batch === false &&
          Date.now() - (Date.parse(page.info.liquidityCheckedAt) || 0) >= day
        ) {
          const metrics = await liquidity(page.id, opt);
          await page.update(
            {
              info: {
                ...page.info,
                batch: !metrics.eligible,
                liquidityCheckedAt: new Date().toISOString(),
              },
            },
            opt,
          );
          if (!metrics.eligible) await scheduleBatch(page, m, opt);
        }
        await advance(page, m, opt);
        if (deadlines.has(id)) await require('./deadlines').sync(page, opt);
      } else await require('../models').PersonDeadline.destroy({ where: { pageId: id }, ...opt });
      await t.commit();
      failures.delete(id);
      notify(id);
    } catch (e) {
      if (!t.finished) await t.rollback();
      failed(id, e);
    }
  }
  stats.lastTick = Date.now();
}
function start() {
  let reconciled = false;
  const run = async () => {
    try {
      if (!reconciled) {
        try {
          await releaseLegacyOrders();
          reconciled = true;
          stats.reconciled = true;
        } catch (e) {
          stats.lastError = Date.now();
          console.error('Reconciliation failed', e.message);
        }
      }
      await tick();
    } catch (e) {
      console.error('Person scheduler', e.message);
    } finally {
      setTimeout(run, 3000).unref();
    }
  };
  run();
}
let io;
function connect(server) {
  io = server;
  io.on('connection', (socket) => {
    socket.on('person:watch', (id) => {
      if (socket.personRoom) socket.leave(socket.personRoom);
      if (typeof id === 'string' && /^[a-f0-9-]{36}$/i.test(id)) {
        socket.personRoom = 'person:' + id;
        socket.join(socket.personRoom);
      }
    });
  });
}
function notify(id) {
  require('./marketStream').publish(id);
  if (io && id) io.to('person:' + id).emit('person:changed', id);
}
const expansion = (n, cap) =>
  Math.min(
    n >= 1000 ? 100000 : n >= 500 ? 20000 : n >= 100 ? 5000 : n >= 50 ? 2000 : n >= 10 ? 500 : 100,
    Math.floor(cap * 1.2),
  );
module.exports = {
  allocate,
  health,
  liquidity,
  scheduleBatch,
  connect,
  notify,
  expansion,
  book,
  nextBatch,
  authorized,
  requireAccess,
  phase,
  periodEnd,
  market,
  indicative,
  match,
  cancel,
  clear,
  distribute,
  holdings,
  advance,
  start,
  tick,
  releaseLegacyOrders,
  day,
  check,
};
