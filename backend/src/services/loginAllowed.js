const { AccountRestriction } = require('../models');

module.exports = async function loginAllowed(user, transaction) {
  if (user.closedAt) return false;
  if (user.role === 'admin') return true;
  return !(await AccountRestriction.findOne({
    where: { userId: user.id, active: true }, attributes: ['userId'], raw: true, transaction,
  }));
};
