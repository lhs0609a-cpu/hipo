import React, { useState, useEffect, useRef } from 'react';
import {
  View,
  Text,
  FlatList,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  KeyboardAvoidingView,
  Platform,
  ActivityIndicator,
} from 'react-native';
import { useCommunityChat } from '../hooks/useCommunityChat';
import { COLORS } from '../constants/colors';
import api from '../api/client';

export default function CommunityChatScreen({ route, navigation }) {
  const { communityId, communityName } = route.params;
  const [inputText, setInputText] = useState('');
  const [loading, setLoading] = useState(true);
  const [replyTo, setReplyTo] = useState(null);
  const flatListRef = useRef(null);

  const {
    revision,
    userCount,
    typingUsers,
    startTyping,
    stopTyping,
  } = useCommunityChat(communityId);

  const [allMessages, setAllMessages] = useState([]);

  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const sequence = useRef(0);

  useEffect(() => {
    navigation.setOptions({ title: communityName || '커뮤니티 채팅' });
    setAllMessages([]);
    setInputText('');
    setReplyTo(null);
    return () => { sequence.current++; };
  }, [communityId, communityName, navigation]);

  useEffect(() => {
    loadMessages();
  }, [communityId, revision]);

  const loadMessages = async () => {
    const seq = ++sequence.current;
    try {
      const { data } = await api.get('/chat/' + communityId + '/messages', { params: { limit: 50 } });
      if (seq !== sequence.current) return;
      setAllMessages(data.messages || []);
      setError('');
    } catch (e) {
      if (seq !== sequence.current) return;
      if ([401, 403, 404].includes(e.response?.status)) setAllMessages([]);
      setError(e.response?.data?.error || '대화를 불러오지 못했어요.');
    } finally {
      if (seq === sequence.current) setLoading(false);
    }
  };

  const handleSend = async () => {
    if (!inputText.trim() || sending) return;
    setSending(true);
    try {
      await api.post('/chat/' + communityId + '/messages', {
        content: inputText.trim(), messageType: 'TEXT', replyToId: replyTo?.id,
      });
      setInputText('');
      setReplyTo(null);
      stopTyping();
      await loadMessages();
      flatListRef.current?.scrollToEnd();
    } catch (e) {
      setError(e.response?.data?.error || '전송 결과를 확인하지 못했어요. 대화를 새로고침해 주세요.');
    } finally {
      setSending(false);
    }
  };

  const handleTyping = (text) => {
    setInputText(text);
    if (text.length > 0) {
      startTyping();
    } else {
      stopTyping();
    }
  };

  const handleLike = async (messageId) => {
    try {
      const { data } = await api.post('/chat/messages/' + messageId + '/like');
      setAllMessages(rows => rows.map(row => row.id === messageId ? { ...row, likeCount: data.likeCount } : row));
    } catch (e) {
      setError(e.response?.data?.error || '좋아요를 처리하지 못했어요.');
    }
  };

  const renderMessage = ({ item }) => {
    const isFiltered = item.isFilteredByAI;

    return (
      <View style={styles.messageContainer}>
        <View style={styles.messageHeader}>
          <Text style={styles.senderName}>{item.sender?.username || '알 수 없음'}</Text>
          <Text style={styles.timestamp}>
            {new Date(item.createdAt).toLocaleTimeString('ko-KR', {
              hour: '2-digit',
              minute: '2-digit',
            })}
          </Text>
        </View>

        {item.replyTo && (
          <View style={styles.replyContainer}>
            <Text style={styles.replyText}>
              ↳ {item.replyTo.sender?.username}: {item.replyTo.content}
            </Text>
          </View>
        )}

        <Text style={styles.messageContent}>{item.content}</Text>

        {isFiltered && (
          <Text style={styles.aiWarning}>
            ⚠️ AI 필터: 의심 키워드 감지됨
          </Text>
        )}

        {item.isPinned && (
          <Text style={styles.pinnedBadge}>📌 고정됨</Text>
        )}

        <View style={styles.messageActions}>
          <TouchableOpacity
            style={styles.actionButton}
            onPress={() => handleLike(item.id)}
          >
            <Text style={styles.actionText}>❤️ {item.likeCount || 0}</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.actionButton}
            onPress={() => setReplyTo(item)}
          >
            <Text style={styles.actionText}>↩️ 답장</Text>
          </TouchableOpacity>
        </View>
      </View>
    );
  };

  if (loading) {
    return (
      <View style={styles.centerContainer}>
        <ActivityIndicator size="large" color={COLORS.primary} />
      </View>
    );
  }

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      keyboardVerticalOffset={90}
    >
      {/* 헤더 */}
      <View style={styles.header}>
        <Text style={styles.headerText}>👥 접속자: {userCount}명</Text>
        {typingUsers.length > 0 && (
          <Text style={styles.typingText}>
            {typingUsers[0].username}님이 입력 중...
          </Text>
        )}
      </View>

      {!!error && (
        <TouchableOpacity onPress={loadMessages} accessibilityRole="button" style={{ padding: 12 }}>
          <Text>{error} · 새로고침</Text>
        </TouchableOpacity>
      )}
      {/* 메시지 목록 */}
      <FlatList
        ref={flatListRef}
        data={allMessages}
        keyExtractor={(item) => item.id}
        renderItem={renderMessage}
        contentContainerStyle={styles.messageList}
        onContentSizeChange={() => flatListRef.current?.scrollToEnd()}
        ListEmptyComponent={
          <View style={styles.emptyContainer}>
            <Text style={styles.emptyText}>아직 메시지가 없습니다</Text>
            <Text style={styles.emptySubtext}>첫 메시지를 보내보세요!</Text>
          </View>
        }
      />

      {/* 답장 표시 */}
      {replyTo && (
        <View style={styles.replyPreview}>
          <View style={styles.replyPreviewContent}>
            <Text style={styles.replyPreviewTitle}>
              {replyTo.sender?.username}님에게 답장
            </Text>
            <Text style={styles.replyPreviewText} numberOfLines={1}>
              {replyTo.content}
            </Text>
          </View>
          <TouchableOpacity onPress={() => setReplyTo(null)}>
            <Text style={styles.replyPreviewClose}>✕</Text>
          </TouchableOpacity>
        </View>
      )}

      {/* 입력창 */}
      <View style={styles.inputContainer}>
        <TextInput
          style={styles.input}
          value={inputText}
          onChangeText={handleTyping}
          placeholder="메시지를 입력하세요..."
          multiline
          maxLength={500}
          editable={!sending}
        />
        <TouchableOpacity
          style={[styles.sendButton, !inputText.trim() && styles.sendButtonDisabled]}
          onPress={handleSend}
          disabled={sending || !inputText.trim()}
        >
          <Text style={styles.sendButtonText}>전송</Text>
        </TouchableOpacity>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: COLORS.background,
  },
  centerContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  header: {
    padding: 12,
    backgroundColor: COLORS.surface,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
  },
  headerText: {
    fontSize: 14,
    fontWeight: '600',
    color: COLORS.text,
  },
  typingText: {
    fontSize: 12,
    color: COLORS.textSecondary,
    marginTop: 4,
  },
  messageList: {
    padding: 16,
  },
  messageContainer: {
    marginBottom: 16,
    padding: 12,
    backgroundColor: COLORS.surface,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  messageHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  senderName: {
    fontSize: 14,
    fontWeight: 'bold',
    color: COLORS.primary,
  },
  timestamp: {
    fontSize: 12,
    color: COLORS.textSecondary,
  },
  replyContainer: {
    padding: 8,
    backgroundColor: COLORS.background,
    borderLeftWidth: 3,
    borderLeftColor: COLORS.primary,
    marginBottom: 8,
    borderRadius: 4,
  },
  replyText: {
    fontSize: 12,
    color: COLORS.textSecondary,
  },
  messageContent: {
    fontSize: 15,
    color: COLORS.text,
    lineHeight: 20,
  },
  aiWarning: {
    fontSize: 12,
    color: COLORS.danger,
    marginTop: 8,
    fontWeight: '600',
  },
  pinnedBadge: {
    fontSize: 12,
    color: COLORS.warning,
    marginTop: 4,
    fontWeight: '600',
  },
  messageActions: {
    flexDirection: 'row',
    marginTop: 8,
    gap: 12,
  },
  actionButton: {
    paddingVertical: 4,
    paddingHorizontal: 8,
  },
  actionText: {
    fontSize: 12,
    color: COLORS.textSecondary,
  },
  inputContainer: {
    flexDirection: 'row',
    padding: 12,
    backgroundColor: COLORS.surface,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
    alignItems: 'flex-end',
  },
  input: {
    flex: 1,
    backgroundColor: COLORS.background,
    borderRadius: 20,
    paddingHorizontal: 16,
    paddingVertical: 10,
    marginRight: 8,
    maxHeight: 100,
    fontSize: 16,
  },
  sendButton: { minHeight: 44,
    backgroundColor: COLORS.primary,
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderRadius: 20,
    justifyContent: 'center',
    alignItems: 'center',
  },
  sendButtonDisabled: {
    opacity: 0.5,
  },
  sendButtonText: {
    color: '#fff',
    fontSize: 15,
    fontWeight: '600',
  },
  replyPreview: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: 12,
    backgroundColor: COLORS.surface,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
  },
  replyPreviewContent: {
    flex: 1,
  },
  replyPreviewTitle: {
    fontSize: 12,
    fontWeight: '600',
    color: COLORS.primary,
    marginBottom: 2,
  },
  replyPreviewText: {
    fontSize: 13,
    color: COLORS.textSecondary,
  },
  replyPreviewClose: {
    fontSize: 20,
    color: COLORS.textSecondary,
    paddingHorizontal: 12,
  },
  emptyContainer: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 60,
  },
  emptyText: {
    fontSize: 16,
    color: COLORS.textSecondary,
    marginBottom: 8,
  },
  emptySubtext: {
    fontSize: 14,
    color: COLORS.textSecondary,
  },
});
