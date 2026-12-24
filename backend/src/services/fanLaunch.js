const { Op } = require('sequelize');
const {
  PersonPage: Page,
  PersonActivity: Activity,
  PersonStory: Story,
  PersonReview: Review,
  WikiEntry: Wiki,
  PersonAction: Action,
  PersonEntry: Entry,
  PersonOffer: Offer,
} = require('../models');
const seeds = require('../data/wiki.json');
const fans = require('./personFans');
const ex = require('./personExchange');
const day = 86400000;
const since = (n) => ({ [Op.gte]: new Date(Date.now() - day * n) });
const uid = (s) => typeof s === 'string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(s);
const normalize = (s) => s.normalize('NFKC').replace(/\s/g, '').toLowerCase();
const candidate = (name) =>
  Object.keys(seeds).find((k) =>
    [seeds[k].name, seeds[k].alias].some((n) => n && normalize(n) === normalize(name)),
  );
async function link(page, slug, user, opt, check) {
  check(slug === candidate(page.name) && !!slug, '위키와 인물 이름을 확인하세요.', 409);
  const row = await Wiki.findOne({ where: { slug, kind: 'policy' }, ...opt });
  check(!row?.data?.hidden && !row?.data?.pageId, '이미 연결됐거나 중단된 위키입니다.', 409);
  const data = { ...row?.data, pageId: page.id, linkedBy: user.id };
  const fields = { uniqueKey: 'page:' + page.id, authorId: user.id, data };
  if (row) await row.update(fields, opt);
  else await Wiki.create({ ...fields, slug, kind: 'policy', state: 'private' }, opt);
}
async function metric(userId, pageId, kind, opt = {}, value = 1, fixed = false) {
  const stamp = fixed ? 'current' : Math.floor((Date.now() + 32400000) / day);
  const key = [userId, pageId, kind, stamp].join(':');
  await Activity.upsert({ userId, pageId, kind, key, value }, opt);
}
const { rows, grouped } = require('./requestBatch');
const policiesNow = grouped(() => Wiki.findAll({ where: { kind: 'policy' } }));
const interests = rows(Wiki, 'authorId', {
  where: { kind: 'interest', state: 'active' },
  attributes: ['slug', 'authorId'],
  raw: true,
});
const follows = rows(Action, 'userId', {
  where: { kind: 'follow' },
  attributes: ['pageId', 'userId'],
  raw: true,
});
async function feed(user, onlyMine = false) {
  const [mine, existing] = user ? await Promise.all([interests(user.id), follows(user.id)]) : [[], []];
  if (onlyMine && !mine.length && !existing.length) return { pages: [], records: [] };
  const bySlug = new Map((await policiesNow('policy')).map((p) => [p.slug, p.data]));
  const records = onlyMine
    ? []
    : Object.entries(seeds)
        .filter(([slug]) => !bySlug.get(slug)?.hidden && !bySlug.get(slug)?.pageId)
        .map(([slug, r]) => ({ slug, name: r.name }));
  const followed = new Set(mine.map((r) => r.slug));
  for (const slug of mine.map((r) => r.slug)) {
    const id = bySlug.get(slug)?.pageId;
    if (id) followed.add(id);
  }
  for (const a of existing) followed.add(a.pageId);
  const ids = [...followed].filter(uid);
  const order = [
    ['updatedAt', 'DESC'],
    ['id', 'ASC'],
  ];
  const recent = onlyMine ? [] : await Page.findAll({ where: { state: 'active' }, order, limit: 20 });
  const subscriptions = ids.length ? await Page.findAll({ where: { state: 'active', id: ids }, order }) : [];
  const pages = [...new Map([...subscriptions, ...recent].map((p) => [p.id, p])).values()];
  const authorized = pages.filter((p) => p.ownerId && (p.info.contentConsent || ex.authorized(p)));
  const rules = require('./studioPolicy');
  const publicStory = (s) =>
    rules.read(authorized.find((p) => p.id === s.pageId)).features[s.kind] === 'public';
  const stories = await Story.findAll({
    where: {
      ...(onlyMine ? { createdAt: since(7) } : {}),
      pageId: authorized.map((p) => p.id),
      hidden: false,
      minimum: 0,
      followers: false,
      kind: ['post', 'event', 'qa', 'poll'],
    },
    attributes: ['title', 'pageId', 'createdAt', 'kind'],
    order: [['createdAt', 'DESC']],
    ...(onlyMine ? {} : { limit: 25 }),
  });
  const events = await Review.findAll({
    where: {
      pageId: pages.map((p) => p.id),
      state: 'approved',
      kind: 'event',
      ...(onlyMine ? { updatedAt: since(7) } : {}),
    },
    order,
    ...(onlyMine ? {} : { limit: 25 }),
  });
  const week = await Story.findAll({
    where: {
      pageId: authorized.map((p) => p.id),
      createdAt: since(7),
      hidden: false,
      followers: false,
      minimum: 0,
      kind: ['post', 'poll', 'event', 'qa'],
    },
    attributes: [
      'pageId',
      'kind',
      [require('sequelize').fn('COUNT', require('sequelize').col('id')), 'total'],
    ],
    group: ['pageId', 'kind'],
    raw: true,
  });
  const news = [
    ...stories.filter(publicStory).map((s) => s.toJSON()),
    ...events.map((r) => ({ pageId: r.pageId, title: r.data.title, createdAt: r.updatedAt, kind: 'record' })),
  ].sort((a, b) => b.createdAt - a.createdAt);
  return {
    records: records.map((r) => ({ ...r, following: followed.has(r.slug) })),
    pages: pages.map((p) => ({
      id: p.id,
      name: p.name,
      job: p.info.job,
      schedule: p.info.schedule,
      week: week.filter((w) => w.pageId === p.id && publicStory(w)).reduce((n, w) => n + Number(w.total), 0),
      verified: !!p.ownerId,
      following: ids.includes(p.id),
      trading: ex.authorized(p),
      news: news.filter((n) => n.pageId === p.id).slice(0, onlyMine ? undefined : 3),
      missions: {
        daily: rules.read(p).daily,
        quiz: rules.gate(rules.read(p), { kind: 'quiz' }, ex.authorized(p)).active,
        predict: rules.gate(rules.read(p), { kind: 'predict' }, ex.authorized(p)).active,
      },
    })),
  };
}
async function survey(page, user) {
  const rows = await Activity.findAll({
    where: { pageId: page.id, kind: 'demand', updatedAt: since(30), value: { [Op.gt]: 0 } },
    attributes: ['userId', 'value'],
  });
  return {
    count: rows.length,
    quantity: rows.reduce((n, r) => n + r.value, 0),
    mine: rows.find((r) => r.userId === user?.id)?.value || 0,
    minimum: Number(process.env.HIPO_LISTING_MIN || 300),
  };
}
async function report() {
  const events = await Activity.findAll({
    where: { updatedAt: since(28) },
    attributes: ['userId', 'pageId', 'kind', 'value', 'updatedAt'],
    order: [['updatedAt', 'ASC']],
    limit: 20001,
  });
  const sample = events.slice(0, 20000);
  const count = (kind) => new Set(sample.filter((e) => e.kind === kind && e.value).map((e) => e.userId)).size;
  const dates = new Map();
  for (const e of sample.filter((e) => e.kind === 'visit')) {
    const k = e.userId + e.pageId;
    const list = dates.get(k) || [];
    list.push(+e.updatedAt);
    dates.set(k, list);
  }
  const cohort = [...dates.values()].filter((t) => Date.now() - t[0] >= 7 * day);
  const pending = await Review.findAll({
    where: { state: 'pending' },
    order: [['createdAt', 'ASC']],
    attributes: ['kind', 'createdAt'],
    limit: 1000,
  });
  const outreach = await Wiki.findAll({ where: { kind: 'invite', state: 'active' }, attributes: ['slug'] });
  const tally = new Map();
  for (const r of outreach) tally.set(r.slug, (tally.get(r.slug) || 0) + 1);
  const candidates = await Page.findAll({
    where: { id: [...tally.keys()].filter(uid), state: 'active', ownerId: null },
  });
  const policies = await Wiki.findAll({ where: { kind: 'policy' } });
  for (const row of policies)
    if (row.data.pageId && tally.has(row.slug) && !tally.has(row.data.pageId)) {
      const page = await Page.findOne({ where: { id: row.data.pageId, state: 'active', ownerId: null } });
      if (page) candidates.push(page);
    }
  const waitingWiki = Object.keys(seeds)
    .filter(
      (slug) => tally.has(slug) && !policies.some((p) => p.slug === slug && (p.data.hidden || p.data.pageId)),
    )
    .map((slug) => ({ slug, name: seeds[slug].name, count: tally.get(slug) }));
  const list = [];
  for (const p of candidates.slice(0, 50)) {
    const latest = await Review.findOne({
      where: { pageId: p.id, kind: 'outreach' },
      order: [['createdAt', 'DESC']],
    });
    list.push({
      id: p.id,
      name: p.name,
      handle: p.handle,
      count: (await fans.stats(p)).requests,
      status: latest?.data.status || 'waiting',
    });
  }
  return {
    waitingWiki,
    truncated: events.length > 20000,
    visitors: count('visit'),
    interest: count('interest'),
    demand: count('demand'),
    contributed: count('contribute'),
    search: count('search'),
    empty: count('empty'),
    eligible: cohort.length,
    returned: cohort.filter((t) => t.some((v) => v - t[0] >= day && v - t[0] <= 7 * day)).length,
    oldest: pending[0]?.createdAt,
    outreach: list,
  };
}
function mount({ router, route, optionalAuth, post, pageFor, check }) {
  router.get(
    '/pulse',
    optionalAuth,
    route(async ({ user }) => feed(user)),
  );
  post('/pulse/track', async ({ user, body }, opt) => {
    check(['visit', 'search', 'empty'].includes(body.kind), '유효하지 않은 활동입니다.');
    const id = body.kind === 'visit' ? (await pageFor(body.pageId, opt)).id : null;
    await metric(user.id, id, body.kind, opt);
    return { ok: true };
  });
  post('/:id/demand', async ({ params, user, body }, opt) => {
    const p = await pageFor(params.id, opt);
    check(
      !p.info.marketAccess && !p.info.closure && !p.info.finalized && p.ownerId !== user.id,
      '수요 조사 기간이 아닙니다.',
      409,
    );
    check(
      Number.isInteger(body.quantity) && body.quantity >= 0 && body.quantity <= 10,
      '희망 수량을 확인하세요.',
    );
    await metric(user.id, p.id, 'demand', opt, body.quantity, true);
    return {
      message: body.quantity
        ? '30일간 희망 수량을 반영했어요. PO는 차감되지 않아요.'
        : '참여 의사를 취소했어요.',
    };
  });
  post(
    '/:id/outreach',
    async ({ params, user, body }, opt) => {
      const p = await pageFor(params.id, opt);
      check(
        !p.ownerId && ['reviewing', 'sent', 'declined'].includes(body.status),
        '초대 처리 상태를 확인하세요.',
      );
      await Review.create(
        {
          pageId: p.id,
          authorId: user.id,
          kind: 'outreach',
          state: 'approved',
          data: { status: body.status },
        },
        opt,
      );
      await p.update({ info: { ...p.info, outreach: body.status } }, opt);
      return { message: '초대 처리 상태만 기록했습니다. 외부 메시지는 발송하지 않습니다.' };
    },
    true,
  );
}
module.exports = { candidate, link, metric, feed, survey, report, mount };
