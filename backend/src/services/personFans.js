const { WikiEntry: Entry, PersonAction: Action, Notification } = require('../models');

// Keep the original interest list when an editor links a record to a person.
async function channels(pageId, slug, opt) {
  if (pageId && !slug)
    slug = (await Entry.findOne({ where: { kind: 'policy', uniqueKey: 'page:' + pageId }, ...opt }))?.slug;
  return [pageId, slug].filter(Boolean);
}
async function members(pageId, slug, opt) {
  const keys = await channels(pageId, slug, opt);
  const rows = await Entry.findAll({
    where: { kind: ['interest', 'invite'], slug: keys, state: 'active' },
    attributes: ['kind', 'authorId', 'data'],
    ...opt,
  });
  const existing = pageId
    ? await Action.findAll({ where: { pageId, kind: 'follow' }, attributes: ['userId'], ...opt })
    : [];
  const interest = new Set(existing.map((r) => r.userId)),
    invite = new Set(),
    early = new Set();
  for (const r of rows) {
    (r.kind === 'interest' ? interest : invite).add(r.authorId);
    if (r.data.early) early.add(r.authorId);
  }
  return { interest, invite, early };
}
async function stats(page, slug, userId, opt = {}) {
  const { interest, invite, early } = await members(page?.id, slug, opt);
  return {
    interests: interest.size,
    requests: invite.size,
    following: interest.has(userId),
    requested: invite.has(userId),
    early: early.has(userId),
  };
}
async function set(page, slug, user, body, opt, check) {
  const { kind, enabled } = body;
  check(
    ['invite', 'interest'].includes(kind) && typeof enabled === 'boolean',
    '관심 또는 공식 참여 요청을 선택하세요.',
  );
  check(!enabled || kind !== 'invite' || !page?.ownerId, '이미 본인 인증을 마쳤어요.', 409);
  const keys = await channels(page?.id, slug, opt);
  const where = { authorId: user.id, kind, slug: keys };
  const rows = await Entry.findAll({ where, ...opt });
  if (!enabled) {
    await Entry.update({ state: 'inactive' }, { where, ...opt });
    if (page && kind === 'interest')
      await Action.destroy({ where: { pageId: page.id, kind: 'follow', userId: user.id }, ...opt });
  } else if (!rows.some((r) => r.state === 'active')) {
    if (rows.length) await rows[0].update({ state: 'active', data: { early: !page?.ownerId } }, opt);
    else
      await Entry.create(
        {
          slug: keys[0],
          kind,
          state: 'active',
          authorId: user.id,
          uniqueKey: kind + ':' + keys[0] + ':' + user.id,
          data: { early: !page?.ownerId },
        },
        opt,
      );
  }
  if (kind === 'interest' && page)
    await require('./fanLaunch').metric(user.id, page.id, 'interest', opt, enabled ? 1 : 0);
  return {
    message: !enabled
      ? '취소했어요.'
      : kind === 'invite'
        ? '참여 요청에 한 표를 더했어요. 당사자에게 직접 공유할 수 있어요.'
        : '관심 등록 완료 · 공식 참여 시 앱에서 알려드려요.',
  };
}
async function notify(page, opt) {
  const { interest } = await members(page.id, null, opt);
  interest.delete(page.ownerId);
  if (interest.size)
    await Notification.bulkCreate(
      [...interest].map((userId) => ({
        userId,
        relatedId: page.id,
        type: 'discovery',
        title: page.name + ' 공식 참여',
        message: '본인 인증과 계약 확인을 마쳤어요. 공식 페이지를 확인해 보세요.',
      })),
      opt,
    );
}
async function merge(source, target, opt, check) {
  const { interest, invite } = await members(source.id, null, opt);
  for (const [kind, ids] of [
    ['interest', interest],
    ['invite', invite],
  ]) {
    if (kind === 'invite' && target.ownerId) continue;
    for (const id of ids) await set(target, null, { id }, { kind, enabled: true }, opt, check);
  }
}
async function qualifiedDemand(page, opt) {
  const { interest } = await members(page.id, null, opt);
  interest.delete(page.ownerId);
  const { User } = require('../models');
  const rows = await User.findAll({
    where: { id: [page.ownerId, ...interest].filter(Boolean) },
    attributes: ['id', 'email', 'identityVerified', 'createdAt'],
    ...opt,
  });
  const normalize = (email) => {
    const [local, domain] = email.trim().toLowerCase().split('@');
    return ['gmail.com', 'googlemail.com'].includes(domain)
      ? local.split('+')[0].replaceAll('.', '') + '@gmail.com'
      : email.toLowerCase();
  };
  const owner = rows.find((r) => r.id === page.ownerId);
  const eligible = new Set(
    rows
      .filter(
        (r) =>
          r.id !== page.ownerId &&
          r.email &&
          (r.identityVerified ||
            Date.now() - r.createdAt >= Number(process.env.HIPO_INTEREST_MIN_HOURS || 0) * 3600000),
      )
      .map((r) => normalize(r.email)),
  );
  if (owner?.email) eligible.delete(normalize(owner.email));
  return eligible.size;
}
async function alert(page, message, opt, includeInvites = false, eligible = null) {
  const { interest, invite } = await members(page.id, null, opt);
  if (includeInvites) for (const id of invite) interest.add(id);
  if (eligible) for (const id of interest) if (!eligible(id)) interest.delete(id);
  interest.delete(page.ownerId);
  if (interest.size)
    await Notification.bulkCreate(
      [...interest].map((userId) => ({
        userId,
        relatedId: page.id,
        type: 'discovery',
        title: page.name,
        message,
      })),
      opt,
    );
}
module.exports = { alert, members, stats, set, notify, merge, qualifiedDemand };
