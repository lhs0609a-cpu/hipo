import React, { createContext, useContext, useEffect, useState } from 'react';
import { io } from 'socket.io-client';
import { AppState, Platform } from 'react-native';
import { authAPI } from '../services/api';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { SOCKET_URL } from '../config';
import { useAuth } from './AuthContext';

// Socket Context 생성
const SocketContext = createContext(null);

export const SocketProvider = ({ children }) => {
  const { isAuthenticated, user, sessionVersion } = useAuth();
  const [socket, setSocket] = useState(null);
  const [isConnected, setIsConnected] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    setSocket(null);
    setIsConnected(false);
    setError(null);
    if (!isAuthenticated || !user?.id) return;
    let disposed = false;
    let socketInstance = null;
    let checking = false;
    let checkAgain = false;
    const resume = async () => {
      if (disposed) return;
      if (checking) { checkAgain = true; return; }
      checking = true;
      try {
        const { data } = await authAPI.getProfile({ timeout: 5000 });
        if (!disposed && data.user?.id === user.id && socketInstance &&
            !socketInstance.connected && !socketInstance.active) socketInstance.connect();
      } catch {
        // The session interceptor clears only a rejected token. Network failures are retryable.
      } finally {
        checking = false;
        if (checkAgain) { checkAgain = false; resume(); }
      }
    };
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active') resume();
    });
    if (Platform.OS === 'web') window.addEventListener('online', resume);

    const initSocket = async () => {
      try {
        // AsyncStorage에서 JWT 토큰 가져오기
        const token = await AsyncStorage.getItem('token');

        if (!token || disposed) return;

        // Socket.io 클라이언트 인스턴스 생성
        socketInstance = io(SOCKET_URL, {
          auth: {
            token, // JWT 토큰 전달
          },
          transports: ['websocket', 'polling'], // 전송 방식
          reconnection: true, // 자동 재연결
          reconnectionAttempts: 5, // 재연결 시도 횟수
          reconnectionDelay: 1000, // 재연결 대기 시간
        });

        // 연결 성공
        socketInstance.on('connect', () => {
          console.log('Socket: Connected successfully', socketInstance.id);
          setIsConnected(true);
          setError(null);
        });

        // 연결 해제
        socketInstance.on('disconnect', (reason) => {
          console.log('Socket: Disconnected', reason);
          setIsConnected(false);
          if (reason === 'io server disconnect') resume();
        });

        // 연결 에러
        socketInstance.on('connect_error', (err) => {
          console.error('Socket: Connection error', err.message);
          setError(err.message);
          setIsConnected(false);
        });

        // 재연결 시도
        socketInstance.io.on('reconnect_attempt', (attempt) => {
          console.log('Socket: Reconnection attempt', attempt);
        });

        // 재연결 성공
        socketInstance.io.on('reconnect', (attemptNumber) => {
          console.log('Socket: Reconnected after', attemptNumber, 'attempts');
          // Transport connection precedes the authenticated socket's connect event.
          resume();
        });

        // 재연결 실패
        socketInstance.io.on('reconnect_failed', () => {
          console.error('Socket: Reconnection failed');
          setError('Failed to reconnect to server');
        });

        setSocket(socketInstance);
      } catch (err) {
        if (disposed) return;
        console.error('Socket: Initialization error', err);
        setError(err.message);
      }
    };

    initSocket();

    // 클린업: 컴포넌트 언마운트 시 소켓 연결 해제
    return () => {
      disposed = true;
      subscription.remove();
      if (Platform.OS === 'web') window.removeEventListener('online', resume);
      if (socketInstance) {
        socketInstance.io.off('reconnect_attempt');
        socketInstance.io.off('reconnect');
        socketInstance.io.off('reconnect_failed');
        socketInstance.removeAllListeners();
        socketInstance.disconnect();
      }
    };
  }, [isAuthenticated, user?.id, sessionVersion]);

  const value = {
    socket,
    isConnected,
    error,
  };

  return (
    <SocketContext.Provider value={value}>
      {children}
    </SocketContext.Provider>
  );
};

// useSocket 커스텀 훅
export const useSocket = () => {
  const context = useContext(SocketContext);

  if (!context) {
    throw new Error('useSocket must be used within a SocketProvider');
  }

  return context;
};

export default SocketContext;
