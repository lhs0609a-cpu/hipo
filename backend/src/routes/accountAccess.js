const router = require('express').Router();
const bcrypt = require('bcryptjs');
const { createHash, randomBytes, randomUUID } = require('node:crypto');
const { Op } = require('sequelize');
const db = require('../models');
const auth = require('../middleware/auth');
const begin = require('../services/tradingTransaction');
const { verifyCode } = require('../services/loginChallenge');
const { disconnectAccount } = require('../config/socket');

router.use((req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
router.use(require('express-rate-limit').rateLimit({
  windowMs: 15 * 60 * 1000, limit: 20, standardHeaders: true, legacyHeaders: false,
  message: { error: '요청이 많아요. 15분 후 다시 시도해 주세요.' },
}));
const digest = code => createHash('sha256').update(code).digest('hex');
const invalid = { error: '복구 코드가 올바르지 않거나 만료됐어요.' };
const reject = (status, error) => ({ status, body: { error } });
const confirmed = (body, disconnect) => ({ status: 200, body, disconnect });

// Commit failed OTP counters as well. Unexpected failures roll back all changes.
function atomic(action) {
  return async (req, res) => {
    let transaction;
    try {
      transaction = await begin();
      const result = await action(req, transaction);
      await transaction.commit();
      if (result.disconnect) disconnectAccount(result.disconnect);
      res.status(result.status).json(result.body);
    } catch (error) {
      if (transaction && !transaction.finished) await transaction.rollback();
      console.error('Account operation failed', error.name);
      res.status(500).json({ error: '계정 처리를 완료하지 못했어요.' });
    }
  };
}

const google = require('../services/googleReauth');
const enabled = () => Boolean(require('../config/passport')._strategy('google'));
router.get('/methods', auth, async (req, res, next) => {
  try {
    res.json({ google: enabled() && !!await db.GoogleLink.findByPk(req.user.id, { attributes: ['userId'] }) });
  } catch (error) { next(error); }
});
router.post('/google-start', auth, (req, res, next) => enabled()
  ? google.start(req, res, next) : res.status(503).json({ error: 'Google 인증을 사용할 수 없어요.' }));

function reauthenticate(action) {
  return async (req, res) => {
    const { password, code } = req.body || {};
    const useGoogle = req.body?.googleProof !== undefined;
    if (!useGoogle && (typeof password !== 'string' || !password || !await bcrypt.compare(password, req.user.password)))
      return res.status(400).json({ error: '현재 비밀번호를 확인해 주세요.' });
    return atomic(async (_, transaction) => {
      const user = await db.User.findByPk(req.user.id, { transaction, lock: transaction.LOCK.UPDATE });
      if (!user || user.closedAt || user.sessionVersion !== req.user.sessionVersion || user.password !== req.user.password)
        return reject(401, '다시 로그인해 주세요.');
      if (useGoogle && (!enabled() || !await google.consume(req, transaction)))
        return reject(400, 'Google 확인 코드를 다시 발급해 주세요.');
      if (user.twoFactorEnabled && (!user.twoFactorSecret || !await verifyCode(user, code, transaction)))
        return reject(400, '인증 앱의 새 6자리 코드를 입력해 주세요.');
      return action(user, req.body, transaction);
    })(req, res);
  };
}

router.post('/recovery-code', auth, reauthenticate(async (user, body, transaction) => {
  const code = randomBytes(20).toString('hex');
  const expiresAt = new Date(Date.now() + 365 * 86400000);
  await db.AccountRecovery.upsert({ userId: user.id, digest: digest(code), expiresAt }, { transaction });
  return confirmed({ code: code.match(/.{5}/g).join('-'), expiresAt });
}));

router.post('/reset', async (req, res) => {
  const { recoveryCode, newPassword } = req.body || {};
  const code = typeof recoveryCode === 'string' ? recoveryCode.replace(/[-\s]/g, '').toLowerCase() : '';
  if (!/^[a-f0-9]{40}$/.test(code)) return res.status(400).json(invalid);
  if (typeof newPassword !== 'string' || newPassword.trim().length < 10 || Buffer.byteLength(newPassword) > 72)
    return res.status(400).json({ error: '새 비밀번호는 10자 이상, 72바이트 이하로 입력해 주세요.' });
  const hash = digest(code);
  try {
    const record = await db.AccountRecovery.findOne({ where: { digest: hash } });
    if (!record || record.expiresAt <= new Date()) return res.status(400).json(invalid);
    const password = await bcrypt.hash(newPassword, 10);
    return atomic(async (_, transaction) => {
      const user = await db.User.findByPk(record.userId, { transaction, lock: transaction.LOCK.UPDATE });
      if (!user || user.closedAt || !await db.AccountRecovery.destroy({
        where: { userId: user.id, digest: hash, expiresAt: { [Op.gt]: new Date() } }, transaction,
      })) return reject(400, invalid.error);
      await user.update({ password, sessionVersion: user.sessionVersion + 1,
        pushToken: null, pushPlatform: null, biometricEnabled: false }, { transaction });
      return confirmed({ message: '비밀번호를 바꿨어요. 새 비밀번호로 로그인해 주세요.' }, user.id);
    })(req, res);
  } catch {
    return res.status(500).json({ error: '복구를 완료하지 못했어요.' });
  }
});

router.post('/close', auth, reauthenticate(async (user, body, transaction) => {
  if (body.confirmation !== '탈퇴' || body.accountId !== user.id) return reject(400, '탈퇴할 계정을 확인해 주세요.');
  const userId = user.id;
  if (user.role !== 'user' || Number(user.balance) !== 0)
    return reject(409, '운영 권한이나 현금 잔액을 먼저 정리해 주세요.');
  const funding = await require('../services/fundedWallet').balance(userId, transaction);
  if (funding.cashKRW || funding.paidPO || funding.pendingPO)
    return reject(409, '결제 잔액과 지급 대기 금액을 먼저 정리해 주세요.');
  const obligations = [
    [db.PersonBid, { userId, state: 'open' }], [db.PersonOffer, { sellerId: userId, state: 'open' }],
    [db.PersonPosition, { userId, shares: { [Op.gt]: 0 } }], [db.PersonPage, { ownerId: userId }],
    [db.StockOrder, { userId, status: ['PENDING', 'PARTIAL'] }],
    [db.Holding, { holderId: userId, shares: { [Op.gt]: 0 } }],
    [db.Stock, { userId, issuedShares: { [Op.gt]: 0 } }],
    [db.PreIPOInvestment, { userId, status: ['pending', 'confirmed'] }],
    [db.Payment, { userId, status: 'PENDING' }],
    [db.Withdrawal, { userId, status: ['PENDING', 'APPROVED', 'PROCESSING'] }],
  ];
  for (const [model, where] of obligations) {
    if (await model.findOne({ where, attributes: [model.primaryKeyAttribute], transaction }))
      return reject(409, '미체결 주문, 보유 주식, 운영 중인 마켓 또는 정산 건을 먼저 정리해 주세요.');
  }
  await db.PostPhoto.destroy({ where: { userId, postId: null }, transaction });
  // Social notification text embeds the old username even after anonymization.
  await db.Notification.destroy({ where: { actorId: userId, type: ['mention', 'comment', 'like', 'follow'] }, transaction });
  for (const model of [db.Bookmark, db.ProfilePhoto, db.GoogleLink, db.AccountRecovery, db.LoginGuard, db.LoginHistory, db.Verification, db.Notification])
    await model.destroy({ where: { userId }, transaction });
  await db.Follow.destroy({ where: { [Op.or]: [{ followerId: userId }, { followingId: userId }] }, transaction });
  // A pending ownership claim must never grant a market to a closed account.
  await db.PersonReview.update({ state: 'rejected', data: {}, note: '신청자 탈퇴로 취소' }, {
    where: { authorId: userId, state: 'pending', kind: ['claim', 'license', 'listing', 'expand'] }, transaction,
  });
  await db.PersonReview.update({ data: {} }, {
    where: { authorId: userId, kind: 'claim' }, transaction,
  });
  const alias = 'closed-' + randomUUID();
  await user.update({
    closedAt: new Date(), sessionVersion: user.sessionVersion + 1, password: 'disabled',
    username: alias, email: alias + '@example.invalid', displayName: '탈퇴한 사용자',
    realName: null, bio: null, occupation: null, profileImage: null, category: null, newsKeywords: null,
    referralCode: null, pushToken: null, pushPlatform: null, tradingPin: null, twoFactorSecret: null,
    twoFactorEnabled: false, biometricEnabled: false, lastLoginAt: null,
    identityVerified: false, identityVerifiedAt: null, isVerified: false, verifiedAt: null, isCreator: false,
  }, { transaction });
  return confirmed({ message: '계정 탈퇴가 완료됐어요.' }, userId);
}));

module.exports = router;
