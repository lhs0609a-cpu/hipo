import { useCallback, useRef, useState } from 'react';
import { useFocusEffect } from '@react-navigation/native';
import { useAuth } from '../contexts/AuthContext';
import { likePost } from './posts';
import { bookmarkAPI } from '../services/api';

export default function usePostReactions(update, scope) {
  const { user } = useAuth();
  const current = useRef(new Set());
  const [pending, setPending] = useState(new Set());
  const [error, setError] = useState('');
  useFocusEffect(useCallback(() => {
    const requests = new Set();
    current.current = requests;
    setPending(new Set());
    setError('');
    return () => { current.current = new Set(); };
  }, [user?.id, scope]));

  const button = (post, kind, locked = false) => {
    const like = kind === 'like';
    const selected = Boolean(like ? post.isLiked : post.isBookmarked);
    const key = kind + '/' + post.id;
    return {
      accessibilityRole: 'button',
      accessibilityLabel: like ? (selected ? '좋아요 취소' : '좋아요') : (selected ? '북마크 제거' : '북마크 저장'),
      accessibilityState: { selected, busy: pending.has(key) },
      disabled: locked || pending.has(key) || (post.contentLocked && (like || !selected)),
      onPress: async event => {
        event?.stopPropagation?.();
        if (!user?.id) { setError('로그인 후 이용할 수 있어요.'); return; }
        const requests = current.current;
        if (requests.has(key)) return;
        requests.add(key);
        setPending(new Set(requests));
        setError('');
        try {
          const data = like ? await likePost(post.id, !selected, user.id)
            : (await bookmarkAPI.toggle(post.id, !selected, user.id)).data;
          if (current.current !== requests) return;
          update(post.id, like ? { isLiked: data.isLiked, likesCount: data.likesCount }
            : { isBookmarked: data.isBookmarked });
        } catch (err) {
          if (current.current === requests)
            setError(err.response?.data?.error || '변경 결과를 확인하지 못했어요. 다시 눌러 주세요.');
        } finally {
          requests.delete(key);
          if (current.current === requests) setPending(new Set(requests));
        }
      },
    };
  };
  return { button, error };
}
