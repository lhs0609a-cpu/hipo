import React, { createContext, useContext, useState, useEffect } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { authAPI } from '../services/api';
import { saveSession, saveProfile, onSessionExpired, beginAuthentication, invalidateAuthentication } from '../api/session';
import { Linking, Platform, Alert, Modal, Text, TextInput, View, Button } from 'react-native';
import { API_URL } from '../config';

const AuthContext = createContext();

export const useAuth = () => useContext(AuthContext);
const cancelled = { success: false, cancelled: true };

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [sessionVersion, setSessionVersion] = useState(0);
  const [challenge, setChallenge] = useState(null);
  const [code, setCode] = useState('');
  const [verifying, setVerifying] = useState(false);
  const [problem, setProblem] = useState('');
  const promptCode = value => {
    setVerifying(false);
    setCode('');
    setProblem('');
    setChallenge(value);
  };
  const cancelCode = () => {
    invalidateAuthentication();
    promptCode(null);
  };
  const verifyCode = async () => {
    if (!challenge || verifying || code.length !== 6) return;
    const active = beginAuthentication();
    setVerifying(true);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);
    try {
      const response = await fetch(API_URL + '/auth/login/verify', {
        method: 'POST', signal: controller.signal, headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ challenge, code }),
      });
      const result = await response.json();
      if (!active()) return;
      if (!response.ok || !result.token || !result.user?.id) {
        setProblem(result.error || '다시 로그인해주세요.');
        setCode('');
        return;
      }
      await finishLogin(result.token, result.user, active);
    } catch {
      if (active()) setProblem('연결을 확인하고 다시 시도해주세요.');
    } finally {
      clearTimeout(timeout);
      if (active()) setVerifying(false);
    }
  };
  const signedIn = (account) => {
    promptCode(null);
    setUser(account);
    setSessionVersion(version => version + 1);
    setIsAuthenticated(true);
  };
  const finishLogin = async (token, account, active) => {
    if (!await saveSession(token, account, active) || !active()) return cancelled;
    signedIn(account);
    return { success: true };
  };

  useEffect(() => {
    const unsubscribe = onSessionExpired(() => {
      cancelCode();
      setUser(null);
      setIsAuthenticated(false);
    });
    checkAuth();
    const subscription = Linking.addEventListener('url', ({ url }) => handleAuthReturn(url));
    // Web tabs share storage but keep their own mounted account screens.
    // A token replacement must discard the previous navigation and in-memory data.
    const syncTabs = event => {
      if (event.storageArea !== window.localStorage || (event.key !== 'token' && event.key !== null)) return;
      setLoading(true);
      setUser(null);
      setIsAuthenticated(false);
      cancelCode();
      window.location.reload();
    };
    if (Platform.OS === 'web') window.addEventListener('storage', syncTabs);
    return () => {
      invalidateAuthentication();
      unsubscribe();
      subscription.remove();
      if (Platform.OS === 'web') window.removeEventListener('storage', syncTabs);
    };
  }, []);

  const handleAuthReturn = async (url, startup) => {
    if (Platform.OS !== 'web' && !/^hipo:\/\/auth\/?#/i.test(url || '')) return false;
    const fragment = (url || '').split('#')[1];
    if (!fragment) return false;
    const params = new URLSearchParams(fragment);
    const token = params.get('auth_token');
    const pending = params.get('auth_challenge');
    if (!pending && !token && !params.has('auth_error')) return false;
    const active = startup || beginAuthentication();
    if (Platform.OS === 'web') window.history.replaceState({}, '', window.location.pathname + window.location.search);
    if (pending) { promptCode(pending); return true; }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    try {
      if (!token) throw new Error('Google 로그인에 실패했습니다. 다시 시도해주세요.');
      const response = await fetch(`${API_URL}/auth/me`, {
        headers: { Authorization: `Bearer ${token}` }, signal: controller.signal,
      });
      if (!response.ok) throw new Error('로그인 정보를 확인하지 못했습니다.');
      const { user: currentUser } = await response.json();
      if (!currentUser?.id) throw new Error('로그인 정보를 확인하지 못했습니다.');
      await finishLogin(token, currentUser, active);
    } catch (error) {
      if (!active()) return true;
      const message = controller.signal.aborted
        ? '로그인 확인 시간이 초과됐어요. 연결을 확인하고 다시 시도해주세요.'
        : 'Google 로그인을 완료하지 못했어요. 다시 시도해주세요.';
      if (Platform.OS === 'web') window.alert(message); else Alert.alert('로그인', message);
      return false;
    } finally {
      clearTimeout(timer);
    }
    return true;
  };

  const checkAuth = async () => {
    const active = beginAuthentication();
    try {
      const initialUrl = Platform.OS === 'web' ? window.location.href : await Linking.getInitialURL();
      if (!active() || await handleAuthReturn(initialUrl, active) || !active()) return;
      const token = await AsyncStorage.getItem('token');
      const savedUser = await AsyncStorage.getItem('user');

      if (token) {
        let account;
        try {
          const response = await authAPI.getProfile({ timeout: 5000 });
          account = response.data.user;
        } catch (error) {
          // A disconnected device can still display its last profile. Never restore a denied session.
          if ([401, 403].includes(error.response?.status) || !savedUser) return;
          account = JSON.parse(savedUser);
        }
        if (account?.id && token === await AsyncStorage.getItem('token') && active()) signedIn(account);
      }
    } catch (error) {
      console.error('Auth check error:', error);
    } finally {
      setLoading(false);
    }
  };

  const login = async (email, password, signal) => {
    const active = beginAuthentication(signal);
    try {
      const response = await authAPI.login(email, password);
      if (!active()) return cancelled;
      if (response.data.challenge) {
        promptCode(response.data.challenge);
        return { success: true, requiresCode: true };
      }
      const { token, user } = response.data;

      return await finishLogin(token, user, active);
    } catch (error) {
      if (!active()) return cancelled;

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

  const register = async (userData, signal) => {
    const active = beginAuthentication(signal);
    try {
      const response = await authAPI.register(userData);
      const { token, user } = response.data;

      return await finishLogin(token, user, active);
    } catch (error) {
      if (!active()) return cancelled;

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
    cancelCode();
    const token = await AsyncStorage.getItem('token');
    if (Platform.OS !== 'web') {
      try {
        await (await import('../services/notificationService')).default.signOutDevice(user?.id);
      } catch (_) {}
    }
    if (!await authAPI.logout(token)) return false;
    promptCode(null);
    setUser(null);
    setIsAuthenticated(false);
    return true;
  };

  const updateUser = async (updatedUser, authorization) => {
    if (!await saveProfile(authorization, updatedUser)) return false;
    setUser(updatedUser);
    return true;
  };

  return (
    <AuthContext.Provider value={{
      user,
      loading,
      isAuthenticated,
      sessionVersion,
      login,
      register,
      logout,
      updateUser,
    }}>
      {children}
      <Modal transparent visible={!!challenge} onRequestClose={cancelCode}>
        <View style={{flex:1,justifyContent:'center',backgroundColor:'#0007',padding:24}}>
          <View style={{padding:24,borderRadius:20,backgroundColor:'white'}}>
            <Text style={{fontSize:22,fontWeight:'700'}}>2단계 인증</Text>
            <Text style={{marginVertical:12}}>인증 앱에 표시된 숫자 6자리를 입력해주세요.</Text>
            <TextInput accessibilityLabel="인증 코드" keyboardType="number-pad" value={code}
              maxLength={6} editable={!verifying} onChangeText={v=>setCode(v.replace(/[^0-9]/g,''))}
              style={{fontSize:24,letterSpacing:4,padding:12,marginBottom:12,backgroundColor:'#F2F4F6'}} />
            {!!problem && <Text accessibilityRole="alert" style={{color:'#B32028',marginBottom:12}}>{problem}</Text>}
            <Button title="인증하고 로그인" disabled={verifying || code.length !== 6} onPress={verifyCode} />
            <Button title="취소" onPress={cancelCode} />
          </View>
        </View>
      </Modal>
    </AuthContext.Provider>
  );
};
