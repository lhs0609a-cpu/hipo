import React, { useState, useCallback, useRef } from 'react';
import {
  View,
  Text,
  Pressable,
  ScrollView,
  RefreshControl,
  StyleSheet,
  Linking,
  Platform,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect } from '@react-navigation/native';
import { Clay } from '../components/Clay';
import api from '../api/client';
import { useAuth } from '../contexts/AuthContext';
export default function HomeScreen({ navigation }) {
  const { isAuthenticated } = useAuth();
  const [data, set] = useState(null),
    [busy, wait] = useState(false),
    [error, warn] = useState(false),
    [mine, filter] = useState(false);
  const seq = useRef(0);
  const load = useCallback(async () => {
    const n = ++seq.current;
    wait(true);
    warn(false);
    try {
      const r = await api.get('/virtual/people/pulse');
      if (n === seq.current) set(r.data);
    } catch {
      if (n === seq.current) {
        warn(true);
        set(null);
      }
    } finally {
      if (n === seq.current) wait(false);
    }
  }, [isAuthenticated]);
  useFocusEffect(
    useCallback(() => {
      load();
      return () => {
        seq.current++;
      };
    }, [load]),
  );
  const button = (label, fn, on = false) => (
    <Pressable
      key={label}
      accessibilityRole="button"
      onPress={fn}
      style={[s.button, on && { backgroundColor: '#2258d9' }]}
    >
      <Text style={{ fontWeight: '700', color: on ? 'white' : '#244a86' }}>{label}</Text>
    </Pressable>
  );
  const people = (params) => navigation.navigate('People', params || {});
  const pages = (data?.pages || []).filter((p) => !mine || p.following);
  const records = (data?.records || []).filter((r) => !mine || r.following);
  const origin =
    Platform.OS === 'web' ? window.location.origin : 'https://frontend-ruddy-eight-75.vercel.app';
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: '#f4f6fa' }} edges={['top']}>
      <ScrollView
        contentContainerStyle={{ gap: 16, padding: 18, paddingBottom: 60 }}
        refreshControl={<RefreshControl refreshing={busy} onRefresh={load} />}
      >
        <View style={[s.box, { backgroundColor: '#182f55', flexDirection: 'row', alignItems: 'center' }]}>
          <View style={{ flex: 1, gap: 12 }}>
            <Text style={{ color: '#aac8ff', fontWeight: '800' }}>HIPO / 발견</Text>
            <Text style={[s.title, { fontSize: 24, color: 'white' }]}>좋아하는 사람의 다음 소식</Text>
            <Text style={{ color: '#e3eeff', lineHeight: 22 }}>
              관심 인물을 등록하면 공식 소식과 새 활동 기록을 알려드려요.
            </Text>
            {button('인물 찾기', () => people())}
          </View>
          <Clay name="hero" style={{ width: '32%', height: 110 }} />
        </View>
        <View style={s.row}>
          {button('전체 소식', () => filter(false), !mine)}
          {button('내 관심', () => (isAuthenticated ? filter(true) : navigation.navigate('Login')), mine)}
          {button('내 활동', () => people({ hub: true }))}
        </View>
        {error && button('소식을 불러오지 못했어요 · 다시 시도', load)}
        {data && mine && !pages.length && !records.length && (
          <Text style={s.body}>관심 인물이 아직 없어요. 전체 소식에서 좋아하는 사람을 찾아보세요.</Text>
        )}
        {pages.map((p) => (
          <Pressable
            accessibilityRole="button"
            key={p.id}
            style={s.box}
            onPress={() => people({ pageId: p.id, news: !!p.news.length })}
          >
            <Text style={s.title}>
              {p.name} {p.verified ? '· 공식' : ''} ›
            </Text>
            <Text style={s.body}>
              {p.job} · {p.week ? '최근 7일 공식 게시 ' + p.week + '건' : p.trading ? '모의 거래 중' : '거래 대기'} {p.following ? '· 관심 등록됨' : ''}
            </Text>
            {!!p.schedule && <Text style={s.body}>일정 · {p.schedule}</Text>}
            {p.news.map((n, i) => (
              <Text key={i} style={s.body}>
                {new Date(n.createdAt).toLocaleDateString('ko-KR')} · {n.title}
              </Text>
            ))}
            {!p.news.length && <Text style={s.body}>활동 기록을 확인하고 출처를 제안해 보세요.</Text>}
          </Pressable>
        ))}
        {!!records.length && (
          <View style={s.box}>
            <Text style={s.title}>함께 만드는 인물 기록</Text>
            <Text style={s.body}>활동 연표에서 빠진 작품과 출처를 찾아보세요.</Text>
            {records.map((r) =>
              button(r.name + ' · 기록 읽기와 편집 제안  ›', () =>
                Linking.openURL(origin + '/records/' + r.slug + '.html'),
              ),
            )}
          </View>
        )}
        <View style={s.box}>
          <Text style={s.title}>창작자로 참여하기</Text>
          <Text style={s.body}>본인 인증 후 공식 소식과 팬 투표를 운영할 수 있어요.</Text>
          {button('공식 활동 시작', () => navigation.navigate('CreatorStart'), true)}
        </View>
        <View style={s.row}>
          {button('내 보유 기록', () => people({ mine: true }))}
          {button('가상 거래 연습', () => navigation.navigate('Practice'))}
          {button('알림', () => navigation.navigate(isAuthenticated ? 'Notification' : 'Login'))}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}
const s = StyleSheet.create({
  box: { backgroundColor: 'white', padding: 20, gap: 12, borderRadius: 20 },
  title: { fontSize: 19, fontWeight: '800', color: '#172a47' },
  body: { lineHeight: 22, color: '#495c77' },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  button: {
    backgroundColor: '#e5edff',
    borderRadius: 13,
    paddingVertical: 13,
    paddingHorizontal: 14,
    alignItems: 'center',
  },
});
