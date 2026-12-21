const { Stock, Holding, Follow } = require('../models');
module.exports = async function postAccess(post, userId) {
  if (post.userId === userId || post.visibilityType === 'PUBLIC') return true;
  if (!userId) return false;
  if (post.visibilityType === 'FOLLOWERS_ONLY') return Boolean(await Follow.findOne({ where: { followerId: userId, followingId: post.userId } }));
  const stock = await Stock.findOne({ where: { userId: post.userId } });
  if (!stock) return false;
  const holding = await Holding.findOne({ where: { holderId: userId, stockId: stock.id } });
  return Number(holding?.shares || 0) >= Math.max(1, Number(post.minimumShares || post.minShareCount || 1));
};
