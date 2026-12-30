const express = require('express');
const router = express.Router();
const notificationController = require('../controllers/notificationController');
const { authenticateToken } = require('../middleware/auth');

// Older clients omit the account hint. Authorization always comes from the session.
function checkAccount(req, res, next) {
  const expected = req.method === 'GET' ? req.query.accountId : req.body?.accountId;
  if (expected !== undefined && expected !== req.user.id) {
    return res.status(409).json({ error: '로그인 계정이 변경되었습니다.' });
  }
  next();
}

/**
 * GET /api/notifications
 * 알림 목록 조회
 */
router.get('/', authenticateToken, checkAccount, notificationController.getNotifications);

/**
 * PUT /api/notifications/:notificationId/read
 * 알림 읽음 처리
 */
router.put('/:notificationId/read', authenticateToken, checkAccount, notificationController.markAsRead);

/**
 * PUT /api/notifications/read-all
 * 모든 알림 읽음 처리
 */
router.put('/read-all', authenticateToken, checkAccount, notificationController.markAllAsRead);

/**
 * GET /api/notifications/unread-count
 * 읽지 않은 알림 개수 조회
 */
router.get('/unread-count', authenticateToken, checkAccount, notificationController.getUnreadCount);

/**
 * DELETE /api/notifications/:notificationId
 * 알림 삭제
 */
router.delete('/:notificationId', authenticateToken, checkAccount, notificationController.deleteNotification);

module.exports = router;
