const { Stock, Holding, Follow } = require('../models');
module.exports = async function postAccess(post, userId, transaction) {
  if (post.userId === userId || post.visibilityType === 'PUBLIC') return true;
  if (!userId) return false;
  if (post.visibilityType === 'FOLLOWERS_ONLY') return Boolean(await Follow.findOne({ transaction, where: { followerId: userId, followingId: post.userId } }));
  const stock = await Stock.findOne({ transaction, where: { userId: post.userId } });
  if (!stock) return false;
  const holding = await Holding.findOne({ transaction, where: { holderId: userId, stockId: stock.id } });
  return Number(holding?.shares || 0) >= Math.max(1, Number(post.minimumShares || post.minShareCount || 1));
};

// Render a locked card without copying restricted text, images or replies.
module.exports.present = async function present(post, userId) {
  const hasAccess = await module.exports(post, userId);
  const result = { ...post.toJSON(), hasAccess, contentLocked: !hasAccess };
  if (!hasAccess) Object.assign(result, { content: '', imageUrl: null, comments: [] });
  return result;
};
