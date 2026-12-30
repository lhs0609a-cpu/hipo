import * as Device from 'expo-device';
import Constants from 'expo-constants';
import { Platform } from 'react-native';
import api from '../api/client';
import AsyncStorage from '@react-native-async-storage/async-storage';

// Android Expo Go cannot register remote push tokens. Loading the module itself
// triggers a startup error there, even before the user opens notification settings.
const expoGoAndroid = Platform.OS === 'android' && Constants.executionEnvironment === 'storeClient';
const Notifications = Platform.OS === 'web' || expoGoAndroid ? null : require('expo-notifications');
const DEVICE_TOKEN = 'hipo.devicePushToken';

let listenerAccount = null;
function belongsToSession(notification) {
  return !!listenerAccount && notification?.request?.content?.data?.recipientId === listenerAccount;
}

if (Notifications) Notifications.setNotificationHandler({
  handleNotification: async notification => {
    const show = belongsToSession(notification);
    return { shouldShowBanner: show, shouldShowList: show, shouldPlaySound: show, shouldSetBadge: show };
  },
});

class NotificationService {
  constructor() {
    this.notificationListener = null;
    this.responseListener = null;
    this.expoPushToken = null;
    this.registrationError = null;
    this.pending = Promise.resolve();
    this.handledResponses = new Set();
  }

  // Register for push notifications
  async registerForPushNotifications() {
    this.registrationError = null;
    try {
      if (!Notifications) {
        if (expoGoAndroid) this.registrationError = '푸시 알림은 HIPO 설치 앱에서 사용할 수 있어요.';
        return null;
      }
      if (!Device.isDevice) {
        this.registrationError = '푸시 알림은 실제 기기에 설치한 앱에서 사용할 수 있습니다.';
        return null;
      }

      const projectId = Constants.expoConfig?.extra?.eas?.projectId || Constants.easConfig?.projectId;
      if (!projectId || projectId === 'your-project-id-here') {
        this.registrationError = '현재 앱에 푸시 서비스가 설정되지 않았습니다.';
        return null;
      }
      if (Platform.OS === 'android') {
        await Notifications.setNotificationChannelAsync('default', {
          name: 'HIPO', importance: Notifications.AndroidImportance.MAX,
          vibrationPattern: [0, 250, 250, 250], lightColor: '#FF231F7C',
        });
      }
      // Request permission
      const { status: existingStatus } = await Notifications.getPermissionsAsync();
      let finalStatus = existingStatus;

      if (existingStatus !== 'granted') {
        const { status } = await Notifications.requestPermissionsAsync();
        finalStatus = status;
      }

      if (finalStatus !== 'granted') {
        this.registrationError = '알림 권한이 허용되지 않았습니다. 기기 설정에서 알림을 허용해주세요.';
        return null;
      }

      const token = await Notifications.getExpoPushTokenAsync({
        projectId,
      });

      if (typeof token?.data !== 'string' || !token.data.trim()) throw new Error('Empty token');
      return token.data.trim();
    } catch {
      // Provider errors can contain the device token.
      this.registrationError = '푸시 알림을 등록하지 못했습니다. 연결 상태를 확인하고 다시 시도해주세요.';
      return null;
    }
  }

  // Send token to backend
  enqueue(work) {
    const task = this.pending.then(work);
    this.pending = task.catch(() => {});
    return task;
  }

  unregister(accountId) {
    return this.enqueue(async () => {
      if (Platform.OS === 'web' || !accountId) return;
      const expectedPushToken = this.expoPushToken || await AsyncStorage.getItem(DEVICE_TOKEN);
      if (!expectedPushToken) return;
      await api.post('/users/push-token', { pushToken: null, accountId, expectedPushToken });
      this.expoPushToken = null;
      await AsyncStorage.removeItem(DEVICE_TOKEN);
    });
  }

  async signOutDevice(accountId) {
    if (!accountId || Platform.OS === 'web') return;
    // A failed network request must not leave local reminders on a shared phone.
    // Only remove notifications attributed to this account, never the whole tray.
    const clean = async (load, remove) => {
      const requests = await load();
      await Promise.all(requests.filter(request => request?.identifier &&
        request.content?.data?.recipientId === accountId).map(request => remove(request.identifier)));
    };
    const tasks = [this.unregister(accountId)];
    if (Notifications) {
      tasks.push(
        clean(async () => (await Notifications.getPresentedNotificationsAsync()).map(item => item.request),
          id => Notifications.dismissNotificationAsync(id)),
        clean(() => Notifications.getAllScheduledNotificationsAsync(),
          id => Notifications.cancelScheduledNotificationAsync(id)),
      );
    }
    const failed = (await Promise.allSettled(tasks)).find(result => result.status === 'rejected');
    if (failed) throw failed.reason;
  }

  sendTokenToBackend(token, accountId) {
    return this.enqueue(() => this.registerDevice(token, accountId));
  }

  async registerDevice(token, accountId) {
    try {
      await api.post('/users/push-token', {
        pushToken: token,
        accountId,
        platform: Platform.OS,
      });
      this.expoPushToken = token;
      await AsyncStorage.setItem(DEVICE_TOKEN, token);
      return true;
    } catch (error) {
      this.registrationError = '서버에 알림 기기를 등록하지 못했습니다. 다시 시도해주세요.';
      throw error;
    }
  }

  // Setup notification listeners
  setupNotificationListeners(onNotificationReceived, onNotificationTapped, accountId) {
    if (!Notifications) return;
    this.removeNotificationListeners();
    if (!accountId) return;
    listenerAccount = accountId;
    const generation = this.listenerGeneration;
    const current = notification => generation === this.listenerGeneration && belongsToSession(notification);
    // Expo can deliver the same tap through both the startup query and the live listener.
    let liveTap = false;
    const handleTap = (response, fromStartup = false) => {
      const notification = response?.notification;
      if (!current(notification)) return false;
      const id = notification.request.identifier;
      if (!id) return false;
      if (!fromStartup) liveTap = true;
      const key = JSON.stringify([accountId, id, response.actionIdentifier, notification.date]);
      if (this.handledResponses.has(key)) return false;
      this.handledResponses.add(key);
      if (this.handledResponses.size > 64) this.handledResponses.delete(this.handledResponses.values().next().value);
      onNotificationTapped?.(response);
      return true;
    };
    Notifications.getLastNotificationResponseAsync().then(response => {
      if (response && !liveTap && generation === this.listenerGeneration) {
        handleTap(response, true);
        return Notifications.clearLastNotificationResponseAsync();
      }
    }).catch(() => {});
    // Listener for notifications received while app is foregrounded
    this.notificationListener = Notifications.addNotificationReceivedListener(notification => {
      if (current(notification) && onNotificationReceived) {
        onNotificationReceived(notification);
      }
    });

    // Listener for when a user taps on a notification
    this.responseListener = Notifications.addNotificationResponseReceivedListener(response => {
      if (generation !== this.listenerGeneration) return;
      if (handleTap(response)) Notifications.clearLastNotificationResponseAsync().catch(() => {});
    });
  }

  // Remove listeners
  removeNotificationListeners() {
    listenerAccount = null;
    this.listenerGeneration = (this.listenerGeneration || 0) + 1;
    if (this.notificationListener) {
      this.notificationListener.remove();
      this.notificationListener = null;
    }
    if (this.responseListener) {
      this.responseListener.remove();
      this.responseListener = null;
    }
  }

  // Schedule a local notification
  async scheduleLocalNotification(title, body, data = {}, triggerSeconds = 0) {
    if (!Notifications) return null;
    try {
      const id = await Notifications.scheduleNotificationAsync({
        content: {
          title,
          body,
          data,
          sound: true,
        },
        trigger: triggerSeconds > 0 ? { type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL, seconds: triggerSeconds } : null,
      });
      return id;
    } catch (error) {
      console.error('Error scheduling notification:', error);
      return null;
    }
  }

  // Cancel a scheduled notification
  async cancelNotification(notificationId) {
    if (!Notifications) return null;
    try {
      await Notifications.cancelScheduledNotificationAsync(notificationId);
    } catch (error) {
      console.error('Error canceling notification:', error);
    }
  }

  // Cancel all notifications
  async cancelAllNotifications() {
    if (!Notifications) return null;
    try {
      await Notifications.cancelAllScheduledNotificationsAsync();
    } catch (error) {
      console.error('Error canceling all notifications:', error);
    }
  }

  // Get badge count
  async getBadgeCount() {
    if (!Notifications) return 0;
    try {
      return await Notifications.getBadgeCountAsync();
    } catch (error) {
      console.error('Error getting badge count:', error);
      return 0;
    }
  }

  // Set badge count
  async setBadgeCount(count) {
    if (!Notifications) return;
    try {
      await Notifications.setBadgeCountAsync(count);
    } catch (error) {
      console.error('Error setting badge count:', error);
    }
  }

  // Clear badge
  async clearBadge() {
    if (!Notifications) return;
    try {
      await Notifications.setBadgeCountAsync(0);
    } catch (error) {
      console.error('Error clearing badge:', error);
    }
  }

  // Get notification permissions status
  async getPermissionStatus() {
    if (!Notifications) return 'undetermined';
    try {
      const { status } = await Notifications.getPermissionsAsync();
      return status;
    } catch (error) {
      console.error('Error getting permission status:', error);
      return 'undetermined';
    }
  }

  // Request permissions
  async requestPermissions() {
    if (!Notifications) return false;
    try {
      if (Platform.OS === 'android') await Notifications.setNotificationChannelAsync('default', { name: 'HIPO', importance: Notifications.AndroidImportance.MAX });
      const { status } = await Notifications.requestPermissionsAsync();
      return status === 'granted';
    } catch (error) {
      console.error('Error requesting permissions:', error);
      return false;
    }
  }

  // Get push token
  getPushToken() {
    return this.expoPushToken;
  }
  getRegistrationError() { return this.registrationError; }
}

export default new NotificationService();
