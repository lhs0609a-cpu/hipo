const { Expo } = require('expo-server-sdk');
const { User, PushReceipt } = require('../models');
const { Op } = require('sequelize');

class PushNotificationService {
  constructor() {
    this.expo = new Expo({
      accessToken: process.env.EXPO_ACCESS_TOKEN,
    });
  }

  async saveTickets(messages, tickets) {
    // Expo tickets acknowledge queueing only. Never log provider messages or device tokens.
    const accepted = [];
    for (let i = 0; i < tickets.length; i++) {
      const ticket = tickets[i];
      const pushToken = messages[i]?.to;
      if (!pushToken || !ticket) continue;
      if (ticket.details?.error === 'DeviceNotRegistered') {
        await User.update({ pushToken: null, pushPlatform: null }, { where: { pushToken } });
      } else if (ticket.status === 'ok' && ticket.id) {
        await PushReceipt.findOrCreate({ where: { id: ticket.id }, defaults: {
          pushToken, nextCheckAt: new Date(Date.now() + 15 * 60000),
        } });
        accepted.push(ticket);
      }
    }
    if (accepted.length < messages.length) {
      console.warn('Push queue did not accept all messages', { requested: messages.length, accepted: accepted.length });
    }
    return accepted;
  }

  async checkReceipts() {
    const pending = await PushReceipt.findAll({ where: { status: 'PENDING', nextCheckAt: { [Op.lte]: new Date() } },
      order: [['nextCheckAt', 'ASC']], limit: 300 });
    for (const ids of this.expo.chunkPushNotificationReceiptIds(pending.map(row => row.id))) {
      let receipts;
      try {
        receipts = await this.expo.getPushNotificationReceiptsAsync(ids);
      } catch {
        // Rotate failed batches just like unavailable receipts, including the 24h cutoff.
        console.warn('Push receipt provider unavailable', { count: ids.length });
        receipts = {};
      }
      for (const id of ids) {
        const row = pending.find(item => item.id === id);
        const receipt = receipts?.[id];
        if (!receipt) {
          const expired = Date.now() - new Date(row.createdAt).getTime() >= 24 * 3600000;
          await row.update({ status: expired ? 'EXPIRED' : 'PENDING', errorCode: expired ? 'ReceiptUnavailable' : null,
            nextCheckAt: new Date(Date.now() + 15 * 60000) });
          continue;
        }
        if (receipt.details?.error === 'DeviceNotRegistered') await User.update({ pushToken: null, pushPlatform: null }, { where: { pushToken: row.pushToken } });
        await row.update({ status: receipt.status === 'ok' ? 'ACCEPTED' : 'ERROR', errorCode: receipt.details?.error || null });
      }
    }
    await PushReceipt.destroy({ where: { status: { [Op.ne]: 'PENDING' }, updatedAt: { [Op.lt]: new Date(Date.now() - 7 * 86400000) } } });
    return pending.length;
  }

  // Send push notification to a single user
  async sendToUser(userId, title, body, data = {}) {
    try {
      const user = await User.findByPk(userId);

      if (!user || !user.pushToken) {
        return null;
      }

      // Check notification settings
      const settings = user.notificationSettings || {};
      if (data.type && settings[data.type] === false) {
        return null;
      }

      return await this.sendNotification(user.pushToken, title, body, { ...data, recipientId: user.id });
    } catch {
      console.error('Error sending push to user');
      return null;
    }
  }

  // Send push notification to multiple users
  async sendToUsers(userIds, title, body, data = {}) {
    try {
      const users = await User.findAll({
        where: {
          id: userIds
        },
        attributes: ['id', 'pushToken', 'notificationSettings']
      });

      const recipients = users
        .filter(user => user.pushToken && Expo.isExpoPushToken(user.pushToken))
        .filter(user => {
          // Check notification settings
          const settings = user.notificationSettings || {};
          return !data.type || settings[data.type] !== false;
        })
        .map(user => ({ token: user.pushToken, recipientId: user.id }));

      if (recipients.length === 0) {
        console.log('No valid push tokens found');
        return [];
      }

      return await this.sendBatchNotifications(recipients, title, body, data);
    } catch {
      console.error('Error sending push to users');
      return [];
    }
  }

  // Send a single push notification
  async sendNotification(pushToken, title, body, data = {}) {
    try {
      // Check that the push token is valid
      if (!Expo.isExpoPushToken(pushToken)) {
        console.error('Invalid Expo push token');
        return null;
      }

      const message = {
        to: pushToken,
        sound: 'default',
        title,
        body,
        data,
        priority: 'high',
        badge: 1,
        channelId: 'default',
      };

      const ticket = await this.expo.sendPushNotificationsAsync([message]);
      const accepted = await this.saveTickets([message], ticket);
      return accepted[0] || null;
    } catch {
      console.error('Error sending push notification');
      return null;
    }
  }

  // Send batch push notifications
  async sendBatchNotifications(recipients, title, body, data = {}) {
    try {
      const messages = recipients.map(({ token, recipientId }) => ({
        to: token,
        sound: 'default',
        title,
        body,
        data: { ...data, recipientId },
        priority: 'high',
        badge: 1,
        channelId: 'default',
      }));

      // Chunk messages for batch sending (Expo limit: 100 per batch)
      const chunks = this.expo.chunkPushNotifications(messages);
      const tickets = [];

      for (const chunk of chunks) {
        try {
          const chunkTickets = await this.expo.sendPushNotificationsAsync(chunk);
          tickets.push(...await this.saveTickets(chunk, chunkTickets));
        } catch {
          console.error('Error sending chunk');
        }
      }

      console.log('Push queue accepted', tickets.length);
      return tickets;
    } catch {
      console.error('Error sending batch notifications');
      return [];
    }
  }

  // Notification templates
  async notifyTrade(userId, tradeType, stockName, quantity, price) {
    const title = tradeType === 'buy' ? '매수 완료' : '매도 완료';
    const body = `${stockName} ${quantity}주를 주당 ${price.toLocaleString()} PO에 ${tradeType === 'buy' ? '매수' : '매도'}했습니다`;

    return await this.sendToUser(userId, title, body, {
      type: 'trading',
      screen: 'Portfolio',
      tradeType,
      stockName,
    });
  }

  async notifyDividend(userId, amount, stockName) {
    const title = '배당금 수령';
    const body = `${stockName}에서 ${amount.toLocaleString()} PO 배당금을 받았습니다`;

    return await this.sendToUser(userId, title, body, {
      type: 'dividend',
      screen: 'Wallet',
      amount,
      stockName,
    });
  }

  async notifyPriceAlert(userId, stockName, currentPrice, targetPrice, alertType) {
    const title = '주가 알림';
    let body;

    if (alertType === 'above') {
      body = `${stockName} 주가가 ${targetPrice.toLocaleString()} PO를 돌파했습니다! (현재가: ${currentPrice.toLocaleString()} PO)`;
    } else if (alertType === 'below') {
      body = `${stockName} 주가가 ${targetPrice.toLocaleString()} PO 아래로 떨어졌습니다! (현재가: ${currentPrice.toLocaleString()} PO)`;
    } else {
      body = `${stockName} 주가가 크게 변동했습니다! (현재가: ${currentPrice.toLocaleString()} PO)`;
    }

    return await this.sendToUser(userId, title, body, {
      type: 'priceAlert',
      screen: 'StockDetail',
      stockName,
      currentPrice,
    });
  }

  async notifyNewFollower(userId, followerName) {
    const title = '새로운 팔로워';
    const body = `${followerName}님이 회원님을 팔로우하기 시작했습니다`;

    return await this.sendToUser(userId, title, body, {
      type: 'social',
      screen: 'Profile',
      followerName,
    });
  }

  async notifyNewComment(userId, commenterName, postId) {
    const title = '새로운 댓글';
    const body = `${commenterName}님이 회원님의 게시물에 댓글을 남겼습니다`;

    return await this.sendToUser(userId, title, body, {
      type: 'social',
      screen: 'Post',
      postId,
    });
  }

  async notifyNewLike(userId, likerName, postId) {
    const title = '새로운 좋아요';
    const body = `${likerName}님이 회원님의 게시물을 좋아합니다`;

    return await this.sendToUser(userId, title, body, {
      type: 'social',
      screen: 'Post',
      postId,
    });
  }

  async notifyNewMessage(userId, senderName) {
    const title = '새로운 메시지';
    const body = `${senderName}님으로부터 새로운 메시지가 도착했습니다`;

    return await this.sendToUser(userId, title, body, {
      type: 'social',
      screen: 'Messages',
      senderName,
    });
  }

  async notifyStockMovement(userId, stockName, changePercent) {
    const isUp = changePercent > 0;
    const title = isUp ? '주가 급등 알림' : '주가 급락 알림';
    const body = `${stockName} 주가가 ${Math.abs(changePercent).toFixed(2)}% ${isUp ? '상승' : '하락'}했습니다`;

    return await this.sendToUser(userId, title, body, {
      type: 'priceAlert',
      screen: 'StockDetail',
      stockName,
      changePercent,
    });
  }

  async notifySystem(userId, title, body) {
    return await this.sendToUser(userId, title, body, {
      type: 'system',
    });
  }
}

module.exports = new PushNotificationService();
