// Batch fan events into short commits. Each request gets its own validation result.
// SQLite must share the writer with settlement, never its transaction.
const { batch } = require('./requestBatch');
const { PersonPage: Page, PersonAction: Action, MarketMessage: Msg, FanEvent: E } = require('../models');
const { Op } = require('sequelize');
const policy = require('./studioPolicy'),
  daily = require('./fanDaily'),
  games = require('./fanGames');
const tx = require('./tradingTransaction'),
  ex = require('./personExchange');
const error = (status, message) => Object.assign(Error(message), { status });
function commit(fn) {
  return batch(async (jobs) => {
    const transaction = await tx();
    try {
      const results = await fn(jobs, { transaction });
      await transaction.commit();
      for (const id of new Set(jobs.map((j) => j.pageId).filter(Boolean))) ex.notify(id);
      return results;
    } catch (e) {
      if (!transaction.finished) await transaction.rollback();
      throw e;
    }
  }, 300);
}
const checks = commit(async (jobs, opt) => {
  const day = games.today();
  const keys = jobs.map((j) => j.kind + ':' + j.userId + ':' + day);
  const seen = new Set(
    (await E.findAll({ where: { key: keys }, attributes: ['key'], raw: true, ...opt })).map((e) => e.key),
  );
  const items = [];
  const result = jobs.map(({ kind, userId }, i) => {
    const key = keys[i],
      created = !seen.has(key);
    if (created) {
      items.push({ kind, userId, key, day });
      seen.add(key);
    }
    return kind === 'check' ? { created } : { ok: true };
  });
  if (items.length) await E.bulkCreate(items, opt);
  return result;
});
const votes = commit(async (jobs, opt) => {
  const now = Date.now(),
    n = games.today(now);
  const pages = await Page.findAll({ where: { id: jobs.map((j) => j.pageId), state: 'active' }, ...opt });
  const lookup = new Map(pages.map((p) => [p.id, p]));
  const keys = jobs.map((j) => ['daily', n, j.pageId, j.userId].join(':'));
  const seen = new Set(
    (await Action.findAll({ where: { uniqueKey: keys }, attributes: ['uniqueKey'], raw: true, ...opt })).map(
      (a) => a.uniqueKey,
    ),
  );
  const items = [];
  const result = jobs.map(({ userId, pageId, body }, i) => {
    const page = lookup.get(pageId);
    if (!page) return error(404, '공개 중인 인물 페이지가 없습니다.');
    if (!policy.read(page).daily) return error(403, '팬 투표 운영이 중단됐어요.');
    const round = daily.roundFor(pageId, n),
      uniqueKey = keys[i];
    if (body.date !== round.date) return error(409, '새 질문이 열렸어요. 새로고침해 주세요.');
    if (!Number.isInteger(body.choice) || !round.options[body.choice])
      return error(400, '선택지를 확인하세요.');
    if (seen.has(uniqueKey)) return error(409, '오늘은 이미 참여했어요.');
    seen.add(uniqueKey);
    items.push({ userId, pageId, kind: round.kind, text: String(body.choice), uniqueKey });
    return page;
  });
  if (items.length) await Action.bulkCreate(items, opt);
  // Take one snapshot per page, not a full recount per vote.
  for (const p of pages) {
    const rounds = Array.from({ length: 7 }, (_, i) => daily.roundFor(p.id, n - i));
    const rows = await Action.findAll({
      where: { pageId: p.id, kind: rounds.map((r) => r.kind) },
      attributes: ['userId', 'kind', 'text'],
      raw: true,
      ...opt,
    });
    const byUser = new Map(),
      scores = new Map();
    for (const r of rows) {
      if (!byUser.has(r.userId)) byUser.set(r.userId, []);
      byUser.get(r.userId).push(r);
      const key = r.kind + ':' + r.text;
      scores.set(key, (scores.get(key) || 0) + 1);
    }
    for (let i = 0; i < jobs.length; i++)
      if (result[i] === p) {
        const mine = byUser.get(jobs[i].userId) || [];
        const summary = ({ kind, ...r }) => ({
          ...r,
          counts: r.options.map((_, i) => scores.get(kind + ':' + i) || 0),
          choice: mine.find((x) => x.kind === kind)?.text ?? null,
        });
        result[i] = {
          today: summary(rounds[0]),
          yesterday: summary(rounds[1]),
          participated: mine.length,
          week: [...rounds]
            .reverse()
            .map((r) => ({ date: r.date, done: mine.some((x) => x.kind === r.kind) })),
        };
      }
  }
  return result;
});
const chat = commit(async (jobs, opt) => {
  const pages = await Page.findAll({ where: { id: jobs.map((j) => j.pageId), state: 'active' }, ...opt });
  const lookup = new Map(pages.map((p) => [p.id, p]));
  const now = Date.now();
  const recent = await Msg.findAll({
    where: {
      userId: jobs.map((j) => j.userId),
      kind: ['chat', 'guest', 'flag-chat', 'flag-guest'],
      createdAt: { [Op.gt]: new Date(now - 60000) },
    },
    attributes: ['symbol', 'kind', 'userId', 'createdAt'],
    ...opt,
  });
  const keys = jobs.map((j) => j.uniqueKey).filter(Boolean);
  const prior = new Map(
    keys.length
      ? (await Msg.findAll({ where: { uniqueKey: keys }, attributes: ['uniqueKey', 'body'], ...opt })).map(
          (r) => [r.uniqueKey, r.body],
        )
      : [],
  );
  const items = [],
    result = [];
  for (const { pageId, userId, text, viewer, uniqueKey } of jobs) {
    const page = lookup.get(pageId);
    if (!page) {
      result.push(error(404, '공개 중인 인물 페이지가 없습니다.'));
      continue;
    }
    const gate = policy.gate(policy.read(page), { kind: 'chat' }, ex.authorized(page));
    if (
      !gate.active ||
      ((gate.minimum || gate.followers || gate.days || gate.entrance) &&
        !policy.allowed(gate, await viewer(page, userId, opt)))
    ) {
      result.push(error(403, '채팅 공개 조건을 확인하세요.'));
      continue;
    }
    if (uniqueKey && prior.has(uniqueKey)) {
      result.push(
        prior.get(uniqueKey) === text
          ? { message: '이미 접수한 메시지입니다.' }
          : error(409, '다른 메시지에 사용한 요청 번호입니다.'),
      );
      continue;
    }
    const symbol = 'club:' + pageId;
    const mine = recent.filter((r) => r.userId === userId);
    if (
      mine.length >= 20 ||
      mine.some((r) => r.symbol === symbol && r.kind === 'chat' && now - r.createdAt < 2000)
    ) {
      result.push(error(429, '잠시 후 다시 작성해 주세요.'));
      continue;
    }
    const item = { symbol, userId, uniqueKey, kind: 'chat', body: text, createdAt: new Date(now) };
    if (uniqueKey) prior.set(uniqueKey, text);
    items.push(item);
    recent.push(item);
    result.push({ message: '등록했어요.' });
  }
  if (items.length) await Msg.bulkCreate(items, opt);
  return result;
});
module.exports = { checks, votes, chat };
