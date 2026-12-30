const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const { User, GoogleLink } = require('../models');
const tradingTransaction = require('./tradingTransaction');

module.exports = async function googleIdentity(profile) {
  const verified = profile.emails?.find(email => email.verified === true);
  if (!verified || !profile.id) throw new Error('Google에서 확인된 이메일이 필요합니다');
  const email = verified.value.trim().toLowerCase();
  const transaction = await tradingTransaction();
  try {
    let user = await User.findOne({ where: { email }, transaction });
    if (!user) {
      const base = (profile.displayName || email.split('@')[0]).slice(0, 70);
      let username = base.length >= 2 ? base : `user_${base}`;
      if (await User.findOne({ where: { username }, transaction })) username += `_${crypto.randomBytes(6).toString('hex')}`;
      user = await require('./registerAccount')({ email, username, displayName: profile.displayName || username,
        profileImage: profile.photos?.[0]?.value,
        password: await bcrypt.hash(crypto.randomBytes(48).toString('hex'), 10),
        trustLevel: 'bronze',
      }, transaction);
    }
    if (!await require('./loginAllowed')(user, transaction)) throw new Error('Account restricted');
    const subject = require('./googleReauth').digest(profile.id);
    const link = await GoogleLink.findByPk(user.id, { transaction });
    if (link && link.subject !== subject) throw new Error('Google account mismatch');
    if (!link) await GoogleLink.create({ userId: user.id, subject }, { transaction });
    if (!user.twoFactorEnabled) await user.update({ lastLoginAt: new Date() }, { transaction });
    await transaction.commit();
    return user;
  } catch (error) {
    if (!transaction.finished) await transaction.rollback();
    throw error;
  }
};
