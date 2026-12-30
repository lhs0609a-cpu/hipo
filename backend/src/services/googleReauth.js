const { createHash, randomBytes } = require('node:crypto');
const { Op } = require('sequelize');
const { GoogleLink, User } = require('../models');

const digest = value => createHash('sha256').update(value).digest('hex');
const session = req => digest(req.get('authorization'));
const expiry = () => new Date(Date.now() + 300000);
const active = () => ({ [Op.gt]: new Date() });

async function start(req, res, next) {
  const { action, accountId } = req.body || {};
  if (!['close', 'recovery-code'].includes(action) || accountId !== req.user.id)
    return res.status(400).json({ error: '계정과 요청을 확인해 주세요.' });
  try {
    const challenge = randomBytes(32).toString('hex');
    const [updated] = await GoogleLink.update({
      challenge: digest(challenge), session: session(req), action, proof: null, expiresAt: expiry(),
    }, { where: { userId: accountId } });
    if (!updated) return res.status(409).json({ error: '먼저 Google로 로그인해 계정을 연결해 주세요.' });
    res.json({ challenge });
  } catch (error) { next(error); }
}

// A callback must never register another user or mint a login token.
async function confirm(challenge, profile) {
  const email = profile.emails?.find(item => item.verified === true)?.value;
  if (!email || !profile.id) return false;
  const where = { challenge: digest(challenge), subject: digest(profile.id), expiresAt: active() };
  const link = await GoogleLink.findOne({ where });
  if (!link) return false;
  const user = await User.findByPk(link.userId);
  if (!user || user.email !== email.trim().toLowerCase() || !await require('./loginAllowed')(user)) return false;
  const code = randomBytes(16).toString('hex');
  const [updated] = await GoogleLink.update({
    challenge: null, proof: digest(code), expiresAt: expiry(),
  }, { where: { ...where, expiresAt: active() } });
  return updated ? { code, action: link.action } : false;
}

async function consume(req, transaction) {
  const code = req.body.googleProof;
  if (typeof code !== 'string' || !/^[a-f0-9]{32}$/.test(code)) return false;
  const [updated] = await GoogleLink.update({
    proof: null, expiresAt: null, session: null, action: null,
  }, { where: {
    userId: req.user.id, proof: digest(code), session: session(req),
    action: req.path.slice(1), expiresAt: active(),
  }, transaction });
  return updated === 1;
}

function show(res, result) {
  res.set('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'; base-uri 'none'");
  if (!result || !/^[a-f0-9]{32}$/.test(result.code))
    return res.status(403).send('본인 확인에 실패했어요. HIPO로 돌아가 연결된 Google 계정으로 다시 시도해 주세요.');
  const action = result.action === 'close' ? '계정 영구 탈퇴' : '복구 코드 발급';
  return res.send(`<!doctype html><html lang="ko"><meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1"><title>HIPO 본인 확인</title>
    <h2>HIPO · ${action}</h2><p>직접 요청한 경우에만 아래 코드를 복사해 HIPO 계정 관리 화면에 입력하세요.</p>
    <code dir="ltr">${result.code}</code><p>5분 안에 한 번만 사용할 수 있어요. 다른 사람에게 보내지 마세요.</p></html>`);
}

module.exports = { digest, start, confirm, consume, show };
