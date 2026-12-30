const { Bookmark, Post, User } = require('../models');
const postAccess = require('../services/postAccess');

/**
 * 북마크 토글 (추가/삭제)
 */
exports.toggleBookmark = async (req, res) => {
  try {
    const result = await require('../services/postReaction')(req, 'bookmark');
    if (result.error) return res.status(result.status).json({ error: result.error });
    return res.json({
      message: result.active ? '북마크에 추가했습니다' : '북마크를 취소했습니다',
      isBookmarked: result.active,
    });
  } catch (error) {
    console.error('북마크 토글 오류:', error);
    res.status(500).json({ error: '북마크 처리 중 오류가 발생했습니다' });
  }
};

/**
 * 북마크한 포스트 목록 조회
 */
exports.getBookmarkedPosts = async (req, res) => {
  try {
    const userId = req.user.id;
    const { page = 1, limit = 20 } = req.query;
    const offset = (page - 1) * limit;

    const bookmarks = await Bookmark.findAll({
      where: { userId },
      include: [{
        model: Post,
        as: 'post',
        include: [{
          model: User,
          as: 'author',
          attributes: ['id', 'username', 'profileImage']
        }]
      }],
      order: [['created_at', 'DESC']],
      limit: parseInt(limit),
      offset: parseInt(offset)
    });

    res.set('Cache-Control', 'private, no-store');
    const posts = await Promise.all(bookmarks.filter(b => b.post).map(b => postAccess.present(b.post, userId)));

    res.json({ posts });
  } catch (error) {
    console.error('북마크 목록 조회 오류:', error);
    res.status(500).json({ error: '북마크 목록 조회 중 오류가 발생했습니다' });
  }
};
