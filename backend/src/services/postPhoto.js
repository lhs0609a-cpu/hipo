const { PostPhoto, Post, User, Hashtag } = require('../models');
const begin = require('./tradingTransaction');

const { extractHashtags, removeHashtagsFromPost, addHashtagsToPost } = require('../utils/hashtagHelper');

// Attach an uploaded photo exactly once, in the same commit as its post.
module.exports = async function savePost(data, actor, existing) {

  const url = data.imageUrl;
  let id;
  if (url) {
    if (typeof url !== 'string') return null;
    if (url.includes('/api/upload/post/')) {
      const match = /^https?:\/\/[^/]+\/api\/upload\/post\/([a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12})\.webp$/.exec(url);
      if (!match) return null;
      id = match[1];
    }
  }

  const transaction = await begin();
  try {
    const user = await User.findByPk(actor.id, { transaction, lock: transaction.LOCK.UPDATE });
    const current = existing && await Post.findByPk(existing.id, { transaction, lock: transaction.LOCK.UPDATE });
    if (!user || user.closedAt || user.sessionVersion !== actor.sessionVersion ||
        (existing && current?.userId !== actor.id)) {
      await transaction.rollback();
      return null;
    }
    const photo = id && await PostPhoto.findOne({
      where: { id, userId: actor.id }, attributes: ['id', 'postId'], transaction,
    });
    if (id && (!photo || (photo.postId && photo.postId !== current?.id))) {
      await transaction.rollback();
      return null;
    }
    if (current && data.content !== undefined) await removeHashtagsFromPost(current, { transaction });
    const saved = current ? await current.update(data, { transaction }) : await Post.create(data, { transaction });
    if (saved.visibilityType === 'PUBLIC' && data.content !== undefined)
      await addHashtagsToPost(saved, extractHashtags(saved.content), { Hashtag, transaction });
    if (current && data.imageUrl !== undefined && !photo?.postId) await PostPhoto.destroy({ where: { postId: saved.id }, transaction });
    if (photo && !photo.postId) await photo.update({ postId: saved.id }, { transaction });
    await transaction.commit();
    return saved;
  } catch (error) {
    if (!transaction.finished) await transaction.rollback();
    throw error;
  }
};

module.exports.remove = async (postId, actor) => {
  const transaction = await begin();
  try {
    const user = await User.findByPk(actor.id, { transaction, lock: transaction.LOCK.UPDATE });
    const post = await Post.findByPk(postId, { transaction, lock: transaction.LOCK.UPDATE });
    if (!user || user.closedAt || user.sessionVersion !== actor.sessionVersion || post?.userId !== actor.id) {
      await transaction.rollback();
      return false;
    }
    await removeHashtagsFromPost(post, { transaction });
    await post.destroy({ transaction });
    await transaction.commit();
    return true;
  } catch (error) {
    if (!transaction.finished) await transaction.rollback();
    throw error;
  }
};
