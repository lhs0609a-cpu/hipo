import React, { useEffect, useRef, useState } from 'react';
import { API_URL } from '../config';
import { Linking, AppState, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import api from '../api/client';
import { useAuth } from '../contexts/AuthContext';

export default function AccountAccessScreen({ navigation, route }) {
  const { user, logout } = useAuth();
  const reset = route.params?.reset === true;
  const [closing, setClosing] = useState(false);
  const [values, setValues] = useState({});
  const [notice, setNotice] = useState('');
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);
  const [linked, setLinked] = useState(false);
  const [google, setGoogle] = useState(false);
  useEffect(() => {
    let active = true;
    setLinked(false);
    setGoogle(false);
    if (!reset && user?.id) api.get('/auth/account/methods')
      .then(({ data }) => { if (active) setLinked(data.google === true); })
      .catch(() => { if (active) setNotice('Google 연결 상태를 확인하지 못했어요. 화면을 다시 열어 주세요.'); });
    return () => { active = false; };
  }, [reset, user?.id]);
  const lock = useRef(false);
  const generation = useRef(0);
  useEffect(() => {
    const clear = () => {
      generation.current++;
      setValues({});
      setResult(null);
      setNotice('');
    };
    const unsubscribe = navigation.addListener('blur', clear);
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'background') clear();
    });
    return () => { generation.current++; unsubscribe(); subscription.remove(); };
  }, [navigation, user?.id]);
  const field = (key, label, secure = true, extra = {}) => (
    <View style={s.field}>
      <Text style={s.label}>{label}</Text>
      <TextInput style={s.input} accessibilityLabel={label} secureTextEntry={secure}
        autoCapitalize="none" autoCorrect={false} editable={!busy} value={values[key] || ''}
        onChangeText={value => setValues(old => ({ ...old, [key]: value }))} {...extra} />
    </View>
  );
  async function startGoogle() {
    if (lock.current) return;
    const popup = Platform.OS === 'web' && window.open('about:blank', '_blank');
    if (Platform.OS === 'web' && !popup) return setNotice('팝업을 허용한 뒤 다시 시도해 주세요.');
    if (popup) popup.opener = null;
    const version = generation.current;
    lock.current = true;
    setBusy(true);
    setValues({});
    setNotice('');
    try {
      const { data } = await api.post('/auth/account/google-start', {
        accountId: user.id, action: closing ? 'close' : 'recovery-code',
      });
      if (version !== generation.current) { if (popup) popup.close(); return; }
      const url = API_URL + '/auth/google?reauth=' + encodeURIComponent(data.challenge);
      if (popup) popup.location.replace(url);
      else await Linking.openURL(url);
      setGoogle(true);
    } catch (error) {
      if (popup) popup.close();
      setNotice(error.response?.data?.error || 'Google 인증 화면을 열지 못했어요.');
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  async function submit() {
    if (lock.current) return;
    if (reset && values.newPassword !== values.repeat) return setNotice('두 비밀번호가 달라요.');
    if (closing && values.confirmation !== '탈퇴') return setNotice('확인란에 탈퇴를 입력해 주세요.');
    if (google && !values.googleProof?.trim()) return setNotice('Google 확인 코드를 입력해 주세요.');
    const version = generation.current;
    lock.current = true;
    setBusy(true);
    setNotice('');
    try {
      const action = reset ? 'reset' : closing ? 'close' : 'recovery-code';
      const body = reset
        ? { recoveryCode: values.recoveryCode, newPassword: values.newPassword }
        : { accountId: user.id, password: google ? undefined : values.password, googleProof: google ? values.googleProof.trim() : undefined, code: values.code, confirmation: values.confirmation };
      const { data } = await api.post('/auth/account/' + action, body);
      if (closing) {
        if (navigation.isFocused()) await logout();
        return;
      }
      if (version !== generation.current) return;
      setValues({});
      setResult(data);
    } catch (error) {
      if (version === generation.current) setNotice(error.response?.data?.error ||
        '결과를 확인하지 못했어요. 로그인 상태를 확인한 뒤 다시 시도해 주세요.');
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  const button = (title, action, danger = false) => (
    <Pressable accessibilityRole="button" disabled={busy} onPress={action}
      style={[s.button, danger && s.danger, busy && s.disabled]}>
      <Text style={s.buttonText}>{busy ? '처리 중…' : title}</Text>
    </Pressable>
  );
  return <SafeAreaView style={s.wrap} edges={['bottom']}>
    <KeyboardAvoidingView style={s.wrap} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView contentContainerStyle={s.page} keyboardShouldPersistTaps="handled">
        <Text style={s.title}>{reset ? '비밀번호 재설정' : closing ? '계정 탈퇴' : '일회용 복구 코드'}</Text>
        {result ? <>
          {reset ? <Text style={s.copy}>{result.message}</Text> : <>
            <Text style={s.copy}>아래 코드를 길게 눌러 복사하고 안전한 곳에 보관하세요. 화면을 떠나면 다시 볼 수 없어요.</Text>
            <Text selectable style={s.code}>{result.code}</Text>
            <Text style={s.copy}>{new Date(result.expiresAt).toLocaleDateString('ko-KR')}까지 한 번 사용할 수 있어요.</Text>
          </>}
          {button(reset ? '로그인으로 돌아가기' : '저장했어요', () => navigation.goBack())}
        </> : <>
          {reset ? <>
            <Text style={s.copy}>메뉴에서 미리 발급한 복구 코드를 입력해 주세요. 비밀번호를 바꾸면 모든 기기에서 다시 로그인해야 해요. 2단계 인증은 유지돼요.</Text>
            {field('recoveryCode', '복구 코드')}
            {field('newPassword', '새 비밀번호 (10자 이상)', true, { autoComplete: 'new-password' })}
            {field('repeat', '새 비밀번호 확인')}
          </> : <>
            <Text style={s.copy}>{user?.email}</Text>
            <Text style={s.copy}>{closing
              ? '탈퇴하면 복구할 수 없고 남은 가상 PO도 사용할 수 없어요. 로그인 정보와 프로필은 제거되며 게시물과 거래 기록은 남아요. 미체결 주문과 보유 주식은 먼저 정리해 주세요.'
              : '비밀번호를 잊었을 때 사용할 코드를 미리 발급하세요. 다시 발급하면 이전 코드는 만료돼요.'}</Text>
            {linked && button(google ? 'Google 확인 코드 다시 받기' : 'Google로 본인 확인', startGoogle)}
            {google ? <>
              <Text style={s.copy}>Google 확인 화면의 코드를 5분 안에 붙여넣으세요. 다시 시도할 때는 새로 받아 주세요.</Text>
              {field('googleProof', 'Google 확인 코드')}
              <Pressable accessibilityRole="button" disabled={busy} onPress={() => { setGoogle(false); setValues({}); setNotice(''); }}>
                <Text style={s.link}>비밀번호로 확인</Text>
              </Pressable>
            </> : field('password', '현재 비밀번호', true, { autoComplete: 'current-password' })}
            {field('code', '2단계 인증 사용 시 인증 앱 코드', false, { keyboardType: 'number-pad', maxLength: 6 })}
            {closing && field('confirmation', '확인을 위해 탈퇴 입력', false)}
          </>}
          {!!notice && <Text accessibilityRole="alert" style={s.error}>{notice}</Text>}
          {button(reset ? '비밀번호 변경' : closing ? '영구 탈퇴' : '복구 코드 발급', submit, closing)}
          {!reset && <Pressable accessibilityRole="button" disabled={busy}
            onPress={() => { setGoogle(false); setClosing(!closing); setValues({}); setNotice(''); }}>
            <Text style={s.link}>{closing ? '탈퇴 취소' : '계정 탈퇴 안내'}</Text>
          </Pressable>}
        </>}
      </ScrollView>
    </KeyboardAvoidingView>
  </SafeAreaView>;
}

const s = StyleSheet.create({
  wrap: { flex: 1, backgroundColor: '#fff' },
  page: { padding: 24, width: '100%', maxWidth: 500, alignSelf: 'center' },
  title: { fontSize: 26, fontWeight: '800', color: '#172235' },
  copy: { color: '#485568', lineHeight: 24, marginTop: 14, fontSize: 16 },
  field: { marginTop: 20 }, label: { color: '#344256', fontWeight: '700', marginBottom: 8 },
  input: { color: '#172235', backgroundColor: '#F1F5FA', borderRadius: 14, padding: 15, fontSize: 16, minHeight: 54 },
  button: { backgroundColor: '#245EDC', borderRadius: 16, padding: 17, alignItems: 'center', marginTop: 24 },
  buttonText: { fontWeight: '800', fontSize: 17, color: '#fff' }, danger: { backgroundColor: '#BB2436' },
  disabled: { opacity: 0.6 }, link: { textAlign: 'center', color: '#47566B', padding: 20 },
  error: { color: '#BB2436', marginTop: 16 }, code: { fontSize: 20, padding: 18, marginTop: 16, backgroundColor: '#EDF4FF', color: '#153E91', borderRadius: 14 },
});
