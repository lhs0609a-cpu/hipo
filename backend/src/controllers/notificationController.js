const postAccess = require('../services/postAccess');
const { Notification, User, Post } = require('../models');
const { Op } = require('sequelize');
const { sendNotificationToUser } = require('../config/socket');

// 소셜 알림 타입별 제목/본문 템플릿
// NotificationScreen이 title/message를 렌더하므로 생성 시점에 채워둔다
const SOCIAL_TEMPLATES = {
  like: {
    title: '❤️ 좋아요',
    message: (actorName) => `${actorName}님이 회원님의 게시글을 좋아합니다`
  },
  comment: {
    title: '💬 새 댓글',
    message: (actorName) => `${actorName}님이 회원님의 게시글에 댓글을 남겼습니다`
  },
  follow: {
    title: '👤 새 팔로워',
    message: (actorName) => `${actorName}님이 회원님을 팔로우하기 시작했습니다`
  },
  mention: {
    title: '📢 멘션',
    message: (actorName) => `${actorName}님이 회원님을 언급했습니다`
  }
};

/**
 * 알림 생성 헬퍼 함수
 */
exports.createNotification = async (userId, actorId, type, data = {}, transaction) => {
  try {
    // 자기 자신에게는 알림을 보내지 않음
    if (userId === actorId) {
      return null;
    }

    if (data.postId && type === 'mention') {
      const post = await Post.findByPk(data.postId);
      if (!post || !await postAccess(post, userId)) return null;
    }
    const actor = actorId
      ? await User.findByPk(actorId, { transaction, attributes: ['id', 'username', 'profileImage'] })
      : null;

    const template = SOCIAL_TEMPLATES[type];
    const actorName = actor?.username || '알 수 없는 사용자';

    const notification = await Notification.create({
      userId,
      actorId,
      type,
      title: data.title || template?.title || '알림',
      message: data.message || (template ? template.message(actorName) : null),
      postId: data.postId || null,
      commentId: data.commentId || null,
      relatedId: data.relatedId || null,
      data: data.data || null
    }, { transaction });

    // 실시간 푸시
    const publish = () => sendNotificationToUser(userId, {
      id: notification.id,
      type: notification.type,
      title: notification.title,
      message: notification.message,
      postId: notification.postId,
      relatedId: notification.relatedId,
      commentId: notification.commentId,
      actor: actor ? { id: actor.id, username: actor.username, profileImage: actor.profileImage } : null,
      isRead: false,
      createdAt: notification.createdAt
    });

    if (transaction) transaction.afterCommit(() => {
      try { publish(); } catch (error) { console.error('Notification delivery failed', error.name); }
    });
    else publish();
    return notification;
  } catch (error) {
    console.error('알림 생성 오류:', error);
    return null;
  }
};

/**
 * 알림 목록 조회
 */
exports.getNotifications = async (req, res) => {
  try {
    const userId = req.user.id;
    const { page = '1', limit = '20', before } = req.query;
    if (![page, limit].every(v => typeof v === 'string' && /^[1-9]\d{0,6}$/.test(v)) || +limit > 100) {
      return res.status(400).json({ error: '페이지 범위를 확인해주세요' });
    }
    const where = { userId };
    if (before !== undefined) {
      if (typeof before !== 'string' || !/^[a-f\d]{8}(-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(before)) {
        return res.status(400).json({ error: '잘못된 알림 번호입니다' });
      }
      const anchor = await Notification.findOne({ where: { userId, id: before }, attributes: ['id', 'createdAt'] });
      if (!anchor) return res.status(400).json({ error: '목록을 새로고침해주세요' });
      where[Op.or] = [
        { createdAt: { [Op.lt]: anchor.createdAt } },
        { createdAt: anchor.createdAt, id: { [Op.lt]: anchor.id } }
      ];
    }
    // 게시물과 댓글 본문은 해당 상세 API에서 현재 접근 권한을 확인한 뒤 제공한다.
    const notifications = await Notification.findAll({
      where,
      include: [{ model: User, as: 'actor', attributes: ['id', 'username', 'profileImage'] }],
      order: [['createdAt', 'DESC'], ['id', 'DESC']],
      limit: +limit + 1,
      offset: before ? 0 : (page - 1) * limit
    });
    const hasMore = notifications.length > +limit;
    if (hasMore) notifications.pop();

    // Preserve pagination and read receipts without returning a stale destination.
    const ids = [...new Set(notifications.map(n => n.postId).filter(Boolean))];
    const posts = ids.length ? await Post.findAll({
      where: { id: ids }, attributes: ['id', 'userId', 'visibilityType', 'minimumShares'],
    }) : [];
    const allowed = new Set();
    await Promise.all(posts.map(async post => {
      if (await postAccess(post, userId)) allowed.add(post.id);
    }));
    const visible = notifications.map(n => {
      if (n.postId ? allowed.has(n.postId) : !['mention', 'like', 'comment'].includes(n.type)) return n;
      return { id: n.id, type: 'system', title: '열 수 없는 게시물', isRead: n.isRead,
        message: '게시물이 삭제되었거나 공개 범위가 바뀌었어요.', createdAt: n.createdAt };
    });
    res.set('Cache-Control', 'private, no-store');
    // 읽지 않은 알림 개수
    const unreadCount = await Notification.count({
      where: { userId, isRead: false }
    });

    res.json({
      notifications: visible,
      hasMore,
      unreadCount
    });
  } catch (error) {
    console.error('알림 목록 조회 오류:', error);
    res.status(500).json({ error: '알림 목록 조회 중 오류가 발생했습니다' });
  }
};

/**
 * 알림 읽음 처리
 */
exports.markAsRead = async (req, res) => {
  try {
    const { notificationId } = req.params;
    const userId = req.user.id;

    const notification = await Notification.findByPk(notificationId);

    if (!notification) {
      return res.status(404).json({ error: '알림을 찾을 수 없습니다' });
    }

    if (notification.userId !== userId) {
      return res.status(403).json({ error: '권한이 없습니다' });
    }

    await notification.update({ isRead: true });

    res.json({ message: '알림을 읽음으로 표시했습니다' });
  } catch (error) {
    console.error('알림 읽음 처리 오류:', error);
    res.status(500).json({ error: '알림 읽음 처리 중 오류가 발생했습니다' });
  }
};

/**
 * 모든 알림 읽음 처리
 */
exports.markAllAsRead = async (req, res) => {
  try {
    const userId = req.user.id;

    await Notification.update(
      { isRead: true },
      { where: { userId, isRead: false } }
    );

    res.json({ message: '모든 알림을 읽음으로 표시했습니다' });
  } catch (error) {
    console.error('모든 알림 읽음 처리 오류:', error);
    res.status(500).json({ error: '모든 알림 읽음 처리 중 오류가 발생했습니다' });
  }
};

/**
 * 읽지 않은 알림 개수 조회
 */
exports.getUnreadCount = async (req, res) => {
  try {
    const userId = req.user.id;

    const unreadCount = await Notification.count({
      where: { userId, isRead: false }
    });

    res.json({ unreadCount });
  } catch (error) {
    console.error('읽지 않은 알림 개수 조회 오류:', error);
    res.status(500).json({ error: '알림 개수 조회 중 오류가 발생했습니다' });
  }
};

/**
 * 알림 삭제
 */
exports.deleteNotification = async (req, res) => {
  try {
    const { notificationId } = req.params;
    const userId = req.user.id;

    const notification = await Notification.findByPk(notificationId);

    if (!notification) {
      return res.status(404).json({ error: '알림을 찾을 수 없습니다' });
    }

    if (notification.userId !== userId) {
      return res.status(403).json({ error: '권한이 없습니다' });
    }

    await notification.destroy();

    res.json({ message: '알림이 삭제되었습니다' });
  } catch (error) {
    console.error('알림 삭제 오류:', error);
    res.status(500).json({ error: '알림 삭제 중 오류가 발생했습니다' });
  }
};
