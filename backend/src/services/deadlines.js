// Derived index. Page.info remains authoritative.
function due(page) {
  if (!page.ownerId || !page.info?.marketAccess) return null;
  const expiry = Date.parse(page.info.expiresAt) || 0;
  const recheck =
    page.info.batch === false && page.state === 'active'
      ? (Date.parse(page.info.liquidityCheckedAt) || 0) + 86400000
      : Infinity;
  return new Date(Math.min(expiry, recheck || expiry));
}
async function sync(page, opt = {}) {
  const { PersonDeadline } = require('../models');
  const date = due(page);
  if (date) await PersonDeadline.upsert({ pageId: page.id, due: date }, { transaction: opt.transaction });
  else await PersonDeadline.destroy({ where: { pageId: page.id }, transaction: opt.transaction });
}
module.exports = { due, sync };
