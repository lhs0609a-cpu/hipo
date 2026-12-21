import React, { createContext, useContext, useState, useEffect } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { authAPI } from '../services/api';
import { Linking, Platform, Alert } from 'react-native';
import { API_URL } from '../config';

const AuthContext = createContext();

export const useAuth = () => useContext(AuthContext);

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [isAuthenticated, setIsAuthenticated] = useState(false);

  useEffect(() => {
    checkAuth();
    const subscription = Linking.addEventListener('url', ({ url }) => handleAuthReturn(url));
    return () => subscription.remove();
  }, []);

  const handleAuthReturn = async (url) => {
    const fragment = (url || '').split('#')[1];
    if (!fragment) return false;
    const params = new URLSearchParams(fragment);
    const token = params.get('auth_token');
    if (!token && !params.has('auth_error')) return false;
    if (Platform.OS === 'web') window.history.replaceState({}, '', window.location.pathname + window.location.search);
    try {
      if (!token) throw new Error('Google 로그인에 실패했습니다. 다시 시도해주세요.');
      const response = await fetch(`${API_URL}/auth/me`, { headers: { Authorization: `Bearer ${token}` } });
      if (!response.ok) throw new Error('로그인 정보를 확인하지 못했습니다.');
      const { user: currentUser } = await response.json();
      await AsyncStorage.multiSet([['token', token], ['user', JSON.stringify(currentUser)]]);
      setUser(currentUser);
      setIsAuthenticated(true);
    } catch (error) {
      if (Platform.OS === 'web') window.alert(error.message); else Alert.alert('로그인', error.message);
    }
    return true;
  };

  const checkAuth = async () => {
    try {
      const initialUrl = Platform.OS === 'web' ? window.location.href : await Linking.getInitialURL();
      if (await handleAuthReturn(initialUrl)) return;
      const token = await AsyncStorage.getItem('token');
      const savedUser = await AsyncStorage.getItem('user');

      if (token && savedUser) {
        setUser(JSON.parse(savedUser));
        setIsAuthenticated(true);
      }
    } catch (error) {
      console.error('Auth check error:', error);
    } finally {
      setLoading(false);
    }
  };

  const login = async (email, password) => {
    try {
      const response = await authAPI.login(email, password);
      const { token, user } = response.data;

      await AsyncStorage.setItem('token', token);
      await AsyncStorage.setItem('user', JSON.stringify(user));

      setUser(user);
      setIsAuthenticated(true);

      return { success: true };
    } catch (error) {
      console.error('Login error:', error);

      let errorMessage = '로그인에 실패했습니다';

      if (error.response) {
        errorMessage = error.response.data?.message ||
                       error.response.data?.error ||
                       `서버 오류 (${error.response.status})`;
      } else if (error.request) {
        errorMessage = '서버에 연결할 수 없습니다.\n\n인터넷 연결을 확인하거나\n잠시 후 다시 시도해주세요.';
      } else {
        errorMessage = error.message || '알 수 없는 오류가 발생했습니다';
      }

      return {
        success: false,
        error: errorMessage
      };
    }
  };

  const register = async (userData) => {
    try {
      const response = await authAPI.register(userData);
      const { token, user } = response.data;

      await AsyncStorage.setItem('token', token);
      await AsyncStorage.setItem('user', JSON.stringify(user));

      setUser(user);
      setIsAuthenticated(true);

      return { success: true };
    } catch (error) {
      console.error('Register error:', error);

      let errorMessage = '회원가입에 실패했습니다';

      if (error.response) {
        // 서버에서 응답을 받은 경우
        errorMessage = error.response.data?.message ||
                       error.response.data?.error ||
                       `서버 오류 (${error.response.status})`;
      } else if (error.request) {
        // 요청은 보냈지만 응답을 받지 못한 경우 (네트워크 오류, CORS 등)
        errorMessage = '서버에 연결할 수 없습니다.\n\n가능한 원인:\n• 인터넷 연결 확인\n• 서버가 점검 중일 수 있습니다\n• 잠시 후 다시 시도해주세요';
      } else {
        // 요청 설정 중 오류
        errorMessage = error.message || '알 수 없는 오류가 발생했습니다';
      }

      return {
        success: false,
        error: errorMessage
      };
    }
  };

  const logout = async () => {
    if (Platform.OS !== 'web') {
      try { await (await import('../api/client')).default.post('/users/push-token', { pushToken: null }); } catch (_) {}
    }
    await authAPI.logout();
    setUser(null);
    setIsAuthenticated(false);
  };

  const updateUser = (updatedUser) => {
    setUser(updatedUser);
    AsyncStorage.setItem('user', JSON.stringify(updatedUser));
  };

  return (
    <AuthContext.Provider value={{
      user,
      loading,
      isAuthenticated,
      login,
      register,
      logout,
      updateUser,
    }}>
      {children}
    </AuthContext.Provider>
  );
};
