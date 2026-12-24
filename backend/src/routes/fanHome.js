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
const anniversary = require('../services/anniversary');
const catalog = dir.entries.map((e) => {
  const p = dir.displayProfile(e.id, e.info);
  const event = anniversary(p.debut);
  return {
    id: e.id,
    topic: topics[topic(p)] || '기타',
    birth: p.birthDate?.slice(5),
    debut: event?.date,
    event: event?.label,
  };
});
// UUID order disperses adjacent roster entries. Rotate within each category by KST day.
const rosters = topics.map((t) =>
  catalog.filter((e) => e.topic === t).sort((a, b) => a.id.localeCompare(b.id)),
);
async function picks(n, selected, skip) {
  const md = iso(n).slice(5),
    calendar = catalog.filter((e) => e.birth === md || e.debut === md);
  const groups = rosters.filter((g, i) => g.length && (!selected.length || selected.includes(topics[i])));
  const choices = [];
  for (let i = 0; choices.length < 36 && groups.some((g) => i < g.length); i++) {
    for (const group of groups) {
      if (i >= group.length) continue;
      const entry = group[(n * 13 + i) % group.length];
      if (!skip.has(entry.id)) choices.push(entry);
      if (choices.length === 36) break;
    }
  }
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
          occasion: x.birth === md ? '생일' : x.debut === md ? x.event : null,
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
const { rows, grouped } = require('../services/requestBatch');
const ranks = grouped(season),
  recommend = grouped();
const actions = rows(A, 'userId', {
  where: { [Op.or]: types.map((t) => ({ kind: { [Op.like]: t + ':%' } })) },
  attributes: ['userId', 'pageId', 'kind', 'text', 'id', 'createdAt'],
  raw: true,
});
const attendance = rows(E, 'userId', {
  where: { kind: 'check' },
  attributes: ['userId', 'day', 'id'],
  order: [['day', 'ASC']],
  raw: true,
});
const owning = rows(P, 'ownerId', { where: { state: 'active' } });
const rooms = rows(E, 'userId', { where: { kind: 'room' } });
const following = rows(E, 'userId', { where: { kind: 'friend' } });
const { AccountRestriction } = require('../models');
async function progress(userId, n) {
  const [entries, checks] = await Promise.all([actions(userId), attendance(userId)]);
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
  const month = iso(n).slice(0, 7),
    start = n - ((n + 3) % 7);
  const summary = {
    month,
    attendance: checks.filter((x) => iso(x.day).startsWith(month)).length,
    actions: 0,
    correct: 0,
    weekly: 0,
    daily: 0,
    xp: 0,
  };
  const done = new Set(),
    doneByPage = {},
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
    if (d >= start && d <= n) summary.weekly++;
    if (d === n) summary.daily++;
    if (d <= n && d >= n - 31 && iso(d).startsWith(month)) {
      summary.actions++;
      if (type === 'quiz' && add === 20) summary.correct++;
      summary.xp += add;
    }
    xp += add;
    if (d >= n - 6 && d <= n) week++;
    if (d === n) {
      done.add(type);
      (doneByPage[r.pageId] ??= []).push(type);
    }
    const item = history.get(r.pageId) || { count: 0, xp: 0, first: d, code: r.id };
    if (d < item.first || (d === item.first && r.id < item.code)) {
      item.first = d;
      item.code = r.id;
    }
    item.count++;
    item.xp += add;
    history.set(r.pageId, item);
  }
  const pages = !history.size
    ? []
    : await P.findAll({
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
    summary: { ...summary, xp: summary.xp + 10 * summary.attendance },
    level,
    next: levels.find((l) => xp < l[1]) || null,
    streak,
    best,
    checked: days.has(n),
    done: [...done],
    doneByPage: Object.fromEntries(
      pages.filter((p) => doneByPage[p.id]).map((p) => [p.id, doneByPage[p.id]]),
    ),
    correct,
    week,
    cards,
    history: pages.map((p) => ({ id: p.id, name: p.name, ...history.get(p.id) })).sort((a, b) => b.xp - a.xp),
  };
}

const stamps = ['오늘도 응원해요 💚', '취향이 통하네요 🎧', '멋진 공간이에요 🌻', '같이 퀴즈 풀어요 ⭐'];
const channels = ['direct', 'invite', 'quiz', 'cup', 'taste', 'search', 'instagram', 'youtube', 'x', 'kakao'];
async function book(room, user) {
  if (!room?.data.open || !room.data.book) return null;
  const rows = await E.findAll({
    where: { kind: 'stamp', userId: room.userId },
    order: [['createdAt', 'DESC']],
    limit: 30,
  });
  const blocked = new Set(
    rows.length
      ? (
          await AccountRestriction.findAll({
            where: { userId: rows.map((r) => r.data.sender), active: true },
          })
        ).map((r) => r.userId)
      : [],
  );
  return {
    stamps,
    notes: rows
      .filter((r) => !blocked.has(r.data.sender))
      .map((r) => ({
        id: r.id,
        date: iso(r.day),
        label: stamps[r.data.index],
        mine: r.data.sender === user?.id,
      })),
  };
}
const roomView = (r) => ({ code: r.id, theme: r.data.theme, decoration: r.data.decoration });
module.exports = ({ router, route, optionalAuth, post, pageFor, check }) => {
  const get = (url, handler) => router.get('/home/' + url, optionalAuth, route(handler));
  get('feed', async ({ user, query }) => {
    const n = today(),
      userId = user?.id;
    if (query.view === 'play') {
      const ids = typeof query.ids === 'string' ? [...new Set(query.ids.split(','))] : [];
      const selected = topics.filter((t) => t === query.topic);
      const info = {
        topics,
        selected,
        date: iso(n),
        stats: user ? {} : null,
        visitTag: user?.username,
        accountId: userId,
      };
      if (
        ids.length &&
        ids.length <= 8 &&
        ids.every((id) => /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id))
      ) {
        const active = await P.findAll({
          where: { id: ids, state: 'active' },
          attributes: ['id', 'name', 'info'],
        });
        const byId = new Map(active.map((p) => [p.id, { id: p.id, name: p.name, job: p.info.job }]));
        return { ...info, suggest: ids.map((id) => byId.get(id)).filter(Boolean) };
      }
      return {
        ...info,
        ...(await recommend(JSON.stringify([n, selected, []]), () => picks(n, selected, new Set()))),
      };
    }
    if (query.view === 'lab' || query.view === 'visit' || query.view === 'rank') {
      const board = query.view === 'rank' ? await ranks(n) : [];
      return {
        accountId: userId,
        stats: user ? {} : null,
        visitTag: user?.username,
        date: iso(n),
        season: iso(n - ((n + 3) % 7)),
        board: board.slice(0, 20),
        small: board
          .filter((x) => x.total <= 10)
          .sort((a, b) => b.score - a.score)
          .slice(0, 10),
        rising: board
          .filter((r) => r.growth > 0)
          .sort((a, b) => b.growth - a.growth)
          .slice(0, 10),
      };
    }
    const [subscriptions, preference, official, stats, board, friends] = await Promise.all([
      user ? feed(user, true) : null,
      user ? rooms(userId) : [],
      user ? owning(userId) : [],
      user ? progress(userId, n) : null,
      ranks(n),
      user ? following(userId) : [],
    ]);
    const pages = subscriptions?.pages.filter((p) => p.following) || [],
      room = preference[0],
      owner = official[0];
    const selected = query.topic ? topics.filter((t) => t === query.topic) : room?.data.topics || [];
    const publicRooms = !friends.length
      ? []
      : await E.findAll({ where: { id: friends.map((f) => f.data.code), kind: 'room' } });
    const blocked = new Set(
      publicRooms.length
        ? (
            await AccountRestriction.findAll({
              where: { userId: publicRooms.map((r) => r.userId), active: true },
            })
          ).map((r) => r.userId)
        : [],
    );
    const studio = owner
      ? {
          id: owner.id,
          name: owner.name,
          ...(await fans.stats(owner, null, userId)),
          season: board.find((b) => b.id === owner.id),
        }
      : null;
    return {
      readAt:
        query.view === 'inbox' && user
          ? (await E.findOne({ where: { key: 'readNews:' + userId } }))?.data.at || 0
          : 0,
      date: iso(n),
      season: iso(n - ((n + 3) % 7)),
      topics,
      selected,
      pages,
      stats,
      studio,
      visitTag: user?.username,
      accountId: userId,
      admin: user?.role === 'admin',
      book: query.view === 'room' ? await book(room, user) : null,
      room: room ? { ...roomView(room), ...room.data } : null,
      unavailable: friends
        .map((f) => f.data.code)
        .filter((code) => !publicRooms.some((r) => r.id === code && r.data.open && !blocked.has(r.userId))),
      friends: publicRooms.filter((r) => r.data.open && !blocked.has(r.userId)).map(roomView),
      board: board.slice(0, 20),
      rising: board
        .filter((b) => b.growth > 0)
        .sort((a, b) => b.growth - a.growth)
        .slice(0, 10),
      ...(await recommend(JSON.stringify([n, selected, pages.map((p) => p.id)]), () =>
        picks(n, selected, new Set(pages.map((p) => p.id))),
      )),
    };
  });
  get('visit/:code', async ({ params, user }) => {
    const room = await E.findOne({ where: { id: params.code, kind: 'room' } });
    check(
      room?.data.open && !(await AccountRestriction.findByPk(room.userId))?.active,
      '공개된 미니홈피가 없습니다.',
      404,
    );
    const stats = await progress(room.userId, today());
    const theirs = (await feed({ id: room.userId }, true)).pages.filter((p) => p.following).map((p) => p.id);
    const mine = user ? (await feed(user, true)).pages.filter((p) => p.following).map((p) => p.id) : [];
    const union = new Set([...theirs, ...mine]);
    return {
      ...roomView(room),
      book: await book(room, user),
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

    if (kind === 'room') {
      const unlock = new Map([
        ['🌟', 1],
        ['🎀', 3],
        ['👑', 7],
        ['🪩', 15],
      ]);
      if (unlock.has(b.decoration)) {
        const stats = await progress(userId, day);
        check(
          stats.cards.length >= unlock.get(b.decoration),
          '기념 카드를 더 모으면 열리는 장식이에요.',
          403,
        );
      }
      const data = {
        theme: ['sky', 'peach', 'mint', 'night'].includes(b.theme) ? b.theme : 'sky',
        decoration: ['🌻', '🎧', '🏆', '🪴', '🎸', ...unlock.keys()].includes(b.decoration)
          ? b.decoration
          : '🪴',
        open: b.open === true,
        book: b.open === true && b.book === true,
        topics: topics.filter((t) => b.topics?.includes?.(t)),
        alerts: ['daily', 'weekly', 'off'].includes(b.alerts) ? b.alerts : 'off',
      };
      const { row } = await save('', data);
      await row.update({ data }, opt);
      return { code: row.id };
    }
    if (kind === 'source') {
      check(channels.includes(b.channel), '유입 경로를 확인하세요.');
      await save('', { channel: b.channel });
      return { ok: true };
    }
    if (kind === 'readNews') {
      const { row } = await save('');
      await row.update({ day, data: { at: Date.now() } }, opt);
      return { ok: true };
    }
    if (kind === 'eraseStamp') {
      check(typeof b.id === 'string', '메시지를 확인하세요.');
      const note = await E.findOne({ where: { id: b.id, kind: 'stamp' }, ...opt });
      check(note && (note.userId === userId || note.data.sender === userId), '삭제 권한이 없습니다.', 403);
      await note.update({ kind: 'erasedStamp', data: {} }, opt);
      return { ok: true };
    }
    if (kind === 'stamp') {
      check(
        typeof b.code === 'string' && Number.isInteger(b.index) && stamps[b.index],
        '응원 문구를 골라 주세요.',
      );
      const r = await E.findOne({ where: { id: b.code, kind: 'room' }, ...opt });
      check(
        r?.data.open &&
          r.data.book &&
          r.userId !== userId &&
          !(await AccountRestriction.findByPk(r.userId, opt))?.active,
        '방명록이 닫혀 있어요.',
        403,
      );
      const unique = key + ':' + day + ':' + r.id;
      check(!(await E.findOne({ where: { key: unique }, ...opt })), '오늘은 이미 응원을 보냈어요.', 409);
      await E.create(
        { key: unique, day, userId: r.userId, kind, data: { sender: userId, index: b.index } },
        opt,
      );
      return { ok: true };
    }
    if (kind === 'friend') {
      const r = await E.findOne({ where: { id: b.code, kind: 'room' }, ...opt });
      check(
        r &&
          r.userId !== userId &&
          (b.enabled === false ||
            (r.data.open && !(await AccountRestriction.findByPk(r.userId, opt))?.active)),
        '팔로우할 수 없어요.',
        403,
      );
      if (b.enabled === false) await E.destroy({ where: { key: key + ':' + r.id }, ...opt });
      else await save(':' + r.id, { code: r.id });
      return { ok: true };
    }
    if (kind === 'invitation') {
      const room = await E.findOne({ where: { kind: 'room', id: b.code }, ...opt });
      if (
        room?.data.open &&
        room.userId !== userId &&
        +user.createdAt >= +room.createdAt &&
        Date.now() - user.createdAt < 86400000 &&
        !(await AccountRestriction.findByPk(room.userId, opt))?.active
      )
        await save('', { code: room.id });
      return { ok: true };
    }
    if (kind === 'download' || kind === 'exit') {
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
        where: {
          day: { [Op.gte]: n - 60 },
          kind: ['visit', 'share', 'exit', 'invitation', 'download', 'source'],
        },
        attributes: ['userId', 'kind', 'day', 'data'],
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
      sources: channels
        .map((channel) => ({
          channel,
          count: rows.filter((r) => r.kind === 'source' && r.data.channel === channel).length,
        }))
        .filter((r) => r.count),
      reasons,
      invited: rows.filter((r) => r.kind === 'invitation').length,
      downloads: rows.filter((r) => r.kind === 'download').length,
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
