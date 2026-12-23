import React, { useState, useEffect } from 'react';
import { View, Text, Pressable, TextInput, StyleSheet, Linking, ActivityIndicator } from 'react-native';
import api from '../api/client';

const root = '/virtual/people';
const sections = {
  agency: '소속사',
  debut: '데뷔',
  works: '작품',
  awards: '수상',
  schedule: '일정',
  related: '관련 인물',
};
const date = (d) => new Date(d).toLocaleDateString('ko-KR');
const fmt = (n) => Number(n).toLocaleString('ko-KR');
const action = (label, onPress, primary = false, disabled = false) => (
  <Pressable
    accessibilityRole="button"
    key={label}
    onPress={onPress}
    disabled={disabled}
    style={({ pressed }) => [s.action, primary && s.primary, { opacity: disabled || pressed ? 0.65 : 1 }]}
  >
    <Text style={[s.link, primary && { color: '#fff' }]}>{label}</Text>
  </Pressable>
);
const row = (key, left, right, onPress) => (
  <Pressable accessibilityRole="button" key={key} onPress={onPress} style={s.row}>
    <View style={{ flex: 1, gap: 5 }}>
      <Text style={s.strong}>{left}</Text>
      <Text style={s.small}>{right}</Text>
    </View>
    <Text style={s.link}>보기 ›</Text>
  </Pressable>
);
const bar = (p, color = '#3169ee') => (
  <View style={s.track}>
    <View style={{ height: 7, borderRadius: 7, backgroundColor: color, width: p + '%' }} />
  </View>
);

export function DiscoveryHub({ initial, open, login, authenticated, register }) {
  const [tab, select] = useState(initial ? '프로필' : '기여 센터');
  const [offset, move] = useState(0);
  const [author, setAuthor] = useState(initial);
  const [data, set] = useState(null),
    [error, warn] = useState(''),
    [busy, wait] = useState(false),
    [tick, reload] = useState(0);
  useEffect(() => {
    let alive = true;
    set(null);
    api
      .get(root + '/discovery', { params: { author: author || undefined, offset } })
      .then((r) => {
        if (alive) set(r.data);
      })
      .catch(() => {
        if (alive) warn('기록을 불러올 수 없습니다.');
      });
    return () => {
      alive = false;
    };
  }, [author, tick, offset]);
  const profile = (id) => {
    setAuthor(id);
    select('프로필');
  };
  const run = async (fn) => {
    if (busy) return;
    wait(true);
    warn('');
    try {
      await fn();
      reload((t) => t + 1);
    } catch (e) {
      warn(e.response?.data?.error || '요청을 처리하지 못했어요.');
    } finally {
      wait(false);
    }
  };
  const p = data?.profile;
  return (
    <>
      <View style={s.wrap}>
        {['기여 센터', '발견자 랭킹', '내 발견'].map((t) =>
          action(
            t,
            () => {
              setAuthor(null);
              select(t);
              warn('');
            },
            t === tab,
          ),
        )}
      </View>
      {!!error && <Text style={s.error}>{error}</Text>}
      {!data ? (
        error ? (
          action('다시 시도', () => {
            warn('');
            reload((t) => t + 1);
          })
        ) : (
          <ActivityIndicator />
        )
      ) : (
        <>
          {(data.total > 200 || offset > 0) && (
            <View style={s.wrap}>
              <Text style={s.small}>
                순위·보상·프로필 범위 · 등록 최신순 {offset + 1}~{Math.min(offset + 200, data.total)} /{' '}
                {data.total}명
              </Text>
              {offset > 0 && action('이전 인물', () => move(offset - 200))}
              {offset + 200 < data.total && action('다음 인물', () => move(offset + 200))}
            </View>
          )}
          {tab === '기여 센터' && (
            <>
              <View style={s.hero}>
                <Text style={s.kicker}>HIPO DISCOVERY</Text>
                <Text style={s.big}>처음 알아본 순간을 남겨요</Text>
                <Text style={s.light}>
                  최초 등록이 승인되면 발견자로 기록돼요. 출처를 확인한 편집과 성장 기록도 내 프로필에 쌓여요.
                </Text>
                {action('새 인물 발견하기', register, true)}
              </View>
              <View style={s.card}>
                <Text style={s.title}>기여 보상 안내</Text>
                <Text style={s.small}>
                  최초 발견은 30 XP, 검수를 통과한 새 항목과 사건은 인물별 24시간마다 최대 10 XP를 기록합니다.
                  XP는 거래하거나 현금화할 수 없습니다. 과거에 배정된 주식은 내 기여 보상에서 받으세요.
                </Text>
              </View>
              {!!data.recent.length && (
                <View style={s.card}>
                  <Text style={s.title}>새로 발견한 인물</Text>
                  {data.recent.map((t) =>
                    row(t.id, t.name, date(t.date) + '  ·  @' + t.by, () => open(t.id)),
                  )}
                </View>
              )}
              {!!data.followed.length && (
                <View style={s.card}>
                  <Text style={s.title}>팔로우한 사람의 새 발견</Text>
                  {data.followed.map((t) => row(t.id, t.name, '@' + t.by, () => open(t.id)))}
                </View>
              )}
              <View style={s.card}>
                <Text style={s.title}>정보를 채워 주세요</Text>
                {!data.tasks.length && <Text style={s.small}>현재 보완할 문서가 없어요.</Text>}
                {data.tasks.map((t) =>
                  row(
                    t.id,
                    t.name + ' · ' + t.percent + '%',
                    t.missing.map((k) => sections[k]).join(' · '),
                    () => open(t.id),
                  ),
                )}
              </View>
            </>
          )}
          {tab === '발견자 랭킹' && (
            <View style={s.card}>
              <Text style={s.title}>발견자 TOP 50</Text>
              <Text style={s.small}>
                승인된 기여 XP를 우선하고 동점이면 인증된 발견, 최초 등록과 기여 건수를 봅니다.
              </Text>
              {!data.ranking.length && <Text style={s.small}>첫 등록이 승인되면 순위가 생겨요.</Text>}
              {data.ranking.map((u, i) =>
                row(
                  u.id,
                  i + 1 + '   @' + u.username,
                  '인증 ' +
                    u.verified +
                    '명 · 발견 ' +
                    u.found +
                    '명 · 기여 ' +
                    u.contributions +
                    '건 · ' +
                    (u.xp || 0) +
                    ' XP',
                  () => profile(u.id),
                ),
              )}
            </View>
          )}
          {['내 발견', '프로필'].includes(tab) && (
            <>
              <View style={s.card}>
                <Text style={s.title}>{p ? '@' + p.username : '내 발견'}</Text>
                {p ? (
                  <>
                    <Text style={s.strong}>{p.found ? '최초 발견자' : '문서 기여자'}</Text>
                    <Text style={s.small}>
                      발견 {p.found}명 · 인증 성공 {p.verified}명 · 승인 기여 {p.contributions}건 ·{' '}
                      {p.xp || 0} XP
                    </Text>
                    {!data.own &&
                      action(
                        p.following ? '팔로우 취소' : '발견자 팔로우',
                        () => login(() => run(() => api.post('/users/' + p.id + '/follow'))),
                        !p.following,
                        busy,
                      )}
                  </>
                ) : (
                  <Text style={s.small}>공개된 승인 기록이 아직 없어요.</Text>
                )}
                {!authenticated && data.own && action('로그인하고 내 기록 보기', () => login(() => {}), true)}
                {data.records.map((t) =>
                  row(
                    t.id,
                    t.name + (t.verified ? '  ✓ 인증' : ''),
                    (t.foundAt ? date(t.foundAt) + ' 최초 발견 · ' : '') +
                      '기여 ' +
                      t.count +
                      '건' +
                      (t.growth
                        ? ' · ' + t.growth.metric + ' ' + fmt(t.growth.first) + ' → ' + fmt(t.growth.last)
                        : ''),
                    () => open(t.id),
                  ),
                )}
              </View>
              {data.own && (
                <View style={s.card}>
                  <Text style={s.title}>내 기여 보상</Text>
                  {!data.credits.length && (
                    <Text style={s.small}>승인 후 배정된 보상이 여기에 표시돼요.</Text>
                  )}
                  {data.credits.map((c) => (
                    <View key={c.id} style={s.row}>
                      <View style={{ flex: 1 }}>
                        <Text style={s.strong}>
                          {c.name} · {c.quantity}주
                        </Text>
                        <Text style={s.small}>
                          {c.claimed ? '받기 완료' : new Date(c.unlockAt).toLocaleString('ko-KR') + '부터'}
                        </Text>
                      </View>
                      {!c.claimed &&
                        action(
                          '받기',
                          () =>
                            run(() => api.post(root + '/' + c.pageId + '/contribution', { reviewId: c.id })),
                          true,
                          busy || Date.parse(c.unlockAt) > Date.now(),
                        )}
                    </View>
                  ))}
                  {action('보상 새로고침', () => reload((t) => t + 1))}
                </View>
              )}
            </>
          )}
        </>
      )}
    </>
  );
}

export function Growth({ open, detail, profile, edit, login, submit, busy }) {
  const id = detail.page.id;
  const [data, set] = useState(null),
    [error, warn] = useState(''),
    [show, toggle] = useState(false),
    [form, update] = useState({});
  const [retry, refresh] = useState(0);
  useEffect(() => {
    let alive = true;
    api
      .get(root + '/' + id + '/growth')
      .then((r) => {
        if (alive) set(r.data);
      })
      .catch(() => {
        if (alive) warn('성장 기록을 불러오지 못했어요.');
      });
    return () => {
      alive = false;
    };
  }, [id, retry]);
  if (!data) return error ? action(error + ' 다시 시도', () => refresh(retry + 1)) : <ActivityIndicator />;
  const field = (k, title, n) => (
    <TextInput
      key={k}
      accessibilityLabel={title}
      style={s.input}
      placeholder={title}
      placeholderTextColor="#68798f"
      maxLength={n}
      value={form[k] || ''}
      onChangeText={(v) => update({ ...form, [k]: v })}
    />
  );
  return (
    <>
      <View style={s.card}>
        <Text style={s.title}>문서 완성도 {data.percent}%</Text>
        {bar(data.percent)}
        <Text style={s.small}>기여자 {data.contributors}명</Text>
        {!!data.missing.length && (
          <Text style={s.small}>비어 있는 항목　{data.missing.map((k) => sections[k]).join(' · ')}</Text>
        )}
        {action('정보 보완하기', edit)}
        {data.founder &&
          row('founder', '최초 발견자  @' + data.founder.username, date(data.founder.date) + ' 승인', () =>
            profile(data.founder.id),
          )}
      </View>
      {!!data.related.length && (
        <View style={s.card}>
          <Text style={s.title}>{detail.page.name}의 활동 관계도</Text>
          {data.related.map((t, i) =>
            row(i, '└  ' + t.label + '  ·  ' + t.name, '관련 인물', () => open(t.id)),
          )}
        </View>
      )}
      {['구독자', '팔로워'].map((metric) => {
        const series = data.events.filter((e) => e.metric === metric);
        if (!series.length) return null;
        const top = Math.max(1, ...series.map((e) => e.count)),
          first = series[0].count,
          last = series[series.length - 1].count;
        return (
          <View key={metric} style={s.card}>
            <Text style={s.title}>
              {metric} {fmt(last)}명
            </Text>
            {series.length > 1 && first > 0 && (
              <Text style={s.link}>첫 기록 대비 {(((last - first) * 100) / first).toFixed(1)}%</Text>
            )}
            {series.slice(-6).map((e) => (
              <View key={e.id} style={{ gap: 5 }}>
                <Text style={s.small}>
                  {e.date}　{fmt(e.count)}명
                </Text>
                {bar((100 * e.count) / top, '#18a88b')}
              </View>
            ))}
          </View>
        );
      })}
      <View style={s.card}>
        <Text style={s.title}>성장 타임라인</Text>
        <Text style={s.small}>
          날짜와 수치를 확인할 수 있는 공개 출처가 필요해요. 주가는 해당 일자까지 차트에 남은 마지막 재판매
          체결가예요.
        </Text>
        {action(show ? '입력 닫기' : '새 기록 제안하기', () => login(() => toggle(!show)), true)}
        {show && (
          <>
            {field('date', '날짜 YYYY-MM-DD', 10)}
            {field('title', '공개 활동이나 성과', 100)}
            {field('source', '출처 https://', 500)}
            <View style={s.wrap}>
              {['', '구독자', '팔로워'].map((m) =>
                action(m || '수치 없음', () => update({ ...form, metric: m }), (form.metric || '') === m),
              )}
            </View>
            {!!form.metric && field('count', form.metric + ' 수 (숫자만)', 10)}
            {action('심사 요청', () => submit({ ...form, kind: 'event' }), true, busy)}
          </>
        )}
        {!data.events.length && <Text style={s.small}>첫 활동 기록을 남겨 주세요.</Text>}
        {[...data.events].reverse().map((e) => {
          const trade = [...detail.chart]
            .reverse()
            .find((t) => new Date(+new Date(t.createdAt) + 32400000).toISOString().slice(0, 10) <= e.date);
          return (
            <View key={e.id} style={s.event}>
              <Text style={s.link}>{e.date}</Text>
              <Text style={s.strong}>{e.title}</Text>
              {!!e.metric && (
                <Text style={s.small}>
                  {e.metric} {fmt(e.count)}명
                </Text>
              )}
              {trade && <Text style={s.small}>최근 체결가 {fmt(trade.price)} PO</Text>}
              {action('@' + e.by + ' · 출처 보기', () =>
                Linking.openURL(e.source).catch(() => warn('출처를 열지 못했어요.')),
              )}
            </View>
          );
        })}
        {!!error && <Text style={s.error}>{error}</Text>}
      </View>
    </>
  );
}
const s = StyleSheet.create({
  card: { backgroundColor: '#fff', borderRadius: 20, padding: 18, gap: 12 },
  hero: { backgroundColor: '#142c52', borderRadius: 22, padding: 22, gap: 15 },
  kicker: { fontSize: 12, letterSpacing: 2, color: '#9acaff', fontWeight: '800' },
  big: { fontSize: 24, lineHeight: 33, color: 'white', fontWeight: '800' },
  light: { fontSize: 15, lineHeight: 23, color: '#deebff' },
  title: { fontSize: 20, fontWeight: '800', color: '#162a44' },
  strong: { fontWeight: '700', fontSize: 16, lineHeight: 23, color: '#203752' },
  small: { color: '#56677e', lineHeight: 21, fontSize: 14 },
  link: { color: '#215dc9', fontSize: 14, fontWeight: '700' },
  error: { color: '#ad2847', padding: 10 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  action: {
    borderRadius: 14,
    paddingHorizontal: 13,
    paddingVertical: 13,
    backgroundColor: '#eaf2ff',
    alignItems: 'center',
    justifyContent: 'center',
  },
  primary: { backgroundColor: '#2564e8' },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderTopWidth: 1,
    borderColor: '#edf1f6',
    paddingVertical: 12,
  },
  event: { gap: 8, borderLeftWidth: 3, borderColor: '#c1dcfd', paddingLeft: 15, marginVertical: 8 },
  track: { height: 7, backgroundColor: '#eef3f9', borderRadius: 7 },
  input: { backgroundColor: '#f2f5fa', borderRadius: 13, fontSize: 15, padding: 14, color: '#14253b' },
});
