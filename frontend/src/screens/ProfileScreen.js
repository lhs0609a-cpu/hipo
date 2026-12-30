import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  Alert,
  Platform,
  ActivityIndicator,
  Dimensions,
  Pressable,
} from 'react-native';
import ExchangeChart from '../components/ExchangeChart';
import { useAuth } from '../contexts/AuthContext';
import { getSavedUser } from '../api/auth';
import { getUserProfile, followUser } from '../api/users';
import api from '../api/client';
import theme from '../styles/theme';
import Button from '../components/Button';
import { SectionCard, ListItem, StatsCard } from '../components/Card';

export default function ProfileScreen({ navigation, route }) {
  const { logout } = useAuth();
  const [user, setUser] = useState(null);
  const [currentUser, setCurrentUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [followLoading, setFollowLoading] = useState(false);
  const [posts, setPosts] = useState([]);
  const [postsLoading, setPostsLoading] = useState(false);
  const [postsPage, setPostsPage] = useState(1);
  const [postsTotalPages, setPostsTotalPages] = useState(1);
  const userId = route?.params?.userId;

  useEffect(() => {
    loadProfile();
  }, [userId]);

  const loadProfile = async () => {
    try {
      setLoading(true);
      setUser(null);
      setPosts([]);
      const currentUserData = await getSavedUser();
      setCurrentUser(currentUserData);

      const targetUserId = userId || currentUserData?.id;
      if (!targetUserId) return;
      const profileData = await getUserProfile(targetUserId);
      setUser(profileData.user);
      await loadUserPosts(targetUserId, 1);
    } catch (error) {
      console.error('Profile load error:', error);
    } finally {
      setLoading(false);
    }
  };

  const loadUserPosts = async (targetUserId, page = 1) => {
    try {
      setPostsLoading(true);
      const response = await api.get(`/users/${targetUserId}/posts`, {
        params: { page, limit: 10 },
      });

      const loaded = response.data?.posts || [];
      setPosts((prev) => (page === 1 ? loaded : [...prev, ...loaded]));
      setPostsPage(page);
      setPostsTotalPages(response.data?.pagination?.totalPages || 1);
    } catch (error) {
      console.error('User posts load error:', error);
      if (page === 1) setPosts([]);
    } finally {
      setPostsLoading(false);
    }
  };

  const handleLoadMorePosts = () => {
    if (postsLoading || postsPage >= postsTotalPages) return;
    const targetUserId = user?.id;
    if (targetUserId) loadUserPosts(targetUserId, postsPage + 1);
  };

  const handleFollow = async () => {
    try {
      setFollowLoading(true);
      const result = await followUser(user.id);

      setUser({
        ...user,
        isFollowing: result.isFollowing,
        followersCount: Math.max(0, user.followersCount + Number(result.isFollowing) - Number(user.isFollowing)),
      });
    } catch (error) {
      console.error('Follow error:', error);
      Alert.alert('오류', '팔로우 처리 중 오류가 발생했습니다');
    } finally {
      setFollowLoading(false);
    }
  };

  const handleLogout = async () => {
    Alert.alert('로그아웃', '로그아웃 하시겠습니까?', [
      { text: '취소', style: 'cancel' },
      {
        text: '확인',
        onPress: async () => {
          if (!await logout()) return;
          if (Platform.OS === 'web') window.location.href = '/';
        },
      },
    ]);
  };

  if (loading) {
    return (
      <View style={styles.loadingContainer}>
        <ActivityIndicator size="large" color={theme.colors.primary} />
      </View>
    );
  }

  if (!user) {
    return (
      <View style={styles.loadingContainer}>
        <Text>프로필을 불러올 수 없어요.</Text>
        <Pressable accessibilityRole="button" onPress={loadProfile} hitSlop={12}>
          <Text>다시 시도</Text>
        </Pressable>
      </View>
    );
  }
  const isOwnProfile = user.id === currentUser?.id;
  return (
    <ScrollView style={styles.container} showsVerticalScrollIndicator={false}>
      {/* Profile Header */}
      <View style={styles.header}>
        <View style={styles.profileSection}>
          <View style={styles.avatarContainer}>
            <View style={styles.avatar}>
              <Text style={styles.avatarText}>{user.username?.charAt(0)?.toUpperCase() || '?'}</Text>
            </View>
            {user.isVerified && (
              <View style={styles.verifiedBadge}>
                <Text style={styles.verifiedIcon}>✓</Text>
              </View>
            )}
          </View>

          <View style={styles.profileInfo}>
            <Text style={styles.username}>{user.username}</Text>
            {isOwnProfile && !!user.email && <Text style={styles.email}>{user.email}</Text>}
          </View>
        </View>

        {!isOwnProfile && (
          <Button
            variant={user.isFollowing ? 'outline' : 'primary'}
            size="sm"
            loading={followLoading}
            onPress={handleFollow}
            style={styles.followButton}
          >
            {user.isFollowing ? '팔로잉' : '팔로우'}
          </Button>
        )}
      </View>

      {/* Stats Row */}
      <View style={styles.statsRow}>
        <View style={styles.statItem}>
          <Text style={styles.statValue}>{user.postsCount || 0}</Text>
          <Text style={styles.statLabel}>게시물</Text>
        </View>
        <View style={styles.statDivider} />
        <View style={styles.statItem}>
          <Text style={styles.statValue}>{user.followersCount || 0}</Text>
          <Text style={styles.statLabel}>팔로워</Text>
        </View>
        <View style={styles.statDivider} />
        <View style={styles.statItem}>
          <Text style={styles.statValue}>{user.followingCount || 0}</Text>
          <Text style={styles.statLabel}>팔로잉</Text>
        </View>
      </View>

      {/* Stock Info Section */}
      <SectionCard title="인물 활동">
        <ListItem title="인물 사전과 팬 활동" onPress={() => navigation.navigate('People')} />
        {isOwnProfile && (
          <ListItem title="공식 페이지 시작하기" onPress={() => navigation.navigate('CreatorStart')} />
        )}
      </SectionCard>
      {/* Asset Info */}
      <SectionCard title={isOwnProfile ? "자산 정보" : "신뢰 정보"}>
        {isOwnProfile && user.poBalance != null && <ListItem
          title="PO 잔액"
          right={<Text style={styles.assetValue}>{user.poBalance.toLocaleString()} P</Text>}
        />}
        <ListItem
          title="신뢰도"
          right={
            <View style={styles.trustBadge}>
              <Text style={styles.trustBadgeText}>{user.trustLevel || 'Bronze'}</Text>
            </View>
          }
        />
        <ListItem
          title="신뢰 배수"
          right={<Text style={styles.assetValue}>x{user.trustMultiplier || 1}</Text>}
        />
      </SectionCard>

      {/* Bio */}
      {user.bio && (
        <SectionCard title="소개">
          <View style={styles.bioContainer}>
            <Text style={styles.bioText}>{user.bio}</Text>
          </View>
        </SectionCard>
      )}

      {/* Posts */}
      <SectionCard title={`게시물 ${user.postsCount ? `(${user.postsCount})` : ''}`}>
        {posts.length === 0 && !postsLoading && (
          <View style={styles.emptyPosts}>
            <Text style={styles.emptyPostsText}>아직 작성한 게시물이 없습니다</Text>
          </View>
        )}

        {posts.map((post) => (
          <Pressable
            key={post.id}
            style={styles.postItem}
            onPress={() => navigation.navigate('PostDetail', { postId: post.id })}
          >
            <Text style={styles.postContent} numberOfLines={3}>
              {post.content}
            </Text>
            <View style={styles.postMetaRow}>
              <Text style={styles.postMeta}>❤️ {post.likesCount || 0}</Text>
              <Text style={styles.postMeta}>💬 {post.commentsCount || 0}</Text>
              <Text style={styles.postMeta}>
                {new Date(post.createdAt || post.created_at).toLocaleDateString('ko-KR')}
              </Text>
            </View>
          </Pressable>
        ))}

        {postsLoading && (
          <View style={styles.emptyPosts}>
            <ActivityIndicator size="small" color={theme.colors.primary} />
          </View>
        )}

        {!postsLoading && postsPage < postsTotalPages && (
          <Pressable style={styles.loadMoreButton} onPress={handleLoadMorePosts}>
            <Text style={styles.loadMoreText}>더 보기</Text>
          </Pressable>
        )}
      </SectionCard>

      {/* Settings (Own Profile Only) */}
      {isOwnProfile && (
        <>
          <SectionCard title="설정">
            <ListItem title="프로필 수정" showChevron onPress={() => navigation.navigate('EditProfile')} />
            <ListItem
              title="알림 설정"
              showChevron
              onPress={() => navigation.navigate('NotificationSettings')}
            />
            <ListItem
              title="개인정보 설정"
              showChevron
              onPress={() => navigation.navigate('SecuritySettings')}
            />
            <ListItem title="약관 및 정책" showChevron onPress={() => navigation.navigate('Terms')} />
          </SectionCard>

          <View style={styles.logoutSection}>
            <Button variant="danger" onPress={handleLogout} fullWidth>
              로그아웃
            </Button>
          </View>
        </>
      )}

      <View style={styles.bottomSpacing} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: theme.colors.background,
  },
  loadingContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: theme.colors.background,
  },

  // Header
  header: {
    backgroundColor: theme.colors.white,
    paddingTop: 60,
    paddingBottom: theme.spacing.lg,
    paddingHorizontal: theme.spacing.lg,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  profileSection: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  avatarContainer: {
    position: 'relative',
  },
  avatar: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: theme.colors.primary,
    justifyContent: 'center',
    alignItems: 'center',
  },
  avatarText: {
    fontSize: theme.typography.fontSize.xl,
    fontWeight: theme.typography.fontWeight.bold,
    color: theme.colors.white,
  },
  verifiedBadge: {
    position: 'absolute',
    bottom: 0,
    right: 0,
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: theme.colors.success,
    justifyContent: 'center',
    alignItems: 'center',
    borderWidth: 2,
    borderColor: theme.colors.white,
  },
  verifiedIcon: {
    fontSize: 12,
    color: theme.colors.white,
    fontWeight: theme.typography.fontWeight.bold,
  },
  profileInfo: {
    marginLeft: theme.spacing.base,
  },
  username: {
    fontSize: theme.typography.fontSize.lg,
    fontWeight: theme.typography.fontWeight.bold,
    color: theme.colors.textPrimary,
    marginBottom: 2,
  },
  email: {
    fontSize: theme.typography.fontSize.sm,
    color: theme.colors.textSecondary,
  },
  followButton: {
    minWidth: 80,
  },

  // Stats Row
  statsRow: {
    flexDirection: 'row',
    backgroundColor: theme.colors.white,
    paddingVertical: theme.spacing.lg,
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.divider,
  },
  statItem: {
    flex: 1,
    alignItems: 'center',
  },
  statValue: {
    fontSize: theme.typography.fontSize.lg,
    fontWeight: theme.typography.fontWeight.bold,
    color: theme.colors.textPrimary,
    marginBottom: 2,
  },
  statLabel: {
    fontSize: theme.typography.fontSize.sm,
    color: theme.colors.textSecondary,
  },
  statDivider: {
    width: 1,
    height: 24,
    backgroundColor: theme.colors.gray200,
    alignSelf: 'center',
  },

  // Stock Card
  stockCard: {
    marginHorizontal: theme.spacing.lg,
    padding: theme.spacing.lg,
    backgroundColor: theme.colors.gray50,
    borderRadius: theme.borderRadius.md,
  },
  stockPriceRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: theme.spacing.lg,
  },
  stockLabel: {
    fontSize: theme.typography.fontSize.sm,
    color: theme.colors.textSecondary,
    marginBottom: theme.spacing.xs,
  },
  stockPrice: {
    fontSize: theme.typography.fontSize['2xl'],
    fontWeight: theme.typography.fontWeight.bold,
    color: theme.colors.textPrimary,
  },
  changeBadge: {
    paddingHorizontal: theme.spacing.sm,
    paddingVertical: theme.spacing.xs,
    borderRadius: theme.borderRadius.sm,
  },
  changeText: {
    fontSize: theme.typography.fontSize.sm,
    fontWeight: theme.typography.fontWeight.semibold,
  },
  stockMetaRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingTop: theme.spacing.base,
    borderTopWidth: 1,
    borderTopColor: theme.colors.gray200,
  },
  stockMetaItem: {
    flex: 1,
    alignItems: 'center',
  },
  stockMetaLabel: {
    fontSize: theme.typography.fontSize.xs,
    color: theme.colors.textTertiary,
    marginBottom: 4,
  },
  stockMetaValue: {
    fontSize: theme.typography.fontSize.sm,
    fontWeight: theme.typography.fontWeight.semibold,
    color: theme.colors.textPrimary,
  },
  chartSection: {
    marginTop: theme.spacing.lg,
    paddingTop: theme.spacing.base,
    borderTopWidth: 1,
    borderTopColor: theme.colors.gray200,
  },
  chartTitle: {
    fontSize: theme.typography.fontSize.sm,
    fontWeight: theme.typography.fontWeight.medium,
    color: theme.colors.textSecondary,
    marginBottom: theme.spacing.sm,
  },
  chart: {
    borderRadius: theme.borderRadius.sm,
    marginLeft: -theme.spacing.sm,
  },
  tradeButtonsRow: {
    flexDirection: 'row',
    gap: theme.spacing.sm,
    marginTop: theme.spacing.lg,
  },
  tradeButton: {
    flex: 1,
  },

  // Asset Value
  assetValue: {
    fontSize: theme.typography.fontSize.base,
    fontWeight: theme.typography.fontWeight.semibold,
    color: theme.colors.textPrimary,
  },
  trustBadge: {
    backgroundColor: theme.colors.primaryBackground,
    paddingHorizontal: theme.spacing.sm,
    paddingVertical: theme.spacing.xs,
    borderRadius: theme.borderRadius.sm,
  },
  trustBadgeText: {
    fontSize: theme.typography.fontSize.sm,
    fontWeight: theme.typography.fontWeight.semibold,
    color: theme.colors.primary,
  },

  // Bio
  bioContainer: {
    paddingHorizontal: theme.spacing.lg,
    paddingBottom: theme.spacing.sm,
  },
  bioText: {
    fontSize: theme.typography.fontSize.base,
    color: theme.colors.textPrimary,
    lineHeight: theme.typography.fontSize.base * theme.typography.lineHeight.relaxed,
  },

  // Posts
  postItem: {
    paddingHorizontal: theme.spacing.lg,
    paddingVertical: theme.spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.gray100,
  },
  postContent: {
    fontSize: theme.typography.fontSize.base,
    color: theme.colors.textPrimary,
    lineHeight: theme.typography.fontSize.base * theme.typography.lineHeight.relaxed,
  },
  postMetaRow: {
    flexDirection: 'row',
    gap: theme.spacing.md,
    marginTop: theme.spacing.sm,
  },
  postMeta: {
    fontSize: theme.typography.fontSize.sm,
    color: theme.colors.textSecondary,
  },
  emptyPosts: {
    paddingHorizontal: theme.spacing.lg,
    paddingVertical: theme.spacing.lg,
    alignItems: 'center',
  },
  emptyPostsText: {
    fontSize: theme.typography.fontSize.sm,
    color: theme.colors.textSecondary,
  },
  loadMoreButton: {
    minHeight: 44,
    justifyContent: 'center',
    paddingVertical: theme.spacing.md,
    alignItems: 'center',
  },
  loadMoreText: {
    fontSize: theme.typography.fontSize.sm,
    color: theme.colors.primary,
    fontWeight: '600',
  },

  // Logout
  logoutSection: {
    paddingHorizontal: theme.spacing.lg,
    marginTop: theme.spacing.lg,
  },

  // Bottom Spacing
  bottomSpacing: {
    height: theme.spacing['4xl'],
  },

  // Modal
  modalOverlay: {
    flex: 1,
    backgroundColor: theme.colors.overlay,
    justifyContent: 'flex-end',
  },
  modalContent: {
    backgroundColor: theme.colors.white,
    borderTopLeftRadius: theme.borderRadius.xl,
    borderTopRightRadius: theme.borderRadius.xl,
    maxHeight: '85%',
  },
  modalHandle: {
    width: 36,
    height: 4,
    backgroundColor: theme.colors.gray300,
    borderRadius: 2,
    alignSelf: 'center',
    marginTop: theme.spacing.sm,
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: theme.spacing.lg,
    paddingVertical: theme.spacing.base,
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.divider,
  },
  modalTitle: {
    fontSize: theme.typography.fontSize.lg,
    fontWeight: theme.typography.fontWeight.bold,
    color: theme.colors.textPrimary,
  },
  modalClose: {
    fontSize: 20,
    color: theme.colors.textTertiary,
    padding: theme.spacing.xs,
  },
  modalBody: {
    padding: theme.spacing.lg,
  },
  tradeInfoCard: {
    backgroundColor: theme.colors.gray50,
    borderRadius: theme.borderRadius.base,
    padding: theme.spacing.base,
    marginBottom: theme.spacing.lg,
  },
  tradeInfoRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: theme.spacing.sm,
  },
  tradeInfoLabel: {
    fontSize: theme.typography.fontSize.sm,
    color: theme.colors.textSecondary,
  },
  tradeInfoValue: {
    fontSize: theme.typography.fontSize.sm,
    fontWeight: theme.typography.fontWeight.semibold,
    color: theme.colors.textPrimary,
  },
  inputLabel: {
    fontSize: theme.typography.fontSize.sm,
    fontWeight: theme.typography.fontWeight.semibold,
    color: theme.colors.textPrimary,
    marginBottom: theme.spacing.sm,
  },
  inputWrapper: {
    backgroundColor: theme.colors.gray50,
    borderRadius: theme.borderRadius.base,
    borderWidth: 1,
    borderColor: 'transparent',
  },
  input: {
    paddingHorizontal: theme.spacing.base,
    paddingVertical: theme.spacing.base,
    fontSize: theme.typography.fontSize.base,
    color: theme.colors.textPrimary,
  },
  totalCard: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: theme.colors.gray50,
    padding: theme.spacing.base,
    borderRadius: theme.borderRadius.base,
    marginTop: theme.spacing.md,
  },
  totalLabel: {
    fontSize: theme.typography.fontSize.base,
    fontWeight: theme.typography.fontWeight.medium,
    color: theme.colors.textSecondary,
  },
  totalValue: {
    fontSize: theme.typography.fontSize.lg,
    fontWeight: theme.typography.fontWeight.bold,
    color: theme.colors.textPrimary,
  },
  noticeCard: {
    backgroundColor: theme.colors.primaryBackground,
    padding: theme.spacing.md,
    borderRadius: theme.borderRadius.base,
    marginTop: theme.spacing.md,
  },
  noticeText: {
    fontSize: theme.typography.fontSize.sm,
    color: theme.colors.primary,
    textAlign: 'center',
  },
  confirmButton: {
    marginTop: theme.spacing.lg,
  },
});
