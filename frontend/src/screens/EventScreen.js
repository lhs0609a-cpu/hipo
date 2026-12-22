import {ClayEmoji} from '../components/Clay';
import React, { useState, useEffect, useCallback } from 'react';
import {
  View,
  Text,
  FlatList,
  TouchableOpacity,
  StyleSheet,
  RefreshControl,
  ActivityIndicator,
  Image,
  Linking,
} from 'react-native';
import { Ionicons } from '../components/Clay';
import { eventAPI, newsAPI } from '../services/api';
import { COLORS } from '../constants/colors';

const EventScreen = ({ navigation }) => {
  const [events, setEvents] = useState([]);
  const [expanded, setExpanded] = useState(null);
  const [newsError, setNewsError] = useState('');
  const [news, setNews] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [activeTab, setActiveTab] = useState('events');
  const [error, setError] = useState(null);

  const fetchData = async () => {
    try {
      setError(null);
      const [eventsRes, newsRes] = await Promise.all([
        eventAPI.getAll(),
        newsAPI
          .getAll()
          .catch((error) => ({ problem: error.response?.data?.error || '뉴스를 불러올 수 없습니다.' })),
      ]);

      setEvents(eventsRes.data?.events || eventsRes.data || []);
      setNewsError(newsRes.problem || '');
      setNews(
        (newsRes.data?.articles || []).map((item) => ({
          ...item,
          id: item.url,
          category: item.source?.name || '뉴스',
          summary: item.description,
          date: item.publishedAt?.slice(0, 10),
        })),
      );
    } catch (err) {
      console.error('Error fetching data:', err);
      setError('데이터를 불러오는데 실패했습니다');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  useEffect(() => {
    fetchData();
  }, []);

  const onRefresh = useCallback(() => {
    setRefreshing(true);
    fetchData();
  }, []);

  const getCategoryColor = (category) => {
    switch (category) {
      case '공지':
        return '#007AFF';
      case '상장':
        return '#4CAF50';
      case '배당':
        return '#FF9800';
      case '업데이트':
        return '#9C27B0';
      default:
        return '#666';
    }
  };

  const renderEventItem = ({ item }) => (
    <TouchableOpacity
      onPress={() => setExpanded(expanded === item.id ? null : item.id)}
      style={styles.eventCard}
    >
      <View style={styles.eventImagePlaceholder}>
        <ClayEmoji style={styles.eventEmoji}>🎉</ClayEmoji>
      </View>
      <View style={styles.eventContent}>
        <View style={styles.eventHeader}>
          {item.isActive && (
            <View style={styles.activeBadge}>
              <Text style={styles.activeBadgeText}>진행중</Text>
            </View>
          )}
        </View>
        <Text style={styles.eventTitle}>{item.title}</Text>
        <Text style={styles.eventDescription} numberOfLines={expanded === item.id ? undefined : 2}>
          {item.description}
        </Text>
        <Text style={styles.eventDate}>
          {item.startDate} ~ {item.endDate}
        </Text>
      </View>
    </TouchableOpacity>
  );

  const renderNewsItem = ({ item }) => (
    <TouchableOpacity
      onPress={() => Linking.openURL(item.url).catch(() => setError('뉴스를 열 수 없습니다.'))}
      style={styles.newsCard}
    >
      <View style={styles.newsHeader}>
        <View style={[styles.categoryBadge, { backgroundColor: getCategoryColor(item.category) }]}>
          <Text style={styles.categoryText}>{item.category}</Text>
        </View>
        <Text style={styles.newsDate}>{item.date}</Text>
      </View>
      <Text style={styles.newsTitle}>{item.title}</Text>
      <Text style={styles.newsSummary} numberOfLines={2}>
        {item.summary}
      </Text>
    </TouchableOpacity>
  );

  if (loading) {
    return (
      <View style={styles.loadingContainer}>
        <ActivityIndicator size="large" color={COLORS.primary} />
      </View>
    );
  }

  if (error) {
    return (
      <View style={styles.errorContainer}>
        <Ionicons name="alert-circle-outline" size={48} color={COLORS.error} />
        <Text style={styles.errorText}>{error}</Text>
        <TouchableOpacity style={styles.retryButton} onPress={fetchData}>
          <Text style={styles.retryText}>다시 시도</Text>
        </TouchableOpacity>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <Text style={styles.headerTitle}>이벤트 & 뉴스</Text>
        <Text style={styles.headerSubtitle}>HIPO의 새로운 소식</Text>
      </View>

      <View style={styles.tabContainer}>
        <TouchableOpacity
          style={[styles.tab, activeTab === 'events' && styles.activeTab]}
          onPress={() => setActiveTab('events')}
        >
          <Text style={[styles.tabText, activeTab === 'events' && styles.activeTabText]}>이벤트</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.tab, activeTab === 'news' && styles.activeTab]}
          onPress={() => setActiveTab('news')}
        >
          <Text style={[styles.tabText, activeTab === 'news' && styles.activeTabText]}>뉴스</Text>
        </TouchableOpacity>
      </View>

      {activeTab === 'events' ? (
        <FlatList
          data={events}
          renderItem={renderEventItem}
          keyExtractor={(item) => item.id.toString()}
          contentContainerStyle={styles.listContainer}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
          ListEmptyComponent={
            <View style={styles.emptyContainer}>
              <ClayEmoji style={styles.emptyIcon}>🎈</ClayEmoji>
              <Text style={styles.emptyText}>진행 중인 이벤트가 없습니다</Text>
            </View>
          }
        />
      ) : (
        <FlatList
          data={news}
          renderItem={renderNewsItem}
          keyExtractor={(item) => item.id.toString()}
          contentContainerStyle={styles.listContainer}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
          ListEmptyComponent={
            <View style={styles.emptyContainer}>
              <ClayEmoji style={styles.emptyIcon}>📰</ClayEmoji>
              <Text style={styles.emptyText}>{newsError || '뉴스가 없습니다'}</Text>
            </View>
          }
        />
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: COLORS.background,
  },
  loadingContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: COLORS.background,
  },
  errorContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: COLORS.background,
    padding: 20,
  },
  errorText: {
    fontSize: 16,
    color: COLORS.textSecondary,
    marginTop: 12,
    textAlign: 'center',
  },
  retryButton: {
    marginTop: 16,
    paddingVertical: 10,
    paddingHorizontal: 20,
    backgroundColor: COLORS.primary,
    borderRadius: 8,
  },
  retryText: {
    color: COLORS.white,
    fontWeight: '600',
  },
  header: {
    backgroundColor: COLORS.primary,
    paddingTop: 50,
    paddingBottom: 20,
    paddingHorizontal: 20,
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
  tabContainer: {
    flexDirection: 'row',
    backgroundColor: '#fff',
    padding: 4,
    margin: 16,
    marginBottom: 0,
    borderRadius: 12,
  },
  tab: {
    flex: 1,
    paddingVertical: 12,
    alignItems: 'center',
    borderRadius: 10,
  },
  activeTab: {
    backgroundColor: '#2767ec',
  },
  tabText: {
    fontSize: 15,
    fontWeight: '600',
    color: '#53647b',
  },
  activeTabText: {
    color: '#fff',
  },
  listContainer: {
    padding: 16,
  },
  eventCard: {
    backgroundColor: '#fff',
    borderRadius: 16,
    overflow: 'hidden',
    marginBottom: 16,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 4,
    elevation: 3,
  },
  eventImagePlaceholder: {
    height: 120,
    backgroundColor: '#e3f2fd',
    justifyContent: 'center',
    alignItems: 'center',
  },
  eventEmoji: {
    fontSize: 48,
  },
  eventContent: {
    padding: 16,
  },
  eventHeader: {
    flexDirection: 'row',
    marginBottom: 8,
  },
  activeBadge: {
    backgroundColor: '#4CAF50',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12,
  },
  activeBadgeText: {
    color: '#fff',
    fontSize: 12,
    fontWeight: '600',
  },
  eventTitle: {
    fontSize: 18,
    fontWeight: 'bold',
    color: '#243248',
    marginBottom: 8,
  },
  eventDescription: {
    fontSize: 14,
    color: '#53647b',
    lineHeight: 20,
    marginBottom: 8,
  },
  eventDate: {
    fontSize: 13,
    color: '#718096',
  },
  newsCard: {
    backgroundColor: '#fff',
    borderRadius: 18,
    padding: 16,
    marginBottom: 12,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.1,
    shadowRadius: 2,
    elevation: 2,
  },
  newsHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
  },
  categoryBadge: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12,
  },
  categoryText: {
    color: '#fff',
    fontSize: 12,
    fontWeight: '600',
  },
  newsDate: {
    fontSize: 13,
    color: '#718096',
  },
  newsTitle: {
    fontSize: 16,
    fontWeight: '600',
    color: '#243248',
    marginBottom: 6,
  },
  newsSummary: {
    fontSize: 14,
    color: '#53647b',
    lineHeight: 20,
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
  },
});

export default EventScreen;
