import React, { createContext, useState, useEffect, useContext, useRef } from 'react';
import { Alert, AppState } from 'react-native';
import notificationService from '../services/notificationService';
import { t } from '../i18n';
import { useAuth } from './AuthContext';
import { openNotification } from '../navigation/navigationRef';

const NotificationContext = createContext();

export const useNotifications = () => {
  const context = useContext(NotificationContext);
  if (!context) {
    throw new Error('useNotifications must be used within NotificationProvider');
  }
  return context;
};

export const NotificationProvider = ({ children }) => {
  const { isAuthenticated, user, sessionVersion } = useAuth();
  const [pushToken, setPushToken] = useState(null);
  const [permissionGranted, setPermissionGranted] = useState(false);
  const [badgeCount, setBadgeCount] = useState(0);
  const [lastNotification, setLastNotification] = useState(null);
  const [registrationError, setRegistrationError] = useState('');
  const appState = useRef(AppState.currentState);

  const generation = useRef(0);
  useEffect(() => {
    const current = ++generation.current;
    setPushToken(null);
    setPermissionGranted(false);
    setLastNotification(null);
    setRegistrationError('');
    setBadgeCount(0);
    if (!isAuthenticated || !user?.id) return;
    const active = () => generation.current === current;
    const refresh = async () => {
      const status = await notificationService.getPermissionStatus();
      if (!active()) return;
      setPermissionGranted(status === 'granted');
      if (status === 'granted') await requestPermission();
      else {
        setPushToken(null);
        if (status === 'denied') await notificationService.unregister(user.id);
      }
      const count = await notificationService.getBadgeCount();
      if (active()) setBadgeCount(count);
    };
    notificationService.setupNotificationListeners(
      notification => { if (active()) handleNotificationReceived(notification); },
      response => { if (active()) handleNotificationTapped(response, active); },
      user.id,
    );
    const check = () => refresh().catch(() => {
      if (active()) setRegistrationError('알림 상태를 확인하지 못했습니다.');
    });
    check();
    const subscription = AppState.addEventListener('change', next => {
      const previous = appState.current;
      appState.current = next;
      if (next === 'active' && /inactive|background/.test(previous || '')) check();
    });
    return () => {
      generation.current++;
      subscription.remove();
      notificationService.removeNotificationListeners();
    };
  }, [isAuthenticated, user?.id, sessionVersion]);

  const handleNotificationReceived = (notification) => {
    setLastNotification(notification);

    // Update badge count
    setBadgeCount(prev => prev + 1);
  };

  const handleNotificationTapped = (response, active) => {
    const { notification } = response;
    setLastNotification(notification);

    // Handle navigation based on notification data
    if (notification.request.content.data) {
      openNotification(notification.request.content.data, active);
    }
  };

  const registering = useRef(null);
  const requestPermission = async () => {
    const current = generation.current;
    if (!isAuthenticated || !user?.id || registering.current === current) return false;
    registering.current = current;
    try {
      const token = await notificationService.registerForPushNotifications();
      const status = await notificationService.getPermissionStatus();
      if (current !== generation.current) return false;
      setPermissionGranted(status === 'granted');
      if (token && status === 'granted') {
        await notificationService.sendTokenToBackend(token, user.id);
        if (current !== generation.current) return false;
        setPushToken(token);
        setRegistrationError('');
        return true;
      }
    } catch (_) {
      // The service provides a user-facing failure reason.
    } finally {
      if (registering.current === current) registering.current = null;
    }
    if (current === generation.current) {
      setPushToken(null);
      setRegistrationError(notificationService.getRegistrationError() || '알림 등록을 완료하지 못했습니다.');
    }
    return false;
  };

  const scheduleNotification = async (title, body, data = {}, seconds = 0) => {
    if (!permissionGranted) {
      Alert.alert(
        t('notifications.permissionRequired'),
        t('notifications.permissionMessage'),
        [
          { text: t('common.cancel'), style: 'cancel' },
          { text: t('settings.settings'), onPress: requestPermission },
        ]
      );
      return null;
    }

    if (!user?.id || !isAuthenticated) return null;
    return await notificationService.scheduleLocalNotification(title, body, { ...data, recipientId: user.id }, seconds);
  };

  const clearBadge = async () => {
    await notificationService.clearBadge();
    setBadgeCount(0);
  };

  const updateBadgeCount = async (count) => {
    await notificationService.setBadgeCount(count);
    setBadgeCount(count);
  };

  const value = {
    pushToken,
    permissionGranted,
    badgeCount,
    lastNotification,
    registrationError,
    requestPermission,
    scheduleNotification,
    clearBadge,
    updateBadgeCount,
  };

  return (
    <NotificationContext.Provider value={value}>
      {children}
    </NotificationContext.Provider>
  );
};

export default NotificationContext;
