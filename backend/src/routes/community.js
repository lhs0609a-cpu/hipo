const express = require('express');
const router = express.Router();
const communityController = require('../controllers/communityController');
const auth = require('../middleware/auth');
async function roomAccess(req, res, next) {
  try {
    const { communityId } = req.params;
    const chat = require('../services/shareholderCommunityService');
    await chat.roomAccess(communityId, req.user.id, false, req.method === 'POST');
    res.set('Cache-Control', 'private, no-store');
    next();
  } catch (error) {
    if (error.status) return res.status(error.status).json({ error: error.message });
    next(error);
  }
}

// 커뮤니티 생성 (인플루언서 전용)
router.post('/', auth, communityController.createCommunity);

// 모든 커뮤니티 목록 조회
router.get('/', auth, communityController.getAllCommunities);

// 커뮤니티 정보 조회
router.get('/:communityId', auth, communityController.getCommunity);

// 인플루언서의 커뮤니티 조회
router.get('/creator/:creatorId', auth, communityController.getCommunityByCreator);

// 커뮤니티 설정 업데이트 (소유자 전용)
router.patch('/:communityId', auth, communityController.updateCommunity);

// 커뮤니티 메시지 전송
router.post('/:communityId/messages', auth, roomAccess, communityController.sendMessage);

// 커뮤니티 메시지 조회
router.get('/:communityId/messages', auth, roomAccess, communityController.getMessages);

// 메시지 고정/해제 (커뮤니티 소유자 전용)
router.patch('/messages/:messageId/pin', auth, communityController.togglePinMessage);

router.post('/:communityId/join', auth, communityController.membership(true));
router.delete('/:communityId/leave', auth, communityController.membership(false));
module.exports = router;
