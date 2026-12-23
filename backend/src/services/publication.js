const { WikiEntry, PersonPage, PersonReview } = require('../models');
const ex = require('./personExchange');
async function setPublication(page, hidden, user, reason, opt) {
  if (!['active', 'paused'].includes(page.state))
    throw Object.assign(Error('공개 상태를 변경할 수 없습니다.'), { status: 409 });
  if (!hidden && page.state === 'paused' && !reason?.trim())
    throw Object.assign(Error('복구 근거를 입력하세요.'), { status: 400 });
  await page.update({ state: hidden ? 'paused' : 'active' }, opt);
  const m = await ex.market(page, opt);
  if (hidden) await ex.advance(page, m, opt);
  else if (ex.authorized(page)) {
    if (m.opensAt) await ex.scheduleBatch(page, m, opt);
    if (!m.due && m.cycle !== 'manual') await m.update({ due: ex.periodEnd(m.cycle) }, opt);
  }
  await PersonReview.create(
    {
      pageId: page.id,
      kind: 'publication',
      authorId: user.id,
      state: 'approved',
      note: (reason || '공개 변경').slice(0, 250),
      data: { hidden },
    },
    opt,
  );
  opt.transaction.afterCommit(() => ex.notify(page.id));
}
async function seed(slug, opt) {
  const seeds = require('../data/wiki.json');
  if (Object.hasOwn(seeds, slug)) return seeds[slug];
  if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(slug)) return null;
  const page = await PersonPage.findByPk(slug, opt);
  if (!page || !['active', 'paused'].includes(page.state)) return null;
  const link = await WikiEntry.findOne({ where: { uniqueKey: 'page:' + slug }, ...opt });
  if (link && link.slug !== slug) return null;
  const origin = await PersonReview.findOne({
    where: { pageId: slug, kind: 'new', state: 'approved' },
    ...opt,
  });
  const info = origin?.data || page.info;
  return {
    name: page.name,
    pageId: slug,
    blocks: [
      {
        type: 'lead',
        id: 'lead',
        title: '소개',
        text: info.bio || page.name,
        source: info.source || page.handle,
      },
    ],
  };
}
module.exports = { seed, setPublication };
