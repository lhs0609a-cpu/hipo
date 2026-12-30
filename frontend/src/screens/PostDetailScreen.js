import PostPhoto from '../components/PostPhoto';
import { useFocusEffect } from '@react-navigation/native';
import { deletePost } from '../api/posts';
import React, { useState, useRef, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  Image,
  TouchableOpacity,
  TextInput,
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Alert,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '../components/Clay';
import { useAuth } from '../contexts/AuthContext';
import usePostReactions from '../api/usePostReactions';
import api from '../services/api';
import { COLORS } from '../constants/colors';

export default function PostDetailScreen({ route, navigation }) {
  const { postId } = route.params;
  const { user } = useAuth();

  const [post, setPost] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [comment, setComment] = useState('');
  const [replyAction, setReplyAction] = useState(null);
  const [replyError, setReplyError] = useState('');
  const replyLock = useRef(false);
  const [submitting, setSubmitting] = useState(false);

  const generation = useRef(0);
  const deleting = useRef(false);
  const [confirm, setConfirm] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  const remove = async () => {
    if (deleting.current || post?.userId !== user?.id) return;
    deleting.current = true;
    setDeleteError('');
    try {
      await deletePost(postId);
      if (navigation.isFocused()) navigation.goBack();
    } catch (error) {
      setDeleteError(error.response?.data?.error || '삭제 결과를 확인하지 못했어요. 피드에서 확인해 주세요.');
    } finally { deleting.current = false; }
  };

  const fetchPost = useCallback(async () => {
    const version = ++generation.current;
    try {
      setLoading(true);
      setError(null);
      const response = await api.get(`/posts/${postId}`);
      if (version === generation.current) setPost(response.data);
    } catch (err) {
      if (version !== generation.current) return;
      setError('포스트를 불러오는데 실패했습니다');
    } finally {
      if (version === generation.current) setLoading(false);
    }
  }, [postId, user?.id]);

  useFocusEffect(useCallback(() => {
    setReplyAction(null);
    setReplyError('');
    setConfirm(false);
    setDeleteError('');
    fetchPost();
    return () => { generation.current++; setPost(null); };
  }, [fetchPost]));

  const reactions = usePostReactions((id, patch) => {
    setPost(prev => prev?.id === id ? { ...prev, ...patch } : prev);
  }, postId);

  const handleComment = async (action = null) => {
    const content = action ? action.text?.trim() : comment.trim();
    if (replyLock.current || (!content && action?.mode !== 'delete')) return;
    replyLock.current = true;
    const version = generation.current;
    setSubmitting(true);
    setReplyError('');
    try {
      if (action?.mode === 'delete') await api.delete('/posts/comments/' + action.id);
      else if (action) await api.put('/posts/comments/' + action.id, { content });
      else await api.post('/posts/' + postId + '/comments', { content, accountId: user.id });
      if (version !== generation.current) return;
      if (!action) setComment('');
      setReplyAction(null);
      await fetchPost();
    } catch (err) {
      if (version === generation.current) setReplyError(err.response?.data?.error || '댓글 처리 결과를 확인하지 못했어요.');
    } finally {
      replyLock.current = false;
      setSubmitting(false);
    }
  };

  const formatDate = (dateString) => {
    const date = new Date(dateString);
    const now = new Date();
    const diff = now - date;
    const minutes = Math.floor(diff / 60000);
    const hours = Math.floor(diff / 3600000);
    const days = Math.floor(diff / 86400000);

    if (minutes < 1) return '방금 전';
    if (minutes < 60) return `${minutes}분 전`;
    if (hours < 24) return `${hours}시간 전`;
    if (days < 7) return `${days}일 전`;
    return date.toLocaleDateString('ko-KR');
  };

  if (loading) {
    return (
      <SafeAreaView style={styles.container}>
        <View style={styles.header}>
          <TouchableOpacity onPress={() => navigation.goBack()}>
            <Ionicons name="arrow-back" size={24} color={COLORS.textPrimary} />
          </TouchableOpacity>
          <Text style={styles.headerTitle}>포스트</Text>
          <View style={{ width: 24 }} />
        </View>
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="large" color={COLORS.primary} />
        </View>
      </SafeAreaView>
    );
  }

  if (error) {
    return (
      <SafeAreaView style={styles.container}>
        <View style={styles.header}>
          <TouchableOpacity onPress={() => navigation.goBack()}>
            <Ionicons name="arrow-back" size={24} color={COLORS.textPrimary} />
          </TouchableOpacity>
          <Text style={styles.headerTitle}>포스트</Text>
          <View style={{ width: 24 }} />
        </View>
        <View style={styles.errorContainer}>
          <Ionicons name="alert-circle-outline" size={48} color={COLORS.error} />
          <Text style={styles.errorText}>{error}</Text>
          <TouchableOpacity style={styles.retryButton} onPress={fetchPost}>
            <Text style={styles.retryText}>다시 시도</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  if (!post) return null;

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => navigation.goBack()}>
          <Ionicons name="arrow-back" size={24} color={COLORS.textPrimary} />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>포스트</Text>
        <View style={{ width: 24 }} />
      </View>

      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        style={styles.keyboardView}
      >
        <ScrollView keyboardShouldPersistTaps="handled" style={styles.scrollView}>
          {user?.id === post.userId && <View style={styles.manage}>
            {confirm ? <>
              <Text style={{ color: COLORS.textPrimary }}>글과 사진을 삭제하면 복구할 수 없어요.</Text>
              <TouchableOpacity onPress={() => { setConfirm(false); setDeleteError(''); }}>
                <Text style={styles.manageText}>삭제 취소</Text>
              </TouchableOpacity>
              <TouchableOpacity onPress={remove}><Text style={[styles.manageText, styles.danger]}>영구 삭제</Text></TouchableOpacity>
            </> : <>
              <TouchableOpacity onPress={() => navigation.navigate('CreatePost', { edit: {
                id: post.id, userId: post.userId, content: post.content, imageUrl: post.imageUrl,
              } })}><Text style={styles.manageText}>게시물 수정</Text></TouchableOpacity>
              <TouchableOpacity onPress={() => setConfirm(true)}><Text style={[styles.manageText, styles.danger]}>게시물 삭제</Text></TouchableOpacity>
            </>}
            {!!deleteError && <Text accessibilityRole="alert" style={styles.danger}>{deleteError}</Text>}
          </View>}
          {/* Author Info */}
          <TouchableOpacity
            style={styles.authorSection}
            onPress={() => navigation.navigate('Profile', { userId: post.author?.id })}
          >
            <Image
              source={{ uri: post.author?.profileImage || 'https://via.placeholder.com/50' }}
              style={styles.authorImage}
            />
            <View style={styles.authorInfo}>
              <Text style={styles.authorName}>
                {post.author?.displayName || post.author?.username}
              </Text>
              <Text style={styles.postDate}>{formatDate(post.createdAt)}</Text>
            </View>
          </TouchableOpacity>

          {/* Post Content */}
          <View style={styles.contentSection}>
            <Text style={styles.content}>{post.content}</Text>
            {post.imageUrl && (
              <PostPhoto url={post.imageUrl} style={styles.postImage} />
            )}
          </View>

          {/* Actions */}
          <View style={styles.actionsSection}>
            <TouchableOpacity style={styles.actionButton} {...reactions.button(post, 'like')}>
              <Ionicons
                name={post.isLiked ? 'heart' : 'heart-outline'}
                size={24}
                color={post.isLiked ? COLORS.error : COLORS.textSecondary}
              />
              <Text style={styles.actionText}>{post.likesCount || 0}</Text>
            </TouchableOpacity>
            <View style={styles.actionButton}>
              <Ionicons name="chatbubble-outline" size={24} color={COLORS.textSecondary} />
              <Text style={styles.actionText}>{post.commentsCount || 0}</Text>
            </View>
            <TouchableOpacity style={styles.actionButton} {...reactions.button(post, 'bookmark')}>
              <Ionicons
                name={post.isBookmarked ? 'bookmark' : 'bookmark-outline'}
                size={24}
                color={post.isBookmarked ? COLORS.primary : COLORS.textSecondary}
              />
            </TouchableOpacity>
          </View>

          {!!reactions.error && <Text accessibilityRole="alert" style={{ padding: 12, color: '#AA2235' }}>{reactions.error}</Text>}
          {/* Comments */}
          <View style={styles.commentsSection}>
            <Text style={styles.commentsTitle}>댓글 {post.comments?.length || 0}개</Text>
            {post.comments?.map((comment) => (
              <View key={comment.id} style={styles.commentItem}>
                <Image
                  source={{ uri: comment.author?.profileImage || 'https://via.placeholder.com/32' }}
                  style={styles.commentAuthorImage}
                />
                <View style={styles.commentContent}>
                  <Text style={styles.commentAuthor}>{comment.author?.username}</Text>
                  <Text style={styles.commentText}>{comment.content}</Text>
                  <Text style={styles.commentDate}>{formatDate(comment.createdAt)}</Text>
                  {comment.userId === user?.id && (replyAction?.id === comment.id ? <>
                    {replyAction.mode === 'delete'
                      ? <Text style={styles.commentText}>이 댓글을 삭제할까요?</Text>
                      : <TextInput accessibilityLabel="수정할 댓글" style={styles.replyEdit} multiline
                          editable={!submitting} value={replyAction.text}
                          onChangeText={text => setReplyAction(prev => ({ ...prev, text }))} />}
                    <View style={styles.replyActions}>
                      <TouchableOpacity disabled={submitting} onPress={() => { setReplyAction(null); setReplyError(''); }}>
                        <Text style={styles.manageText}>취소</Text>
                      </TouchableOpacity>
                      <TouchableOpacity disabled={submitting || (replyAction.mode === 'edit' && !replyAction.text.trim())}
                        onPress={() => handleComment(replyAction)}>
                        <Text style={[styles.manageText, replyAction.mode === 'delete' && styles.danger]}>
                          {replyAction.mode === 'edit' ? '댓글 저장' : '댓글 삭제 확정'}
                        </Text>
                      </TouchableOpacity>
                    </View>
                  </> : <View style={styles.replyActions}>
                    <TouchableOpacity disabled={submitting || !!replyAction} onPress={() => {
                      setReplyError(''); setReplyAction({ mode: 'edit', id: comment.id, text: comment.content });
                    }}><Text style={styles.manageText}>댓글 수정</Text></TouchableOpacity>
                    <TouchableOpacity disabled={submitting || !!replyAction} onPress={() => {
                      setReplyError(''); setReplyAction({ mode: 'delete', id: comment.id });
                    }}><Text style={[styles.manageText, styles.danger]}>댓글 삭제</Text></TouchableOpacity>
                  </View>)}

                </View>
              </View>
            ))}
          </View>
        </ScrollView>

        {!!replyError && <Text accessibilityRole="alert" style={[styles.danger, { padding: 12 }]}>{replyError}</Text>}
        {/* Comment Input */}
        <View style={styles.commentInputSection}>
          <TextInput
            style={styles.commentInput}
            placeholder="댓글을 입력하세요..."
            placeholderTextColor={COLORS.textSecondary}
            editable={!submitting && !replyAction}
            value={comment}
            onChangeText={setComment}
            multiline
          />
          <TouchableOpacity
            style={[styles.sendButton, !comment.trim() && styles.sendButtonDisabled]}
            accessibilityRole="button" accessibilityLabel="댓글 보내기"
            onPress={() => handleComment()}
            disabled={!comment.trim() || submitting || !!replyAction}
          >
            {submitting ? (
              <ActivityIndicator size="small" color={COLORS.white} />
            ) : (
              <Ionicons name="send" size={20} color={COLORS.white} />
            )}
          </TouchableOpacity>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  replyActions: { flexDirection: 'row', flexWrap: 'wrap' },
  replyEdit: { marginTop: 8, minHeight: 55, borderWidth: 1, borderRadius: 10, padding: 12,
    borderColor: COLORS.border, color: COLORS.textPrimary, backgroundColor: COLORS.surface, fontSize: 16 },
  manage: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'flex-end', paddingHorizontal: 16 },
  manageText: { padding: 12, fontSize: 15, fontWeight: '700', color: COLORS.primaryDark },
  danger: { color: '#B62735' },
  container: {
    flex: 1,
    backgroundColor: COLORS.background,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
  },
  headerTitle: {
    fontSize: 18,
    fontWeight: 'bold',
    color: COLORS.textPrimary,
  },
  keyboardView: {
    flex: 1,
  },
  scrollView: {
    flex: 1,
  },
  loadingContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  errorContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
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
  authorSection: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 16,
  },
  authorImage: {
    width: 50,
    height: 50,
    borderRadius: 25,
  },
  authorInfo: {
    marginLeft: 12,
  },
  authorName: {
    fontSize: 16,
    fontWeight: '600',
    color: COLORS.textPrimary,
  },
  postDate: {
    fontSize: 12,
    color: COLORS.textSecondary,
    marginTop: 2,
  },
  contentSection: {
    paddingHorizontal: 16,
    paddingBottom: 16,
  },
  content: {
    fontSize: 16,
    color: COLORS.textPrimary,
    lineHeight: 24,
  },
  postImage: {
    width: '100%',
    height: 300,
    borderRadius: 12,
    marginTop: 12,
  },
  actionsSection: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderColor: COLORS.border,
  },
  actionButton: {
    flexDirection: 'row',
    alignItems: 'center',
    marginRight: 24,
  },
  actionText: {
    marginLeft: 6,
    fontSize: 14,
    color: COLORS.textSecondary,
  },
  commentsSection: {
    padding: 16,
  },
  commentsTitle: {
    fontSize: 16,
    fontWeight: '600',
    color: COLORS.textPrimary,
    marginBottom: 16,
  },
  commentItem: {
    flexDirection: 'row',
    marginBottom: 16,
  },
  commentAuthorImage: {
    width: 32,
    height: 32,
    borderRadius: 16,
  },
  commentContent: {
    flex: 1,
    marginLeft: 10,
    backgroundColor: COLORS.surface,
    padding: 10,
    borderRadius: 12,
  },
  commentAuthor: {
    fontSize: 13,
    fontWeight: '600',
    color: COLORS.textPrimary,
  },
  commentText: {
    fontSize: 14,
    color: COLORS.textSecondary,
    marginTop: 4,
  },
  commentDate: {
    fontSize: 12,
    color: COLORS.textMuted,
    marginTop: 4,
  },
  commentInputSection: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 12,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
    backgroundColor: COLORS.background,
  },
  commentInput: {
    flex: 1,
    backgroundColor: COLORS.surface,
    borderRadius: 20,
    paddingHorizontal: 16,
    paddingVertical: 10,
    color: COLORS.textPrimary,
    maxHeight: 100,
  },
  sendButton: {
    marginLeft: 10,
    backgroundColor: COLORS.primary,
    width: 40,
    height: 40,
    borderRadius: 20,
    justifyContent: 'center',
    alignItems: 'center',
  },
  sendButtonDisabled: {
    opacity: 0.5,
  },
});
