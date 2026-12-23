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
const { changeBalance, account } = require('../services/poAccountService');
const economy = require('../services/economyMode');
const router = express.Router();
router.use((req, res, next) => {
  res.set('Cache-Control', 'private, no-store');
  next();
});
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
function summary(p, m) {
  return {
    id: p.id,
    ...p.info,
    handle: p.handle,
    version: p.version,
    verified: !!p.ownerId,
    marketAccess: ex.authorized(p),
    price: p.price,
    remaining: (m?.cap ?? limit) - p.issued,
    escrow: p.escrow,
    paid: p.paid,
    state: p.state,
  };
}
router.get(
  '/',
  optionalAuth,
  route(async (req) => {
    const q = String(req.query.q || '').slice(0, 80);
    const where = { state: 'active' };
    if (q) where.name = { [Op.like]: '%' + q + '%' };
    const pages = await Page.findAll({ where, order: [['updatedAt', 'DESC']], limit: 100 });
    const mine = req.user
      ? await Review.findAll({ where: { authorId: req.user.id }, order: [['updatedAt', 'DESC']], limit: 20 })
      : [];
    const queued = new Map();
    const pending = await Bid.findAll({
      where: { pageId: pages.map((p) => p.id), state: 'open', primarySale: true },
      attributes: ['pageId', 'remaining'],
    });
    for (const b of pending) queued.set(b.pageId, (queued.get(b.pageId) || 0) + b.remaining);
    const markets = await Market.findAll({ where: { pageId: pages.map((p) => p.id) } });
    return {
      pages: pages.map((p) => {
        const m = markets.find((v) => v.pageId === p.id);
        const info = summary(p, m);
        return { ...info, remaining: info.remaining - (queued.get(p.id) || 0), phase: ex.phase(p, m) };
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
  route(async () => {
    const pending = await Review.findAll({
      where: { state: 'pending' },
      order: [['createdAt', 'ASC']],
      limit: 100,
    });
    const paused = await Page.findAll({ where: { state: 'paused' } });
    const pages = await Page.findAll({ where: { id: [...new Set(pending.map((r) => r.pageId))] } });
    const byId = new Map(pages.map((p) => [p.id, p]));
    return {
      paused: paused.map(summary),
      pending: pending.map((r) => ({
        ...r.toJSON(),
        data:
          r.kind === 'claim'
            ? {}
            : r.kind === 'license'
              ? { acceptedAt: r.data.acceptedAt, terms: r.data.terms }
              : r.data,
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
    const entries = await Entry.findAll({
      where: {
        kind: ['issue', 'buy', 'claim', 'reward', 'contribution'],
        [Op.or]: [{ userId }, { sellerId: userId }],
      },
      order: [['createdAt', 'DESC']],
      limit: 50,
    });
    return {
      offers,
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
  route(async ({ user, query }) => discovery.hub(user?.id, query.author)),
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
router.get(
  '/:id',
  optionalAuth,
  route(async (req) => {
    const page = await pageFor(req.params.id, {}, false);
    const snapshot = Date.now();
    check(
      page.state === 'active' || (req.user?.role === 'admin' && page.state === 'paused'),
      '공개 중인 페이지가 없습니다.',
      404,
    );
    const pageId = page.id,
      userId = req.user?.id;
    const [offers, history, trades, position, wallet, holders] = await Promise.all([
      Offer.findAll({
        where: { pageId, state: 'open' },
        order: [
          ['price', 'ASC'],
          ['createdAt', 'ASC'],
        ],
      }),
      Review.findAll({
        where: { pageId, state: 'approved', kind: ['new', 'edit'] },
        attributes: ['data', 'updatedAt', 'version'],
        order: [['version', 'DESC']],
      }),
      Entry.findAll({
        where: { pageId, kind: ['buy', 'issue'] },
        attributes: ['price', 'quantity', 'createdAt', 'kind'],
        limit: 20,
        order: [['createdAt', 'DESC']],
      }),
      userId && Position.findOne({ where: { pageId, userId } }),
      userId && account(userId),
      Position.count({ where: { pageId, shares: { [Op.gt]: 0 } } }),
    ]);
    const m = await Market.findByPk(pageId);
    const { bids, issues } = await ex.book(pageId);
    const phase = ex.phase(page, m),
      queued = issues.reduce((n, b) => n + b.remaining, 0);
    const tradesForChart = await Entry.findAll({
      where: { pageId, kind: 'buy' },
      attributes: ['price', 'quantity', 'createdAt'],
      order: [['createdAt', 'DESC']],
      limit: 500,
    });
    return {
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
      page: { ...summary(page, m), remaining: (m?.cap ?? limit) - page.issued - queued },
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
  const handle = link(body.handle).split('?')[0].replace(/\/+$/, '');
  check(handle.length <= 255, '공식 주소가 너무 깁니다.');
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
    const holders = await Position.findAll({ where: { pageId, shares: { [Op.gt]: 0 } }, ...opt });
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
      !m.opensAt && !m.nextAt && typeof body.live === 'boolean',
      '일괄 체결이 완료된 뒤 변경하세요.',
      409,
    );
    const trades = await Entry.findAll({
      where: { pageId, kind: 'buy', createdAt: { [Op.gte]: new Date(Date.now() - 7 * ex.day) } },
      attributes: ['userId', 'sellerId'],
      ...opt,
    });
    const participants = new Set(trades.flatMap((t) => [t.userId, t.sellerId]).filter(Boolean)).size;
    check(
      !body.live || (participants >= 30 && trades.length >= 100),
      '최근 7일 30명 이상, 100건 이상의 재거래가 필요합니다.',
      409,
    );
    await Review.create(
      {
        pageId,
        kind: 'liquidity',
        authorId: user.id,
        state: 'approved',
        note: clean(body.note, 250),
        data: { participants, trades: trades.length, live: body.live },
      },
      opt,
    );
    await page.update({ info: { ...page.info, batch: !body.live } }, opt);
    return { participants, live: body.live };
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
        !(await require('../models').WikiEntry.count({ where: { uniqueKey: 'page:' + source.id }, ...opt })),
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
  const where = { pageId: page.id, kind: 'license', state: ['pending', 'approved'] };
  const [count] = await Review.update({ state: 'withdrawn', note: '마켓 이용 철회' }, { where, ...opt });
  check(count, '철회할 계약이나 신청이 없어요.', 409);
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
      !page.info.finalized && page.ownerId === user.id && !ex.authorized(page),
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
  } else if (kind === 'event') {
    data = discovery.eventData(body, { link, clean, check });
  } else if (kind === 'edit') {
    check(body.version === page.version, '문서가 변경됐습니다. 다시 확인하세요.', 409);
    data = {
      ...profile(body),
      holder: !!(await Position.count({
        where: { pageId: page.id, userId: user.id, shares: { [Op.gt]: 0 } },
        ...opt,
      })),
    };
    check(
      Object.keys(data).some((k) => k !== 'holder' && (page.info[k] || '').trim() !== data[k]),
      '기존 문서와 달라진 항목이 없어요.',
      409,
    );
    check(
      data.name === page.name,
      '인물 변경을 막기 위해 등록 후 이름은 바꿀 수 없어요. 정정은 신고로 요청하세요.',
    );
  } else data = { reason: clean(body.reason, 250) };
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
      } else if (r.kind === 'report') {
        await page.update({ state: 'paused' }, opt);
        await ex.clear(page, opt);
      } else if (r.kind === 'claim') {
        check(
          !page.ownerId && body.challenge === r.data.challenge && page.version === r.version,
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
        await Review.update(
          { state: 'rejected', reviewerId: user.id, note: '다른 계정 인증 완료' },
          { where: { pageId: page.id, kind: 'claim', state: 'pending', id: { [Op.ne]: r.id } }, ...opt },
        );
      } else if (r.kind === 'license') {
        check(
          page.ownerId === r.authorId && !ex.authorized(page) && page.version === r.version,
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
        const demand = await fans.qualifiedDemand(page, opt);
        const minimum = Number(process.env.HIPO_LISTING_MIN || 300);
        check(
          Number.isSafeInteger(minimum) && minimum > 0 && demand >= minimum,
          '본인 제외 관심 등록 ' + minimum + '명이 필요합니다.',
          409,
        );
        review.data = { ...r.data, expiresAt: new Date(expiresAt).toISOString(), demand };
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
      const grant = await discovery.moderate(page, r, body.reward === true, opt, check);
      if (grant) review.data = { ...r.data, grant };
    }
    await r.update(review, opt);
    if (approve) await discovery.notify(page, r, review.data?.grant, opt);
    opt.transaction.afterCommit(() => ex.notify(page.id));
    return { message: approve ? '승인했어요.' : '반려했어요.' };
  },
  true,
);
post(
  '/:id/state',
  async ({ params, body }, opt) => {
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
    await page.update({ state: body.state }, opt);
    if (body.state === 'active' && ex.authorized(page)) {
      const m = await ex.market(page, opt);
      if (!m.due && m.cycle !== 'manual') await m.update({ due: ex.periodEnd(m.cycle) }, opt);
    }
    if (body.state === 'paused') await ex.clear(page, opt);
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
  await remove(user, page.id, body, opt);
  return { message: '미체결 잔량을 취소했어요.' };
});
function order(ask) {
  return async ({ user, body, params }, opt) => {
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
      ? orders.bids.some((r) => r.userId === userId)
      : orders.asks.some((r) => r.sellerId === userId);
    check(!own, '반대 주문을 먼저 취소하세요.', 409);
    const pending = orders.issues.reduce((sum, r) => sum + r.remaining, 0);
    if (primarySale)
      check(page.issued + pending + quantity <= m.cap, '최초 판매 잔여 수량이 부족합니다.', 409);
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
    return {
      message: row.remaining ? '주문 접수 · 미체결 ' + row.remaining + '주' : '전량 체결됐어요.',
      id: row.id,
      remaining: row.remaining,
    };
  };
}
post('/:id/offer', order(true));
post('/:id/buy', order(false));
require('./wiki')({ router, optionalAuth, route, post, check, clean, link });
require('./marketBoard')({ router, optionalAuth, route, post, pageFor, check, clean });
require('./personStudio')({ router, auth, optionalAuth, route, post, pageFor, check, clean, link });
require('./studioSandbox').mount({ post, pageFor, check, clean });
module.exports = router;
