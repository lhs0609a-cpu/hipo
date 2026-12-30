import { useEffect, useState, useCallback } from 'react';
import { useSocket } from '../contexts/SocketContext';

export const useCommunityChat = (communityId) => {
  const { socket, isConnected } = useSocket();
  const [revision, setRevision] = useState(0);
  const [userCount, setUserCount] = useState(0);
  const [typingUsers, setTypingUsers] = useState([]);

  useEffect(() => {
    setTypingUsers([]);
    setUserCount(0);
    if (!socket || !isConnected || !communityId) return;
    const timers = new Map();
    const stop = ({ userId }) => {
      clearTimeout(timers.get(userId));
      timers.delete(userId);
      setTypingUsers(list => list.filter(u => u.userId !== userId));
    };
    const start = ({ userId, username }) => {
      clearTimeout(timers.get(userId));
      timers.set(userId, setTimeout(() => stop({ userId }), 5000));
      setTypingUsers(list => list.some(u => u.userId === userId) ? list : [...list, { userId, username }]);
    };
    const events = {
      'chat:changed': () => setRevision(n => n + 1),
      'community:user_count': data => setUserCount(data.count),
      'chat:typing:start': start,
      'chat:typing:stop': stop,
      'community:user_left': stop,
    };
    const handlers = Object.entries(events).map(([event, fn]) => {
      const handler = data => { if (data?.communityId === communityId) fn(data); };
      socket.on(event, handler);
      return [event, handler];
    });
    socket.emit('community:join', { communityId });
    setRevision(n => n + 1);
    return () => {
      socket.emit('community:leave', { communityId });
      handlers.forEach(([event, handler]) => socket.off(event, handler));
      timers.forEach(timer => clearTimeout(timer));
    };
  }, [socket, isConnected, communityId]);

  const typing = useCallback(state => {
    if (isConnected && communityId) socket?.emit('chat:typing:' + state, { communityId });
  }, [socket, isConnected, communityId]);
  return { revision, userCount, typingUsers, startTyping: () => typing('start'), stopTyping: () => typing('stop') };
};
