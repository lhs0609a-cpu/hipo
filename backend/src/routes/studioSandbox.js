const { StudioRecord: Record } = require('../models');
const ex = require('../services/personExchange');
const enabled = () =>
  process.env.NODE_ENV === 'test' ||
  (process.env.NODE_ENV === 'development' && process.env.STUDIO_SANDBOX === 'true');
const active = (r) =>
  ['captured', 'settled'].includes(r.state) && (!r.expiresAt || +r.expiresAt > Date.now());
async function journal(order, state, opt, actor = null) {
  const accounts = {
    captured: ['buyer', 'escrow'],
    cancelled: ['escrow', 'buyer'],
    settled: ['escrow', 'creator'],
  };
  const [from, to] = accounts[state];
  const { id, pageId, userId, amount } = order;
  await Record.create(
    {
      pageId,
      userId,
      kind: 'journal',
      state,
      productId: id,
      amount,
      reviewerId: actor,
      requestId: 'journal:' + state + ':' + id,
      content: JSON.stringify({ from, to }),
    },
    opt,
  );
}
async function mine(userId, offset) {
  if (!enabled()) return null;
  return Record.findAndCountAll({
    where: { kind: 'order', userId },
    attributes: ['id', 'state', 'amount', 'createdAt', 'expiresAt'],
    order: [
      ['createdAt', 'DESC'],
      ['id', 'ASC'],
    ],
    limit: 50,
    offset,
  });
}
async function dashboard(page, user, opt) {
  if (!enabled() || !user || !ex.authorized(page)) return null;
  const owner = page.ownerId === user.id;
  const rows = await Record.findAll({
    where: { pageId: page.id, kind: ['order', 'exclusive', 'membership', 'brand'] },
    order: [['createdAt', 'DESC']],
    ...opt,
  });
  const orders = rows.filter(
    (r) => r.kind === 'order' && (owner || r.userId === user.id || user.role === 'admin'),
  );
  const products = rows
    .filter((r) => ['membership', 'exclusive'].includes(r.kind))
    .map((r) => {
      const unlocked = owner || orders.some((o) => o.productId === r.id && o.userId === user.id && active(o));
      return {
        id: r.id,
        title: r.title,
        kind: r.kind,
        amount: r.amount,
        content: unlocked ? r.content : null,
      };
    });
  const proposals = rows.filter((r) => r.kind === 'brand' && (owner || r.userId === user.id));
  const sum = (state) => orders.filter((o) => o.state === state).reduce((n, o) => n + o.amount, 0);
  return {
    products,
    proposals,
    orders: orders.map((o) => ({
      id: o.id,
      title: o.title,
      state: o.state,
      amount: o.amount,
      expiresAt: o.expiresAt,
      mine: o.userId === user.id,
    })),
    owner,
    admin: user.role === 'admin',
    pending: sum('captured'),
    settled: sum('settled'),
  };
}
function mount({ post, pageFor, check, clean }) {
  post('/:id/sandbox', async ({ params, user, body }, opt) => {
    check(enabled(), '사용할 수 없습니다.', 404);
    const page = await pageFor(params.id, opt, false);
    const pageId = page.id,
      userId = user.id,
      owner = page.ownerId === userId;
    const { action, id } = body;
    if (action !== 'cancel') ex.requireAccess(page);
    let row;
    if (['membership', 'exclusive', 'brand'].includes(action)) {
      check(action === 'brand' ? !owner : owner, '권한이 없습니다.', 403);
      const amount = body.amount;
      check(Number.isSafeInteger(amount) && amount > 0 && amount <= 10000000, '테스트 금액을 확인하세요.');
      row = await Record.create(
        {
          pageId,
          userId,
          kind: action,
          title: clean(body.title, 80),
          content: clean(body.content, 4000),
          amount,
          state: action === 'brand' ? 'proposed' : 'open',
        },
        opt,
      );
    } else {
      check(typeof id === 'string' && /^[a-f0-9-]{36}$/i.test(id), '요청 ID를 확인하세요.');
      row = await Record.findOne({ where: { id, pageId }, ...opt });
      check(row, '항목이 없습니다.', 404);
      if (action === 'buy') {
        check(
          !owner && row.state === 'open' && ['membership', 'exclusive'].includes(row.kind),
          '구매할 수 없습니다.',
          403,
        );
        check(
          typeof body.key === 'string' && /^[a-z0-9-]{12,80}$/i.test(body.key),
          '주문 번호를 확인하세요.',
        );
        const previous = await Record.findAll({ where: { pageId, userId, productId: id }, ...opt });
        check(!previous.some(active), '이미 이용 중입니다.', 409);
        row = await Record.create(
          {
            pageId,
            userId,
            productId: id,
            kind: 'order',
            state: 'captured',
            amount: row.amount,
            title: row.title,
            requestId: userId + ':' + body.key,
            expiresAt: row.kind === 'membership' ? new Date(Date.now() + 30 * ex.day) : null,
          },
          opt,
        );
        await journal(row, 'captured', opt);
      } else if (['accept', 'decline'].includes(action)) {
        check(owner && row.kind === 'brand' && row.state === 'proposed', '처리할 수 없는 제안입니다.', 409);
        await row.update({ state: action === 'accept' ? 'accepted' : 'declined', reviewerId: userId }, opt);
      } else {
        check(row.kind === 'order' && row.state === 'captured', '처리할 수 없는 주문입니다.', 409);
        check(
          action === 'cancel'
            ? row.userId === userId
            : action === 'settle' && user.role === 'admin' && !owner && row.userId !== userId,
          '권한이 없습니다.',
          403,
        );
        const state = action === 'cancel' ? 'cancelled' : 'settled';
        const receipt = await Record.findOne({
          where: { kind: 'journal', productId: id, state: 'captured', pageId, userId: row.userId },
          ...opt,
        });
        if (action === 'settle') check(receipt?.amount === row.amount, '모의 수납 내역을 대조하세요.', 409);
        if (receipt) await journal(row, state, opt, userId);
        await row.update({ state, reviewerId: userId }, opt);
      }
    }
    return {
      id: row.id,
      state: row.state,
      message: '모의 처리를 완료했습니다. 실제 금액은 이동하지 않습니다.',
    };
  });
}
async function cancelOutstanding(pageId, opt) {
  if (!enabled()) return;
  const open = await Record.findAll({ where: { pageId, kind: 'order', state: 'captured' }, ...opt });
  for (const order of open) {
    if (await Record.count({ where: { kind: 'journal', productId: order.id, state: 'captured' }, ...opt }))
      await journal(order, 'cancelled', opt);
  }
  await Record.update(
    { state: 'cancelled' },
    { where: { pageId, kind: 'order', state: 'captured' }, ...opt },
  );
}
module.exports = { mine, mount, dashboard, cancelOutstanding, enabled };
