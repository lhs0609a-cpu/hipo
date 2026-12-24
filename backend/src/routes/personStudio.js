const { RATE } = require('../services/personRewards');
const ex = require('../services/personExchange');
const { Op } = require('sequelize');
const {
  PersonStory: Story,
  PersonAction: Action,
  PersonAsset: Asset,
  PersonMarket: Market,
  PersonPosition: Position,
  PersonEntry: Entry,
} = require('../models');
const multer = require('multer');
const economy = require('../services/economyMode');
const jwt = require('jsonwebtoken');
const mediaKey = () =>
  require('crypto').createHmac('sha256', process.env.JWT_SECRET).update('person-media-v1').digest();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 16 * 1024 * 1024, files: 1, fields: 12, fieldSize: 20000 },
}).single('asset');
const queue = require('../services/studioQueue');
const now = () => Date.now();
const policy = require('../services/studioPolicy');
const fans = require('../services/personFans');
const content = (page) =>
  ex.authorized(page) || (page.state === 'active' && page.ownerId && page.info?.contentConsent === true);
const creator = (page, user) =>
  ex.check(content(page) && page.ownerId === user?.id, '공식 콘텐츠 운영 동의가 필요합니다.', 403);
const ownerOnly = (page, user) =>
  ex.check(ex.authorized(page) && page.ownerId === user?.id && !!user, '인증된 본인만 가능합니다.', 403);
async function viewer(page, userId, opt = {}) {
  const owner = !!userId && page.ownerId === userId;
  const pos = userId && (await Position.findOne({ where: { pageId: page.id, userId }, ...opt }));
  const shares = pos?.shares || 0;
  const following = !!userId && (await fans.stats(page, null, userId, opt)).following;
  let days = 0;
  if (shares) {
    const rows = await Entry.findAll({
      where: {
        pageId: page.id,
        kind: ['issue', 'buy', 'contribution'],
        [Op.or]: [{ userId }, { sellerId: userId }],
      },
      order: [
        ['createdAt', 'DESC'],
        ['id', 'DESC'],
      ],
      ...opt,
    });
    let balance = shares;
    for (const row of rows) {
      balance += row.userId === userId ? -row.quantity : row.quantity;
      if (!balance) {
        days = Math.floor((now() - row.createdAt) / ex.day);
        break;
      }
    }
  }
  const level =
    policy
      .read(page)
      .tiers.filter((t) => shares >= t.minimum)
      .at(-1)?.name || '일반';
  return { owner, shares, following, days, level, member: !!userId };
}

function signature(data) {
  if (data.subarray(0, 8).toString('hex') === '89504e470d0a1a0a') return 'image/png';
  if (data.subarray(0, 3).toString('hex') === 'ffd8ff') return 'image/jpeg';
  if (data.toString('ascii', 4, 8) === 'ftyp')
    return data.toString('ascii', 8, 11) === 'M4A' ? 'audio/mp4' : 'video/mp4';
  if (data.subarray(0, 4).toString('hex') === '1a45dfa3') return 'video/webm';
  if (data.toString('ascii', 0, 3) === 'ID3' || (data[0] === 255 && (data[1] & 224) === 224))
    return 'audio/mpeg';
}
module.exports = ({ router, auth, optionalAuth, post, route, pageFor, check, clean, link }) => {
  const get = (suffix, fn) =>
    router.get(
      '/:id/' + suffix,
      optionalAuth,
      (req, res, next) => {
        res.set('Cache-Control', 'private, no-store');
        next();
      },
      route(fn),
    );
  require('./fanClub')({ router, get, post, route, auth, viewer, pageFor, clean, check });
  router.get(
    '/home/holders',
    auth,
    route(async ({ user, res }) => {
      res.set('Cache-Control', 'private, no-store');
      const positions = await Position.findAll({
        where: { userId: user.id, shares: { [Op.gt]: 0 } },
        attributes: ['pageId', 'shares'],
      });
      const owned = new Map(positions.map((r) => [r.pageId, r.shares]));
      const pages = await require('../models').PersonPage.findAll({
        where: { state: 'active', [Op.or]: [{ ownerId: user.id }, { id: [...owned.keys()] }] },
        order: [['name', 'ASC']],
      });
      return {
        rooms: pages.filter(ex.authorized).map((p) => ({
          id: p.id,
          name: p.name,
          job: p.info.job,
          owner: p.ownerId === user.id,
          shares: owned.get(p.id) || 0,
          open: policy.read(p).lounge !== 'off',
        })),
      };
    }),
  );
  get('studio', async ({ user, params, query }) => {
    const page = await pageFor(params.id, {}),
      pageId = page.id;
    const v = await viewer(page, user?.id);
    const m = await Market.findByPk(pageId);
    check(content(page), '공식 소식이 비공개 상태입니다.', 403);
    const followers = (await fans.stats(page)).interests;
    const stories = await Story.findAll({
      where: {
        pageId,
        hidden: false,
        ...(query.holders === '1' && ex.authorized(page) ? { minimum: { [Op.gt]: 0 } } : {}),
        ...(ex.authorized(page) ? {} : { minimum: 0, kind: ['post', 'poll', 'event', 'qa'] }),
      },
      order: [['createdAt', 'DESC']],
      limit: 100,
    });
    const actions = await Action.findAll({
      where: { pageId, storyId: stories.map((s) => s.id) },
      order: [['createdAt', 'ASC']],
    });
    const rules = policy.read(page);
    const feed = stories.map((s) => {
      const { id, kind, title, createdAt } = s;
      const gate = policy.gate(rules, s, ex.authorized(page));
      if (!gate.active && !v.owner) return null;
      const meta = { id, kind, title, createdAt, ...gate, commentsEnabled: rules.comments };
      if (!policy.allowed(gate, v)) return { ...meta, title: '공개 조건이 있는 게시물', locked: true };
      const list = actions.filter((a) => a.storyId === id);
      const mine = list.find((a) => a.userId === user?.id && ['vote', 'join'].includes(a.kind));
      const viewComment = (a) => ({
        id: a.id,
        text: a.text,
        official: a.userId === page.ownerId,
        mine: a.userId === user?.id,
      });
      const replies = new Map();
      for (const a of list)
        if (a.kind.startsWith('reply:')) {
          const parent = a.kind.slice(6);
          if (!replies.has(parent)) replies.set(parent, []);
          replies.get(parent).push(viewComment(a));
        }
      return {
        ...meta,
        body: s.body,
        mime: s.mime,
        options: s.options,
        counts: s.options?.map(
          (_, i) => list.filter((a) => a.kind === 'vote' && a.text === String(i)).length,
        ),
        joined: list.filter((a) => a.kind === 'join').length,
        mine: mine?.text,
        comments:
          !rules.comments && !v.owner
            ? []
            : list
                .filter((a) => a.kind === 'comment')
                .map((a) => ({ ...viewComment(a), replies: replies.get(a.id) || [] })),
        hearts: list.filter((a) => a.kind === 'heart').length,
        liked: list.some((a) => a.kind === 'heart' && a.userId === user?.id),
        ...(v.owner ? { applicants: list.filter((a) => a.kind === 'join').map((a) => a.userId) } : {}),
      };
    });
    const rewards = await Entry.findAll({
      where: {
        pageId,
        [Op.or]: [{ kind: 'distribution' }, ...(user ? [{ kind: 'reward', userId: user.id }] : [])],
      },
      attributes: ['kind', 'gross', 'createdAt'],
      limit: 30,
      order: [['createdAt', 'DESC']],
    });
    let analytics;
    if (v.owner) {
      const users = await ex.holdings(page, {}, 0, now());
      const holders = [...users.values()].filter((h) => h.shares > 0);
      const month = new Date(now() + 9 * 3600000);
      const start = new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth(), 1) - 9 * 3600000);
      const where = { pageId, createdAt: { [Op.gte]: start }, kind: ['issue', 'buy'] };
      analytics = {
        income: (await Entry.sum('royalty', { where })) || 0,
        volume: (await Entry.sum('quantity', { where })) || 0,
        holders: holders.length,
        newHolders: holders.filter((h) => h.since >= +start).length,
        days: Math.floor(
          holders.reduce((n, h) => n + now() - h.since, 0) / Math.max(1, holders.length) / ex.day,
        ),
        tiers: rules.tiers.map((t) => holders.filter((h) => h.shares >= t.minimum).length),
      };
    }
    return {
      trading: ex.authorized(page),
      viewer: v,
      scheduled: v.owner ? await queue.list(user.id, pageId) : [],
      followers,
      analytics,
      policy: rules,
      feed: feed.filter(
        (t) => t && (query.holders !== '1' || (ex.authorized(page) && t.minimum && !t.locked && t.active)),
      ),
      rewards,
      rate: RATE,
      pool: m?.pool || 0,
      cycle: m?.cycle || 'month',
      since: m?.since,
      due: m?.due,
      perks: m?.perks || [],
      cap: m?.cap || 100,
    };
  });
  post('/:id/content-consent', async ({ params, user, body }, opt) => {
    const page = await pageFor(params.id, opt);
    check(
      page.ownerId === user.id && typeof body.enabled === 'boolean' && body.terms === 'content-v1',
      '인증 계정에서 콘텐츠 이용 범위를 확인하세요.',
      403,
    );
    check(!ex.authorized(page), '마켓 이용 기간에는 계약에 따른 게시 권한이 유지됩니다.', 409);
    await page.update({ info: { ...page.info, contentConsent: body.enabled } }, opt);
    await require('../models').PersonReview.create(
      {
        pageId: page.id,
        authorId: user.id,
        kind: 'content',
        state: body.enabled ? 'approved' : 'withdrawn',
        data: { terms: body.terms, enabled: body.enabled },
      },
      opt,
    );
    return {
      message: body.enabled ? '공식 소식과 팬 활동을 시작할 수 있어요.' : '공식 콘텐츠 공개를 중단했습니다.',
    };
  });
  post('/:id/follow', async ({ user, params }, opt) => {
    const page = await pageFor(params.id, opt);
    const enabled = !(await fans.stats(page, null, user.id, opt)).following;
    return fans.set(page, null, user, { kind: 'interest', enabled }, opt, check);
  });
  post('/:id/studio-policy', async ({ params, user, body }, opt) => {
    const page = await pageFor(params.id, opt);
    creator(page, user);
    const rules = policy.validate(page, body, check, ex.authorized(page));
    const before = policy.read(page);
    await page.update({ info: { ...page.info, studioPolicy: rules } }, opt);
    await require('../models').PersonReview.create(
      {
        pageId: page.id,
        authorId: user.id,
        kind: 'studio-policy',
        state: 'approved',
        data: { before, after: rules },
      },
      opt,
    );
    await fans.alert(page, '팬 공간의 공개 조건이 변경됐어요.', opt);
    return { message: '공개 설정을 저장했어요.', policy: rules };
  });
  post('/:id/settings', async ({ user, params, body }, opt) => {
    const page = await pageFor(params.id, opt);
    ownerOnly(page, user);
    const m = await ex.market(page, opt);
    await ex.advance(page, m, opt);
    check(body.rate === undefined || body.rate === RATE, '주주 환원율은 ' + RATE + '%로 고정돼요.');
    if (body.pay) {
      const amount = await ex.distribute(page, m, opt, now());
      check(amount, '지급할 적립금 또는 대상자가 없어요.');
      return { message: amount + ' PO를 보유 시간에 따라 지급했어요.' };
    }
    if (body.expand) {
      check(
        ['live', 'batch'].includes(ex.phase(page, m)) && page.issued === m.cap,
        '정규마켓에서 기존 발행분이 소진되어야 합니다.',
      );
      check(!m.expandedAt || now() - m.expandedAt >= 90 * ex.day, '90일에 한 번 추가 발행할 수 있어요.');
      const n = await Position.count({ where: { pageId: page.id, shares: { [Op.gt]: 0 } }, ...opt });
      const cap = ex.expansion(n, m.cap);
      check(cap > m.cap, '주주 수 기준 또는 발행 한도를 확인하세요.');
      const { PersonReview } = require('../models');
      const where = { pageId: page.id, authorId: user.id, state: 'pending', kind: 'expand' };
      check(!(await PersonReview.findOne({ where, ...opt })), '이미 신청했어요.', 409);
      await PersonReview.create({ ...where, data: { cap, pageName: page.name } }, opt);
      return { message: '추가 발행 심사 신청 완료 · 승인 후 총 ' + cap + '주' };
    }
    const { cycle, perks } = body;
    check(['month', 'quarter', 'manual'].includes(cycle), '지급 주기를 확인하세요.');
    check(
      Array.isArray(perks) &&
        perks.length <= 6 &&
        perks.every((s) => typeof s === 'string' && s.length <= 100),
      '혜택은 각 100자 이내로 입력하세요.',
    );
    check(!m.pool || cycle === m.cycle, '누적분 지급 후 주기를 바꾸세요.');
    await m.update({ cycle, perks, due: ex.periodEnd(cycle) }, opt);
    return { message: '지급 주기와 혜택을 저장했어요.' };
  });
  async function publish({ params, user, body, file }, opt, revision) {
    const page = await pageFor(params.id, opt);
    creator(page, user);
    const minimum = Number(body.minimum || 0),
      days = Number(body.days || 0);
    check(
      [minimum, days].every((n) => Number.isInteger(n) && n >= 0 && n <= 5000) && (!days || minimum),
      '보유 수량과 기간을 확인하세요.',
    );
    const kind = body.kind || 'post';
    check(['post', 'poll', 'event', 'live', 'qa', 'goods'].includes(kind), '지원하지 않는 형식입니다.');
    check(
      ex.authorized(page) || (!minimum && ['post', 'poll', 'event', 'qa'].includes(kind)),
      '발행 전에는 일반 소식과 팬 활동만 가능합니다.',
      403,
    );
    const rules = policy.read(page);
    const gate = policy.gate(
      rules,
      { kind, minimum, days, followers: String(body.followers) === 'true' },
      ex.authorized(page),
    );
    check(gate.active, '사용할 기능과 주주라운지 공개 설정을 확인하세요.', 403);
    if (body.holderOnly === true || body.holderOnly === 'true') {
      check(
        kind === 'post' && gate.minimum > 0 && ex.authorized(page),
        '주주 전용으로만 게시할 수 있어요.',
        403,
      );
      check(
        String(body.revision) === String(rules.revision),
        '공개 설정이 변경됐어요. 다시 확인해 주세요.',
        409,
      );
    }
    const title = kind === 'post' && !body.title ? (file ? '사진·영상' : '근황') : clean(body.title, 100);
    const caption = kind === 'post' && file && !body.body ? '' : body.body;
    const options =
      kind === 'poll'
        ? clean(body.options, 600)
            .split('\n')
            .map((s) => clean(s, 80))
        : null;
    if (options) check(options.length >= 2 && options.length <= 8, '선택지는 2~8개입니다.');
    const mime = file && signature(file.buffer);
    check(!file || mime, 'JPEG, PNG, MP4, WebM, MP3, M4A 파일만 가능합니다.');
    if (revision !== undefined) check(revision === rules.revision, '공개 설정이 변경됐어요.', 409);
    if (body.publishAt) {
      check(!file, '첨부 파일은 즉시 발행만 가능합니다.');
      const draft = {
        kind,
        title,
        body: ['live', 'goods'].includes(kind) ? link(body.body) : clean(body.body, 5000),
        options: options?.join('\n'),
        minimum,
        days,
        followers: String(body.followers) === 'true',
      };
      return queue.add(user.id, page.id, draft, body.publishAt, rules.revision, opt);
    }
    const story = await Story.create(
      {
        pageId: page.id,
        title,
        body: ['live', 'goods'].includes(kind)
          ? link(body.body)
          : caption === '' && file && kind === 'post'
            ? ''
            : clean(caption, 5000),
        kind,
        minimum: gate.minimum,
        days,
        followers: gate.followers,
        options,
        mime,
      },
      opt,
    );
    if (file) await Asset.create({ id: story.id, bytes: file.buffer }, opt);
    if (!gate.minimum) await fans.alert(page, '새 공식 소식이 게시됐어요.', opt);
    else {
      const holdings = await ex.holdings(page, opt, 0, now());
      await fans.alert(page, '주주라운지에 새 글이 올라왔어요.', opt, false, (id) => {
        const h = holdings.get(id);
        return (
          h &&
          h.since != null &&
          policy.allowed(gate, {
            shares: h.shares,
            days: Math.floor((now() - h.since) / ex.day),
            member: true,
            following: true,
          })
        );
      });
    }
    return { message: '게시했어요.', id: story.id };
  }
  queue.bindPublisher(publish);
  post('/:id/schedule-cancel', async ({ params, user, body }, opt) =>
    queue.cancel(user.id, params.id, body.id, opt),
  );
  post('/:id/stories', publish);
  router.post(
    '/:id/upload',
    auth,
    async (req, res, next) => {
      try {
        creator(await pageFor(req.params.id, {}), req.user);
        upload(req, res, (err) =>
          err || !req.file ? res.status(400).json({ error: '16MB 이하 파일 한 개를 선택하세요.' }) : next(),
        );
      } catch (e) {
        res.status(e.status || 500).json({ error: '업로드 권한을 확인하세요.' });
      }
    },
    route(publish, true),
  );
  const storyFor = async (params, userId, opt) => {
    const page = await pageFor(params.id, opt);
    check(content(page), '공식 소식이 비공개 상태입니다.', 403);
    const s = await Story.findOne({ where: { id: params.story, pageId: page.id, hidden: false }, ...opt });
    check(
      s && (ex.authorized(page) || (!s.minimum && ['post', 'poll', 'event', 'qa'].includes(s.kind))),
      '게시물이 없습니다.',
      404,
    );
    const v = await viewer(page, userId, opt);
    const rules = policy.read(page);
    check(policy.allowed(policy.gate(rules, s, ex.authorized(page)), v), '공개 조건을 확인하세요.', 403);
    return { s, v, rules };
  };
  post('/:id/stories/:story', async ({ params, user, body }, opt) => {
    const { s, v, rules } = await storyFor(params, user.id, opt);
    const { kind } = body;
    if (kind === 'heart') {
      const where = { storyId: s.id, userId: user.id, kind };
      if (body.enabled === true)
        await Action.findOrCreate({
          where,
          defaults: { pageId: s.pageId, uniqueKey: 'heart:' + s.id + ':' + user.id, text: '♥' },
          ...opt,
        });
      else if (body.enabled === false) await Action.destroy({ where, ...opt });
      else check(false, '공감 여부를 선택하세요.');
      return { message: '반영했어요.' };
    }
    check(!['reply', 'comment'].includes(kind) || rules.comments, '댓글이 닫혀 있어요.', 403);
    if (kind === 'hide') {
      check(v.owner, '본인만 삭제 가능합니다.', 403);
      await s.update({ hidden: true }, opt);
      await Asset.destroy({ where: { id: s.id }, ...opt });
      return { message: '삭제했어요.' };
    }
    if (kind === 'reply') {
      check(
        typeof body.parent === 'string' &&
          (await Action.findOne({ where: { storyId: s.id, id: body.parent, kind: 'comment' }, ...opt })),
        '삭제된 댓글입니다.',
        404,
      );
      await Action.create(
        {
          pageId: s.pageId,
          storyId: s.id,
          userId: user.id,
          kind: 'reply:' + body.parent,
          text: clean(body.text, 400),
        },
        opt,
      );
      return { message: '답글을 등록했어요.' };
    }
    if (kind === 'remove') {
      check(typeof body.id === 'string', '댓글을 확인하세요.');
      const a = await Action.findOne({
        where: {
          id: body.id,
          storyId: s.id,
          [Op.or]: [{ kind: 'comment' }, { kind: { [Op.like]: 'reply:%' } }],
        },
        ...opt,
      });
      check(a && (a.userId === user.id || v.owner), '삭제 권한이 없어요.', 403);
      if (a.kind === 'comment')
        await Action.destroy({ where: { storyId: s.id, kind: 'reply:' + a.id }, ...opt });
      await a.destroy(opt);
      return { message: '댓글 삭제 완료' };
    }
    const text = kind === 'comment' ? clean(body.text, 400) : String(body.text ?? '신청');
    check(
      kind === 'comment' ||
        (kind === 'vote' && s.kind === 'poll' && s.options.some((_, i) => String(i) === text)) ||
        (kind === 'join' && s.kind === 'event' && text === '신청'),
      '응답을 확인하세요.',
    );
    await Action.create(
      {
        userId: user.id,
        storyId: s.id,
        pageId: s.pageId,
        kind,
        text,
        uniqueKey: kind === 'comment' ? null : s.id + ':' + user.id,
      },
      opt,
    );
    return { message: '등록했어요.' };
  });
  get('media/:story', async ({ params, user }) => {
    const { s } = await storyFor(params, user?.id, {});
    check(s.mime, '첨부 파일이 없습니다.', 404);
    const ticket = jwt.sign({ viewer: user?.id || null, asset: s.id }, mediaKey(), {
      audience: 'person-media',
      expiresIn: '5m',
    });
    return { ticket };
  });
  router.get('/:id/file/:story', optionalAuth, async (req, res) => {
    try {
      check(!economy.enabled() || req.baseUrl === '/api/virtual/people', '가상 모드 전용', 403);
      const claims = jwt.verify(req.query.ticket, mediaKey(), { audience: 'person-media' });
      check(claims.asset === req.params.story, '파일이 일치하지 않습니다.', 403);
      check(!claims.viewer || claims.viewer === req.user?.id, '시청 계정을 확인하세요.', 403);
      const { s } = await storyFor(req.params, claims.viewer || undefined, {});
      const asset = await Asset.findByPk(s.id);
      const bytes = asset.bytes,
        n = bytes.length;
      res.set({
        'Content-Type': s.mime,
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
        'Accept-Ranges': 'bytes',
        'Content-Security-Policy': "default-src 'none'; media-src 'self'",
      });
      if (req.headers.range) {
        const range = req.range(n);
        if (!Array.isArray(range) || range.length !== 1) return res.status(416).end();
        const { start, end } = range[0];
        res.status(206).set('Content-Range', 'bytes ' + start + '-' + end + '/' + n);
        return res.end(bytes.subarray(start, end + 1));
      }
      res.end(bytes);
    } catch (e) {
      res.status(403).end();
    }
  });
};
