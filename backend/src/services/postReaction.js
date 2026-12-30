const { User, Post, Like, Bookmark, Notification } = require('../models');
const begin = require('./tradingTransaction');
const canRead = require('./postAccess');
const { createNotification } = require('../controllers/notificationController');

module.exports = async function postReaction(req, kind) {
  const { active, accountId } = req.body || {};
  const { postId } = req.params;
  const userId = req.user.id;
  if (active !== undefined && typeof active !== 'boolean')
    return { status: 400, error: '변경할 상태를 확인해 주세요.' };
  if (accountId !== undefined && accountId !== userId)
    return { status: 409, error: '계정이 바뀌었어요. 다시 시도해 주세요.' };
  const transaction = await begin();
  const reject = async (status, error) => {
    await transaction.rollback();
    return { status, error };
  };
  try {
    const options = { transaction, lock: transaction.LOCK.UPDATE };
    const actor = await User.findByPk(userId, options);
    if (!actor || actor.closedAt || actor.sessionVersion !== req.user.sessionVersion)
      return await reject(401, '다시 로그인해 주세요.');
    const post = await Post.findByPk(postId, options);
    if (!post) return await reject(404, '게시물을 찾을 수 없어요.');
    const model = kind === 'like' ? Like : Bookmark;
    const where = { userId, postId };
    const existing = await model.findOne({ where, transaction });
    // Older clients toggle without a body. Newer clients send the intended state.
    const desired = active === undefined ? !existing : active;
    if ((desired || kind === 'like') && !await canRead(post, userId, transaction))
      return await reject(403, '이 콘텐츠를 열람할 권한이 없습니다');
    const changed = desired !== Boolean(existing);
    if (changed && desired) await model.create(where, { transaction });
    if (changed && !desired) await existing.destroy({ transaction });
    const result = { active: desired, added: changed && desired };
    if (kind === 'like') {
      result.likesCount = await Like.count({ where: { postId }, transaction });
      if (post.likesCount !== result.likesCount)
        await post.update({ likesCount: result.likesCount }, { transaction });
      const notice = { postId, userId: post.userId, actorId: userId, type: 'like' };
      if (!desired) await Notification.destroy({ where: notice, transaction });
      else if (changed && !await Notification.findOne({ where: notice, transaction }))
        await createNotification(post.userId, userId, 'like', { postId }, transaction);
    }
    await transaction.commit();
    return result;
  } catch (error) {
    if (!transaction.finished) await transaction.rollback();
    throw error;
  }
};
