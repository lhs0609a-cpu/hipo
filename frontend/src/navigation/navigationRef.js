import { createNavigationContainerRef } from '@react-navigation/native';
export const navigationRef = createNavigationContainerRef();
let pending;
export function openNotification(data = {}, active = () => true) {
  if (!active()) return;
  const aliases = { Post: 'PostDetail', Messages: 'Messages', Profile: 'Notification', StockDetail: 'Notification', Portfolio: 'Portfolio', Wallet: 'Wallet' };
  let name = Object.prototype.hasOwnProperty.call(aliases, data.screen) ? aliases[data.screen] : 'Notification';
  let params;
  if (data.screen === 'Post' && data.postId) params = { postId: data.postId };
  else if (data.screen === 'Post') name = 'Notification';
  if (data.screen === 'StockDetail' && data.stockId) { name = 'StockDetail'; params = { stockId: data.stockId }; }
  if (data.screen === 'People' && data.pageId) { name = 'People'; params = { pageId: data.pageId }; }
  pending = { name, params, active };
  flushNotification();
}
export function flushNotification() {
  if (pending && navigationRef.isReady()) {
    const target = pending; pending = null;
    if (target.active()) navigationRef.navigate(target.name, target.params);
  }
}
