const { randomUUID } = require('node:crypto');
const { Op } = require('sequelize');
const { WikiEntry: Entry, User, PersonPage: Page, PersonPosition, PersonEntry } = require('../models');
const publication = require('../services/publication');
const seeds = require('../data/wiki.json');

const newest = [
  ['createdAt', 'DESC'],
  ['id', 'DESC'],
];
const fans = require('../services/personFans');
const exchange = require('../services/personExchange');
const approved = { kind: 'edit', state: 'approved' };
const uuid = (s) => typeof s === 'string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(s);
const day = () => new Date(Date.now() + 32400000).toISOString().slice(0, 10);
const plain = (v) => (v == null ? null : v);
module.exports = ({ router, optionalAuth, route, post, check, clean, link }) => {
  const get = (path, fn) =>
    router.get(
      '/wiki/' + path,
      optionalAuth,
      (_, res, next) => {
        res.set('Cache-Control', 'private, no-store');
        next();
      },
      route(fn),
    );
  const write = (path, fn, admin = false) => post('/wiki/:slug/' + path, fn, admin);
  async function state(slug, opt = {}) {
    const base = await publication.seed(slug, opt);
    check(base, '등록된 기록이 아닙니다.', 404);
    const [latest, policy] = await Promise.all([
      Entry.findOne({ where: { slug, ...approved }, order: [['version', 'DESC']], ...opt }),
      Entry.findOne({ where: { slug, kind: 'policy' }, ...opt }),
    ]);
    return {
      slug,
      name: base.name,
      blocks: latest?.data.blocks || base.blocks,
      version: latest?.version || 1,
      locked: !!policy?.data.locked,
      pageId: policy?.data.pageId || base.pageId || null,
      policy,
    };
  }
  const checkVersion = (body, s) =>
    check(
      body.version === s.version,
      '다른 편집이 먼저 반영됐어요. 새 문서를 확인한 뒤 다시 제안해 주세요.',
      409,
    );
  const recent = async (userId, kind, opt) => {
    const n = await Entry.count({
      where: { authorId: userId, kind, createdAt: { [Op.gt]: new Date(Date.now() - 60000) } },
      ...opt,
    });
    check(n < 8, '잠시 후 다시 시도하세요.', 429);
  };
  async function snapshot(slug, version, opt = {}) {
    if (version === 1) return (await publication.seed(slug, opt)).blocks;
    check(Number.isInteger(version) && version > 1, '판 번호를 확인하세요.');
    const entry = await Entry.findOne({ where: { slug, version, ...approved }, ...opt });
    check(entry, '해당 판을 찾을 수 없어요.', 404);
    return entry.data.blocks;
  }
  function patch(blocks, change) {
    if (change.restore) return change.restore;
    if (!change.before) return [...blocks, change.after];
    return blocks.map((b) => (b.id === change.after.id ? change.after : b));
  }
  get('visibility/all', async () => {
    const policies = await Entry.findAll({ where: { kind: 'policy' } });
    const pages = await Page.findAll({
      where: { id: policies.map((p) => p.data.pageId).filter(Boolean), state: 'active' },
      attributes: ['id'],
    });
    const visible = new Set(pages.map((p) => p.id));
    const denied = new Set(
      policies
        .filter((p) => p.data.hidden || (p.data.pageId && !visible.has(p.data.pageId)))
        .map((p) => p.slug),
    );
    const allowed = Object.keys(seeds).filter((s) => !denied.has(s));
    const heads = await Entry.findAll({
      where: { ...approved, slug: allowed },
      attributes: ['slug', [require('sequelize').fn('MAX', require('sequelize').col('version')), 'version']],
      group: ['slug'],
      raw: true,
    });
    const edits = heads.length
      ? await Entry.findAll({
          where: { ...approved, [Op.or]: heads },
          attributes: ['slug', 'version', 'data', 'updatedAt'],
        })
      : [];
    const revisions = {};
    for (const row of edits)
      if (!revisions[row.slug])
        revisions[row.slug] = {
          blocks: row.data.blocks,
          version: row.version,
          history: [{ date: row.updatedAt }],
        };
    const excluded = new Set(
      policies.filter((p) => p.data.pageId && p.slug !== p.data.pageId).map((p) => p.data.pageId),
    );
    for (const slug of denied) excluded.add(slug);
    const native = (
      await Page.findAll({
        where: { state: 'active' },
        attributes: ['id'],
        order: [['id', 'ASC']],
        limit: 49000,
      })
    )
      .map((p) => p.id)
      .filter((id) => !excluded.has(id));
    return { visible: allowed, revisions, native };
  });
  get('linked/:id', async ({ params }) => {
    check(uuid(params.id), '인물 주소가 잘못됐어요.');
    const policy = await Entry.findOne({ where: { uniqueKey: 'page:' + params.id, kind: 'policy' } });
    return { slug: policy?.data.hidden ? null : policy?.slug || null };
  });
  async function writable(slug, opt) {
    const s = await state(slug, opt);
    check(
      !s.policy?.data.hidden &&
        (!s.pageId || (await Page.count({ where: { id: s.pageId, state: 'active' }, ...opt }))),
      '게시 중단 문서입니다.',
      410,
    );
    return s;
  }
  write('fans', async ({ params: { slug }, user, body }, opt) => {
    const s = await writable(slug, opt);
    const page = s.pageId ? await Page.findOne({ where: { id: s.pageId, state: 'active' }, ...opt }) : null;
    check(!s.pageId || page, '참여가 일시 중단된 인물입니다.', 409);
    return fans.set(page, slug, user, body, opt, check);
  });
  get(':slug', async ({ params: { slug }, user, query }) => {
    const s = await state(slug),
      admin = user?.role === 'admin';
    check(
      !s.policy?.data.hidden &&
        (!s.pageId || (await Page.count({ where: { id: s.pageId, state: 'active' } }))),
      '게시가 중단된 문서입니다.',
      410,
    );
    if (query.visibility === '1') return { visible: true };
    if (query.version) return { blocks: await snapshot(slug, Number(query.version)) };
    const where = { slug };
    const [edits, queue, comments, page] = await Promise.all([
      Entry.findAll({
        where: { ...where, ...approved },
        order: [['version', 'DESC']],
        attributes: ['id', 'authorId', 'version', 'updatedAt', 'rewardKey', 'data'],
      }),
      !user
        ? []
        : Entry.findAll({
            where: {
              ...where,
              ...(admin ? { state: 'pending' } : { authorId: user.id, state: ['pending', 'rejected'] }),
            },
            order: newest,
            limit: 100,
          }),
      Entry.findAll({ where: { slug, kind: 'talk', state: 'visible' }, order: newest, limit: 80 }),
      s.pageId &&
        Page.findOne({
          where: { id: s.pageId, state: 'active' },
          attributes: ['id', 'name', 'ownerId', 'info', 'state'],
        }),
    ]);
    const ids = [...new Set([...edits, ...queue, ...comments].map((e) => e.authorId))];
    const authors = new Map(
      (await User.findAll({ where: { id: ids }, attributes: ['id', 'username'] })).map((u) => [
        u.id,
        u.username,
      ]),
    );
    const by = (e) => ({
      id: e.id,
      author: authors.get(e.authorId) || '탈퇴 회원',
      mine: e.authorId === user?.id,
    });
    const activity = new Map();
    if (admin && s.pageId) {
      for (const e of queue.filter((e) => e.kind === 'edit')) {
        const trades = await PersonEntry.findAll({
          where: {
            pageId: s.pageId,
            kind: ['buy', 'issue'],
            [Op.or]: [{ userId: e.authorId }, { sellerId: e.authorId }],
            createdAt: { [Op.gte]: new Date(+e.createdAt - 86400000) },
          },
          attributes: ['userId', 'quantity', 'price', 'createdAt'],
          order: newest,
          limit: 20,
        });
        activity.set(
          e.id,
          trades.map((t) => ({
            side: t.userId === e.authorId ? '매수' : '매도',
            quantity: t.quantity,
            price: t.price,
            at: t.createdAt,
          })),
        );
      }
    }
    const counts = new Map();
    for (const e of edits)
      if (!e.data.restoreVersion) counts.set(e.authorId, (counts.get(e.authorId) || 0) + 1);
    const ranking = [...counts]
      .sort((a, b) => b[1] - a[1])
      .map(([id, count]) => ({ author: authors.get(id) || '탈퇴 회원', count }));
    return {
      name: s.name,
      version: s.version,
      blocks: s.blocks,
      locked: s.locked,
      admin,
      member: !!user,
      pageId: page?.id || null,
      verified: !!page?.ownerId,
      outreach: page?.info?.outreach,
      catalogCode: page?.info.catalogCode,
      catalogJob: page?.info.catalogCode ? page.info.job : undefined,
      marketOpen: !!page && exchange.authorized(page),
      fans: await fans.stats(page, slug, user?.id),
      ranking,
      history: edits.map((e) => ({
        ...by(e),
        version: e.version,
        date: e.updatedAt,
        sourceRating: e.data.sourceRating,
        holder: !!e.data.holder,
        reason: e.data.reason,
        before: plain(e.data.before),
        after: plain(e.data.after),
        restoreVersion: e.data.restoreVersion || null,
        xp: e.data.xp || 0,
        reward: e.rewardKey && !e.data.xp ? 10 : 0,
      })),
      queue: queue.map((e) => ({
        ...by(e),
        kind: e.kind,
        state: e.state,
        activity: activity.get(e.id),
        base: e.base,
        note: e.note,
        data: e.data,
      })),
      comments: comments.map((e) => ({ ...by(e), text: e.data.text, date: e.createdAt })),
    };
  });
  write('suggest', async ({ params: { slug }, user, body }, opt) => {
    const s = await writable(slug, opt);
    check(!s.locked, '보호 중인 기록입니다. 토론에 의견을 남겨 주세요.', 403);
    checkVersion(body, s);
    await recent(user.id, 'edit', opt);
    const reason = clean(body.reason, 200);
    let data = { reason },
      key;
    if (body.restoreVersion != null) {
      check(body.restoreVersion < s.version, '이전 판을 지정하세요.');
      const restore = await snapshot(slug, body.restoreVersion, opt);
      check(JSON.stringify(restore) !== JSON.stringify(s.blocks), '현재 판과 같습니다.');
      data = { reason, restoreVersion: body.restoreVersion, restore };
      key = 'restore';
    } else {
      const before = body.blockId ? s.blocks.find((b) => b.id === body.blockId) : null;
      check(!body.blockId || before, '존재하지 않는 문단입니다.', 409);
      const type = before?.type || body.type;
      check(
        ['section', 'event', 'media', 'related'].includes(type) || (before && type === 'lead'),
        '자료 유형을 확인하세요.',
      );
      const after = {
        id: before?.id || randomUUID(),
        type,
        title: type === 'lead' ? '소개' : type === 'related' ? '관련 인물' : clean(body.title, 100),
        text: clean(body.text, 2400),
        source: link(body.source),
      };
      if (type === 'event') {
        const date = clean(body.date, 10);
        check(
          /^\d{4}-\d\d-\d\d$/.test(date) &&
            Number.isFinite(Date.parse(date)) &&
            new Date(date).toISOString().slice(0, 10) === date &&
            date <= day(),
          '지난 활동의 실제 날짜를 입력해 주세요.',
        );
        after.date = date;
        after.category = clean(body.category, 40);
      }
      if (type === 'media') {
        after.media = link(body.media);
        after.rights = clean(body.rights, 200);
      }
      if (type === 'related') {
        check(Object.hasOwn(seeds, body.related) && body.related !== slug, '다른 인물 기록을 선택하세요.');
        after.related = body.related;
        after.title = seeds[body.related].name;
      }
      check(!before || Object.keys(after).some((k) => before[k] !== after[k]), '달라진 내용이 없습니다.');
      check(
        !s.blocks.some(
          (b) =>
            b.id !== after.id &&
            (b.text === after.text || (b.title === after.title && b.date === after.date)),
        ),
        '같은 자료가 이미 있습니다.',
        409,
      );
      check(before || s.blocks.length < 200, '한 문서에 담을 수 있는 자료 수를 넘었습니다.');
      data = { reason, before, after };
      key = before?.id || type;
    }
    await Entry.create(
      {
        slug,
        authorId: user.id,
        base: s.version,
        state: 'pending',
        kind: 'edit',
        data: {
          ...data,
          holder: !!(
            s.pageId &&
            (await PersonPosition.count({
              where: { pageId: s.pageId, userId: user.id, shares: { [Op.gt]: 0 } },
              ...opt,
            }))
          ),
        },
        uniqueKey: 'pending:' + slug + ':' + user.id + ':' + key,
      },
      opt,
    );
    return { message: '검토를 요청했어요. 승인되면 기록에 반영됩니다.' };
  });
  write('discuss', async ({ params: { slug }, body, user }, opt) => {
    await writable(slug, opt);
    const flag = body.kind === 'report',
      kind = flag ? 'report' : 'talk';
    await recent(user.id, kind, opt);
    const data = { text: clean(body.text, flag ? 500 : 1200) };
    if (flag && body.target) {
      const comment = await Entry.findOne({
        where: { slug, id: body.target, kind: 'talk', state: 'visible' },
        ...opt,
      });
      check(comment, '이미 삭제된 토론입니다.', 404);
      data.target = comment.id;
      data.comment = comment.data.text;
    }
    await Entry.create({ slug, kind, state: flag ? 'pending' : 'visible', authorId: user.id, data }, opt);
    return { message: flag ? '신고를 접수했어요.' : '토론에 의견을 남겼어요.' };
  });
  write('remove', async ({ params: { slug }, body, user }, opt) => {
    const row = await Entry.findOne({ where: { slug, id: body.id, kind: 'talk', state: 'visible' }, ...opt });
    check(row && (row.authorId === user.id || user.role === 'admin'), '삭제 권한이 없습니다.', 403);
    await row.update({ state: 'hidden' }, opt);
    return { message: '삭제했어요.' };
  });
  write(
    'policy',
    async ({ params: { slug }, body, user }, opt) => {
      const s = await state(slug, opt),
        pageId = body.pageId || (uuid(slug) ? slug : null);
      if (uuid(slug)) check(pageId === slug, '기본 문서의 인물은 바꿀 수 없습니다.', 409);
      if (s.policy?.data.hidden)
        check(pageId === s.pageId, '게시 중단 중에는 연결을 변경할 수 없습니다.', 409);
      if (s.pageId && s.pageId !== pageId)
        check(
          await Page.count({ where: { id: s.pageId, state: 'active' }, ...opt }),
          '중단된 인물입니다.',
          409,
        );
      check(typeof body.locked === 'boolean', '보호 여부를 지정하세요.');
      if (pageId) {
        check(uuid(pageId), '인물 ID를 확인하세요.');
        const page = await Page.findByPk(pageId, opt);
        check(
          page &&
            (page.state === 'active' ||
              (s.pageId === page.id && body.hidden === false && s.policy?.data.hidden)),
          '공개 상태를 확인하세요.',
          409,
        );
        if (!uuid(slug) && s.pageId !== pageId)
          check(
            !(await Entry.count({ where: { slug: pageId, kind: ['edit', 'talk'] }, ...opt })),
            '기존 위키 이력을 먼저 검토하세요.',
            409,
          );
        check(
          page && page.handle === body.handle && [s.name, seeds[slug]?.alias].includes(page.name),
          '같은 활동명의 공개 인물만 연결할 수 있습니다.',
        );
      }
      const data = {
          locked: body.locked,
          pageId,
          hidden: body.hidden === true || (s.policy?.data.hidden === true && body.hidden !== false),
        },
        uniqueKey = pageId ? 'page:' + pageId : 'policy:' + slug;
      if (s.policy) await s.policy.update({ data, authorId: user.id, uniqueKey }, opt);
      else
        await Entry.create(
          { slug, kind: 'policy', authorId: user.id, state: 'private', data, uniqueKey },
          opt,
        );
      if (
        pageId &&
        typeof body.hidden === 'boolean' &&
        (body.hidden ||
          s.policy?.data.hidden ||
          (body.hidden === false && (await Page.findByPk(pageId, opt)).state === 'paused'))
      ) {
        await publication.setPublication(
          await Page.findByPk(pageId, opt),
          body.hidden,
          user,
          body.hidden ? '위키 게시 중단' : clean(body.note, 250),
          opt,
        );
      }
      return { message: '문서 보호와 연결 설정을 저장했어요.' };
    },
    true,
  );
  write(
    'moderate',
    async ({ params: { slug }, user, body }, opt) => {
      const s = await state(slug, opt);
      const entry = await Entry.findOne({ where: { slug, id: body.id, state: 'pending' }, ...opt });
      check(entry, '이미 처리된 요청입니다.', 409);
      check(entry.authorId !== user.id, '자신의 요청은 직접 심사할 수 없습니다.', 403);
      const { approve } = body;
      check(typeof approve === 'boolean', '심사 결과를 선택하세요.');
      const fields = {
        state: approve ? 'approved' : 'rejected',
        reviewerId: user.id,
        note: clean(body.note, 250),
        uniqueKey: null,
      };
      if (approve && entry.kind === 'edit') {
        if (s.pageId) {
          check(
            !(await PersonPosition.count({
              where: { pageId: s.pageId, userId: user.id, shares: { [Op.gt]: 0 } },
              ...opt,
            })),
            '종목 보유자는 검수할 수 없습니다.',
            403,
          );
          const trades = await PersonEntry.count({
            where: {
              pageId: s.pageId,
              kind: ['buy', 'issue'],
              [Op.or]: [{ userId: entry.authorId }, { sellerId: entry.authorId }],
              createdAt: { [Op.gte]: new Date(+entry.createdAt - 86400000) },
            },
            ...opt,
          });
          if (trades) check(body.tradeReviewed === true, '편집자 거래 내역을 확인하세요.', 409);
        }
        await writable(slug, opt);
        check(!s.locked, '보호를 해제한 뒤 승인하세요.', 409);
        checkVersion({ version: entry.base }, s);
        fields.version = s.version + 1;
        fields.data = { ...entry.data, blocks: patch(s.blocks, entry.data) };
        if (['primary', 'secondary', 'unclear'].includes(body.sourceRating))
          fields.data.sourceRating = body.sourceRating;
        delete fields.data.restore;
        if (!entry.data.restoreVersion && body.reward === true) {
          const rewardKey = 'day:' + day() + ':' + entry.authorId;
          check(
            !(await Entry.findOne({ where: { rewardKey }, ...opt })),
            '오늘 이미 보상받은 회원입니다. 보상 없이 승인하세요.',
            409,
          );
          fields.data.xp = 10;
          fields.rewardKey = rewardKey;
        }
      }
      if (approve && entry.kind === 'report') {
        if (entry.data.target)
          await Entry.update(
            { state: 'hidden' },
            { where: { slug, id: entry.data.target, kind: 'talk' }, ...opt },
          );
        else if (s.policy || s.pageId) {
          if (!s.policy)
            s.policy = await Entry.create(
              {
                kind: 'policy',
                slug,
                state: 'private',
                authorId: user.id,
                uniqueKey: 'page:' + s.pageId,
                data: { pageId: s.pageId },
              },
              opt,
            );
          await s.policy.update({ data: { ...s.policy.data, locked: true, hidden: true } }, opt);
          if (s.pageId) {
            const page = await Page.findByPk(s.pageId, opt);
            if (page) {
              await publication.setPublication(page, true, user, fields.note, opt);
            }
          }
        } else
          await Entry.create(
            {
              slug,
              kind: 'policy',
              state: 'private',
              authorId: user.id,
              data: { locked: true, hidden: true },
              uniqueKey: 'policy:' + slug,
            },
            opt,
          );
      }
      await entry.update(fields, opt);
      return { message: approve ? '승인했어요.' : '반려했어요.' };
    },
    true,
  );
};
