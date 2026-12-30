import {ClayEmoji} from '../components/Clay';
import { useFocusEffect } from '@react-navigation/native';
import React, { useState, useCallback, useRef } from 'react';
import {
  View,
  Text,
  FlatList,
  TouchableOpacity,
  StyleSheet,
  RefreshControl,
  ActivityIndicator,
} from 'react-native';
import { notificationAPI } from '../services/api';
import { useAuth } from '../contexts/AuthContext';
import { useSocket } from '../contexts/SocketContext';

const NotificationScreen = (props) => {
  const { user } = useAuth();
  return <AccountNotifications accountId={user?.id} key={user?.id || 'guest'} {...props} />;
};

const AccountNotifications = ({ navigation, accountId }) => {
  const { isAuthenticated } = useAuth();
  const { socket, isConnected } = useSocket();
  const [notifications, setNotifications] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState(null);
  const [unreadCount, setUnreadCount] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const requestId = useRef(0);
  const readVersion = useRef(0);
  const alive = useRef(false);

  const clearStaleList = useCallback(() => {
    requestId.current++;
    readVersion.current++;
    setNotifications([]);
    setUnreadCount(0);
    setHasMore(false);
    setLoading(false);
    setRefreshing(false);
    setError('로그인 계정이 변경됐어요. 현재 계정에서 알림을 다시 열어주세요.');
  }, []);

  const fetchNotifications = useCallback(async (before) => {
    if (!isAuthenticated || !alive.current) return;
    const id = ++requestId.current;
    const version = readVersion.current;
    setRefreshing(true);
    setError(null);
    try {
      const { data } = await notificationAPI.getAll({ accountId, before });
      if (id !== requestId.current) return;
      if (version !== readVersion.current) return fetchNotifications(before);
      const rows = data.notifications || [];
      setNotifications(prev => before ? [...prev, ...rows] : rows);
      setUnreadCount(data.unreadCount);
      setHasMore(Boolean(data.hasMore));
    } catch (err) {
      if (id === requestId.current && err.response?.status === 409) return clearStaleList();
      if (id === requestId.current) setError(err.response?.data?.error || '알림을 불러오지 못했어요. 연결을 확인해주세요.');
    } finally {
      if (id === requestId.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [isAuthenticated, accountId, clearStaleList]);

  useFocusEffect(useCallback(() => {
    alive.current = true;
    if (!isAuthenticated) setLoading(false);
    else fetchNotifications();
    const refresh = () => fetchNotifications();
    if (isAuthenticated && isConnected) socket?.on('notification:new', refresh);
    return () => {
      alive.current = false;
      setNotifications([]);
      setLoading(true);
      setHasMore(false);
      setUnreadCount(0);
      requestId.current++;
      socket?.off('notification:new', refresh);
    };
  }, [socket, isConnected, isAuthenticated, fetchNotifications]));

  const markRead = async (id) => {
    try {
      if (id) await notificationAPI.markAsRead(id, accountId);
      else await notificationAPI.markAllAsRead(accountId);
      if (!alive.current) return;
      const read = ++readVersion.current;
      if (!id) return fetchNotifications();
      setNotifications(prev => prev.map(n => n.id === id ? { ...n, isRead: true } : n));
      const version = requestId.current;
      const { data } = await notificationAPI.getUnreadCount(accountId);
      if (version === requestId.current && read === readVersion.current) setUnreadCount(data.unreadCount);
    } catch (err) {
      if (alive.current && err.response?.status === 409) return clearStaleList();
      if (alive.current) setError('읽음 상태를 확인하지 못했어요. 새로고침해주세요.');
    }
  };

  const getNotificationIcon = (type) => {
    switch (type) {
      case 'trade':
        return '📈';
      case 'dividend':
        return '💰';
      case 'follow':
        return '👤';
      case 'like':
        return '❤️';
      case 'comment':
        return '💬';
      case 'system':
        return '🔔';
      default:
        return '📢';
    }
  };

  const getTimeAgo = (dateString) => {
    if (!dateString) return '';
    const now = new Date();
    const date = new Date(dateString);
    const diff = Math.floor((now - date) / 1000);

    if (diff < 60) return '방금 전';
    if (diff < 3600) return `${Math.floor(diff / 60)}분 전`;
    if (diff < 86400) return `${Math.floor(diff / 3600)}시간 전`;
    if (diff < 604800) return `${Math.floor(diff / 86400)}일 전`;
    return date.toLocaleDateString('ko-KR');
  };

  const renderNotificationItem = ({ item }) => {
    return (
      <TouchableOpacity
        style={[
          styles.notificationItem,
          !item.isRead && styles.unreadItem,
        ]}
        onPress={() => {
          if (!item.isRead) markRead(item.id);
          if (item.postId) return navigation.navigate('PostDetail', { postId: item.postId });
          if (['discovery','person_open'].includes(item.type) && item.relatedId) navigation.navigate('People',{pageId:item.relatedId});
        }}
      >
        <View style={styles.iconContainer}>
          <Text style={styles.notificationIcon}>
            {getNotificationIcon(item.type)}
          </Text>
        </View>
        <View style={styles.notificationContent}>
          <Text style={[styles.notificationTitle, !item.isRead && styles.unreadText]}>
            {item.title}
          </Text>
          <Text style={styles.notificationMessage} numberOfLines={2}>
            {item.message}
          </Text>
          <Text style={styles.notificationTime}>
            {getTimeAgo(item.createdAt || item.created_at)}
          </Text>
        </View>
        {!item.isRead && <View style={styles.unreadDot} />}
      </TouchableOpacity>
    );
  };

  if (loading) {
    return (
      <View style={styles.loadingContainer}>
        <ActivityIndicator size="large" color="#007AFF" />
      </View>
    );
  }

  if (!isAuthenticated) {
    return (
      <View style={styles.container}>
        <View style={styles.header}>
          <Text style={styles.headerTitle}>알림</Text>
        </View>
        <View style={styles.loginRequiredContainer}>
          <ClayEmoji style={styles.loginRequiredIcon}>🔔</ClayEmoji>
          <Text style={styles.loginRequiredTitle}>로그인이 필요합니다</Text>
          <Text style={styles.loginRequiredText}>
            알림을 확인하려면{'\n'}로그인해주세요.
          </Text>
          <TouchableOpacity
            style={styles.loginButton}
            onPress={() => navigation.navigate('Login')}
          >
            <Text style={styles.loginButtonText}>로그인하기</Text>
          </TouchableOpacity>
        </View>
      </View>
    );
  }

  if (error && !notifications.length) {
    return (
      <View style={styles.container}>
        <View style={styles.header}>
          <Text style={styles.headerTitle}>알림</Text>
        </View>
        <View style={styles.errorContainer}>
          <Text style={styles.errorIcon}>⚠️</Text>
          <Text style={styles.errorText}>{error}</Text>
          <TouchableOpacity style={styles.retryButton} onPress={() => fetchNotifications()}>
            <Text style={styles.retryButtonText}>다시 시도</Text>
          </TouchableOpacity>
        </View>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <View style={styles.headerTop}>
          <Text style={styles.headerTitle}>알림</Text>
          {unreadCount > 0 && (
            <TouchableOpacity onPress={() => markRead()}>
              <Text style={styles.markAllText}>모두 읽음</Text>
            </TouchableOpacity>
          )}
        </View>
        {unreadCount > 0 && (
          <Text style={styles.headerSubtitle}>읽지 않은 알림 {unreadCount}개</Text>
        )}
      </View>

      <FlatList
        data={notifications}
        renderItem={renderNotificationItem}
        keyExtractor={(item) => item.id?.toString()}
        contentContainerStyle={styles.listContainer}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => fetchNotifications()} />}
        ListHeaderComponent={error ? (
          <TouchableOpacity onPress={() => fetchNotifications()} accessibilityRole="button">
            <Text style={styles.errorText}>{error} 다시 시도</Text>
          </TouchableOpacity>
        ) : null}
        ListFooterComponent={hasMore && notifications.length > 0 ? (
          <TouchableOpacity disabled={refreshing} accessibilityRole="button" style={{ padding: 18, alignItems: 'center' }}
            onPress={() => fetchNotifications(notifications[notifications.length - 1].id)}>
            <Text style={styles.markAllText}>{refreshing ? '불러오는 중…' : '이전 알림 더 보기'}</Text>
          </TouchableOpacity>
        ) : null}
        ListEmptyComponent={error ? null :
          <View style={styles.emptyContainer}>
            <Text style={styles.emptyIcon}>🔕</Text>
            <Text style={styles.emptyText}>알림이 없습니다</Text>
            <Text style={styles.emptySubtext}>새로운 소식이 있으면 알려드릴게요</Text>
          </View>
        }
      />
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#f3f5f8',
  },
  loadingContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  header: {
    backgroundColor: '#2767ec',
    paddingTop: 50,
    paddingBottom: 20,
    paddingHorizontal: 20,
  },
  headerTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  headerTitle: {
    fontSize: 24,
    fontWeight: 'bold',
    color: '#fff',
  },
  headerSubtitle: {
    fontSize: 14,
    color: 'rgba(255,255,255,0.8)',
    marginTop: 4,
  },
  markAllText: {
    fontSize: 14,
    color: '#fff',
    fontWeight: '500',
  },
  listContainer: {
    padding: 16,
  },
  notificationItem: {
    backgroundColor: '#fff',
    borderRadius: 12,
    padding: 16,
    marginBottom: 12,
    flexDirection: 'row',
    alignItems: 'flex-start',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.1,
    shadowRadius: 2,
    elevation: 2,
  },
  unreadItem: {
    backgroundColor: '#f0f7ff',
  },
  iconContainer: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: '#f3f5f8',
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 12,
  },
  notificationIcon: {
    fontSize: 20,
  },
  notificationContent: {
    flex: 1,
  },
  notificationTitle: {
    fontSize: 15,
    color: '#243248',
    marginBottom: 4,
  },
  unreadText: {
    fontWeight: '600',
  },
  notificationMessage: {
    fontSize: 14,
    color: '#53647b',
    lineHeight: 20,
  },
  notificationTime: {
    fontSize: 12,
    color: '#718096',
    marginTop: 6,
  },
  unreadDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: '#2767ec',
    marginLeft: 8,
  },
  emptyContainer: {
    alignItems: 'center',
    paddingTop: 60,
  },
  emptyIcon: {
    fontSize: 48,
    marginBottom: 16,
  },
  emptyText: {
    fontSize: 16,
    color: '#53647b',
    marginBottom: 8,
  },
  emptySubtext: {
    fontSize: 14,
    color: '#718096',
  },
  loginRequiredContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 40,
  },
  loginRequiredIcon: {
    fontSize: 64,
    marginBottom: 20,
  },
  loginRequiredTitle: {
    fontSize: 22,
    fontWeight: 'bold',
    color: '#243248',
    marginBottom: 12,
  },
  loginRequiredText: {
    fontSize: 16,
    color: '#53647b',
    textAlign: 'center',
    lineHeight: 24,
    marginBottom: 30,
  },
  loginButton: {
    backgroundColor: '#2767ec',
    paddingVertical: 14,
    paddingHorizontal: 60,
    borderRadius: 10,
  },
  loginButtonText: {
    color: '#fff',
    fontSize: 17,
    fontWeight: '600',
  },
  errorContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 40,
  },
  errorIcon: {
    fontSize: 48,
    marginBottom: 16,
  },
  errorText: {
    fontSize: 16,
    color: '#53647b',
    textAlign: 'center',
    lineHeight: 24,
    marginBottom: 20,
  },
  retryButton: {
    backgroundColor: '#2767ec',
    paddingVertical: 12,
    paddingHorizontal: 30,
    borderRadius: 8,
  },
  retryButtonText: {
    color: '#fff',
    fontSize: 16,
    fontWeight: '600',
  },
});

export default NotificationScreen;
