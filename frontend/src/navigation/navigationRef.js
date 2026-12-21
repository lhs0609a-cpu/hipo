import { createNavigationContainerRef } from '@react-navigation/native';
export const navigationRef = createNavigationContainerRef();
let pending;
export function openNotification(data = {}) {
  const aliases = { Post: 'PostDetail', Messages: 'Messages', Profile: 'Notification', StockDetail: 'Notification', Portfolio: 'Portfolio', Wallet: 'Wallet' };
  let name = aliases[data.screen] || 'Notification';
  let params;
  if (data.screen === 'Post' && data.postId) params = { postId: data.postId };
  else if (data.screen === 'Post') name = 'Notification';
  if (data.screen === 'StockDetail' && data.userId) { name = 'StockDetail'; params = { userId: data.userId }; }
  pending = { name, params };
  flushNotification();
}
export function flushNotification() {
  if (pending && navigationRef.isReady()) {
    const target = pending; pending = null;
    navigationRef.navigate(target.name, target.params);
  }
}
