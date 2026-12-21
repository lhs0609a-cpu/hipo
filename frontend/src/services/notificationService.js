import * as Notifications from 'expo-notifications';
import * as Device from 'expo-device';
import Constants from 'expo-constants';
import { Platform } from 'react-native';
import api from '../api/client';

// Configure notification handling
if (Platform.OS !== 'web') Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: true,
  }),
});

class NotificationService {
  constructor() {
    this.notificationListener = null;
    this.responseListener = null;
    this.expoPushToken = null;
    this.registrationError = null;
  }

  // Register for push notifications
  async registerForPushNotifications() {
    this.registrationError = null;
    try {
      if (Platform.OS === 'web') return null;
      if (!Device.isDevice) {
        this.registrationError = '푸시 알림은 실제 기기에 설치한 앱에서 사용할 수 있습니다.';
        return null;
      }

      if (Platform.OS === 'android') {
        await Notifications.setNotificationChannelAsync('default', { name: 'HIPO', importance: Notifications.AndroidImportance.MAX });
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

      // Get push token
      const projectId = Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;

      if (!projectId || projectId === 'your-project-id-here') {
        this.registrationError = '현재 앱에 푸시 서비스가 설정되지 않았습니다.';
        return null;
      }

      const token = await Notifications.getExpoPushTokenAsync({
        projectId,
      });

      this.expoPushToken = token.data;

      // Configure Android channel
      if (Platform.OS === 'android') {
        await Notifications.setNotificationChannelAsync('default', {
          name: 'default',
          importance: Notifications.AndroidImportance.MAX,
          vibrationPattern: [0, 250, 250, 250],
          lightColor: '#FF231F7C',
        });
      }

      return token.data;
    } catch (error) {
      console.error('Error registering for push notifications:', error);
      this.registrationError = '푸시 알림을 등록하지 못했습니다. 연결 상태를 확인하고 다시 시도해주세요.';
      return null;
    }
  }

  // Send token to backend
  async sendTokenToBackend(token) {
    try {
      await api.post('/users/push-token', {
        pushToken: token,
        platform: Platform.OS,
        deviceInfo: {
          brand: Device.brand,
          modelName: Device.modelName,
          osName: Device.osName,
          osVersion: Device.osVersion,
        },
      });
      console.log('Push token sent to backend');
      return true;
    } catch (error) {
      console.error('Error sending token to backend:', error);
      this.registrationError = '서버에 알림 기기를 등록하지 못했습니다. 다시 시도해주세요.';
      throw error;
    }
  }

  // Setup notification listeners
  setupNotificationListeners(onNotificationReceived, onNotificationTapped) {
    if (Platform.OS === 'web') return;
    this.removeNotificationListeners();
    Notifications.getLastNotificationResponseAsync().then(response => {
      if (response) { onNotificationTapped?.(response); Notifications.clearLastNotificationResponseAsync(); }
    }).catch(() => {});
    // Listener for notifications received while app is foregrounded
    this.notificationListener = Notifications.addNotificationReceivedListener(notification => {
      console.log('Notification received:', notification);
      if (onNotificationReceived) {
        onNotificationReceived(notification);
      }
    });

    // Listener for when a user taps on a notification
    this.responseListener = Notifications.addNotificationResponseReceivedListener(response => {
      console.log('Notification tapped:', response);
      if (onNotificationTapped) {
        onNotificationTapped(response);
      }
    });
  }

  // Remove listeners
  removeNotificationListeners() {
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
    try {
      await Notifications.cancelScheduledNotificationAsync(notificationId);
    } catch (error) {
      console.error('Error canceling notification:', error);
    }
  }

  // Cancel all notifications
  async cancelAllNotifications() {
    try {
      await Notifications.cancelAllScheduledNotificationsAsync();
    } catch (error) {
      console.error('Error canceling all notifications:', error);
    }
  }

  // Get badge count
  async getBadgeCount() {
    if (Platform.OS === 'web') return 0;
    try {
      return await Notifications.getBadgeCountAsync();
    } catch (error) {
      console.error('Error getting badge count:', error);
      return 0;
    }
  }

  // Set badge count
  async setBadgeCount(count) {
    if (Platform.OS === 'web') return;
    try {
      await Notifications.setBadgeCountAsync(count);
    } catch (error) {
      console.error('Error setting badge count:', error);
    }
  }

  // Clear badge
  async clearBadge() {
    if (Platform.OS === 'web') return;
    try {
      await Notifications.setBadgeCountAsync(0);
    } catch (error) {
      console.error('Error clearing badge:', error);
    }
  }

  // Get notification permissions status
  async getPermissionStatus() {
    if (Platform.OS === 'web') return 'undetermined';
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
    if (Platform.OS === 'web') return false;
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
