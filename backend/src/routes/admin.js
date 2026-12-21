const express = require('express');
const router = express.Router();
const { authenticateToken, isAdmin } = require('../middleware/auth');
const adminController = require('../controllers/adminController');

// 모든 관리자 라우트는 인증 + 관리자 권한 필요
router.use(authenticateToken);
router.use(isAdmin);
router.get('/integrations', (req, res) => res.json(require('../services/integrationStatus')()));

const { User, Stock, StockTransaction, SuspiciousActivity, Post, Notification, sequelize } = require('../models');
const { Op } = require('sequelize');
const wrap = handler => async (req, res) => { try { await handler(req, res); } catch (error) { res.status(error.status || 500).json({ error: error.status ? error.message : '관리자 요청 처리에 실패했습니다' }); } };
router.get('/dashboard', wrap(async (req, res) => {
  const today = { createdAt: { [Op.gte]: new Date(new Date().setHours(0, 0, 0, 0)) } };
  const completed = { status: 'completed' };
  const values = await Promise.all([User.count(), Stock.count(), StockTransaction.sum('quantity', { where: { ...today, ...completed } }), StockTransaction.sum('totalAmount', { where: completed }), User.count({ where: today }), StockTransaction.count({ where: { ...today, ...completed } }), Stock.count({ where: { ...today, ipoApproved: true } }), SuspiciousActivity.count({ where: today })]);
  res.json(Object.fromEntries(['totalUsers', 'totalStocks', 'todayVolume', 'totalTradingValue', 'todayNewUsers', 'todayTrades', 'todayIPOs', 'todayReports'].map((key, i) => [key, Number(values[i] || 0)])));
}));
router.get('/ipo/pending', wrap(async (req, res) => {
  const stocks = await Stock.findAll({ where: { status: 'ipo_pending' }, include: [{ model: User, as: 'issuer', attributes: ['id', 'username', 'profileImage'] }], order: [['createdAt', 'ASC']] });
  res.json({ pendingIPOs: stocks.map(stock => ({ ...stock.toJSON(), creator: stock.issuer, requestedPrice: stock.sharePrice })) });
}));
router.post('/ipo/:stockId/review', wrap(async (req, res) => {
  const { approved, initialPrice, lockupDays, reason } = req.body;
  if (typeof approved !== 'boolean' || (approved && (!Number.isSafeInteger(initialPrice) || initialPrice < 1 || !Number.isInteger(lockupDays) || lockupDays < 0 || lockupDays > 3650))) return res.status(400).json({ error: '가격과 보호예수 기간을 확인해주세요' });
  const transaction = await require('../services/tradingTransaction')();
  try {
    const stock = await Stock.findByPk(req.params.stockId, { transaction, lock: transaction.LOCK.UPDATE });
    if (!stock || stock.status !== 'ipo_pending') { await transaction.rollback(); return res.status(409).json({ error: '심사 대기 중인 주식이 아닙니다' }); }
    await stock.update(approved ? { status: 'active', ipoApproved: true, sharePrice: initialPrice, previousClose: initialPrice, lockupEndDate: new Date(Date.now() + lockupDays * 86400000) } : { status: 'suspended', ipoApproved: false }, { transaction });
    await Notification.create({ userId: stock.userId, type: 'IPO_REVIEW', title: approved ? 'IPO 승인' : 'IPO 거절', message: reason || (approved ? '상장이 승인되었습니다' : '상장이 거절되었습니다'), data: { stockId: stock.id, approved, reviewedBy: req.user.id } }, { transaction });
    await transaction.commit();
    res.json({ success: true, stock });
  } catch (error) { if (!transaction.finished) await transaction.rollback(); throw error; }
}));
router.get('/anomaly-alerts', wrap(async (req, res) => {
  const page = Math.max(1, parseInt(req.query.page) || 1);
  const { count, rows } = await SuspiciousActivity.findAndCountAll({ order: [['createdAt', 'DESC']], limit: 20, offset: (page - 1) * 20 });
  res.json({ total: count, alerts: rows.map(row => ({ ...row.toJSON(), title: row.activityType, severity: row.riskLevel === 'CRITICAL' ? 'HIGH' : row.riskLevel })) });
}));
router.post('/announcements', wrap(async (req, res) => {
  const { title, content } = req.body;
  if (typeof title !== 'string' || !title.trim() || title.length > 200 || typeof content !== 'string' || !content.trim() || content.length > 10000) return res.status(400).json({ error: '공지 제목과 내용을 확인해주세요' });
  const post = await Post.create({ userId: req.user.id, content: `[공지] ${title.trim()}\n\n${content.trim()}`, visibilityType: 'PUBLIC' });
  require('../config/socket').broadcastNewPost(post);
  res.status(201).json({ success: true, announcement: post });
}));

// 봇 의심 계정 관리
router.get('/suspicious-accounts', adminController.getSuspiciousAccounts);
router.post('/users/:userId/reset-bot-score', adminController.resetBotScore);
router.post('/users/:userId/ban', adminController.banUser);

// 통계
router.get('/stats/users', adminController.getUserStats);
router.get('/stats/transactions', adminController.getTransactionStats);
router.get('/stats/coins', adminController.getCoinStats);

// 시스템 상태
router.get('/system/status', adminController.getSystemStatus);

// 차트 데이터
router.get('/charts/user-growth', adminController.getUserGrowthChart);
router.get('/charts/transaction-volume', adminController.getTransactionVolumeChart);
router.get('/charts/coin-flow', adminController.getCoinFlowChart);
router.get('/charts/active-users', adminController.getActiveUsersChart);

module.exports = router;
