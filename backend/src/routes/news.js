const router = require('express').Router();
const { Op } = require('sequelize');
const { authenticateToken } = require('../middleware/auth');
const { User, Stock, Holding, Follow } = require('../models');
const news = require('../services/newsService');
const attributes = ['id', 'username', 'trustLevel', 'realName', 'occupation', 'category', 'newsKeywords', 'isVerified'];
const failure = (res, error) => res.status(error.status || 500).json({ success: false, error: error.status ? error.message : '뉴스 조회에 실패했습니다' });
router.use(authenticateToken);
router.get('/search/:userId', async (req, res) => {
  try {
    const user = await User.findByPk(req.params.userId);
    if (!user) return res.status(404).json({ error: '사용자를 찾을 수 없습니다' });
    const keyword = news.keyword(user);
    const articles = await news.search(keyword, 10);
    res.json({ success: true, keyword, articles, count: articles.length });
  } catch (error) { failure(res, error); }
});
router.post('/batch', async (req, res) => {
  try {
    const { userIds } = req.body;
    if (!Array.isArray(userIds) || !userIds.length || userIds.length > 20 || userIds.some(id => typeof id !== 'string')) return res.status(400).json({ error: '사용자 ID를 1~20개 입력해주세요' });
    const users = await User.findAll({ where: { id: userIds }, attributes });
    const entries = await Promise.all(users.map(async user => [user.id, (await news.search(news.keyword(user))).map(article => ({ ...article, userId: user.id, username: user.username }))]));
    res.json({ success: true, news: Object.fromEntries(entries) });
  } catch (error) { failure(res, error); }
});
router.get('/my-creators', async (req, res) => {
  try {
    const type = req.query.type || 'all';
    if (!['all', 'following', 'invested', 'popular'].includes(type)) return res.status(400).json({ error: '유효하지 않은 뉴스 분류입니다' });
    let users = [];
    if (['all', 'following'].includes(type)) {
      const follows = await Follow.findAll({ where: { followerId: req.user.id }, attributes: ['followingId'], limit: 10 });
      users.push(...await User.findAll({ where: { id: follows.map(f => f.followingId) }, attributes }));
    }
    if (['all', 'invested'].includes(type)) {
      const holdings = await Holding.findAll({ where: { holderId: req.user.id, shares: { [Op.gt]: 0 } }, include: [{ model: Stock, as: 'stock', include: [{ model: User, as: 'issuer', attributes }] }], limit: 10 });
      users.push(...holdings.map(h => h.stock?.issuer).filter(Boolean));
    }
    if (['all', 'popular'].includes(type)) users.push(...await User.findAll({ attributes, order: [['marketCap', 'DESC']], limit: 10 }));
    users = [...new Map(users.map(user => [user.id, user])).values()].slice(0, 10);
    const results = await Promise.allSettled(users.map(async user => (await news.search(news.keyword(user))).map(article => ({ ...article, creatorId: user.id, creatorName: user.username, creatorRealName: user.realName, creatorOccupation: user.occupation, creatorTrustLevel: user.trustLevel, isVerified: user.isVerified, searchKeyword: news.keyword(user) }))));
    if (results.length && results.every(r => r.status === 'rejected')) throw results[0].reason;
    const articles = [...new Map(results.flatMap(r => r.status === 'fulfilled' ? r.value : []).map(article => [article.url, article])).values()].sort((a, b) => new Date(b.publishedAt) - new Date(a.publishedAt));
    res.json({ success: true, articles, creators: users.map(u => ({ ...u.toJSON(), searchKeyword: news.keyword(u) })), usingDefaultKeywords: false, partial: results.some(r => r.status === 'rejected') });
  } catch (error) { failure(res, error); }
});
module.exports = router;
