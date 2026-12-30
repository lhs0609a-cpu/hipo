const { Hashtag, Post, User } = require('../models');
const { col, fn } = require('sequelize');

const validPage = (value, max) => ['string', 'number'].includes(typeof value) &&
  /^[1-9]\d*$/.test(String(value)) && Number(value) <= max;

/**
 * 해시태그로 포스트 검색
 */
exports.searchByHashtag = async (req, res) => {
  try {
    const { tag } = req.params;
    const { page = 1, limit = 20 } = req.query;
    if (!validPage(page, 100000) || !validPage(limit, 100))
      return res.status(400).json({ error: '페이지 범위를 확인해 주세요.' });
    const offset = (page - 1) * limit;

    const hashtag = await Hashtag.findOne({
      where: { name: tag.toLowerCase() }
    });

    if (!hashtag) {
      return res.json({ posts: [], count: 0 });
    }

    const where = { visibilityType: 'PUBLIC' };
    const count = await hashtag.countPosts({ where });
    if (!count) return res.json({ posts: [], count: 0 });
    const posts = await hashtag.getPosts({
      where,
      joinTableAttributes: [],
      include: [{
        model: User,
        as: 'author',
        attributes: ['id', 'username', 'profileImage']
      }],
      order: [['created_at', 'DESC']],
      limit: parseInt(limit),
      offset: parseInt(offset)
    });

    res.json({
      posts,
      count,
      hashtag: hashtag.name
    });
  } catch (error) {
    console.error('해시태그 검색 오류:', error);
    res.status(500).json({ error: '해시태그 검색 중 오류가 발생했습니다' });
  }
};

/**
 * 인기 해시태그 조회
 */
exports.getTrendingHashtags = async (req, res) => {
  try {
    const { limit = 10 } = req.query;

    if (!validPage(limit, 100)) return res.status(400).json({ error: '표시 개수를 확인해 주세요.' });
    // Historical counters also include private and deleted posts.
    const count = fn('COUNT', col('posts.id'));
    const rows = await Hashtag.findAll({
      attributes: ['name', [count, 'count']],
      include: [{ model: Post, as: 'posts', required: true, attributes: [],
        through: { attributes: [] }, where: { visibilityType: 'PUBLIC' } }],
      group: ['Hashtag.id', 'Hashtag.name'],
      order: [[count, 'DESC'], ['name', 'ASC']],
      raw: true, subQuery: false, limit: Number(limit),
    });
    res.json({ hashtags: rows.map(row => ({ name: row.name, count: Number(row.count) })) });
  } catch (error) {
    console.error('인기 해시태그 조회 오류:', error);
    res.status(500).json({ error: '인기 해시태그 조회 중 오류가 발생했습니다' });
  }
};
