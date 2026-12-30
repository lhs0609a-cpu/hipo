const { User, Post, Hashtag, Stock } = require('../models');
const { Op } = require('sequelize');
const postAccess = require('../services/postAccess');

/**
 * 통합 검색
 */
exports.search = async (req, res) => {
  try {
    const { q, type = 'all' } = req.query;

    if (!q || q.trim() === '') {
      return res.json({ users: [], stocks: [], posts: [], hashtags: [] });
    }

    const query = q.trim();
    const results = { users: [], stocks: [], posts: [], hashtags: [] };
    const where = { [Op.or]: ['username','displayName'].map(field => ({ [field]: { [Op.like]: '%' + query + '%' } })) };
    if (type === 'all' || type === 'stocks') {
      results.stocks = await Stock.findAll({
        attributes: ['id','sharePrice'],
        include: [{ model: User, as: 'issuer', required: true, where,
          attributes: ['id','username','displayName','profileImage'] }],
        limit: 10
      });
    }

    // 사용자 검색
    if (type === 'all' || type === 'users') {
      results.users = await User.findAll({
        where,
        attributes: ['id', 'username', 'profileImage', 'bio'],
        limit: 10
      });
    }

    // 포스트 검색 (내용 기반)
    if (type === 'all' || type === 'posts') {
      res.set('Cache-Control', 'private, no-store');
      const matches = await Post.findAll({
        where: {
          ...(!req.user && { visibilityType: 'PUBLIC' }),
          content: { [Op.like]: `%${query}%` }
        },
        include: [{
          model: User,
          as: 'author',
          attributes: ['id', 'username', 'profileImage']
        }],
        order: [['created_at', 'DESC']],
        limit: 10
      });
      const allowed = await Promise.all(matches.map(post => postAccess(post, req.user?.id)));
      results.posts = matches.filter((_, index) => allowed[index]);
    }

    // 해시태그 검색
    if (type === 'all' || type === 'hashtags') {
      results.hashtags = await Hashtag.findAll({
        where: {
          name: { [Op.like]: `%${query}%` }
        },
        attributes: ['name', 'count'],
        order: [['count', 'DESC']],
        limit: 10
      });
    }

    res.json(results);
  } catch (error) {
    console.error('통합 검색 오류:', error);
    res.status(500).json({ error: '검색 중 오류가 발생했습니다' });
  }
};
