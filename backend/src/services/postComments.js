const { User, Post, Comment, CommentLimit, Stock, Holding, Notification } = require('../models');
const begin = require('./tradingTransaction');
const access = require('./postAccess');
const { getShareholderTier } = require('../utils/shareholderHelper');

// Serialize the quota decision, comment mutation and visible count together.
async function mutate(actor, operation) {
  const transaction = await begin();
  try {
    const user = await User.findByPk(actor.id, { transaction, lock: transaction.LOCK.UPDATE });
    const result = !user || user.closedAt || user.sessionVersion !== actor.sessionVersion
      ? { status: 401, error: '다시 로그인해 주세요.' }
      : await operation(transaction);
    if (result.error) await transaction.rollback();
    else await transaction.commit();
    return result;
  } catch (error) {
    if (!transaction.finished) await transaction.rollback();
    throw error;
  }
}

const denied = { status: 403, error: '이 콘텐츠를 열람할 권한이 없습니다' };
const missing = { status: 404, error: '댓글을 찾을 수 없습니다' };
const recount = async (postId, transaction) => {
  const commentsCount = await Comment.count({ where: { postId }, transaction });
  await Post.update({ commentsCount }, { where: { id: postId }, transaction });
};

exports.add = (actor, postId, content) => mutate(actor, async transaction => {
  const userId = actor.id;
  const post = await Post.findByPk(postId, { transaction, lock: transaction.LOCK.UPDATE });
  if (!post) return { status: 404, error: '포스트를 찾을 수 없습니다' };
  if (!await access(post, userId, transaction)) return denied;
  let shareholding = 0;
  if (userId !== post.userId) {
    const stock = await Stock.findOne({ where: { userId: post.userId }, transaction });
    if (stock) shareholding = Number(await Holding.sum('shares', {
      where: { holderId: userId, stockId: stock.id }, transaction,
    }) || 0);
    const limit = getShareholderTier(shareholding)?.permissions.monthlyComments || 0;
    const where = { userId, targetUserId: post.userId, month: new Date().toISOString().slice(0, 7) };
    const record = await CommentLimit.findOne({ where, transaction, lock: transaction.LOCK.UPDATE });
    const used = record?.commentCount || 0;
    if (used >= limit) return { status: 403, limit, used,
      error: limit ? '이번 달 댓글 작성 제한을 초과했습니다.' : '댓글을 작성하려면 1주 이상 보유해야 해요.' };
    if (record) await record.update({ commentCount: used + 1 }, { transaction });
    else await CommentLimit.create({ ...where, commentCount: 1 }, { transaction });
  }
  const comment = await Comment.create({
    postId, userId, content, shareholding, isPinned: shareholding >= 10000,
  }, { transaction });
  await recount(postId, transaction);
  return { comment, post };
});

exports.change = (actor, id, content) => mutate(actor, async transaction => {
  const comment = await Comment.findByPk(id, { transaction, lock: transaction.LOCK.UPDATE });
  if (!comment) return missing;
  if (comment.userId !== actor.id) return { status: 403, error: '본인의 댓글만 변경할 수 있어요.' };
  if (content === null) {
    // Users can remove their own reply even after losing access to the parent.
    await Notification.destroy({ where: { commentId: id }, transaction });
    await comment.destroy({ transaction });
    await recount(comment.postId, transaction);
    return { removed: true };
  }
  const post = await Post.findByPk(comment.postId, { transaction, lock: transaction.LOCK.UPDATE });
  if (!post || !await access(post, actor.id, transaction)) return denied;
  await comment.update({ content }, { transaction });
  return { comment };
});
