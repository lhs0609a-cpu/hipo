const { FanEvent: E, PersonAction: A, PersonPage: P, User } = require('../models');
const { Op, fn, col } = require('sequelize');
const { today } = require('../services/fanGames');
const fans = require('../services/personFans');
const { feed } = require('../services/fanLaunch');
const dir = require('../services/personDirectory');
const iso = (n) => new Date(n * 86400000).toISOString().slice(0, 10);
const types = ['quiz', 'daily', 'predict'];
const levels = [
  [1, 0, '입문 팬'],
  [5, 100, '새내기 팬'],
  [10, 500, '열성 팬'],
  [20, 2000, '핵심 팬'],
  [30, 5000, '슈퍼 팬'],
  [50, 20000, '레전드 팬'],
  [100, 100000, '명예의 전당'],
];
const gameKinds = (n, len) =>
  Array.from({ length: len }, (_, i) =>
    types.map((t) => t + ':' + (n - i + (t === 'predict' ? 1 : 0))),
  ).flat();
const topics = ['음악', '배우', '스포츠', '크리에이터', '기타'];
const topic = (p) =>
  [
    /가수|뮤직|아이돌|음악|보컬|래퍼|싱어/,
    /배우|연기/,
    /선수|축구|야구|농구|스포츠/,
    /유튜|크리에이터|인터넷|인플루언|스트리머/,
  ].findIndex((r) => r.test(p.job));
const catalog = dir.entries.map((e) => {
  const p = dir.displayProfile(e.id, e.info);
  const match = String(p.debut || '').match(/^(\d{4})[-.](\d\d)[-.](\d\d)(?:$|\s)/);
  return {
    id: e.id,
    topic: topics[topic(p)] || '기타',
    birth: p.birthDate?.slice(5),
    debut: match && match[2] + '-' + match[3],
  };
});
async function picks(n, selected, skip) {
  const md = iso(n).slice(5),
    calendar = catalog.filter((e) => e.birth === md || e.debut === md);
  const pool = catalog.filter((e) => !skip.has(e.id) && (!selected.length || selected.includes(e.topic)));
  const choices = Array.from(
    { length: Math.min(36, pool.length) },
    (_, i) => pool[(n * 13 + i) % pool.length],
  );
  const active = new Map(
    (
      await P.findAll({
        where: { state: 'active', id: [...choices, ...calendar].map((x) => x.id) },
        attributes: ['id', 'name', 'info'],
      })
    ).map((p) => [p.id, p]),
  );
  function list(rows) {
    return rows
      .filter((x) => active.has(x.id))
      .map((x) => {
        const p = active.get(x.id);
        return {
          id: p.id,
          name: p.name,
          job: p.info.job,
          occasion: x.birth === md ? '생일' : x.debut === md ? '데뷔 기념일' : null,
        };
      });
  }
  let suggest = list(choices).slice(0, 9);
  if (!suggest.length && !selected.length) {
    const fallback = await P.findAll({
      where: { state: 'active', id: { [Op.notIn]: [...skip] } },
      order: [['updatedAt', 'DESC']],
      limit: 9,
    });
    suggest = fallback.map((p) => ({ id: p.id, name: p.name, job: p.info.job }));
  }
  return { suggest, calendar: list(calendar) };
}
async function season(n) {
  const start = n - ((n + 3) % 7);
  async function totals(end, length) {
    return A.findAll({
      where: { kind: gameKinds(end, length) },
      attributes: [
        'pageId',
        [fn('COUNT', fn('DISTINCT', col('user_id'))), 'people'],
        [fn('COUNT', col('id')), 'score'],
      ],
      group: ['page_id'],
      raw: true,
    });
  }
  const current = await totals(n, n - start + 1);
  if (!current.length) return [];
  const last = new Map((await totals(start - 1, 7)).map((x) => [x.pageId, Number(x.people)]));
  const names = new Map(
    (
      await P.findAll({
        where: { id: current.map((x) => x.pageId), state: 'active' },
        attributes: ['id', 'name'],
      })
    ).map((p) => [p.id, p.name]),
  );
  return current
    .filter((x) => names.has(x.pageId))
    .map((x) => ({
      id: x.pageId,
      name: names.get(x.pageId),
      score: Number(x.score),
      total: Number(x.people),
      growth: Number(x.people) - (last.get(x.pageId) || 0),
    }))
    .sort((a, b) => b.total - a.total || b.score - a.score || a.id.localeCompare(b.id));
}
async function progress(userId, n) {
  const entries = await A.findAll({
    where: { userId, [Op.or]: types.map((t) => ({ kind: { [Op.like]: t + ':%' } })) },
    attributes: ['pageId', 'kind', 'text', 'id', 'createdAt'],
    raw: true,
  });
  const checks = await E.findAll({
    where: { userId, kind: 'check' },
    attributes: ['day', 'id'],
    order: [['day', 'ASC']],
  });
  const days = new Set(checks.map((x) => x.day));
  let streak = 0,
    best = 0,
    prev = -1;
  for (const d of days) {
    streak = d === prev + 1 ? streak + 1 : 1;
    prev = d;
    best = Math.max(best, streak);
  }
  if (prev < n - 1) streak = 0;
  let xp = days.size * 10,
    week = 0,
    correct = 0;
  const done = new Set(),
    history = new Map();
  for (const r of entries) {
    const [type, num] = r.kind.split(':'),
      d = +num - Number(type === 'predict');
    if (!Number.isInteger(d)) continue;
    let add = 10;
    if (type === 'quiz') {
      const q = JSON.parse(r.text);
      if (q.choice === q.correct) {
        add = 20;
        correct++;
      } else add = 5;
    }
    xp += add;
    if (d >= n - 6 && d <= n) week++;
    if (d === n) done.add(type);
    const item = history.get(r.pageId) || { count: 0, xp: 0, first: d, code: r.id };
    if (d < item.first || (d === item.first && r.id < item.code)) {
      item.first = d;
      item.code = r.id;
    }
    item.count++;
    item.xp += add;
    history.set(r.pageId, item);
  }
  const pages = await P.findAll({
    where: { id: [...history.keys()], state: 'active' },
    attributes: ['id', 'name'],
  });
  const cards = checks
    .filter((c, i) => i === 0 || (i + 1) % 7 === 0)
    .map((c, i) => ({ title: i ? i * 7 + '일 출석' : '첫 발자국', date: iso(c.day), code: c.id }));
  for (const p of pages) {
    const item = history.get(p.id);
    cards.push({ title: p.name + ' 첫 응원', date: iso(item.first), code: item.code });
  }
  cards.sort((a, b) => a.date.localeCompare(b.date));
  const level = levels.filter((l) => xp >= l[1]).pop();
  return {
    xp,
    level,
    next: levels.find((l) => xp < l[1]) || null,
    streak,
    best,
    checked: days.has(n),
    done: [...done],
    correct,
    week,
    cards,
    history: pages.map((p) => ({ id: p.id, name: p.name, ...history.get(p.id) })).sort((a, b) => b.xp - a.xp),
  };
}
const roomFor = (userId, opt = {}) => E.findOne({ where: { key: 'room:' + userId }, ...opt });
const roomView = (r) => ({ code: r.id, theme: r.data.theme, decoration: r.data.decoration });
module.exports = ({ router, route, optionalAuth, post, pageFor, check }) => {
  const get = (url, handler) => router.get('/home/' + url, optionalAuth, route(handler));
  get('feed', async ({ user, query }) => {
    const n = today(),
      userId = user?.id;
    const pages = user ? (await feed(user)).pages.filter((p) => p.following) : [];
    const room = user && (await roomFor(userId));
    const selected = query.topic ? topics.filter((t) => t === query.topic) : room?.data.topics || [];
    const owner = user && (await P.findOne({ where: { ownerId: userId, state: 'active' } }));
    const stats = user ? await progress(userId, n) : null;
    const board = await season(n);
    const friends = user ? await E.findAll({ where: { userId, kind: 'friend' }, limit: 100 }) : [];
    const publicRooms = await E.findAll({ where: { id: friends.map((f) => f.data.code), kind: 'room' } });
    const studio = owner
      ? {
          id: owner.id,
          name: owner.name,
          ...(await fans.stats(owner, null, userId)),
          season: board.find((b) => b.id === owner.id),
        }
      : null;
    return {
      date: iso(n),
      season: iso(n - ((n + 3) % 7)),
      topics,
      selected,
      pages,
      stats,
      studio,
      visitTag: user?.username,
      admin: user?.role === 'admin',
      room: room ? { ...roomView(room), ...room.data } : null,
      friends: publicRooms.filter((r) => r.data.open).map(roomView),
      board: board.slice(0, 20),
      rising: board
        .filter((b) => b.growth > 0)
        .sort((a, b) => b.growth - a.growth)
        .slice(0, 10),
      ...(await picks(n, selected, new Set(pages.map((p) => p.id)))),
    };
  });
  get('visit/:code', async ({ params, user }) => {
    const room = await E.findOne({ where: { id: params.code, kind: 'room' } });
    check(room?.data.open, '공개된 미니홈피가 없습니다.', 404);
    const stats = await progress(room.userId, today());
    const theirs = (await feed({ id: room.userId })).pages.filter((p) => p.following).map((p) => p.id);
    const mine = user ? (await feed(user)).pages.filter((p) => p.following).map((p) => p.id) : [];
    const union = new Set([...theirs, ...mine]);
    return {
      ...roomView(room),
      level: stats.level,
      cards: stats.cards.length,
      mine: user?.id === room.userId,
      following: !!user && !!(await E.findOne({ where: { key: 'friend:' + user.id + ':' + room.id } })),
      match:
        mine.length && theirs.length
          ? Math.round((100 * mine.filter((id) => theirs.includes(id)).length) / union.size)
          : null,
    };
  });
  post('/home/save', async ({ user, body: b }, opt) => {
    const userId = user.id,
      day = today(),
      kind = b.kind;
    const key = kind + ':' + userId;
    const save = async (suffix, data = {}) => {
      const [row, created] = await E.findOrCreate({
        where: { key: key + suffix },
        defaults: { userId, kind, day, data },
        ...opt,
      });
      return { row, created };
    };
    if (kind === 'check') return { created: (await save(':' + day)).created };
    if (kind === 'room') {
      const data = {
        theme: ['sky', 'peach', 'mint', 'night'].includes(b.theme) ? b.theme : 'sky',
        decoration: ['🌻', '🎧', '🏆', '🪴', '🎸'].includes(b.decoration) ? b.decoration : '🪴',
        open: b.open === true,
        topics: topics.filter((t) => b.topics?.includes?.(t)),
        alerts: ['daily', 'weekly', 'off'].includes(b.alerts) ? b.alerts : 'off',
      };
      const { row } = await save('', data);
      await row.update({ data }, opt);
      return { code: row.id };
    }
    if (kind === 'friend') {
      const r = await E.findOne({ where: { id: b.code, kind: 'room' }, ...opt });
      check(r?.data.open && r.userId !== userId, '팔로우할 수 없어요.', 403);
      if (b.enabled === false) await E.destroy({ where: { key: key + ':' + r.id }, ...opt });
      else await save(':' + r.id, { code: r.id });
      return { ok: true };
    }
    if (kind === 'visit' || kind === 'share' || kind === 'exit') {
      const { row } = await save(':' + day);
      if (kind === 'exit') {
        check(['content', 'complex', 'slow', 'other'].includes(b.reason), '사유를 선택하세요.');
        await row.update({ data: { reason: b.reason } }, opt);
      }
      return { ok: true };
    }
    check(false, '지원하지 않는 요청입니다.');
  });

  get('report', async ({ user }) => {
    check(user?.role === 'admin', '관리자 전용입니다.', 403);
    const n = today(),
      rows = await E.findAll({
        where: { day: { [Op.gte]: n - 60 }, kind: ['visit', 'share', 'exit'] },
        raw: true,
      });
    const reasons = {},
      visits = new Set(rows.filter((r) => r.kind === 'visit').map((r) => r.userId + ':' + r.day));
    for (const r of rows)
      if (r.kind === 'exit' && r.data.reason) reasons[r.data.reason] = (reasons[r.data.reason] || 0) + 1;
    const users = await User.findAll({
      attributes: ['id', 'createdAt'],
      where: { createdAt: { [Op.gte]: new Date((n - 60) * 86400000 - 32400000) } },
    });
    return {
      reasons,
      shares: rows.filter((r) => r.kind === 'share').length,
      visits: visits.size,
      retention: [1, 7, 30].map((d) => {
        const eligible = users.filter((u) => today(+u.createdAt) + d < n);
        return {
          d,
          eligible: eligible.length,
          returned: eligible.filter((u) => visits.has(u.id + ':' + (today(+u.createdAt) + d))).length,
        };
      }),
    };
  });
};
