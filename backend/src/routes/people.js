const fans = require('../services/personFans');
const discovery = require('../services/discovery');
const ex = require('../services/personExchange');
const { PersonMarket: Market, PersonBid: Bid } = require('../models');
const express = require('express');
const { Op } = require('sequelize');
const { randomUUID } = require('crypto');
const {
  PersonPage: Page,
  PersonPosition: Position,
  PersonReview: Review,
  PersonOffer: Offer,
  PersonEntry: Entry,
} = require('../models');
const { optionalAuth, authenticateToken: auth, isAdmin } = require('../middleware/auth');
const tradingTransaction = require('../services/tradingTransaction');
const readMarketSnapshot = require('../services/readMarketSnapshot');
const { changeBalance, account } = require('../services/poAccountService');
const economy = require('../services/economyMode');
const router = express.Router();
const launch = require('../services/fanLaunch');
router.use((req, res, next) => {
  res.set('Cache-Control', 'private, no-store');
  next();
});
const offsetOf = (value) => Math.max(0, Math.min(10000000, parseInt(value, 10) || 0));
const limit = 100;
const max = 2147483647;

function check(condition, message, status = 400) {
  if (!condition) throw Object.assign(new Error(message), { status });
}
function clean(value, length) {
  check(
    typeof value === 'string' && value.trim() && value.trim().length <= length,
    '필수 항목과 글자 수를 확인하세요.',
  );
  return value.trim();
}
function link(value) {
  let url;
  try {
    url = new URL(clean(value, 500));
  } catch {
    check(false, '공개 HTTPS 링크를 입력하세요.');
  }
  check(
    url.protocol === 'https:' && !url.username && !url.password && url.hostname.includes('.') && !url.port,
    '공개 HTTPS 링크를 입력하세요.',
  );
  url.hash = '';
  return url.href;
}
function profile(body) {
  return {
    name: clean(body.name, 80),
    job: clean(body.job, 60),
    bio: clean(body.bio, 1200),
    source: link(body.source),
    ...Object.fromEntries(
      ['agency', 'debut', 'works', 'awards', 'schedule', 'related'].map((field) => [
        field,
        body[field]?.trim?.() ? clean(body[field], 600) : '',
      ]),
    ),
  };
}
function route(handler, write = false) {
  return async (req, res) => {
    let transaction;
    try {
      check(!economy.enabled() || req.baseUrl === '/api/virtual/people', '가상 PO 전용 기능입니다.', 403);
      if (write) transaction = await tradingTransaction();
      const data = await handler(req, { transaction });
      if (transaction) {
        await transaction.commit();
        ex.notify(req.params.id);
      }
      return res.json(data);
    } catch (e) {
      if (transaction && !transaction.finished) await transaction.rollback();
      if (e.name === 'SequelizeUniqueConstraintError')
        return res.status(409).json({ error: '이미 등록되었거나 처리된 요청입니다.' });
      if (!e.status) console.error('Person market:', e.message);
      return res
        .status(e.status || 500)
        .json({ error: e.status ? e.message : '처리 중 오류가 발생했어요. 거래 내역을 확인하세요.' });
    }
  };
}
const post = (path, handler, admin = false) =>
  router.post(path, auth, ...(admin ? [isAdmin] : []), route(handler, true));
async function pageFor(id, options, active = true) {
  const page = await Page.findByPk(id, options);
  check(page && (!active || page.state === 'active'), '공개 중인 인물 페이지가 없습니다.', 404);
  return page;
}
const identity = (p) => JSON.stringify([p.id, p.handle, p.name, p.ownerId || null]);
const currentRights = (p, r) => (r.data.identity ? r.data.identity === identity(p) : p.version === r.version);
function summary(p, m) {
  const profile = require('../services/personDirectory').displayProfile(p.id, p.info);
  return {
    id: p.id,
    ...profile,
    name: profile?.name || p.name,
    channels: require('../services/personDirectory').channelsFor(p.id),
    handle: p.handle,
    version: p.version,
    verified: !!p.ownerId,
    marketAccess: ex.authorized(p),
    price: p.info.catalogCode && !ex.authorized(p) ? null : p.price,
    remaining: (m?.cap ?? limit) - p.issued,
    escrow: p.escrow,
    paid: p.paid,
    state: p.state,
  };
}
const daily = require('../services/fanDaily');
const fanWrites = require('../services/fanWrites');
router.post(
  '/:id/daily',
  auth,
  route(({ params, user, body }) =>
    fanWrites.votes({ pageId: params.id, userId: user.id, body: body || {} }),
  ),
);
router.post(
  '/home/save',
  (req, res, next) => (['visit', 'share', 'check'].includes(req.body?.kind) ? next() : next('route')),
  auth,
  route(({ user, body }) => fanWrites.checks({ userId: user.id, kind: body.kind })),
);
require('./fanHome')({ router, route, optionalAuth, post, pageFor, check });
launch.mount({ router, route, optionalAuth, post, pageFor, check });
router.get(
  '/',
  optionalAuth,
  route(async (req) => {
    const q = String(req.query.q || '').slice(0, 80);
    const where = { state: 'active' };
    if (q) Object.assign(where, require('../services/personDirectory').search(q));
    const offset = offsetOf(req.query.offset),
      mineOffset = offsetOf(req.query.mineOffset);
    const { rows: pages, count: total } = await Page.findAndCountAll({
      where,
      order: require('../services/personDirectory').order(q),
      offset,
      limit: 100,
    });
    const { rows: mine, count: mineTotal } = req.user
      ? await Review.findAndCountAll({
          where: { authorId: req.user.id },
          order: [
            ['updatedAt', 'DESC'],
            ['id', 'ASC'],
          ],
          offset: mineOffset,
          limit: 20,
        })
      : { rows: [], count: 0 };
    const queued = new Map();
    const pending = await Bid.findAll({
      where: { pageId: pages.map((p) => p.id), state: 'open', primarySale: true },
      attributes: ['pageId', 'remaining'],
    });
    for (const b of pending) queued.set(b.pageId, (queued.get(b.pageId) || 0) + b.remaining);
    const markets = await Market.findAll({ where: { pageId: pages.map((p) => p.id) } });
    return {
      offset,
      total,
      mineOffset,
      mineTotal,
      pages: pages.map((p) => {
        const m = markets.find((v) => v.pageId === p.id);
        const info = summary(p, m);
        return {
          ...info,
          remaining:
            m?.opensAt && p.info.allocation === 'rounds'
              ? info.remaining
              : info.remaining - (queued.get(p.id) || 0),
          phase: ex.phase(p, m),
        };
      }),
      mine,
      admin: req.user?.role === 'admin',
    };
  }),
);
router.get(
  '/review',
  auth,
  isAdmin,
  route(async ({ query }) => {
    const offset = offsetOf(query.offset);
    const { rows: pending, count: total } = await Review.findAndCountAll({
      offset,
      where: { state: 'pending' },
      order: [
        ['createdAt', 'ASC'],
        ['id', 'ASC'],
      ],
      limit: 100,
    });
    const paused = await Page.findAll({ where: { state: 'paused' } });
    const hidden = (await require('../models').WikiEntry.findAll({ where: { kind: 'policy' } }))
      .filter((w) => w.data.hidden)
      .map((w) => ({
        slug: w.slug,
        pageId: w.data.pageId,
        handle: paused.find((p) => p.id === w.data.pageId)?.handle,
      }));

    const pages = await Page.findAll({ where: { id: [...new Set(pending.map((r) => r.pageId))] } });
    const byId = new Map(pages.map((p) => [p.id, p]));
    return {
      clubQueue: await require('../models')
        .MarketMessage.findAll({
          where: {
            symbol: { [Op.like]: 'club:%' },
            kind: ['pending', 'flag-chat', 'flag-guest', 'flag-album'],
          },
          attributes: ['symbol'],
          group: ['symbol'],
          limit: 100,
          raw: true,
        })
        .then((rows) =>
          Page.findAll({
            where: { id: rows.map((x) => x.symbol.slice(5)), state: 'active' },
            attributes: ['id', 'name'],
          }),
        ),
      pulse: await launch.report(),
      signals: await require('../services/reviewSignals')(),
      offset,
      total,
      hidden,
      paused: paused.map((p) => summary(p)),
      pending: pending.map((r) => ({
        ...r.toJSON(),
        data:
          r.kind === 'claim'
            ? { proofUrl: r.data.proofUrl }
            : r.kind === 'license'
              ? { acceptedAt: r.data.acceptedAt, terms: r.data.terms }
              : r.data,
        wikiCandidate: r.kind === 'new' ? launch.candidate(byId.get(r.pageId).name) : null,
        page: summary(byId.get(r.pageId)),
      })),
      platform: (await Page.sum('platform')) || 0,
      escrow: (await Page.sum('escrow')) || 0,
    };
  }),
);
router.get(
  '/portfolio',
  auth,
  route(async (req) => {
    const userId = req.user.id;
    const positions = await Position.findAll({ where: { userId } });
    const owned = await Page.findAll({ where: { ownerId: userId } });
    const pages = await Page.findAll({
      where: { id: [...positions.map((p) => p.pageId), ...owned.map((p) => p.id)] },
    });
    const offers = await Offer.findAll({ where: { sellerId: userId, state: 'open' } });
    const offset = offsetOf(req.query.offset);
    const { rows: entries, count: total } = await Entry.findAndCountAll({
      offset,
      where: {
        kind: ['issue', 'buy', 'claim', 'reward', 'contribution'],
        [Op.or]: [{ userId }, { sellerId: userId }],
      },
      order: [
        ['createdAt', 'DESC'],
        ['id', 'ASC'],
      ],
      limit: 50,
    });
    return {
      offset,
      total,
      offers,
      sandboxOrders: await require('./studioSandbox').mine(userId, offset),
      bids: await Bid.findAll({ where: { userId, state: 'open' } }),
      legacy: await require('../models').Holding.findAll({
        where: { holderId: userId, shares: { [Op.gt]: 0 } },
        attributes: ['stockId', 'shares', 'averagePrice'],
      }),
      owned: owned.map(summary),
      positions: positions.map((p) => ({
        ...p.toJSON(),
        page:
          pages.find((v) => v.id === p.pageId)?.state === 'active'
            ? summary(pages.find((v) => v.id === p.pageId))
            : { id: p.pageId, name: '공개 중단', marketAccess: false },
      })),
      entries: entries.map((e) => ({
        pageId: e.pageId,
        name: pages.find((p) => p.id === e.pageId && p.state === 'active')?.name,
        quantity: e.quantity,
        kind: e.sellerId === userId ? 'sell' : e.kind,
        amount:
          e.sellerId === userId ? e.proceeds : ['claim', 'reward'].includes(e.kind) ? e.gross : -e.gross,
        createdAt: e.createdAt,
      })),
    };
  }),
);
router.get(
  '/discovery',
  optionalAuth,
  route(async ({ user, query }) => discovery.hub(user?.id, query.author, offsetOf(query.offset))),
);
router.get(
  '/:id/canonical',
  route(async ({ params }) => {
    let p = await pageFor(params.id, {}, false);
    const seen = new Set();
    while (p.state === 'merged' && p.info.mergedInto && !seen.has(p.id)) {
      seen.add(p.id);
      p = await pageFor(p.info.mergedInto, {}, false);
    }
    check(p.state === 'active', '공개 중인 인물이 없습니다.', 404);
    return { id: p.id };
  }),
);
router.get(
  '/:id/growth',
  optionalAuth,
  route(async ({ params }) => discovery.story(await pageFor(params.id, {}))),
);
post('/:id/contribution', async ({ user, body, params }, opt) => {
  const page = await pageFor(params.id, opt);
  return discovery.claim(page, user, clean(body.reviewId, 36), opt, check);
});
async function ownClaim(pageId, authorId) {
  const claim = await Review.findOne({
    where: { pageId, authorId, kind: 'claim' },
    attributes: ['state', 'data', 'note'],
    order: [['createdAt', 'DESC'], ['id', 'DESC']],
  });
  if (!claim) return null;
  if (claim.state === 'pending') {
    return { state: 'pending', challenge: claim.data.challenge, proofUrl: claim.data.proofUrl };
  }
  return { state: claim.state, note: claim.note };
}
router.get(
  '/:id',
  (req, res, next) => (req.query.myClaim === '1' ? auth : optionalAuth)(req, res, next),
  route(async (req) => {
    const userId = req.user?.id;
    const { page, snapshot, position, wallet, holders, m, book, tradesForChart, trades } =
      await readMarketSnapshot(async transaction => {
        const page = await pageFor(req.params.id, { transaction }, false);
        const snapshot = Date.now();
        check(
          page.state === 'active' || (req.user?.role === 'admin' && page.state === 'paused'),
          '공개 중인 페이지가 없습니다.',
          404,
        );
        const pageId = page.id;
        const position = userId && await Position.findOne({ where: { pageId, userId }, transaction });
        const wallet = userId && await account(userId, transaction);
        const holders = await Position.count({ where: { pageId, shares: { [Op.gt]: 0 } }, transaction });
        const m = await Market.findByPk(pageId, { transaction });
        const book = await ex.book(pageId, { transaction });
        const tradesForChart = await Entry.findAll({
          where: { pageId, kind: 'buy' },
          attributes: ['price', 'quantity', 'createdAt'],
          order: [['createdAt', 'DESC']],
          limit: 500, transaction,
        });
        const trades = await Entry.findAll({
          where: { pageId, kind: ['buy', 'issue'] },
          attributes: ['price', 'quantity', 'createdAt', 'kind'],
          limit: 20, transaction,
          order: [['createdAt', 'DESC']],
        });
        return { page, snapshot, position, wallet, holders, m, book, tradesForChart, trades };
      });
    const pageId = page.id;
    const { bids, issues, asks: offers } = book;
    const history = await Review.findAll({
      where: { pageId, state: 'approved', kind: ['new', 'edit'] },
      attributes: ['data', 'updatedAt', 'version'],
      order: [['version', 'DESC']],
    });
    const phase = ex.phase(page, m),
      queued = issues.reduce((n, b) => n + b.remaining, 0);
    return {
      ...(req.query.myClaim === '1' && !page.ownerId ? { myClaim: await ownClaim(pageId, userId) } : {}),
      daily: await daily(page, userId),
      benefits: ex.authorized(page)
        ? { policy: require('../services/studioPolicy').read(page), perks: m?.perks || [] }
        : null,
      demand: !page.info.marketAccess && !page.info.closure ? await launch.survey(page, req.user) : null,
      sandbox: await require('./studioSandbox').dashboard(page, req.user, {}),
      phase,
      nextAt: ex.authorized(page) ? m?.nextAt : null,
      fans: await fans.stats(page, null, userId),
      serverTime: snapshot,
      chart: tradesForChart.reverse(),
      estimate: ex.indicative({ bids, asks: offers }, page.price),
      bids: bids.map((b) => ({ price: b.price, remaining: b.remaining })),
      mine: [...issues, ...bids]
        .filter((b) => b.userId === userId)
        .map((b) => ({ id: b.id, price: b.price, remaining: b.remaining, primarySale: b.primarySale })),
      liquidity: ex.authorized(page) && req.user?.role === 'admin' ? await ex.liquidity(pageId, {}) : null,
      marketDepth: {
        pending: queued,
        applicants: new Set(issues.map((o) => o.userId)).size,
        buyers: new Set(bids.map((o) => o.userId)).size,
        sellers: new Set(offers.map((o) => o.sellerId)).size,
        bidVolume: bids.reduce((a, b) => a + b.remaining, 0),
        last: tradesForChart.at(-1)?.createdAt || null,
      },
      page: {
        ...summary(page, m),
        portrait:
          page.state === 'active'
            ? require('../services/profileFacts').portrait(page.id, page.info)
            : undefined,
        remaining:
          (m?.cap ?? limit) - page.issued - (m?.opensAt && page.info.allocation === 'rounds' ? 0 : queued),
      },
      owner: userId === page.ownerId,
      position,
      holders,
      available: wallet?.availableBalance,
      history,
      trades,
      offers: offers.map((o) => ({
        id: o.id,
        price: o.price,
        remaining: o.remaining,
        mine: userId === o.sellerId,
      })),
    };
  }),
);
post('/', async ({ user, body }, opt) => {
  const info = profile(body);
  const recent = await Review.count({
    where: { authorId: user.id, kind: 'new', createdAt: { [Op.gte]: new Date(Date.now() - 3600000) } },
    ...opt,
  });
  check(recent < 30, '한 시간에 30건까지 등록할 수 있습니다.', 429);
  const address = new URL(link(body.handle));
  for (const k of [...address.searchParams.keys()])
    if (/^(utm_|fbclid$|gclid$|si$)/i.test(k)) address.searchParams.delete(k);
  address.searchParams.sort();
  const handle = address.href.replace(/\/+$/, '');
  check(handle.length <= 255, '공식 주소가 너무 깁니다.');
  check(
    !require('../services/personDirectory').channelOwner(handle),
    '이미 등록된 채널입니다. 인물 사전에서 채널 주소로 검색하세요.',
    409,
  );
  let page = await Page.findOne({ where: { handle }, ...opt });
  if (page) {
    check(page.state === 'rejected', '이미 등록된 공식 주소입니다.', 409);
    await page.update({ state: 'pending', name: info.name, info }, opt);
  } else page = await Page.create({ handle, name: info.name, info }, opt);
  await Review.create({ pageId: page.id, authorId: user.id, kind: 'new', data: info }, opt);
  return { message: '인물 등록을 신청했어요. 운영자 승인 후 공개됩니다.' };
});
post(
  '/:id/finalize',
  async ({ params, user, body }, opt) => {
    const page = await pageFor(params.id, opt, false);
    const m = await ex.market(page, opt);
    check(
      !ex.authorized(page) && !page.info.finalized && page.ownerId && page.ownerId !== user.id,
      '종료 심사 대상이 아닙니다.',
      409,
    );
    await ex.advance(page, m, opt);
    check(page.info.closure && !m.pool && !page.escrow, '계약 철회와 잔여 적립금 정산을 확인하세요.', 409);
    const pageId = page.id;
    check(
      !(await Position.count({ where: { pageId, userId: user.id, shares: { [Op.gt]: 0 } }, ...opt })),
      '보유자는 심사할 수 없습니다.',
      403,
    );
    await discovery.settleGrants(page, opt, check);
    const holders = await Position.findAll({ where: { pageId, shares: { [Op.gt]: 0 } }, ...opt });
    check(
      holders.every((h) => !h.reserved) && holders.reduce((n, h) => n + h.shares, 0) === page.issued,
      '발행·보유 수량을 대조하세요.',
      409,
    );
    check(!holders.some((h) => h.userId === user.id), '보상 대상자는 종료 심사를 할 수 없습니다.', 403);
    await Review.create(
      {
        pageId,
        authorId: user.id,
        kind: 'finalize',
        state: 'approved',
        note: clean(body.note, 250),
        data: { issued: page.issued, holders: holders.length, reason: page.info.closure },
      },
      opt,
    );
    await page.update({ info: { ...page.info, finalized: new Date().toISOString() } }, opt);
    await require('../models').Notification.bulkCreate(
      holders.map((h) => ({
        userId: h.userId,
        relatedId: pageId,
        type: 'person_close',
        title: '모의 마켓 종료',
        message: h.shares + '주 보유 이력을 보존했습니다. 자동 매입 및 현금 지급은 없습니다.',
      })),
      opt,
    );
    return { message: '종료 심사를 완료했습니다.', holders: holders.length };
  },
  true,
);
post(
  '/:id/liquidity',
  async ({ params, user, body }, opt) => {
    const page = await pageFor(params.id, opt);
    ex.requireAccess(page);
    const m = await ex.market(page, opt);
    const pageId = page.id;
    check(
      user.id !== page.ownerId &&
        !(await Position.count({ where: { pageId, userId: user.id, shares: { [Op.gt]: 0 } }, ...opt })),
      '독립 심사자가 필요합니다.',
      403,
    );
    check(!m.opensAt && typeof body.live === 'boolean', '개장 이후에만 변경할 수 있습니다.', 409);
    const metrics = await ex.liquidity(pageId, opt);
    const { participants } = metrics;
    check(
      !body.live || metrics.eligible,
      '최근 7일 30명·100건 이상, 최다 거래 상대 조합 비중 50% 이하가 필요합니다.',
      409,
    );
    const scheduled = !!(body.live && m.nextAt);
    await Review.create(
      {
        pageId,
        kind: 'liquidity',
        authorId: user.id,
        state: 'approved',
        note: clean(body.note, 250),
        data: { ...metrics, scheduled, live: body.live },
      },
      opt,
    );
    await page.update(
      {
        info: {
          ...page.info,
          batch: scheduled || !body.live,
          switchAfterBatch: scheduled,
          liquidityCheckedAt: new Date().toISOString(),
        },
      },
      opt,
    );
    if (!body.live) await ex.scheduleBatch(page, m, opt);
    return {
      participants,
      scheduled,
      live: !page.info.batch,
      message: scheduled ? '다음 체결 직후 기준을 재확인해 전환합니다.' : '거래 방식을 반영했습니다.',
    };
  },
  true,
);
post(
  '/:id/merge',
  async ({ params, body, user }, opt) => {
    const source = await pageFor(params.id, opt, false),
      target = await pageFor(body.targetId, opt);
    check(
      source.id !== target.id &&
        ['pending', 'active'].includes(source.state) &&
        !source.ownerId &&
        !source.issued &&
        !source.escrow &&
        !source.paid &&
        !source.platform &&
        !(await Entry.count({ where: { pageId: source.id }, ...opt })) &&
        !(await require('../models').WikiEntry.count({
          where: {
            [Op.or]: [
              { uniqueKey: 'page:' + source.id },
              { slug: source.id, kind: { [Op.notIn]: ['interest', 'invite'] } },
            ],
          },
          ...opt,
        })),
      '인증·거래·문서 연결 내역을 먼저 검토하세요.',
      409,
    );
    const note = clean(body.note, 250);
    check(body.handle === target.handle, '대상 공식 주소를 대조하세요.');
    await Review.update(
      { state: 'rejected', note, reviewerId: user.id },
      { where: { pageId: source.id, state: 'pending' }, ...opt },
    );
    await fans.merge(source, target, opt, check);
    await source.update({ state: 'merged', info: { ...source.info, mergedInto: target.id } }, opt);
    await Review.create(
      {
        pageId: source.id,
        authorId: user.id,
        kind: 'merge',
        state: 'approved',
        note,
        data: { targetId: target.id },
      },
      opt,
    );
    return { targetId: target.id };
  },
  true,
);
post('/:id/fans', async ({ user, params, body }, opt) =>
  fans.set(await pageFor(params.id, opt), null, user, body, opt, check),
);
post('/:id/revoke', async ({ user, params }, opt) => {
  const page = await pageFor(params.id, opt, false);
  check(user.id === page.ownerId || user.role === 'admin', '권한이 없습니다.', 403);
  check(!page.info.closure, '이미 종료 절차에 들어간 계약입니다.', 409);
  const where = { pageId: page.id, kind: ['license', 'listing'], state: ['pending', 'approved'] };
  const [count] = await Review.update({ state: 'withdrawn', note: '마켓 이용 철회' }, { where, ...opt });
  check(count || page.info.marketAccess, '철회할 계약이나 신청이 없어요.', 409);
  if (!page.info.marketAccess) {
    await page.update({ info: { ...page.info, listingPending: false } }, opt);
    return { message: '발행 전 신청을 취소했습니다. 다시 신청할 수 있습니다.' };
  }
  await page.update(
    { info: { ...page.info, marketAccess: false, closure: 'withdrawn', closedAt: new Date().toISOString() } },
    opt,
  );
  await ex.advance(page, await ex.market(page, opt), opt);
  return { message: '모의 마켓을 닫고 미체결 주문을 반환했어요.' };
});
post('/:id/review', async ({ user, body, params }, opt) => {
  const page = await pageFor(params.id, opt);
  const kind = body.kind;
  check(['edit', 'claim', 'report', 'event', 'license'].includes(kind), '신청 종류를 확인하세요.');
  const where = { pageId: page.id, authorId: user.id, kind, state: 'pending' };
  check(!(await Review.findOne({ where, ...opt })), '이미 심사 중입니다.', 409);
  let data;
  if (kind === 'license') {
    check(
      !page.info.finalized &&
        !page.info.listingPending &&
        !page.info.closure &&
        page.ownerId === user.id &&
        !ex.authorized(page),
      '인증된 본인만 신청할 수 있습니다.',
      403,
    );
    check(
      body.terms === 'virtual-v1' && body.identityUse === true && body.simulation === true,
      '성명·초상 이용과 모의 마켓 운영 동의가 필요합니다.',
    );
    const reference = clean(body.reference, 80);
    check(/^[A-Za-z0-9_-]{6,80}$/.test(reference), '계약 관리번호를 확인하세요.');
    data = {
      reference,
      terms: body.terms,
      identityUse: true,
      simulation: true,
      acceptedAt: new Date().toISOString(),
    };
  } else if (kind === 'claim') {
    check(
      !page.ownerId && !(await Page.findOne({ where: { ownerId: user.id }, ...opt })),
      '이미 인증이 완료된 인물 또는 계정입니다.',
      409,
    );
    data = { challenge: 'HIPO-' + randomUUID() };
    if (page.info.catalogCode) {
      data.proofUrl = link(body.proofUrl);
      const linked = require('../services/personDirectory').channelOwner(data.proofUrl);
      check(
        linked ? linked === page.id : data.proofUrl.split('#')[0] !== page.handle.split('#')[0],
        '해당 인물의 개인 공식 계정 주소가 필요합니다.',
      );
    }
  } else if (kind === 'event') {
    data = discovery.eventData(body, { link, clean, check });
  } else if (kind === 'edit') {
    check(body.version === page.version, '문서가 변경됐습니다. 다시 확인하세요.', 409);
    const current = require('../services/personDirectory').displayProfile(page.id, page.info);
    data = {
      ...profile(body),
      ...(page.info.catalogCode ? { job: page.info.job, agency: current.agency } : {}),
      holder: !!(await Position.count({
        where: { pageId: page.id, userId: user.id, shares: { [Op.gt]: 0 } },
        ...opt,
      })),
    };
    check(
      Object.keys(data).some((k) => k !== 'holder' && (current[k] || '').trim() !== data[k]),
      '기존 문서와 달라진 항목이 없어요.',
      409,
    );
    check(
      data.name === page.name,
      '인물 변경을 막기 위해 등록 후 이름은 바꿀 수 없어요. 정정은 신고로 요청하세요.',
    );
  } else data = { reason: clean(body.reason, 250) };
  if (['claim', 'license'].includes(kind)) data.identity = identity(page);
  await Review.create({ ...where, version: page.version, data: { ...data, pageName: page.name } }, opt);
  return {
    message: data.challenge
      ? '공식 계정 소개에 아래 코드를 게시하세요. 운영자가 직접 확인합니다.\n' + data.challenge
      : '검토를 요청했어요.',
  };
});
post(
  '/moderate/:id',
  async ({ params, user, body }, opt) => {
    const r = await Review.findByPk(params.id, opt);
    check(r?.state === 'pending', '이미 처리된 신청입니다.', 409);
    check(r.authorId !== user.id, '본인 신청을 직접 승인하거나 반려할 수 없습니다.', 403);
    const page = await pageFor(r.pageId, opt, false);
    check(['approve', 'reject'].includes(body.action), '처리 방식을 확인하세요.');
    const approve = body.action === 'approve';
    const note = clean(body.note, 250);
    const review = { reviewerId: user.id, note, state: approve ? 'approved' : 'rejected' };
    if (!approve && r.kind === 'listing') {
      await r.update({ note, reviewerId: user.id }, opt);
      await require('../models').Notification.create(
        {
          userId: r.authorId,
          relatedId: page.id,
          type: 'discovery',
          title: page.name,
          message: '발행 심사 보류 · ' + note.slice(0, 150),
        },
        opt,
      );
      return { message: '계약을 유지하고 발행 심사를 보류했어요.' };
    }
    if (approve && ['claim', 'event', 'expand', 'license', 'listing'].includes(r.kind)) {
      check(
        page.ownerId !== user.id &&
          !(await Position.count({
            where: { pageId: page.id, userId: user.id, shares: { [Op.gt]: 0 } },
            ...opt,
          })),
        '독립 검수자가 필요합니다.',
        403,
      );
    }
    if (approve && ['new', 'edit'].includes(r.kind)) {
      const normalize = (name) => name.normalize('NFKC').replace(/\s/g, '').toLowerCase();
      if (r.kind === 'new' || normalize(page.name) !== normalize(r.data.name)) {
        const others = await Page.findAll({
          where: { id: { [Op.ne]: page.id }, state: ['active', 'paused'] },
          attributes: ['name'],
          ...opt,
        });
        if (others.some((p) => normalize(p.name) === normalize(r.data.name))) {
          check(body.distinct === true, '동명이인의 공식 채널을 별도로 확인하세요.', 409);
          review.note = '[동명이인 대조] ' + note.slice(0, 240);
        }
      }
      check(
        !(await Position.count({
          where: { pageId: page.id, userId: user.id, shares: { [Op.gt]: 0 } },
          ...opt,
        })),
        '보유자는 심사할 수 없습니다.',
        403,
      );
    }
    if (r.kind === 'new') {
      check(page.state === 'pending', '등록 상태가 변경됐습니다.', 409);
      if (approve && body.wikiSlug) await launch.link(page, body.wikiSlug, user, opt, check);
      await page.update({ state: approve ? 'active' : 'rejected', version: approve ? 1 : 0 }, opt);
    } else if (approve) {
      check(page.state === 'active', '거래가 중단된 페이지입니다.', 409);
      if (r.kind === 'edit') {
        check(page.version === r.version, '다른 편집이 반영됐습니다. 반려 후 재신청하세요.', 409);
        await page.update(
          {
            info: { ...page.info, ...profile(r.data) },
            name: r.data.name,
            version: page.version + 1,
          },
          opt,
        );
      } else if (r.kind === 'expand') {
        ex.requireAccess(page);
        const m = await ex.market(page, opt);
        const n = await Position.count({ where: { pageId: page.id, shares: { [Op.gt]: 0 } }, ...opt });
        check(
          page.ownerId === r.authorId &&
            page.issued === m.cap &&
            r.data.cap === ex.expansion(n, m.cap) &&
            r.data.cap > m.cap &&
            (!m.expandedAt || Date.now() - m.expandedAt >= 90 * ex.day),
          '한도 또는 주주 수가 변경되었습니다. 반려 후 재신청하세요.',
          409,
        );
        await m.update({ cap: r.data.cap, expandedAt: new Date() }, opt);
        await page.update({ info: { ...page.info, primaryLimit: Math.max(1, Math.floor(m.cap / 10)) } }, opt);
      } else if (r.kind === 'report') {
        await require('../services/publication').setPublication(page, true, user, note, opt);
      } else if (r.kind === 'claim') {
        check(
          !page.ownerId && body.challenge === r.data.challenge && currentRights(page, r),
          '공식 채널의 인증 코드와 문서 버전을 확인하세요. 문서 변경 시 재신청이 필요합니다.',
          409,
        );
        check(
          !(await Page.findOne({ where: { ownerId: r.authorId }, ...opt })),
          '이미 다른 인물에 연결된 계정입니다.',
          409,
        );
        await ex.clear(page, opt);
        await page.update({ ownerId: r.authorId, info: { ...page.info, marketAccess: false } }, opt);
        await fans.alert(page, '본인 인증이 완료됐어요. 공식 소식을 확인하세요.', opt, true);
        await Review.update(
          { state: 'rejected', reviewerId: user.id, note: '다른 계정 인증 완료' },
          { where: { pageId: page.id, kind: 'claim', state: 'pending', id: { [Op.ne]: r.id } }, ...opt },
        );
        await Review.update(
          { state: 'rejected', reviewerId: user.id, note: '이 계정은 다른 인물의 본인 인증을 완료했어요.' },
          { where: { authorId: r.authorId, kind: 'claim', state: 'pending', id: { [Op.ne]: r.id } }, ...opt },
        );
      } else if (r.kind === 'license') {
        check(
          page.ownerId === r.authorId && !ex.authorized(page) && currentRights(page, r),
          '인증 또는 문서 상태가 바뀌었습니다. 재신청이 필요합니다.',
          409,
        );
        check(
          body.checked === true &&
            body.reference === r.data.reference &&
            r.data.terms === 'virtual-v1' &&
            r.data.identityUse &&
            r.data.simulation,
          '별도 체결한 계약서와 이용 범위를 확인하세요.',
          403,
        );
        check(!page.info.finalized, '종료 심사가 완료된 종목입니다.', 409);
        if (page.info.marketAccess) await ex.advance(page, await ex.market(page, opt), opt);
        const expiresAt = Date.parse(body.expiresAt);
        check(
          /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?(?:Z|[+-]\d{2}:\d{2})$/.test(body.expiresAt),
          '계약 종료 시각과 시간대를 확인하세요.',
        );
        check(
          typeof body.expiresAt === 'string' && expiresAt > Date.now() + ex.day,
          '개장 후의 계약 만료 일시를 입력하세요.',
        );
        check(!page.info.closure && !page.info.listingPending, '종료 심사 또는 발행 심사 중입니다.', 409);
        review.data = { ...r.data, expiresAt: new Date(expiresAt).toISOString() };
        await Review.create(
          {
            pageId: page.id,
            authorId: r.authorId,
            kind: 'listing',
            version: page.version,
            data: { identity: identity(page), licenseId: r.id, expiresAt: review.data.expiresAt },
          },
          opt,
        );
        await page.update({ info: { ...page.info, listingPending: true } }, opt);
      } else if (r.kind === 'listing') {
        const license = await Review.findOne({
          where: {
            id: r.data.licenseId,
            pageId: page.id,
            authorId: page.ownerId,
            kind: 'license',
            state: 'approved',
          },
          ...opt,
        });
        check(
          license &&
            page.info.listingPending &&
            !page.info.closure &&
            !page.info.finalized &&
            page.ownerId === r.authorId &&
            currentRights(page, r),
          '계약과 문서 상태를 재검토하세요.',
          409,
        );
        check(
          body.checked === true && Date.parse(license.data.expiresAt) > Date.now() + ex.day,
          '발행 조건과 만료 시각을 확인하세요.',
          409,
        );
        const demand = await fans.qualifiedDemand(page, opt);
        const minimum = Number(process.env.HIPO_LISTING_MIN || 300);
        check(
          Number.isSafeInteger(minimum) && minimum > 0 && demand >= minimum,
          '본인 제외 관심 등록 ' + minimum + '명이 필요합니다.',
          409,
        );
        review.data = { ...r.data, expiresAt: license.data.expiresAt, demand };
        if (page.escrow) {
          const entry = await Entry.create(
            {
              userId: r.authorId,
              pageId: page.id,
              kind: 'claim',
              gross: page.escrow,
              key: 'claim:' + page.id,
            },
            opt,
          );
          await changeBalance(r.authorId, page.escrow, opt.transaction, {
            relatedId: entry.id,
            description: page.name + ' 인증 적립 PO 지급',
          });
        }
        const m = await ex.market(page, opt);
        await ex.clear(page, opt);
        const opensAt = new Date(Date.now() + ex.day);
        await m.update(
          {
            opensAt,
            nextAt: opensAt,
            since: m.pool ? m.since : new Date(),
            due: ex.periodEnd(m.cycle || 'month'),
          },
          opt,
        );
        await page.update(
          {
            info: {
              ...page.info,
              listingPending: false,
              primaryLimit: Math.max(1, Math.floor(m.cap / 10)),
              allocation: 'rounds',
              listedAt: new Date().toISOString(),
              closure: null,
              closedAt: null,
              batch: true,
              expiresAt: review.data.expiresAt,
              marketAccess: true,
            },
            paid: page.paid + page.escrow,
            escrow: 0,
          },
          opt,
        );
        await fans.notify(page, opt);
      }
    }
    if (approve && ['new', 'edit', 'event'].includes(r.kind)) {
      const xp = await discovery.moderate(page, r, body.reward === true, opt, check);
      if (xp) review.data = { ...r.data, xp };
    }
    await r.update(review, opt);
    if (r.kind === 'report') {
      // Approved reports can make the page inaccessible. Keep the outcome readable in the inbox.
      await require('../models').Notification.create({
        userId: r.authorId, type: 'system', relatedId: r.id,
        title: approve ? '신고 처리 완료 · 비공개 전환' : '신고 검토 완료 · 반려',
        message: page.name + ' · ' + note,
      }, opt);
    }
    if (approve && r.kind === 'event') await fans.alert(page, '새 활동 기록이 승인됐어요.', opt);
    if (approve && ['new', 'event', 'edit'].includes(r.kind))
      await launch.metric(r.authorId, page.id, 'contribute', opt);
    if (approve) await discovery.notify(page, r, review.data?.xp, opt);
    opt.transaction.afterCommit(() => ex.notify(page.id));
    return { message: approve ? '승인했어요.' : '반려했어요.' };
  },
  true,
);
post(
  '/:id/state',
  async ({ params, body, user }, opt) => {
    const page = await pageFor(params.id, opt, false);
    check(
      ['active', 'paused'].includes(page.state) && ['active', 'paused'].includes(body.state),
      '공개 상태를 확인하세요.',
    );
    check(!page.info.mergedInto, '병합된 인물입니다.', 409);
    if (body.state === 'active' && page.state === 'paused') {
      const policy = await require('../models').WikiEntry.findOne({
        where: { uniqueKey: 'page:' + page.id },
        ...opt,
      });
      check(!policy?.data.hidden, '위키 게시 중단 사유를 먼저 해소하세요.', 409);
    }
    await require('../services/publication').setPublication(
      page,
      body.state === 'paused',
      user,
      body.note || '관리자 공개 상태 변경',
      opt,
    );
    return { message: '상태를 변경했어요.' };
  },
  true,
);

const quantityOf = (qty) =>
  check(Number.isSafeInteger(qty) && qty >= 1 && qty <= limit, '1~100주 단위로 입력하세요.');
const requestKey = (user, body) => {
  check(typeof body.key === 'string' && /^[a-z0-9-]{12,80}$/i.test(body.key), '주문 번호가 필요합니다.');
  return user.id + ':' + body.key;
};
const orderWhere = (user, pageId, id, ask) => ({
  id,
  pageId,
  state: 'open',
  [ask ? 'sellerId' : 'userId']: user.id,
});
async function remove(user, pageId, body, opt) {
  const ask = !!body.offerId;
  check(ask !== !!body.bidId, '취소할 주문 한 개를 선택하세요.');
  const row = await (ask ? Offer : Bid).findOne({
    where: orderWhere(user, pageId, body.offerId || body.bidId, ask),
    ...opt,
  });
  check(row, '취소할 수 없는 주문입니다.', 409);
  await ex.cancel(row, opt);
  return row;
}
post('/:id/cancel', async ({ user, body, params }, opt) => {
  const page = await pageFor(params.id, opt, false);
  if (ex.authorized(page)) await ex.advance(page, await ex.market(page, opt), opt);
  const row = await remove(user, page.id, body, opt);
  const cancelled = row.remaining;
  const refundedPO = row.sellerId ? 0 : cancelled * row.price;
  return {
    id: row.id, state: row.state, cancelled, refundedPO,
    message: row.sellerId
      ? '매도 주문 중 미체결 ' + cancelled + '주를 취소했어요. 다시 판매할 수 있어요.'
      : '매수 주문 중 미체결 ' + cancelled + '주를 취소하고 예약금 ' +
        refundedPO.toLocaleString('ko-KR') + ' PO를 돌려드렸어요.',
  };
});
function orderReceipt(row, quantity) {
  const filled = quantity - row.remaining;
  const cancelled = row.state === 'cancelled' ? row.remaining : 0;
  const remaining = row.state === 'open' ? row.remaining : 0;
  const side = row.sellerId ? '매도' : row.primarySale ? '발행 신청' : '매수';
  const parts = [side + ' ' + quantity + '주', '체결 ' + filled + '주'];
  if (remaining) parts.push('대기 ' + remaining + '주');
  if (cancelled) parts.push('취소 ' + cancelled + '주');
  return { id: row.id, state: row.state, price: row.price, quantity, filled, remaining, cancelled, message: parts.join(' · ') };
}
function order(ask) {
  return async ({ user, body, params, rejectSoldOut }, opt) => {
    const page = await pageFor(params.id, opt),
      pageId = page.id,
      userId = user.id;
    ex.requireAccess(page);
    const m = await ex.market(page, opt);
    await ex.advance(page, m, opt);
    const { price, quantity, kind } = body;
    const primarySale = !ask && kind === 'issue';
    const key = requestKey(user, body);
    quantityOf(quantity);
    check(
      Number.isSafeInteger(price) && price >= 50 && price <= 1000000,
      '가격은 50~1,000,000 PO 사이의 정수입니다.',
    );
    if (!ask) {
      check(
        ['buy', 'issue'].includes(kind) && (!primarySale || price === 100),
        '구매 종류와 가격을 확인하세요.',
      );
      check(page.ownerId !== userId, '본인 종목은 매수할 수 없습니다.');
    }
    if (body.replace) {
      const old = await remove(user, pageId, ask ? { offerId: body.replace } : { bidId: body.replace }, opt);
      check(ask || old.primarySale === primarySale, '주문 유형을 변경할 수 없어요.');
    }
    const orders = await ex.book(pageId, opt);
    const own = ask
      ? [...orders.bids, ...orders.issues].some((r) => r.userId === userId)
      : orders.asks.some((r) => r.sellerId === userId);
    check(!own, '반대 주문을 먼저 취소하세요.', 409);
    const pending = orders.issues.reduce((sum, r) => sum + r.remaining, 0);
    if (primarySale && page.info.primaryLimit) {
      const bought = (await Entry.sum('quantity', { where: { pageId, userId, kind: 'issue' }, ...opt })) || 0;
      const queued = orders.issues.filter((r) => r.userId === userId).reduce((n, r) => n + r.remaining, 0);
      check(
        bought + queued + quantity <= page.info.primaryLimit,
        '계정별 최초 발행 한도는 ' + page.info.primaryLimit + '주입니다. 기존 배정과 예약을 포함합니다.',
        409,
      );
    }
    const allocated = page.issued + (m.opensAt && page.info.allocation === 'rounds' ? 0 : pending);
    if (primarySale && allocated >= m.cap) rejectSoldOut?.(page.ownerId);
    if (primarySale) check(allocated + quantity <= m.cap, '최초 판매 잔여 수량이 부족합니다.', 409);
    if (!ask && body.offerId)
      check(
        orders.asks.some((a) => a.id === body.offerId && a.price === price && a.remaining >= quantity),
        '호가가 변경됐습니다.',
        409,
      );
    const lowest = Math.min(
      orders.asks[0]?.price ?? Infinity,
      page.issued + pending < m.cap ? 100 : Infinity,
    );
    if (!ask && price > lowest)
      check(
        body.acknowledgedPrice === lowest,
        '더 낮은 가격의 물량이 있습니다. 현재 최저가 ' + lowest + ' PO를 확인하고 다시 주문하세요.',
        409,
      );
    const entry = await Entry.create(
      { key, pageId, userId, quantity, price, kind: ask ? 'offer' : 'bid' },
      opt,
    );
    let row;
    if (ask) {
      const pos = await Position.findOne({ where: { pageId, userId }, ...opt });
      check(pos && pos.shares - pos.reserved >= quantity, '판매 가능한 수량이 부족해요.');
      row = await Offer.create({ pageId, sellerId: userId, price, quantity, remaining: quantity }, opt);
      await pos.increment('reserved', { by: quantity, ...opt });
    } else {
      await changeBalance(userId, -price * quantity, opt.transaction, {
        relatedId: entry.id,
        description: page.name + ' 매수 예약',
      });
      row = await Bid.create({ pageId, userId, price, remaining: quantity, primarySale }, opt);
    }
    await entry.update({ offerId: row.id }, opt);
    if (ex.phase(page, m) === 'live') await ex.match(page, m, opt, false, row.id);
    else if (!m.nextAt) await m.update({ nextAt: m.opensAt || ex.nextBatch() }, opt);
    await row.reload(opt);
    return orderReceipt(row, quantity);
  };
}
router.get(
  '/:id/order-result/:key',
  auth,
  route(async ({ params, user }) => {
    const key = requestKey(user, params);
    const entry = await Entry.findOne({
      where: { key, pageId: params.id, userId: user.id, kind: ['bid', 'offer'] },
    });
    check(entry, '아직 접수가 확인되지 않습니다. 내 주문 내역을 확인하세요.', 404);
    const ask = entry.kind === 'offer';
    const row = await (ask ? Offer : Bid).findOne({
      where: { id: entry.offerId, pageId: params.id, [ask ? 'sellerId' : 'userId']: user.id },
    });
    if (!row) return { id: entry.offerId, state: 'unknown', message: '주문 접수 기록이 있어요. 다시 주문하기 전에 내 거래 내역을 확인하세요.' };
    return orderReceipt(row, entry.quantity);
  }),
);
post('/:id/offer', order(true));
const buy = route(order(false), true);
const issueQueues = new Map();
// Only requests already waiting at the instant of the inventory check may
// share its rejection. Every accepted order still runs the settlement path.
router.post('/:id/buy', auth, async (req, res) => {
  const {
    body,
    params: { id },
  } = req;
  if (
    body?.kind !== 'issue' ||
    body.replace ||
    body.offerId ||
    body.price !== 100 ||
    body.quantity !== 1 ||
    typeof body.key !== 'string' ||
    !/^[a-z0-9-]{12,80}$/i.test(body.key) ||
    (economy.enabled() && req.baseUrl !== '/api/virtual/people')
  )
    return buy(req, res);
  const pending = issueQueues.get(id);
  if (pending) {
    pending.push({ req, res });
    return;
  }
  const queue = [{ req, res }];
  issueQueues.set(id, queue);
  try {
    while (queue.length) {
      const current = queue.shift();
      if (current.res.destroyed) continue;
      current.req.rejectSoldOut = (owner) => {
        const waiting = queue.splice(0);
        for (const job of waiting) {
          if (job.res.destroyed) continue;
          if (job.req.user.id === owner)
            job.res.status(400).json({ error: '본인 종목은 매수할 수 없습니다.' });
          else job.res.status(409).json({ error: '최초 판매 잔여 수량이 부족합니다.' });
        }
      };
      await buy(current.req, current.res);
    }
  } finally {
    issueQueues.delete(id);
  }
});
require('./wiki')({ router, optionalAuth, route, post, check, clean, link });
require('./marketBoard')({ router, optionalAuth, route, post, pageFor, check, clean });
require('./personStudio')({ router, auth, optionalAuth, route, post, pageFor, check, clean, link });
require('./studioSandbox').mount({ post, pageFor, check, clean });
module.exports = router;
