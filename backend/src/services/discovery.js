const { Notification } = require('../models');
const {
  PersonReview: Review,
  PersonEntry: Entry,
  PersonPage: Page,
  PersonPosition: Position,
  User,
  Follow,
} = require('../models');
const exchange = require('./personExchange');
const fields = ['agency', 'debut', 'works', 'awards', 'schedule', 'related'];
const types = ['new', 'edit', 'event'];
const publicWhere = { state: 'approved', kind: types };
const day = 86400000;
const key = (id) => 'discovery:' + id;
function completeness(info) {
  const missing = fields.filter((k) => !info[k]?.trim());
  return { missing, percent: Math.round((10 - missing.length) * 10) };
}
const normalized = (s) => s.normalize('NFKC').replace(/\s/g, '').toLowerCase();
function eventData(body, { clean, link, check }) {
  const date = clean(body.date, 10),
    stamp = Date.parse(date);
  check(
    /^\d{4}-\d{2}-\d{2}$/.test(date) &&
      Number.isFinite(stamp) &&
      new Date(stamp).toISOString().slice(0, 10) === date &&
      date <= new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10),
    '오늘까지의 실제 날짜를 입력하세요.',
  );
  const title = clean(body.title, 100),
    source = link(body.source);
  const metric = body.metric || '';
  check(['', '구독자', '팔로워'].includes(metric), '지표를 확인하세요.');
  const count = metric ? Number(body.count) : null;
  if (metric)
    check(
      /^\d{1,10}$/.test(String(body.count)) && Number.isSafeInteger(count),
      '출처에서 확인되는 숫자를 입력하세요.',
    );
  return { title, date, metric, count, source };
}
// Reserve only unsold shares. A grant never creates a trade, cash receipt or quote.
async function moderate(page, r, withReward, opt, check) {
  const previous = await Review.findAll({ where: { ...publicWhere, pageId: page.id }, ...opt });
  if (r.kind === 'event') {
    check(
      !previous.some(
        (x) =>
          x.kind === 'event' &&
          x.data.date === r.data.date &&
          (normalized(x.data.title) === normalized(r.data.title) ||
            (r.data.metric && x.data.metric === r.data.metric)),
      ),
      '같은 날짜에 이미 승인된 사건 또는 지표입니다.',
      409,
    );
  }
  if (!exchange.authorized(page) || !withReward || !types.includes(r.kind) || page.ownerId === r.authorId)
    return null;
  const founder = r.kind === 'new';
  const granted = previous.filter((x) => x.data.grant);
  const used = granted.filter((x) => x.kind !== 'new').reduce((n, x) => n + x.data.grant.quantity, 0);
  const slots = r.kind === 'edit' ? fields.filter((f) => r.data[f] && !previous.some((x) => x.data[f])) : [];
  if (r.kind === 'edit' && !slots.length) return null;
  if (
    r.kind === 'event' &&
    granted.some(
      (x) => x.kind === 'event' && (x.data.source === r.data.source || x.data.date === r.data.date),
    )
  )
    return null;
  if (
    !founder &&
    granted.some((x) => x.authorId === r.authorId && x.kind !== 'new' && Date.now() - x.updatedAt < day)
  )
    return null;
  const market = await exchange.market(page, opt);
  const { issues } = await exchange.book(page.id, opt);
  const available = market.cap - page.issued - issues.reduce((n, b) => n + b.remaining, 0);
  const quantity = Math.min(available, founder ? 3 : Math.min(1, 10 - used));
  if (quantity <= 0) return null;
  await page.update({ issued: page.issued + quantity }, opt);
  return { quantity, unlockAt: new Date(Date.now() + 7 * day).toISOString() };
}
async function claim(page, user, reviewId, opt, check) {
  exchange.requireAccess(page);
  const row = await Review.findOne({
    where: { ...publicWhere, id: reviewId, pageId: page.id, authorId: user.id },
    ...opt,
  });
  const grant = row?.data.grant;
  check(grant && Date.parse(grant.unlockAt) <= Date.now(), '받을 수 있는 기여 보상이 없어요.', 409);
  check(!(await Entry.findOne({ where: { key: key(row.id) }, ...opt })), '이미 받은 보상입니다.', 409);
  await exchange.advance(page, await exchange.market(page, opt), opt);
  const [position] = await Position.findOrCreate({ where: { pageId: page.id, userId: user.id }, ...opt });
  await position.increment('shares', { by: grant.quantity, ...opt });
  await Entry.create(
    { key: key(row.id), kind: 'contribution', userId: user.id, pageId: page.id, quantity: grant.quantity },
    opt,
  );
  return { message: '기여 보상 ' + grant.quantity + '주를 받았어요.' };
}
async function story(page) {
  const rows = await Review.findAll({
    where: { ...publicWhere, pageId: page.id },
    order: [['updatedAt', 'ASC']],
  });
  const users = await User.findAll({
    where: { id: [...new Set(rows.map((x) => x.authorId))] },
    attributes: ['id', 'username'],
  });
  const names = new Map(users.map((x) => [x.id, x.username]));
  const events = rows
    .filter((x) => x.kind === 'event')
    .map((x) => ({
      id: x.id,
      date: x.data.date,
      title: x.data.title,
      source: x.data.source,
      metric: x.data.metric,
      count: x.data.count,
      by: names.get(x.authorId),
    }))
    .sort((a, b) => a.date.localeCompare(b.date));
  // Only resolve explicitly labelled public collaborations with one unambiguous match.
  const links = (page.info.related || '')
    .split(/\r?\n/)
    .map((line) => line.trim().match(/^(공동 출연|협업|같은 그룹|공동 작품)\s*·\s*(.+)$/))
    .filter(Boolean);
  const targets = links.length
    ? await Page.findAll({
        where: { state: 'active', name: links.map((m) => m[2]) },
        attributes: ['id', 'name'],
      })
    : [];
  const related = links.flatMap(([, label, name]) => {
    const matches = targets.filter((p) => p.name === name);
    return matches.length === 1 && matches[0].id !== page.id ? [{ label, name, id: matches[0].id }] : [];
  });
  const founder = rows.find((x) => x.kind === 'new');
  const spent = rows.filter((x) => x.kind !== 'new').reduce((n, x) => n + (x.data.grant?.quantity || 0), 0);
  return {
    ...completeness(page.info),
    related,
    events,
    contributors: users.length,
    slots: Math.max(0, 10 - spent),
    founder: founder
      ? { id: founder.authorId, username: names.get(founder.authorId), date: founder.updatedAt }
      : null,
  };
}
async function notify(page, r, grant, opt) {
  const recipients = new Set();
  let message;
  if (r.kind === 'claim') {
    const founder = await Review.findOne({
      where: { pageId: page.id, kind: 'new', state: 'approved' },
      ...opt,
    });
    if (founder && founder.authorId !== r.authorId) recipients.add(founder.authorId);
    message = '처음 발견한 인물이 본인 인증을 완료했어요.';
  } else if (r.kind === 'new') {
    const followers = await Follow.findAll({
      where: { followingId: r.authorId },
      attributes: ['followerId'],
      ...opt,
    });
    followers.forEach((f) => recipients.add(f.followerId));
    message = '팔로우하는 발견자가 새 인물을 등록했어요.';
  }
  const alerts = [...recipients].map((userId) => ({ userId, message }));
  if (grant)
    alerts.push({
      userId: r.authorId,
      message: '기여 보상 ' + grant.quantity + '주가 배정됐어요. 7일 뒤 발견·기여 → 내 발견에서 받으세요.',
    });
  if (alerts.length)
    await Notification.bulkCreate(
      alerts.map((a) => ({ ...a, relatedId: page.id, title: page.name, type: 'discovery' })),
      opt,
    );
}
async function hub(userId, selected) {
  const pages = await Page.findAll({
    where: { state: 'active' },
    attributes: ['id', 'info', 'name', 'ownerId', 'price', 'createdAt'],
    order: [['createdAt', 'DESC']],
  });
  const byPage = new Map(pages.map((p) => [p.id, p]));
  const rows = await Review.findAll({
    where: { ...publicWhere, pageId: pages.map((p) => p.id) },
    attributes: ['id', 'pageId', 'authorId', 'kind', 'data', 'updatedAt'],
    order: [['updatedAt', 'DESC']],
  });
  const authors = [...new Set(rows.map((r) => r.authorId))];
  const users = await User.findAll({ where: { id: authors }, attributes: ['id', 'username'] });
  const following = new Set(
    userId
      ? (await Follow.findAll({ where: { followerId: userId }, attributes: ['followingId'] })).map(
          (f) => f.followingId,
        )
      : [],
  );
  const stats = new Map(
    users.map((u) => [
      u.id,
      {
        id: u.id,
        username: u.username,
        found: 0,
        verified: 0,
        contributions: 0,
        following: following.has(u.id),
      },
    ]),
  );
  const records = new Map(),
    credits = [];
  const series = new Map();
  for (const r of rows)
    if (r.kind === 'event' && r.data.metric) {
      const list = series.get(r.pageId) || [];
      list.push({ date: r.data.date, metric: r.data.metric, count: r.data.count });
      series.set(r.pageId, list);
    }
  for (const r of rows) {
    const s = stats.get(r.authorId),
      p = byPage.get(r.pageId);
    if (!s) continue;
    s.contributions++;
    if (r.kind === 'new') {
      s.found++;
      if (p.ownerId) s.verified++;
    }
    if (r.authorId === userId && r.data.grant)
      credits.push({ id: r.id, pageId: p.id, name: p.name, ...r.data.grant });
    if (r.authorId === (selected || userId)) {
      if (!records.has(p.id)) records.set(p.id, { id: p.id, name: p.name, verified: !!p.ownerId, count: 0 });
      const record = records.get(p.id);
      record.count++;
      if (r.kind === 'new') record.foundAt = r.updatedAt;
    }
  }
  for (const t of records.values()) {
    const points = (series.get(t.id) || []).sort((a, b) => a.date.localeCompare(b.date));
    const last = points.at(-1),
      first = points.find((p) => p.metric === last.metric);
    if (first && first !== last) t.growth = { metric: first.metric, first: first.count, last: last.count };
  }
  const paid = new Set(
    (
      await Entry.findAll({
        where: { key: credits.map((c) => key(c.id)), kind: 'contribution' },
        attributes: ['key'],
      })
    ).map((e) => e.key),
  );
  const ranking = [...stats.values()].sort(
    (a, b) =>
      b.verified - a.verified ||
      b.found - a.found ||
      b.contributions - a.contributions ||
      a.username.localeCompare(b.username),
  );
  return {
    recent: rows
      .filter((r) => r.kind === 'new')
      .slice(0, 5)
      .map((r) => ({
        id: r.pageId,
        name: byPage.get(r.pageId).name,
        by: stats.get(r.authorId)?.username,
        date: r.updatedAt,
      })),
    ranking: ranking.slice(0, 50),
    profile: stats.get(selected || userId),
    own: !selected || selected === userId,
    records: [...records.values()],
    credits: credits.map((c) => ({ ...c, claimed: paid.has(key(c.id)) })),
    followed: rows
      .filter((r) => r.kind === 'new' && following.has(r.authorId))
      .slice(0, 20)
      .map((r) => ({ id: r.pageId, name: byPage.get(r.pageId).name, by: stats.get(r.authorId)?.username })),
    tasks: pages
      .map((p) => ({ id: p.id, name: p.name, ...completeness(p.info) }))
      .filter((p) => p.missing.length)
      .sort((a, b) => a.percent - b.percent)
      .slice(0, 20),
  };
}
module.exports = { notify, hub, moderate, claim, eventData, story };
