const socketIo = require('socket.io');
const { socketSession } = require('../middleware/auth');

let io;

// Socket.IO 초기화
function initSocket(server) {
  io = socketIo(server, {
    cors: {
      origin: '*',
      methods: ['GET', 'POST']
    }
  });

  // 인증 미들웨어
  io.use(async (socket, next) => {
    const token = socket.handshake.auth.token;

    if (!token) {
      return next(new Error('인증 토큰이 필요합니다'));
    }

    try {
      const session = await socketSession(token);
      if (!session) return next(new Error('현재 계정으로 연결할 수 없습니다.'));
      socket.userId = session.userId;
      socket.data.username = session.username;
      socket.data.expiresAt = session.expiresAt;
      next();
    } catch (error) {
      next(new Error('유효하지 않은 토큰입니다'));
    }
  });

  // 연결 이벤트
  io.on('connection', (socket) => {
    if (socket.data.expiresAt) {
      let timer;
      const checkExpiry = () => {
        const remaining = socket.data.expiresAt - Date.now();
        if (remaining <= 0) return socket.disconnect(true);
        timer = setTimeout(checkExpiry, Math.min(remaining, 2147483647));
        timer.unref();
      };
      socket.once('disconnect', () => clearTimeout(timer));
      checkExpiry();
      if (!socket.connected) return;
    }
    console.log(`사용자 연결됨: ${socket.userId}`);

    // 사용자를 자신의 방에 참여시킴
    socket.join(`user:${socket.userId}`);

    // 연결 해제
    socket.on('disconnect', () => {
      console.log(`사용자 연결 해제됨: ${socket.userId}`);
    });

    // DM 메시지 전송 이벤트
    socket.on('message:send', (data) => {
      // 메시지 수신자에게 전송
      socket.to(`user:${data.recipientId}`).emit('message:new', data);
    });

    // DM 타이핑 이벤트
    socket.on('typing:start', (data) => {
      socket.to(`user:${data.recipientId}`).emit('typing:start', {
        userId: socket.userId
      });
    });

    socket.on('typing:stop', (data) => {
      socket.to(`user:${data.recipientId}`).emit('typing:stop', {
        userId: socket.userId
      });
    });

    // === 커뮤니티 채팅방 이벤트 ===

    const wanted = new Set();
    const communityKey = data => typeof data === 'string' ? data : data?.communityId;
    const publishCount = (communityId, room) => io.to(room).emit('community:user_count', {
      communityId, count: io.sockets.adapter.rooms.get(room)?.size || 0,
    });
    socket.on('community:join', async data => {
      const communityId = communityKey(data);
      if (typeof communityId !== 'string') return;
      const room = 'community:' + communityId;
      wanted.add(room);
      try {
        await chat.roomAccess(communityId, socket.userId, false, true);
        if (!socket.connected || !wanted.has(room) || socket.rooms.has(room)) return;
        socket.join(room);
        socket.to(room).emit('community:user_joined', { communityId, userId: socket.userId });
        publishCount(communityId, room);
      } catch {
        wanted.delete(room);
        socket.emit('community:denied', { communityId });
      }
    });
    socket.on('community:leave', data => {
      const communityId = communityKey(data);
      const room = 'community:' + communityId;
      wanted.delete(room);
      if (!socket.rooms.has(room)) return;
      socket.leave(room);
      io.to(room).emit('community:user_left', { communityId, userId: socket.userId });
      publishCount(communityId, room);
    });
    // Message bodies are accepted only by the authenticated chat API.
    for (const state of ['start', 'stop']) {
      socket.on('chat:typing:' + state, data => {
        const communityId = communityKey(data);
        const room = 'community:' + communityId;
        if (socket.rooms.has(room)) socket.to(room).emit('chat:typing:' + state, {
          userId: socket.userId, username: socket.data.username, communityId,
        });
      });
    }
    socket.on('chat:read', data => {
      const communityId = communityKey(data);
      const room = 'community:' + communityId;
      if (socket.rooms.has(room)) io.to(room).emit('chat:read_receipt', {
        userId: socket.userId, messageId: data.messageId, communityId,
      });
    });
    socket.on('community:request_user_count', data => {
      const communityId = communityKey(data);
      const room = 'community:' + communityId;
      if (socket.rooms.has(room)) publishCount(communityId, room);
    });

    // === 주주 전용 커뮤니티 이벤트 ===

    const chat = require('../services/shareholderCommunityService');
    let requestedRoom = null;
    const nameFor = (id, vip) => (vip ? 'shareholder-vip:' : 'shareholder:') + id;
    const online = (communityId, isVipRoom, room) => socket.emit('shareholder:online_count', {
      communityId, isVipRoom, count: io.sockets.adapter.rooms.get(room)?.size || 0,
    });
    socket.on('shareholder:join', async (data = {}) => {
      const { communityId, isVipRoom = false } = data || {};
      if (typeof communityId !== 'string' || typeof isVipRoom !== 'boolean') return;
      const room = nameFor(communityId, isVipRoom);
      requestedRoom = room;
      try {
        await chat.roomAccess(communityId, socket.userId, isVipRoom, true);
        if (!socket.connected || requestedRoom !== room || socket.rooms.has(room)) return;
        socket.join(room);
        socket.to(room).emit('shareholder:user_joined', {
          communityId, userId: socket.userId, isVipRoom,
          onlineCount: io.sockets.adapter.rooms.get(room)?.size || 0,
        });
        online(communityId, isVipRoom, room);
      } catch {
        socket.emit('shareholder:denied', { communityId, isVipRoom });
      }
    });
    socket.on('shareholder:leave', data => {
      const { communityId, isVipRoom = false } = data || {};
      const room = nameFor(communityId, isVipRoom);
      if (requestedRoom === room) requestedRoom = null;
      if (!socket.rooms.has(room)) return;
      socket.leave(room);
      socket.to(room).emit('shareholder:user_left', {
        communityId, userId: socket.userId, isVipRoom,
        onlineCount: io.sockets.adapter.rooms.get(room)?.size || 0,
      });
    });
    socket.on('shareholder:message', async (data, ack) => {
      const { communityId, content, isVipRoom = false } = data || {};
      try {
        const message = await chat.sendMessage(communityId, socket.userId, content, { isVipRoom });
        sendShareholderMessage(communityId, message, isVipRoom);
        if (typeof ack === 'function') ack({ ok: true });
      } catch {
        if (typeof ack === 'function') ack({ ok: false });
        socket.emit('shareholder:denied', { communityId, isVipRoom });
      }
    });
    for (const state of ['start', 'stop']) {
      socket.on('shareholder:typing:' + state, async data => {
        const { communityId, isVipRoom = false } = data || {};
        const room = nameFor(communityId, isVipRoom);
        if (!socket.rooms.has(room)) return;
        try {
          const { tier } = await chat.roomAccess(communityId, socket.userId, isVipRoom, true);
          const user = await require('../models').User.findByPk(socket.userId, { attributes: ['username'] });
          if (user && socket.rooms.has(room)) socket.to(room).emit('shareholder:typing', {
            communityId, userId: socket.userId, username: user.username, tier, isTyping: state === 'start',
          });
        } catch { socket.leave(room); }
      });
    }
    // Pinning and posting official notices are handled by the authenticated HTTP routes.
    socket.on('shareholder:request_online', data => {
      const { communityId, isVipRoom = false } = data || {};
      const room = nameFor(communityId, isVipRoom);
      if (socket.rooms.has(room)) online(communityId, isVipRoom, room);
    });
  });

  console.log('✅ Socket.IO initialized');
  return io;
}

// Socket.IO 인스턴스 가져오기
function getIO(optional = false) {
  if (optional) return io;
  if (!io) {
    throw new Error('Socket.IO가 초기화되지 않았습니다');
  }
  return io;
}

// 특정 사용자에게 알림 전송
function sendNotificationToUser(userId, notification) {
  const rawType = String(notification.type || '').toLowerCase();
  const type = /dividend/.test(rawType) ? 'dividend' : /alert/.test(rawType) ? 'priceAlert' : /stock|trade/.test(rawType) ? 'trading' : /like|comment|follow|mention|message/.test(rawType) ? 'social' : 'system';
  const data = { ...notification.data, type, notificationId: notification.id };
  if (notification.postId) Object.assign(data, { screen: 'Post', postId: notification.postId });
  if (['discovery', 'person_open'].includes(rawType) && notification.relatedId) {
    Object.assign(data, { screen: 'People', pageId: notification.relatedId });
  }
  require('../services/pushNotificationService').sendToUser(userId, notification.title || 'HIPO 알림', notification.message || '', data).catch(() => {});
  if (io) {
    io.to(`user:${userId}`).emit('notification:new', notification);
  }
}

// 특정 사용자에게 메시지 전송
function sendMessageToUser(userId, message) {
  require('../services/pushNotificationService').sendToUser(userId, '새 메시지', '새 메시지가 도착했습니다', { type: 'social', screen: 'Messages' }).catch(() => {});
  if (io) {
    io.to(`user:${userId}`).emit('message:new', message);
  }
}

// 새 게시글 브로드캐스트 (실시간 활동 피드)
// 작성자 본인에게는 이미 작성 응답이 갔으므로 중복 방지는 클라이언트에서 처리한다.
function broadcastNewPost(post) {
  if (io) {
    io.emit('post:new', {
      id: post.id,
      content: post.content,
      imageUrl: post.imageUrl,
      visibilityType: post.visibilityType,
      isPremium: post.isPremium,
      likesCount: post.likesCount || 0,
      commentsCount: post.commentsCount || 0,
      author: post.author
        ? {
            id: post.author.id,
            username: post.author.username,
            profileImage: post.author.profileImage,
            trustLevel: post.author.trustLevel
          }
        : null,
      createdAt: post.createdAt,
      timestamp: new Date()
    });
  }
}

// 실시간 주가 업데이트 전송
function sendStockPriceUpdate(stockUpdate) {
  if (io) {
    io.emit('stock:price_update', {
      userId: stockUpdate.userId,
      username: stockUpdate.username,
      oldPrice: stockUpdate.oldPrice,
      newPrice: stockUpdate.newPrice,
      changePercent: stockUpdate.changePercent,
      timestamp: new Date()
    });
  }
}

// 배당 알림 전송
function sendDividendNotification(userId, dividend) {
  require('../services/pushNotificationService').notifyDividend(userId, Number(dividend.amount), dividend.creatorName || '보유 주식').catch(() => {});
  if (io) {
    const notification = {
      type: 'DIVIDEND',
      title: '배당금 지급',
      message: `${dividend.amount}원의 배당금이 지급되었습니다`,
      amount: dividend.amount,
      creatorId: dividend.creatorId,
      creatorName: dividend.creatorName,
      timestamp: new Date()
    };

    io.to(`user:${userId}`).emit('dividend:received', notification);
    io.to(`user:${userId}`).emit('notification:new', notification);
  }
}

// 레벨업 알림 전송
function sendLevelUpNotification(userId, levelData) {
  require('../services/pushNotificationService').notifySystem(userId, '레벨 업!', `${levelData.newLevel} 등급이 되었습니다`).catch(() => {});
  if (io) {
    const notification = {
      type: 'LEVEL_UP',
      title: '레벨 업!',
      message: `축하합니다! ${levelData.oldLevel}에서 ${levelData.newLevel}로 레벨업했습니다`,
      oldLevel: levelData.oldLevel,
      newLevel: levelData.newLevel,
      newBadge: levelData.newBadge,
      rewards: levelData.rewards,
      timestamp: new Date()
    };

    io.to(`user:${userId}`).emit('level:up', notification);
    io.to(`user:${userId}`).emit('notification:new', notification);
  }
}

// 주식 알림 전송
function sendStockAlert(userId, alertData) {
  require('../services/pushNotificationService').sendToUser(userId, '주가 알림', alertData.message || '설정한 가격에 도달했습니다', { type: 'priceAlert', screen: 'StockDetail', stockId: alertData.stockId }).catch(() => {});
  if (io) {
    const notification = {
      type: 'STOCK_ALERT',
      title: '주식 알림',
      message: alertData.message,
      alertId: alertData.alertId,
      stockId: alertData.stockId,
      stock: alertData.stock,
      alertType: alertData.alertType,
      triggerPrice: alertData.triggerPrice,
      timestamp: alertData.createdAt || new Date()
    };

    io.to(`user:${userId}`).emit('stock:alert', notification);
    io.to(`user:${userId}`).emit('notification:new', notification);
  }
}

// 주주 커뮤니티 메시지 브로드캐스트
function sendShareholderMessage(communityId, message, isVipRoom = false) {
  if (!io || message.communityId !== communityId || message.isVipRoom !== isVipRoom) return;
  const room = (isVipRoom ? 'shareholder-vip:' : 'shareholder:') + communityId;
  // Send only a refresh signal. The HTTP read rechecks current holdings and bans.
  io.to(room).emit('shareholder:messages_changed', { communityId, isVipRoom });
}

// 주주 커뮤니티 공지 브로드캐스트
function sendShareholderNotice(communityId, notice) {
  if (io) {
    io.to(`shareholder:${communityId}`).emit('shareholder:new_notice', notice);
    io.to(`shareholder-vip:${communityId}`).emit('shareholder:new_notice', notice);
  }
}

// 주주 커뮤니티 시스템 메시지 (입장, 퇴장, 경고 등)
function sendShareholderSystemMessage(communityId, type, data, isVipRoom = false) {
  if (io) {
    const roomName = isVipRoom ? `shareholder-vip:${communityId}` : `shareholder:${communityId}`;
    io.to(roomName).emit('shareholder:system', {
      type,
      ...data,
      timestamp: new Date()
    });
  }
}

// 주주 커뮤니티 접속자 수 조회
function getShareholderOnlineCount(communityId, isVipRoom = false) {
  if (io) {
    const roomName = isVipRoom ? `shareholder-vip:${communityId}` : `shareholder:${communityId}`;
    return io.sockets.adapter.rooms.get(roomName)?.size || 0;
  }
  return 0;
}

module.exports = {
  disconnectAccount(userId) {
    io?.in('user:' + userId).disconnectSockets(true);
  },
  refreshChat(communityId) {
    io?.to('community:' + communityId).emit('chat:changed', { communityId });
  },
  initSocket,
  getIO,
  sendNotificationToUser,
  sendMessageToUser,
  broadcastNewPost,
  sendStockPriceUpdate,
  sendDividendNotification,
  sendLevelUpNotification,
  sendStockAlert,
  sendShareholderMessage,
  sendShareholderNotice,
  sendShareholderSystemMessage,
  getShareholderOnlineCount
};
