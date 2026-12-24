const { Op } = require('sequelize');
const {
  MarketMessage: Msg,
  PersonAsset: Asset,
  PersonAction: Action,
  User,
  PersonReview: Review,
} = require('../models');
const policy = require('../services/studioPolicy');
const ex = require('../services/personExchange');
const games = require('../services/fanGames');
const { headlines } = require('../services/fanNews');
const upload = require('multer')({
  storage: require('multer').memoryStorage(),
  limits: { fileSize: 4 * 1024 * 1024, files: 1, fields: 3, fieldSize: 600 },
}).single('photo');
const sections = ['chat', 'guest', 'album', 'quiz', 'predict', 'news'];
const newest = [
  ['createdAt', 'DESC'],
  ['id', 'DESC'],
];
const symbol = (page) => 'club:' + page.id;
const admin = (user) => user?.role === 'admin';
const manager = (page, user) => admin(user) || (!!user && page.ownerId === user.id);
const kindOf = (row) => (row.kind === 'pending' ? 'album' : row.kind.replace(/^flag-/, ''));
module.exports = ({ router, get, post, route, auth, viewer, pageFor, clean, check }) => {
  const sharedPage = require('../services/requestBatch').grouped((id) => pageFor(id, {}));
  router.post(
    '/:id/club/chat',
    auth,
    route(({ params, user, body }) => {
      const text = clean(body.text, 250);
      check(!/https?:\/\/|www\./i.test(text), '팬 메시지에는 외부 링크를 넣을 수 없어요.');
      check(
        body.key === undefined || (typeof body.key === 'string' && /^[a-z0-9-]{12,80}$/i.test(body.key)),
        '요청 번호를 확인하세요.',
      );
      const uniqueKey = body.key ? 'chat:' + params.id + ':' + user.id + ':' + body.key : null;
      return require('../services/fanWrites').chat({
        pageId: params.id,
        userId: user.id,
        text,
        viewer,
        uniqueKey,
      });
    }),
  );
  async function context(params, user, opt, section) {
    const page = opt.transaction ? await pageFor(params.id, opt) : await sharedPage(params.id);
    const rules = policy.read(page),
      trading = ex.authorized(page);
    if (
      section &&
      rules.features[section] === 'public' &&
      policy.gate(rules, { kind: section }, trading).active
    )
      return { page, trading };
    const v = await viewer(page, user?.id, opt);
    const access = {};
    for (const kind of sections) {
      const gate = policy.gate(rules, { kind }, trading);
      access[kind] = !gate.active ? 'off' : policy.allowed(gate, v) ? 'open' : 'locked';
    }
    if (section)
      check(access[section] === 'open', '이 기능은 닫혀 있거나 공개 조건을 충족하지 않았습니다.', 403);
    return { page, v, access, trading };
  }

  get('club', async ({ params, user }) => {
    const { page, v, access, trading } = await context(params, user, {});
    const where = { symbol: symbol(page), userId: user?.id };
    const earned = [];
    if (user) {
      const entries = await Action.findAll({
        where: {
          userId: user.id,
          pageId: page.id,
          [Op.or]: ['quiz:', 'daily:', 'predict:'].map((prefix) => ({ kind: { [Op.like]: prefix + '%' } })),
        },
        attributes: ['kind', 'text'],
        raw: true,
      });
      const types = await Msg.findAll({
        where: { ...where, kind: ['album', 'chat', 'guest'] },
        attributes: ['kind'],
        group: ['kind'],
        raw: true,
      });
      const marked = (k) => types.some((r) => r.kind === k);
      const count = (k) => entries.filter((r) => r.kind.startsWith(k + ':')).length;
      if (v.following) earned.push('첫 관심');
      if (count('daily')) earned.push('첫 투표');
      if (count('daily') >= 7) earned.push('일곱 번의 응원');
      if (count('predict')) earned.push('예측 도전자');
      if (
        entries.some((r) => {
          if (!r.kind.startsWith('quiz:')) return false;
          const x = JSON.parse(r.text);
          return x.choice === x.correct;
        })
      )
        earned.push('퀴즈 정답자');
      if (marked('guest')) earned.push('응원 메신저');
      if (marked('chat')) earned.push('대화의 시작');
      if (marked('album')) earned.push('사진 기록가');
    }
    return {
      access,
      earned,
      manager: manager(page, user),
      logged: !!user,
      card:
        trading && v.shares > 0
          ? {
              name: page.name,
              level: v.level,
              shares: v.shares,
              days: v.days,
              code: page.info.catalogCode || page.id.slice(0, 8),
            }
          : null,
    };
  });
  router.post(
    '/:id/try-quiz',
    route(async ({ params, body }) => {
      const { page } = await context(params, null, {}, 'quiz');
      const result = await games.play(page, null, 'quiz', null, {}, check);
      check(result.date === body.date && result.version === body.version, '문제가 변경됐어요.', 409);
      check(Number.isInteger(body.choice) && result.options[body.choice], '선택지를 확인하세요.');
      const { correct, source } = games.trialQuiz(page, games.today());
      return { ...result, choice: body.choice, correct, source };
    }),
  );
  get('club/:section', async ({ params, user }) => {
    const kind = params.section;
    if (kind === 'review') {
      const page = await pageFor(params.id, {});
      check(manager(page, user), '검수 권한이 없어요.', 403);
      return list(page, user, ['pending', 'flag-chat', 'flag-guest', 'flag-album']);
    }
    const { page } = await context(params, user, {}, kind);
    if (kind === 'news') {
      const updates = await Review.findAll({
        where: { pageId: page.id, kind: 'event', state: 'approved' },
        order: newest,
        limit: 5,
      });
      const records = updates.map((r) => ({
        title: r.data.title,
        date: r.data.date,
        url: r.data.source,
        source: '승인된 활동 기록',
      }));
      try {
        return { ...(await headlines(page)), records };
      } catch {
        return { items: [], records, unavailable: true };
      }
    }
    if (['quiz', 'predict'].includes(kind)) return games.play(page, user?.id, kind, null, {}, check);
    return list(page, user, [kind]);
  });
  async function list(page, user, kinds) {
    const where = { symbol: symbol(page), kind: kinds };
    const rows = await Msg.findAll({ where, order: newest, limit: kinds.includes('chat') ? 60 : 24 });
    if (kinds[0] === 'album' && user)
      rows.unshift(
        ...(await Msg.findAll({
          where: { symbol: symbol(page), kind: 'pending', userId: user.id },
          order: newest,
          limit: 10,
        })),
      );
    const reasons = new Map();
    if (kinds.includes('flag-chat')) {
      const reports = await Review.findAll({
        where: { pageId: page.id, kind: 'club-report' },
        order: newest,
        limit: 200,
      });
      for (const r of reports) if (!reasons.has(r.data.item)) reasons.set(r.data.item, r.data.reason);
    }
    const names = new Map(
      (
        await User.findAll({
          where: { id: [...new Set(rows.map((r) => r.userId))] },
          attributes: ['id', 'username'],
        })
      ).map((u) => [u.id, u.username]),
    );
    return {
      rows: rows.map((r) => ({
        id: r.id,
        kind: r.kind,
        text: r.body,
        date: r.createdAt,
        author: names.get(r.userId) || '탈퇴 회원',
        mine: r.userId === user?.id,
        photo: kindOf(r) === 'album',
        reason: reasons.get(r.id),
      })),
    };
  }
  post('/:id/save-trial', async ({ params, user, body }, opt) => {
    const { page } = await context(params, user, opt, 'quiz');
    const day = games.today(),
      kind = 'trial:' + day;
    const prompt = games.trialQuiz(page, day);
    check(
      body.date === new Date(day * 86400000).toISOString().slice(0, 10) && page.version === body.version,
      '체험 기간이 끝났어요.',
      409,
    );
    check(Number.isInteger(body.choice) && prompt.options[body.choice], '선택지를 확인하세요.');
    const [record] = await Action.findOrCreate({
      where: { uniqueKey: [kind, page.id, user.id].join(':') },
      defaults: {
        kind,
        userId: user.id,
        pageId: page.id,
        text: JSON.stringify({ choice: body.choice, correct: prompt.correct }),
      },
      ...opt,
    });
    const saved = JSON.parse(record.text);
    return { hit: saved.choice === saved.correct };
  });
  post('/:id/club/:section', async ({ params, user, body }, opt) => {
    const kind = params.section;
    check(['guest', 'quiz', 'predict'].includes(kind), '요청을 확인하세요.');
    const { page } = await context(params, user, opt, kind);
    if (['quiz', 'predict'].includes(kind)) return games.play(page, user.id, kind, body, opt, check);
    const text = clean(body.text, 500);
    check(!/https?:\/\/|www\./i.test(text), '팬 메시지에는 외부 링크를 넣을 수 없어요.');
    const where = { symbol: symbol(page), kind, userId: user.id };
    const recent = await Msg.count({
      where: {
        userId: user.id,
        kind: ['chat', 'guest', 'flag-chat', 'flag-guest'],
        createdAt: { [Op.gt]: new Date(Date.now() - 60000) },
      },
      ...opt,
    });
    check(recent < 20, '잠시 후 다시 작성해 주세요.', 429);
    const last = await Msg.findOne({ where, order: newest, ...opt });
    check(!last || Date.now() - last.createdAt >= 30000, '잠시 후 다시 작성해 주세요.', 429);
    await Msg.create({ ...where, body: text }, opt);
    return { message: '등록했어요.' };
  });
  post('/:id/club/items/:item', async ({ params, user, body }, opt) => {
    const page = await pageFor(params.id, opt);
    const row = await Msg.findOne({ where: { symbol: symbol(page), id: params.item }, ...opt });
    check(row, '게시물을 찾을 수 없습니다.', 404);
    const kind = kindOf(row);
    if (body.action === 'remove') {
      check(row.userId === user.id || manager(page, user), '삭제 권한이 없습니다.', 403);
      if (kind === 'album') await Asset.destroy({ where: { id: row.id }, ...opt });
      await row.destroy(opt);
    } else if (body.action === 'report') {
      await context(params, user, opt, kind);
      check(row.kind === kind && user.id !== row.userId, '신고할 수 없는 게시물입니다.', 409);
      await row.update({ kind: 'flag-' + kind }, opt);
      await Review.create(
        {
          pageId: page.id,
          authorId: user.id,
          kind: 'club-report',
          state: 'received',
          data: { item: row.id, reason: clean(body.reason, 200) },
        },
        opt,
      );
    } else {
      check(manager(page, user) && row.userId !== user.id, '다른 검수자의 확인이 필요합니다.', 403);
      check(body.action === 'approve' && row.kind !== kind, '검수 대상이 아닙니다.', 409);
      await row.update({ kind }, opt);
    }
    if (body.action !== 'report')
      await Review.create(
        {
          pageId: page.id,
          authorId: user.id,
          kind: 'club-moderation',
          state: body.action,
          data: { item: row.id },
        },
        opt,
      );
    return { message: body.action === 'report' ? '검수 전까지 숨겼어요.' : '처리했어요.' };
  });
  router.post(
    '/:id/club-photo',
    auth,
    (req, res, next) =>
      upload(req, res, async (err) => {
        if (err || !req.file) return res.status(400).json({ error: '4MB 이하 사진 한 장을 선택하세요.' });
        try {
          check(req.body.rights === 'yes', '게시 권한을 확인하세요.');
          await context(req.params, req.user, {}, 'album');
          const sharp = require('sharp');
          const img = sharp(req.file.buffer, { limitInputPixels: 16000000 });
          const info = await img.metadata();
          check(['jpeg', 'png', 'webp'].includes(info.format) && !info.pages, '정지 사진을 선택하세요.');
          req.normalized = await img
            .resize(1440, 1440, { fit: 'inside', withoutEnlargement: true })
            .rotate()
            .webp({ quality: 82 })
            .toBuffer();
          check(req.normalized.length <= 1024 * 1024, '변환된 사진이 1MB를 초과해요.');
          next();
        } catch (e) {
          res.status(e.status || 400).json({ error: e.status ? e.message : '사진 형식을 확인하세요.' });
        }
      }),
    route(async (req, opt) => {
      const { page } = await context(req.params, req.user, opt, 'album');
      const where = { symbol: symbol(page), userId: req.user.id };
      const count = await Msg.count({
        where: {
          userId: req.user.id,
          kind: ['pending', 'album', 'flag-album'],
          createdAt: { [Op.gte]: new Date(Date.now() - ex.day) },
        },
        ...opt,
      });
      check(count < 3, '사진은 하루에 세 장까지 올릴 수 있어요.', 429);
      const row = await Msg.create({ ...where, kind: 'pending', body: clean(req.body.caption, 120) }, opt);
      await Asset.create({ id: row.id, bytes: req.normalized }, opt);
      return { id: row.id, message: '검수 후 사진첩에 공개됩니다.' };
    }, true),
  );
  get('club/photo/:item', async ({ params, user }) => {
    const page = await pageFor(params.id, {});
    const row = await Msg.findOne({
      where: { symbol: symbol(page), id: params.item, kind: ['pending', 'album', 'flag-album'] },
    });
    check(row, '사진이 없습니다.', 404);
    if (row.kind === 'album') await context(params, user, {}, 'album');
    else check(manager(page, user) || row.userId === user?.id, '검수 중입니다.', 403);
    const asset = await Asset.findByPk(row.id);
    check(asset, '사진이 없습니다.', 404);
    return { url: 'data:image/webp;base64,' + asset.bytes.toString('base64') };
  });
};
