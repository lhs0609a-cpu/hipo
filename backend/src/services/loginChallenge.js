const { randomUUID } = require('crypto');
const speakeasy = require('speakeasy');
// Short-lived references are never accepted by session middleware. Restart requires a fresh login.
const { User, LoginGuard } = require('../models');
const transactionForLogin = require('./tradingTransaction');
const ttl = 5 * 60 * 1000;
function createWorker() {
  const pending = new Map();
  function begin(user) {
    const now = Date.now();
    for (const [key, entry] of pending) if (entry.until <= now) pending.delete(key);
    if (pending.size >= 5000) throw new Error('Too many pending sign-ins');
    const challenge = randomUUID();
    pending.set(challenge, { userId: user.id, version: user.sessionVersion, until: now + ttl });
    return challenge;
  }
  async function finish(challenge, code) {
    const entry = pending.get(challenge);
    if (!entry || entry.until <= Date.now()) return null;
    const transaction = await transactionForLogin();
    try {
      const user = await User.findByPk(entry.userId, { transaction, lock: transaction.LOCK.UPDATE });
      const accepted = pending.get(challenge) === entry && entry.until > Date.now() &&
        user?.twoFactorEnabled && !user.closedAt && user.sessionVersion === entry.version &&
        user.twoFactorSecret && await verifyCode(user, code, transaction);
      await transaction.commit();
      if (!accepted) return null;
      pending.delete(challenge);
      return user;
    } catch (error) {
      if (!transaction.finished) await transaction.rollback();
      throw error;
    }
  }
  return { begin, finish };
}

async function verifyCode(user, code, transaction) {
  const guard = await LoginGuard.findByPk(user.id, { transaction }) ||
    await LoginGuard.create({ userId: user.id }, { transaction });
  const now = Date.now();
  const active = guard.resetAt && guard.resetAt.getTime() > now;
  const count = active ? guard.failures : 0;
  if (count >= 5) return false;
  const time = Math.floor(now / 1000);
  const result = typeof code === 'string' && /^\d{6}$/.test(code) &&
    speakeasy.totp.verifyDelta({ secret: user.twoFactorSecret, encoding: 'base32', token: code, time, window: 1 });
  const step = result && Math.floor(time / 30) + result.delta;
  if (!result || step <= Number(guard.lastStep)) {
    await guard.update({ failures: count + 1, resetAt: active ? guard.resetAt : new Date(now + ttl) }, { transaction });
    return false;
  }
  await guard.update({ lastStep: step, failures: 0, resetAt: null }, { transaction });
  return true;
}
module.exports = { ...createWorker(), createWorker, verifyCode };
