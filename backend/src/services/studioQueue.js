const { randomUUID } = require('crypto');
const { FanEvent, User, AccountRestriction } = require('../models');
const transaction = require('./tradingTransaction');
const { Op } = require('sequelize');
const { check } = require('./personExchange');
const kind = 'studioPending';
const failed = 'studioStopped';
let publish,
  timer,
  busy = false;

async function add(userId, pageId, draft, at, revision, opt) {
  check(
    Number.isSafeInteger(at) && at >= Date.now() + 60000 && at <= Date.now() + 30 * 86400000,
    '예약 시간은 1분 뒤부터 30일 이내로 선택하세요.',
  );
  check(
    (await FanEvent.count({ where: { userId, kind: [kind, failed] }, ...opt })) < 30,
    '예약 목록을 정리해 주세요.',
  );
  const row = await FanEvent.create(
    {
      userId,
      pageId,
      kind,
      key: 'draft:' + randomUUID(),
      day: Math.floor(at / 60000),
      data: { draft, at, revision },
    },
    opt,
  );
  return { message: '발행을 예약했어요.', id: row.id };
}
async function list(userId, pageId) {
  const rows = await FanEvent.findAll({
    where: { userId, pageId, kind: [kind, failed] },
    order: [['day', 'ASC']],
  });
  return rows.map((r) => ({ id: r.id, title: r.data.draft.title, at: r.data.at, failed: r.kind === failed }));
}
async function cancel(userId, pageId, id, opt) {
  check(
    typeof id === 'string' &&
      !!(await FanEvent.destroy({ where: { userId, pageId, id, kind: [kind, failed] }, ...opt })),
    '예약을 찾을 수 없어요.',
    404,
  );
  return { message: '목록에서 삭제했어요.' };
}
async function tick() {
  if (busy || !publish) return;
  busy = true;
  try {
    const rows = await FanEvent.findAll({
      where: { kind, day: { [Op.lte]: Math.floor(Date.now() / 60000) } },
      attributes: ['id'],
      order: [['day', 'ASC']],
      limit: 25,
    });
    for (const { id } of rows) {
      const t = await transaction(),
        opt = { transaction: t };
      try {
        const r = await FanEvent.findOne({ where: { id, kind }, ...opt });
        if (r && r.data.at <= Date.now()) {
          const user = await User.findByPk(r.userId, opt);
          check(
            user && !(await AccountRestriction.findByPk(r.userId, opt))?.active,
            '계정 상태 확인이 필요합니다.',
            403,
          );
          await publish({ params: { id: r.pageId }, user, body: r.data.draft }, opt, r.data.revision);
          await r.destroy(opt);
        }
        await t.commit();
      } catch (e) {
        if (!t.finished) await t.rollback();
        if (!(e.status >= 400 && e.status < 500)) {
          console.error('studio publication deferred', e.name);
          continue;
        }
        const stop = await transaction();
        try {
          await FanEvent.update({ kind: failed }, { where: { id, kind }, transaction: stop });
          await stop.commit();
        } catch (err) {
          if (!stop.finished) await stop.rollback();
          throw err;
        }
      }
    }
  } finally {
    busy = false;
  }
}
function start() {
  if (!timer)
    timer = setInterval(() => tick().catch((e) => console.error('studio scheduler', e.name)), 15000).unref();
}
module.exports = {
  add,
  list,
  cancel,
  tick,
  start,
  bindPublisher(fn) {
    publish = fn;
  },
};
