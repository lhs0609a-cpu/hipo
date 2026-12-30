import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Platform, SafeAreaView, ScrollView, StyleSheet, Switch, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '../components/Clay';
import { userAPI } from '../services/api';
import { useAuth } from '../contexts/AuthContext';
import { useNotifications } from '../contexts/NotificationContext';

const OPTIONS = [
  ['trading', '거래 알림', '주문 체결과 취소 알림'],
  ['dividend', '배당 알림', '배당 지급과 예정 알림'],
  ['priceAlert', '가격 알림', '설정한 목표 가격 도달 알림'],
  ['social', '소셜 알림', '댓글, 좋아요, 팔로우 알림'],
  ['system', '서비스 알림', '보안과 중요 공지 알림'],
];

function readSettings(response) {
  const source = response.data.settings;
  if (!source || typeof source !== 'object' || Array.isArray(source)) throw new Error('Invalid settings');
  return Object.fromEntries(OPTIONS.map(([key]) => {
    if (source[key] !== undefined && typeof source[key] !== 'boolean') throw new Error('Invalid preference');
    return [key, source[key] !== false];
  }));
}

export default function NotificationSettingsScreen({ navigation }) {
  const { user, isAuthenticated } = useAuth();
  const accountId = isAuthenticated ? user?.id : null;
  return <AccountSettings key={accountId || 'guest'} navigation={navigation} accountId={accountId} />;
}

function AccountSettings({ navigation, accountId }) {
  const { pushToken, registrationError, requestPermission } = useNotifications();
  const [registering, setRegistering] = useState(false);
  const [original, setOriginal] = useState(null);
  const [draft, setDraft] = useState(null);
  const [status, setStatus] = useState('loading');
  const active = useRef(0);
  const saving = useRef(false);
  const load = async () => {
    if (!accountId) return setStatus('changed');
    const version = ++active.current;
    setStatus('loading');
    try {
      const current = readSettings(await userAPI.getNotificationSettings(accountId));
      if (version !== active.current) return;
      setOriginal(current);
      setDraft(current);
      setStatus('ready');
    } catch (error) {
      if (version === active.current) setStatus(error.response?.status === 409 ? 'changed' : 'offline');
    }
  };
  useEffect(() => {
    load();
    return () => { active.current++; };
  }, []);

  const changes = draft ? Object.keys(draft).filter(key => draft[key] !== original[key]) : [];
  const save = async () => {
    if (!changes.length || saving.current) return;
    saving.current = true;
    const version = active.current;
    setStatus('saving');
    try {
      const patch = Object.fromEntries(changes.map(key => [key, draft[key]]));
      const result = readSettings(await userAPI.updateNotificationSettings(patch, accountId));
      if (version !== active.current) return;
      if (changes.some(key => result[key] !== draft[key])) throw new Error('Preference mismatch');
      setOriginal(result);
      setDraft(result);
      setStatus('saved');
    } catch (error) {
      if (version !== active.current) return;
      if (error.response?.status === 409) {
        setDraft(null);
        setOriginal(null);
        setStatus('changed');
      } else setStatus('failed');
    } finally {
      saving.current = false;
    }
  };
  const disabled = status === 'saving' || !changes.length;
  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <TouchableOpacity accessibilityLabel="뒤로 가기" accessibilityRole="button"
          style={styles.back} onPress={() => navigation.goBack()}>
          <Ionicons name="arrow-back" size={24} color="#111827" />
        </TouchableOpacity>
        <Text accessibilityRole="header" style={styles.title}>알림 설정</Text>
        <View style={{ width: 44 }} />
      </View>
      <ScrollView style={{ flex: 1, minHeight: 0 }} contentContainerStyle={styles.content}>
        {status !== 'changed' && accountId && Platform.OS !== 'web' && (
          <View style={{ marginBottom: 20 }}>
            <Text>{pushToken ? '푸시 알림을 받을 기기로 등록했어요.' : '이 기기에 푸시 알림을 연결해주세요.'}</Text>
            {!!registrationError && <Text accessibilityRole="alert" style={styles.error}>{registrationError}</Text>}
            {!pushToken && <TouchableOpacity accessibilityRole="button" disabled={registering} onPress={async () => {
              setRegistering(true);
              try { await requestPermission(); } finally { setRegistering(false); }
            }}><Text style={styles.connect}>{registering ? '연결 중…' : '푸시 알림 연결하기'}</Text></TouchableOpacity>}
          </View>
        )}
        {status === 'loading' ? <ActivityIndicator accessibilityLabel="알림 설정 불러오는 중" color="#2563EB" /> :
          status === 'changed' ? (
            <View style={styles.card}>
              <Text accessibilityRole="alert" style={styles.error}>로그인 계정이 바뀌었어요. 현재 계정에서 알림 설정을 다시 열어주세요.</Text>
            </View>
          ) : status === 'offline' ? (
            <View style={styles.card}>
              <Text accessibilityRole="alert" style={styles.error}>알림 설정을 불러오지 못했어요. 연결을 확인해주세요.</Text>
              <TouchableOpacity accessibilityRole="button" onPress={load}><Text style={styles.connect}>다시 불러오기</Text></TouchableOpacity>
            </View>
          ) : (
            <>
              <View style={styles.card}>
                {OPTIONS.map(([key, label, hint], index) => (
                  <View style={[styles.row, index > 0 && styles.divider]} key={key}>
                    <View style={styles.text}>
                      <Text style={styles.label}>{label}</Text>
                      <Text style={styles.hint}>{hint}</Text>
                    </View>
                    <Switch accessibilityLabel={label} accessibilityHint={hint}
                      value={draft[key]} disabled={status === 'saving'}
                      onValueChange={value => {
                        setDraft(prev => ({ ...prev, [key]: value }));
                        setStatus('ready');
                      }}
                      trackColor={{ false: '#CBD5E1', true: '#93C5FD' }}
                      thumbColor={draft[key] ? '#2563EB' : '#F8FAFC'} />
                  </View>
                ))}
              </View>
            </>
          )}
      </ScrollView>
      {draft && (
        <View style={styles.footer}>
          <Text accessibilityLiveRegion="polite" style={status === 'failed' ? styles.error : styles.feedback}>
            {status === 'failed' ? '저장을 확인하지 못했어요. 다시 시도해주세요.' :
             status === 'saved' ? '알림 설정을 저장했어요.' :
             changes.length ? '변경한 항목 ' + changes.length + '개' : '받고 싶은 알림을 선택해주세요.'}
          </Text>
          <TouchableOpacity accessibilityRole="button" style={[styles.button, disabled && styles.inactive]}
            onPress={save} disabled={disabled}>
            <Text style={styles.buttonText}>{status === 'saving' ? '저장 중…' : status === 'failed' ? '다시 저장' : '설정 저장'}</Text>
          </TouchableOpacity>
        </View>
      )}
    </SafeAreaView>
  );
}
const styles = StyleSheet.create({
  back: { width: 44, height: 44, justifyContent: 'center', alignItems: 'center' },
  footer: { backgroundColor: '#FFF', paddingHorizontal: 20, paddingBottom: 14, borderTopWidth: 1, borderTopColor: '#E5EAF1' },
  error: { marginTop: 16, color: '#B42318', lineHeight: 22 },
  feedback: { marginTop: 16, color: '#475569', lineHeight: 22 },
  connect: { color: '#1D4ED8', paddingVertical: 15, fontWeight: '700' },
  inactive: { backgroundColor: '#64748B' },
  container: { flex: 1, backgroundColor: '#F7F8FA' }, header: { padding: 18, backgroundColor: '#FFF', flexDirection: 'row', alignItems: 'center', borderBottomWidth: 1, borderBottomColor: '#E5E8EB' }, title: { flex: 1, textAlign: 'center', fontSize: 18, fontWeight: '800', color: '#191F28' }, center: { flex: 1, alignItems: 'center', justifyContent: 'center' }, content: { padding: 20 }, card: { backgroundColor: '#FFF', borderRadius: 18, paddingHorizontal: 17, borderWidth: 1, borderColor: '#E5E8EB' }, row: { minHeight: 76, flexDirection: 'row', alignItems: 'center' }, divider: { borderTopWidth: 1, borderTopColor: '#EEF1F4' }, text: { flex: 1, paddingRight: 15 }, label: { color: '#191F28', fontSize: 16, fontWeight: '700' }, hint: { color: '#68788d', fontSize: 13, marginTop: 4 }, button: { minHeight: 54, backgroundColor: '#2767ec', borderRadius: 14, alignItems: 'center', justifyContent: 'center', marginTop: 10 }, buttonText: { color: '#FFF', fontWeight: '800', fontSize: 16 } });
