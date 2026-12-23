const { Op, fn, col } = require('sequelize');
const {
  Stock,
  PriceHistory,
  User,
  StockOrder,
  Transaction,
  Holding,
  Post,
  MarketMessage: Msg,
  PersonPage,
  PersonMarket,
  PersonEntry,
} = require('../models');
const { activeWhere, getOrderBook } = require('../services/orderBookService');
const ex = require('../services/personExchange');
const { publish, stream } = require('../services/marketStream');
const { tradingDay, isTradable } = require('../services/marketRules');
const uuid = (x) => typeof x === 'string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
const newest = [
  ['createdAt', 'DESC'],
  ['id', 'DESC'],
];
module.exports = ({ router, optionalAuth, route, post, pageFor, check, clean }) => {
  for (const [model, field] of [
    [Stock, 'id'],
    [StockOrder, 'stockId'],
    [Transaction, 'stockId'],
  ]) {
    model.addHook('afterSave', 'marketStream', (row, opt) => {
      const send = () => publish(row[field]);
      if (opt.transaction) opt.transaction.afterCommit(send);
      else send();
    });
  }
  router.get('/ticker/stream/:id', stream);
  const get = (path, fn) =>
    router.get(
      '/ticker/' + path,
      optionalAuth,
      (req, res, next) => {
        res.set('Cache-Control', 'private, no-store');
        next();
      },
      route(fn),
    );
  get('list', async ({ query }) => {
    const q = String(query.q || '')
      .trim()
      .slice(0, 80);
    const like = { [Op.like]: '%' + q + '%' };
    const limit = 60,
      offset = Math.min(60000, Math.max(0, parseInt(query.offset, 10) || 0));
    const watch = typeof query.watch === 'string' ? query.watch.split(',').filter(uuid).slice(0, 100) : null;
    const wanted = watch ? { id: watch } : {};
    const [stocks, pages] = await Promise.all([
      Stock.findAll({
        where: { status: 'active', ...wanted },
        attributes: [
          'id',
          'sharePrice',
          'previousClose',
          'status',
          'circuitBreakerTriggered',
          'circuitBreakerEndTime',
          'category',
          'dayVolume',
        ],
        include: [
          {
            model: User,
            as: 'issuer',
            attributes: ['username', 'displayName'],
            required: true,
            ...(q ? { where: { [Op.or]: [{ username: like }, { displayName: like }] } } : {}),
          },
        ],
        order: [
          ['dayVolume', 'DESC'],
          ['id', 'ASC'],
        ],
        limit: limit + 1,
        offset,
      }),
      PersonPage.findAll({
        where: { state: 'active', ...wanted, ...(q ? { name: like } : {}) },
        order: [
          ['updatedAt', 'DESC'],
          ['id', 'ASC'],
        ],
        limit: limit + 1,
        offset,
      }),
    ]);
    // Fetch the last daily close for each visible listing in two bounded queries.
    const closes = await PriceHistory.findAll({
      where: { stockId: stocks.map((s) => s.id), timeframe: '1d', timestamp: { [Op.lt]: tradingDay() } },
      attributes: ['stockId', [fn('MAX', col('timestamp')), 'last']],
      group: ['stock_id'],
      raw: true,
    });
    const previous = closes.length
      ? await PriceHistory.findAll({
          where: {
            timeframe: '1d',
            [Op.or]: closes.map((c) => ({ stockId: c.stockId, timestamp: new Date(c.last) })),
          },
          attributes: ['stockId', 'close'],
        })
      : [];
    function change(s) {
      const ref = Number(previous.find((p) => p.stockId === s.id)?.close || s.previousClose || s.sharePrice);
      return ref ? (100 * (s.sharePrice - ref)) / ref : 0;
    }
    const markets = await PersonMarket.findAll({ where: { pageId: pages.map((p) => p.id) } });
    return {
      more: stocks.length > limit || pages.length > limit,
      items: [
        ...pages.slice(0, limit).map((p) => ({
          id: p.id,
          type: 'person',
          name: p.name,
          job: p.info.job,
          phase: ex.phase(
            p,
            markets.find((m) => m.pageId === p.id),
          ),
          price: ex.authorized(p) ? p.price : null,
        })),
        ...stocks.slice(0, limit).map((s) => ({
          id: s.id,
          type: 'stock',
          name: s.issuer.displayName || s.issuer.username,
          username: s.issuer.username,
          job: s.category,
          phase: isTradable(s) ? 'live' : 'halt',
          price: s.sharePrice,
          change: change(s),
          volume: s.dayVolume,
        })),
      ],
    };
  });
  async function target({ type, id }, opt = {}) {
    check(uuid(id) && ['stock', 'person'].includes(type), '종목을 확인하세요.', 404);
    if (type === 'person') return pageFor(id, opt);
    const stock = await Stock.findOne({ where: { id, status: 'active' }, ...opt });
    check(stock, '거래 중인 종목이 없습니다.', 404);
    return stock;
  }
  get(':type/:id/candles', async ({ params, query }) => {
    await target(params);
    return require('../services/candles').candles(params.type, params.id, query, check);
  });
  get('stock/:id', async ({ params, user }) => {
    const s = await target({ ...params, type: 'stock' }),
      stockId = s.id;
    const [issuer, book, rows, holders, mine, feed] = await Promise.all([
      User.findByPk(s.userId, { attributes: ['username', 'displayName', 'bio'] }),
      getOrderBook(stockId),
      Transaction.findAll({
        where: { stockId },
        attributes: ['pricePerShare', 'shares', 'createdAt'],
        order: newest,
        limit: 2000,
      }),
      Holding.count({ where: { stockId, shares: { [Op.gt]: 0 } } }),
      user
        ? StockOrder.findAll({
            where: { userId: user.id, stockId, ...activeWhere() },
            attributes: ['id', 'orderType', 'quantity', 'filledQuantity', 'limitPrice', 'orderMode'],
            order: newest,
            limit: 100,
          })
        : [],
      Post.findAll({
        where: { userId: s.userId, isPremium: false, visibilityType: 'PUBLIC', minimumShares: 0 },
        attributes: ['content', 'createdAt', 'likesCount', 'commentsCount'],
        order: newest,
        limit: 30,
      }),
    ]);
    check(issuer, '발행인 정보를 찾을 수 없습니다.', 404);
    return {
      ...book,
      phase: book.tradable ? 'live' : 'halt',
      holders,
      mine,
      feed,
      page: {
        id: stockId,
        name: issuer.displayName || issuer.username,
        job: issuer.username,
        bio: issuer.bio,
        price: s.sharePrice,
      },
      chart: rows
        .reverse()
        .map((t) => ({ createdAt: t.createdAt, quantity: t.shares, price: t.pricePerShare })),
      volume: s.dayVolume,
    };
  });
  get('person/:id/reference', async ({ params }) => {
    const page = await pageFor(params.id, {});
    ex.requireAccess(page);
    const prior = await PersonEntry.findOne({
      where: { pageId: page.id, kind: 'buy', createdAt: { [Op.lt]: tradingDay() } },
      attributes: ['price'],
      order: newest,
    });
    return { referencePrice: prior?.price || 100 };
  });
  get(':type/:id/talk', async ({ params, user, query }) => {
    const item = await target(params),
      symbol = params.type + ':' + item.id,
      admin = user?.role === 'admin';
    const offset = Math.min(60000, Math.max(0, parseInt(query.offset, 10) || 0));
    const roots = await Msg.findAll({ where: { symbol, kind: 'post' }, limit: 21, offset, order: newest });
    const posts = roots.slice(0, 20),
      parent = posts.map((p) => p.id);
    const replies = await Msg.findAll({
      where: { symbol, kind: 'reply', parent },
      order: [['createdAt', 'ASC']],
    });
    const all = posts.concat(replies),
      ids = all.map((p) => p.id);
    const [authors, likes, flags] = await Promise.all([
      User.findAll({ where: { id: [...new Set(all.map((p) => p.userId))] }, attributes: ['id', 'username'] }),
      Msg.findAll({ where: { symbol, kind: 'like', parent: ids }, attributes: ['parent', 'userId'] }),
      admin ? Msg.findAll({ where: { symbol, kind: 'flag', parent: ids }, attributes: ['parent'] }) : [],
    ]);
    function format(m) {
      return {
        id: m.id,
        text: m.body,
        author: authors.find((a) => a.id === m.userId)?.username || '탈퇴 회원',
        date: m.createdAt,
        official: m.userId === (params.type === 'person' ? item.ownerId : item.userId),
        canDelete: admin || m.userId === user?.id,
        likes: likes.filter((l) => l.parent === m.id).length,
        liked: likes.some((l) => l.parent === m.id && l.userId === user?.id),
        reports: flags.filter((f) => f.parent === m.id).length,
      };
    }
    return {
      more: roots.length > 20,
      posts: posts.map((m) => ({
        ...format(m),
        replies: replies.filter((r) => r.parent === m.id).map(format),
      })),
    };
  });
  post('/ticker/:type/:id/talk', async ({ params, user, body }, opt) => {
    const item = await target(params, opt),
      symbol = params.type + ':' + item.id,
      userId = user.id;
    const { kind, parent } = body;
    check(['post', 'reply', 'like', 'flag', 'delete'].includes(kind), '지원하지 않는 요청입니다.');
    if (kind !== 'post') {
      check(uuid(parent), '글을 선택해 주세요.');
      const row = await Msg.findOne({ where: { symbol, id: parent, kind: ['post', 'reply'] }, ...opt });
      check(row, '이미 삭제된 글입니다.', 404);
      if (kind === 'reply') check(row.kind === 'post', '원글에 답글을 남겨주세요.');
      if (kind === 'delete') {
        check(row.userId === userId || user.role === 'admin', '삭제 권한이 없어요.', 403);
        const children = await Msg.findAll({
          where: { symbol, parent, kind: 'reply' },
          attributes: ['id'],
          ...opt,
        });
        await Msg.destroy({
          where: { symbol, [Op.or]: [{ id: parent }, { parent: [parent, ...children.map((c) => c.id)] }] },
          ...opt,
        });
        return { message: '삭제했어요.' };
      }
      if (['like', 'flag'].includes(kind)) {
        const uniqueKey = [kind, parent, userId].join(':');
        const old = await Msg.findOne({ where: { uniqueKey }, ...opt });
        if (old && kind === 'like') await old.destroy(opt);
        if (!old) await Msg.create({ symbol, userId, kind, parent, uniqueKey }, opt);
        return {
          message: kind === 'flag' ? '신고를 접수했어요.' : old ? '공감을 취소했어요.' : '공감했어요.',
        };
      }
    }
    const text = clean(body.text, kind === 'post' ? 1200 : 500);
    const recent = await Msg.count({
      where: { userId, kind: ['post', 'reply'], createdAt: { [Op.gt]: new Date(Date.now() - 60000) } },
      ...opt,
    });
    check(recent < 10, '잠시 후 다시 작성해 주세요.', 429);
    check(uuid(body.key), '작성 번호를 확인해 주세요.');
    await Msg.create(
      {
        symbol,
        userId,
        kind,
        body: text,
        parent: kind === 'post' ? null : parent,
        uniqueKey: userId + ':' + body.key,
      },
      opt,
    );
    return { message: '등록했어요.' };
  });
};
