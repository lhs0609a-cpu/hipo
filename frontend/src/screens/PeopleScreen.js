import { rememberPerson, confirmation, takePerson } from '../navigation/personResume';
import { Intro, Clay } from '../components/Clay';
import { DiscoveryHub, Growth } from '../components/Discovery';
import { useSocket } from '../contexts/SocketContext';
import { MarketClock, Book, Studio, DailyFan, BenefitPreview } from '../components/PersonMarket';
import { Share, Platform, AppState } from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import React, { useState, useRef, useEffect } from 'react';
import {
  View,
  Text,
  ScrollView,
  Pressable,
  TextInput,
  StyleSheet,
  Linking,
  ActivityIndicator,
  RefreshControl,
} from 'react-native';
import api from '../api/client';
import { useAuth } from '../contexts/AuthContext';

function openClub(id, section = 'quiz') {
  const origin = Platform.OS === 'web' ? window.location.origin : process.env.EXPO_PUBLIC_APP_URL || 'https://frontend-ruddy-eight-75.vercel.app';
  Linking.openURL(origin + '/person/' + id + '?club=' + section);
}
const sections = {
  agency: '소속사',
  debut: '데뷔와 초기 활동',
  works: '대표 작품',
  awards: '수상 경력',
  schedule: '공개 일정',
  related: '관련 인물',
};
function Wiki({ info }) {
  return Object.entries(sections)
    .filter(([k]) => info[k])
    .map(([k, title]) => (
      <View key={k} style={{ gap: 6 }}>
        <Text style={s.bold}>{title}</Text>
        <Text selectable style={s.body}>
          {info[k]}
        </Text>
      </View>
    ));
}
const fmt = (n) => Number(n || 0).toLocaleString('ko-KR');
const day = (d) => new Date(d).toLocaleDateString('ko-KR');
const kinds = {
  event: '성장 기록',
  expand: '추가 발행',
  new: '인물 등록',
  edit: '문서 편집',
  claim: '본인 인증',
  publication: '공개 상태 변경',
  merge: '병합',
  liquidity: '체결 방식 변경',
  finalize: '종료 심사',
  license: '콘텐츠 운영 · 계약 확인',
  listing: '최초 발행 심사',
  content: '콘텐츠 운영 동의',
  outreach: '초대 관리',
  report: '신고',
};
const statuses = {
  expired: '기간 만료',
  pending: '검토 중',
  approved: '승인',
  rejected: '반려',
  withdrawn: '철회 완료',
};
const tradeNames = {
  contribution: '기여 보상',
  reward: '주주 리워드',
  issue: '최초 구매',
  buy: '재매수',
  sell: '판매 정산',
  claim: '인증 적립금 지급',
};
const path = '/virtual/people';
function Button({ label, onPress, primary = false, disabled = false, danger = false }) {
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        s.btn,
        primary && s.primary,
        danger && { backgroundColor: '#fff1f3' },
        (pressed || disabled) && { opacity: 0.45 },
      ]}
    >
      <Text
        style={{
          fontWeight: '700',
          fontSize: 14,
          color: danger ? '#bd3547' : primary ? 'white' : '#215dc9',
          textAlign: 'center',
        }}
      >
        {label}
      </Text>
    </Pressable>
  );
}
function Field({ label, value, onChange, numeric = false, lines = false, max = 500 }) {
  return (
    <View style={{ gap: 6, flexGrow: 1 }}>
      <Text style={s.hint}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        style={[s.input, lines && { minHeight: 115, textAlignVertical: 'top' }]}
        multiline={lines}
        value={value || ''}
        placeholder={label}
        placeholderTextColor="#8997ac"
        autoCapitalize="none"
        keyboardType={numeric ? 'number-pad' : 'default'}
        maxLength={max}
        onChangeText={(v) => onChange(numeric ? v.replace(/[^0-9]/g, '') : v)}
      />
    </View>
  );
}
function Link({ url, title }) {
  return (
    <Pressable accessibilityRole="link" onPress={() => Linking.openURL(url).catch(() => {})}>
      <Text selectable style={s.link}>
        {title} ↗ {url}
      </Text>
    </Pressable>
  );
}
function Stat({ label, value }) {
  return (
    <View style={{ gap: 4, flexGrow: 1 }}>
      <Text style={s.hint}>{label}</Text>
      <Text style={s.bold}>{value}</Text>
    </View>
  );
}
function Moderation({ review, send }) {
  const [expiry, setExpiry] = useState('');
  const [distinct, setDistinct] = useState(false);
  const [checked, confirm] = useState(false);
  const [reward, grant] = useState(true);
  const [note, setNote] = useState('');
  const [challenge, setChallenge] = useState('');
  const [bind, setBind] = useState(false);
  const { page, kind, data } = review;
  return (
    <View style={s.card}>
      <Text style={s.title}>
        {page.name} · {kinds[kind]}
      </Text>
      <Text selectable style={s.hint}>
        신청 계정 {review.authorId}
      </Text>
      <Link url={page.handle} title={page.catalogCode ? '등록 근거' : '공식 채널'} />
      {kind === 'edit' && <Text style={s.hint}>이전 내용 · {page.bio}</Text>}
      {data.bio && (
        <>
          <Text style={s.bold}>
            {data.name} · {data.job}
          </Text>
          <Text style={s.body}>{data.bio}</Text>
          <Wiki info={data} />
          <Link url={data.source} title="출처" />
          <Text style={s.hint}>
            성인 공개 인물인지, 공식 주소와 출처가 일치하는지, 중복 등록이나 개인정보가 없는지 확인하세요.
          </Text>
        </>
      )}
      {!!review.wikiCandidate && (
        <Button
          label={(bind ? '✓ ' : '') + '동일 인물 확인 · 기존 위키 ' + review.wikiCandidate + ' 연결'}
          onPress={() => setBind(!bind)}
        />
      )}
      {!!review.note && <Text style={s.hint}>이전 검토 · {review.note}</Text>}
      {data.cap && <Text style={s.body}>총 발행 한도 {data.cap}주로 확대 신청</Text>}
      {data.reason && <Text style={s.body}>{data.reason} · 승인하면 페이지와 거래가 중단됩니다.</Text>}
      {kind === 'claim' && (
        <>
          <Text style={s.body}>
            공식 채널의 소유자와 신청 계정을 별도로 대조하세요. 본인 인증 후 계약 확인을 별도로 진행합니다.
          </Text>
          {!!data.proofUrl && (
            <Link title={page.name + ' · ' + page.job + ' 개인 공식 계정 대조'} url={data.proofUrl} />
          )}
          <Field label="공식 채널에 게시된 인증 코드" value={challenge} onChange={setChallenge} />
        </>
      )}
      {kind === 'listing' && (
        <View style={s.card}>
          <Text style={s.body}>계약 종료 {data.expiresAt} · 최초 배정 한도 10% · 개장 24시간 전 공지</Text>
          <Button
            label={checked ? '✓ 발행 조건 확인 완료' : '계약 기간과 참여 수요 확인'}
            primary={checked}
            onPress={() => confirm(!checked)}
          />
        </View>
      )}
      {kind === 'license' && (
        <>
          <Text style={s.body}>
            신청자와 별도로 체결한 계약서에서 성명·초상 이용, 모의 거래, 이용 기간 및 대리 권한을 대조하세요.
            동의 시각 {data.acceptedAt}
          </Text>
          <Field label="계약 만료일 (한국시간 해당일 종료, YYYY-MM-DD)" value={expiry} onChange={setExpiry} />
          <Field label="계약서의 관리번호" value={challenge} onChange={setChallenge} max={80} />
          <Button
            primary={checked}
            label={checked ? '✓ 계약서와 이용 범위 확인 완료' : '계약서와 이용 범위 확인'}
            onPress={() => confirm(!checked)}
          />
          <Text style={s.hint}>
            계약 승인 후 발행 심사를 별도로 진행합니다. 발행 승인 24시간 뒤 개장합니다.
          </Text>
        </>
      )}
      {kind === 'event' && (
        <>
          <Text style={s.bold}>
            {data.date} · {data.title}
          </Text>
          {!!data.metric && (
            <Text style={s.body}>
              {data.metric} {fmt(data.count)}명
            </Text>
          )}
          <Link url={data.source} title="날짜와 수치 출처 확인" />
        </>
      )}
      {['edit', 'event'].includes(kind) && (
        <>
          <Button
            label={reward ? '✓ 기여 보상 검토 포함' : '보상 없이 승인'}
            onPress={() => grant(!reward)}
            primary={reward}
          />
          <Text style={s.hint}>
            새 항목과 사건은 인물별 하루 한 번 10 XP를 부여할 수 있습니다. 단순 수정은 제외하세요.
          </Text>
        </>
      )}
      {['new', 'edit'].includes(kind) && (
        <Button
          label={(distinct ? '✓ ' : '') + '동명이인 공식 채널 대조 완료'}
          onPress={() => setDistinct(!distinct)}
        />
      )}
      {data.holder && <Text style={s.hint}>제안 당시 해당 종목 보유자</Text>}
      <Field label="신청자에게 전달할 심사 사유" value={note} onChange={setNote} max={250} />
      <View style={s.row}>
        {['reject', 'approve'].map((action) => (
          <Button
            key={action}
            label={action === 'approve' ? '승인' : kind === 'listing' ? '계약 유지 · 보류' : '반려'}
            primary={action === 'approve'}
            disabled={
              !note.trim() ||
              (kind === 'listing' && action === 'approve' && !checked) ||
              (kind === 'license' && action === 'approve' && (!checked || !challenge.trim())) ||
              (kind === 'claim' && action === 'approve' && !challenge)
            }
            onPress={() =>
              send(
                '/moderate/' + review.id,
                {
                  action,
                  checked,
                  distinct,
                  wikiSlug: bind ? review.wikiCandidate : undefined,
                  expiresAt: expiry.trim() + 'T23:59:59+09:00',
                  reference: challenge.trim(),
                  reward,
                  challenge: challenge.trim(),
                  note,
                },
                'admin',
              )
            }
          />
        ))}
      </View>
    </View>
  );
}

function Sandbox({ data, send }) {
  const [title, setTitle] = useState('');
  const [amount, setAmount] = useState('');
  const [content, setContent] = useState('');
  const action = (kind, id) =>
    send({
      action: kind,
      id,
      title,
      amount: Number(amount),
      content,
      key: Date.now() + '-' + Math.random().toString(36).slice(2),
    });
  const labels = {
    membership: '30일 멤버십',
    exclusive: '독점 콘텐츠',
    brand: '브랜드 협업 제안',
    accepted: '수락',
    declined: '거절',
    proposed: '검토 중',
    settled: '정산 완료',
    cancelled: '취소',
    captured: '정산 대기',
  };
  return (
    <View style={s.card}>
      <Text style={s.title}>모의 스튜디오</Text>
      <Text style={s.hint}>테스트 단위만 사용하며 실제 결제와 PO 이동은 없습니다.</Text>
      <Text style={s.body}>
        정산 대기 {fmt(data.pending)} · 정산 완료 {fmt(data.settled)}
      </Text>
      <Field label="제목" value={title} onChange={setTitle} max={80} />
      <Field label="테스트 금액" value={amount} onChange={setAmount} numeric />
      <Field
        label={data.owner ? '구매 후 공개할 내용' : '협업 제안 내용'}
        value={content}
        onChange={setContent}
        lines
        max={4000}
      />
      {(data.owner ? ['membership', 'exclusive'] : ['brand']).map((k) => (
        <Button key={k} label={labels[k] + ' 등록'} onPress={() => action(k)} />
      ))}
      {data.products.map((p) => (
        <View key={p.id}>
          <Text style={s.bold}>
            {labels[p.kind]} · {p.title} · {fmt(p.amount)}
          </Text>
          {p.content ? (
            <Text style={s.body}>{p.content}</Text>
          ) : (
            <Button label="모의 구매" onPress={() => action('buy', p.id)} />
          )}
        </View>
      ))}
      {data.orders.map((o) => (
        <View key={o.id}>
          <Text style={s.body}>
            {o.title} · {labels[o.state]} {o.expiresAt && new Date(o.expiresAt).toLocaleDateString()}
          </Text>
          {o.state === 'captured' && !data.owner && (
            <Button
              label={o.mine ? '주문 취소' : '모의 정산'}
              onPress={() => action(o.mine ? 'cancel' : 'settle', o.id)}
            />
          )}
        </View>
      ))}
      {data.proposals.map((p) => (
        <View key={p.id}>
          <Text style={s.bold}>
            {p.title} · {fmt(p.amount)} · {labels[p.state]}
          </Text>
          <Text style={s.body}>{p.content}</Text>
          {data.owner && p.state === 'proposed' && (
            <View style={s.row}>
              <Button label="수락" onPress={() => action('accept', p.id)} />
              <Button label="거절" onPress={() => action('decline', p.id)} />
            </View>
          )}
        </View>
      ))}
    </View>
  );
}
function Operations({ page, wiki, send }) {
  const [note, setNote] = useState('');
  const [targetId, setTarget] = useState('');
  const [handle, setHandle] = useState('');
  const [confirm, setConfirm] = useState('');
  const action = (label, url, body, next = 'admin') => (
    <Button
      disabled={!note.trim()}
      label={confirm === label ? '확정 · ' + label : label}
      onPress={() => (confirm === label ? send(url, { ...body, note }, next) : setConfirm(label))}
    />
  );
  if (page?.finalized) return null;
  return (
    <View style={s.card}>
      <Text style={s.title}>{wiki ? '게시 중단 · ' + wiki.slug : '종목 관리'}</Text>
      {page && (
        <Text selectable style={s.hint}>
          인물 ID {page.id}
        </Text>
      )}
      <Field label="처리 근거" value={note} onChange={setNote} max={250} />
      {wiki
        ? action('문서와 연결 인물 복구', '/wiki/' + wiki.slug + '/policy', {
            locked: false,
            hidden: false,
            pageId: wiki.pageId,
            handle: wiki.handle,
          })
        : page.closure
          ? action('잔여 배정 대조 후 영구 종료', '/' + page.id + '/finalize', {})
          : page.marketAccess
            ? action(
                page.batch ? '실시간 전환 심사' : '일괄 체결로 전환',
                '/' + page.id + '/liquidity',
                { live: !!page.batch },
                'detail',
              )
            : !page.verified && (
                <>
                  <Field label="병합 대상 인물 ID" value={targetId} onChange={setTarget} />
                  <Field label="대상의 공식 주소" value={handle} onChange={setHandle} />
                  {action('중복 인물 병합', '/' + page.id + '/merge', { targetId, handle })}
                </>
              )}
    </View>
  );
}
export default function PeopleScreen({ navigation, route }) {
  const focused = useIsFocused();
  const { socket } = useSocket();
  const { isAuthenticated } = useAuth();
  const [author, setAuthor] = useState(null);
  const [directory, setDirectory] = useState({ pages: [], mine: [] });
  const [view, setView] = useState('list');
  const [detail, setDetail] = useState(null);
  const [portfolio, setPortfolio] = useState(null);
  const [reviews, setReviews] = useState(null);
  const [query, setQuery] = useState('');
  const [busy, loading] = useState(false);
  const [notice, tell] = useState('');
  const [retry, setRetry] = useState(null);
  const [stalePage, setStalePage] = useState(null);
  const [form, update] = useState({});
  const [mode, choose] = useState('마켓');
  const ref = useRef(null),
    lock = useRef(false),
    serial = useRef(0);
  const page = detail?.page;
  const position = detail?.position;
  const unreserved = (position?.shares || 0) - (position?.reserved || 0);
  const top = () => ref.current?.scrollTo({ y: 0, animated: false });
  const [intent, setIntent] = useState(null);
  const prompt = intent && view === 'detail' && page?.id === intent.id && confirmation(intent.action, detail);
  const requireUser = (fn, action) => {
    if (isAuthenticated) return fn();
    if (page?.id) rememberPerson(page.id, action);
    navigation.navigate('Login');
  };
  const go = async (next = 'list', id = page?.id, message = '', params = {}, resume = null, section = null) => {
    if (!isAuthenticated && ['new', 'admin', 'mine'].includes(next)) return navigation.navigate('Login');
    const current = ++serial.current;
    setRetry(null);
    setIntent(null);
    loading(true);
    tell(message);

    try {
      if (next === 'detail') {
        const canonical = await api.get(path + '/' + id + '/canonical');
        if (current !== serial.current) return;
        id = canonical.data.id;
      }
      const url = { list: '/', admin: '/review', mine: '/portfolio', detail: '/' + id }[next];
      const data = url
        ? (await api.get(path + url, { params: next === 'list' ? { q: query.trim(), ...params }
          : next === 'detail' && isAuthenticated ? { ...params, myClaim: 1 } : params }))
            .data
        : null;
      if (current !== serial.current) return;
      if (next === 'hub') setAuthor(id);
      if (next === 'list') {
        setDirectory(data);
        if (query.trim() && isAuthenticated)
          api.post(path + '/pulse/track', { kind: data.total ? 'search' : 'empty' }).catch(() => {});
      }
      if (next === 'detail') {
        setDetail(data);
        setStalePage(null);
        if (isAuthenticated) api.post(path + '/pulse/track', { kind: 'visit', pageId: id }).catch(() => {});
        if (resume && isAuthenticated) {
          if (resume.kind === 'claim' && id === route.params.pageId && !data.page.verified)
            tell('로그인했어요. 본인 공식 계정을 확인한 뒤 직접 신청해 주세요.');
          else if (id === route.params.pageId && confirmation(resume, data))
            setIntent({ id, action: resume });
          else tell('로그인했어요. 최신 참여 상태를 확인해 주세요.');
        }
        update({});

        choose(
          section === 'claim' || (id === route?.params?.pageId && (resume?.kind === 'claim' || route?.params?.section === 'claim')) ? '인증·신고' :
          route?.params?.section==='holders' && data.benefits && data.benefits.policy.lounge!=='off' ? '주주라운지' :
          route?.params?.section==='studio' && data.owner && (data.page.contentConsent || data.page.marketAccess) ? '스튜디오' :
          route?.params?.news && (data.page.contentConsent || data.page.marketAccess) ? '공식소식' : '마켓',
        );
      }
      if (next === 'admin') setReviews(data);
      if (next === 'mine') setPortfolio(data);
      if (next === 'new') update({});
      setView(next);
    } catch (e) {
      if (current !== serial.current) return;
      if (!e.response || e.response.status >= 500) {
        // Retry only the read, even if the preceding action was an order or a claim.
        setRetry({ next, id, message, params, resume, section });
        if (next === 'detail' && page?.id === id) setStalePage(id);
      }
      tell(
        [message, e.response?.data?.error || '연결에 실패했어요. 다시 시도해 주세요.']
          .filter(Boolean)
          .join('\n'),
      );
    } finally {
      if (current === serial.current) {
        loading(false);
        top();
      }
    }
  };
  useEffect(() => {
    if (route?.params?.mine) go('mine');
    else if (route?.params?.hub) go('hub', null);
    else if (route?.params?.pageId) go('detail', route.params.pageId, '', {}, route.params.resume);
    else go();
    return () => {
      serial.current++;
    };
  }, [
    route?.params?.pageId,
    route?.params?.resume,
    route?.params?.hub,
    route?.params?.mine,
    route?.params?.directory,
    route?.params?.news,
    route?.params?.section,
  ]);
  useEffect(() => {
    // Returning to the guest screen means login was cancelled.
    if (focused && !isAuthenticated) takePerson();
  }, [focused, isAuthenticated]);
  useEffect(() => {
    if (!focused || view !== 'detail' || !page?.id) return;
    let stop = false,
      running = false;
    const reload = async () => {
      if (running || lock.current || (AppState.currentState && AppState.currentState !== 'active')) return;
      running = true;
      const rev = serial.current;
      try {
        const result = await api.get(path + '/' + page.id, {
          params: isAuthenticated && !page.verified ? { myClaim: 1 } : {},
        });
        if (!stop && rev === serial.current && !lock.current) {
          setDetail(result.data);
          setStalePage(null);
        }
      } catch (e) {
        if (stop || rev !== serial.current || lock.current) return;
        if ([403, 404].includes(e.response?.status)) {
          setDetail(null);
          go('list', null, '현재 비공개 상태입니다.');
        } else setStalePage(page.id);
      } finally {
        running = false;
      }
    };
    const t = setInterval(reload, mode === '마켓' && page.marketAccess ? 2500 : 30000);
    const state = AppState.addEventListener('change', value => {
      if (value === 'active') reload();
    });
    const subscribe = () => socket?.emit('person:watch', page.id);
    const changed = (id) => {
      if (id === page.id) reload();
    };
    subscribe();
    socket?.on('connect', subscribe);
    socket?.on('person:changed', changed);
    return () => {
      stop = true;
      clearInterval(t);
      state.remove();
      socket?.off('connect', subscribe);
      socket?.off('person:changed', changed);
      socket?.emit('person:watch', null);
    };
  }, [focused, view, page?.id, page?.marketAccess, page?.verified, mode, socket, isAuthenticated]);
  async function share() {
    const origin = Platform.OS === 'web' ? window.location.origin : process.env.EXPO_PUBLIC_APP_URL;
    const message =
      page.name +
      ' · HIPO에서 ' +
      '관심 ' +
      (detail.fans?.interests ?? 0) +
      '명 · 공식 참여 요청 ' +
      (detail.fans?.requests ?? 0) +
      '명' +
      (!page.verified ? ' · 본인이라면 공식 계정을 연결하세요.' : '') +
      (origin ? ' ' + origin + '?person=' + page.id : ' HIPO 인물 사전에서 검색하세요.');
    try {
      if (Platform.OS === 'web' && !navigator.share) {
        await navigator.clipboard.writeText(message);
        tell('공유 문구를 복사했어요.');
        top();
      } else if (Platform.OS === 'web') await navigator.share({ text: message });
      else await Share.share({ message });
    } catch (e) {
      if (e.name !== 'AbortError') {
        tell(message);
        top();
      }
    }
  }
  async function send(url, data, next = 'detail') {
    if (lock.current) return;
    setIntent(null);
    lock.current = true;
    loading(true);
    try {
      const result = await api.post(path + url, data).catch(e=>{
        if(data?.key && /\/(buy|offer)$/.test(url)&&(!e.response||e.response.status>=500))
          return api.get(path+url.replace(/\/(buy|offer)$/,'/order-result/')+data.key);
        throw e;
      });
      await go(next, page?.id, result.data.message, {}, null, data?.kind === 'claim' ? 'claim' : null);
    } catch (e) {
      if (url.endsWith('/cancel') && (data?.bidId || data?.offerId) &&
          (!e.response || e.response.status >= 500 || e.response.status === 409)) {
        // A lost response can follow a successful refund. Refresh without resubmitting.
        await go(next, page?.id, '취소 요청 결과를 확인해 주세요. 미체결 주문과 잔액을 다시 조회합니다.');
        return;
      }
      if (data?.kind === 'claim' && (e.response?.status === 409 || !e.response || e.response.status >= 500)) {
        await go('detail', page.id, e.response?.data?.error || '신청 상태를 다시 확인해 주세요.', {}, null, 'claim');
        return;
      }
      tell(e.response?.data?.error || (/\/(buy|offer)$/.test(url)
        ? '결과 확인이 필요합니다. 다시 주문하기 전에 내 기록을 확인하세요.'
        : '처리 결과를 확인하지 못했어요. 새로고침 후 참여 상태를 확인해 주세요.'));
      top();
    } finally {
      lock.current = false;
      loading(false);
    }
  }
  function field(key, label, max = 500, lines = false) {
    return (
      <Field
        label={label}
        value={form[key]}
        max={max}
        lines={lines}
        onChange={(value) => update({ ...form, [key]: value })}
      />
    );
  }
  const editor = (isNew) => (
    <View style={s.card}>
      <Text style={s.title}>{isNew ? '인물 등록 신청' : '인물 정보 수정 제안'}</Text>
      <Text style={s.hint}>
        공개 활동을 하는 성인 인물만 등록하세요. 사생활, 연락처, 근거 없는 주장과 홍보 문구는 제외해 주세요.
        심사 후 공개됩니다.
      </Text>
      {isNew ? field('name', '이름 또는 활동명', 80) : <Text style={s.bold}>{page.name}</Text>}
      {!isNew && page.catalogCode ? <Text style={s.body}>{page.job}</Text> : field('job', '활동 분야', 60)}
      {isNew ? (
        field('handle', '본인 공식 채널 주소 (https://)', 255)
      ) : (
        <Link title={page.catalogCode ? '등록 근거' : '공식 채널'} url={page.handle} />
      )}
      {field('bio', '활동 이력과 대표 작품', 1200, true)}
      <Text style={s.hint}>선택 항목 · 출처에서 확인할 수 있는 공개 정보만 작성해 주세요.</Text>
      {Object.entries(sections).map(([key, title]) => (
        <View key={key}>
          {!isNew && page.catalogCode && key === 'agency' ? (
            <Text style={s.body}>{page.agency}</Text>
          ) : (
            field(key, title, 600, true)
          )}
          {key === 'related' && (
            <Text style={s.hint}>
              한 줄에 한 명씩 ‘협업 · 활동명’ 형식으로 입력하면 성장 기록에 연결돼요. 공동 출연, 협업, 같은
              그룹, 공동 작품만 지원해요.
            </Text>
          )}
        </View>
      ))}
      {field('source', '사실을 확인할 수 있는 출처 (https://)')}
      <Text style={s.hint}>
        승인 후 작성자 닉네임과 기여 기록이 공개됩니다. 최초 등록자는 발견자로 기록됩니다. 마켓 참여에는 본인
        인증과 별도 계약 확인이 필요합니다.
      </Text>
      <Button
        primary
        label={isNew ? '등록 신청하기' : '수정 제안 보내기'}
        disabled={busy}
        onPress={() =>
          send(
            isNew ? '/' : '/' + page.id + '/review',
            isNew ? form : { ...form, kind: 'edit', version: page.version },
            'list',
          )
        }
      />
    </View>
  );
  function pager(data, size, mine = false) {
    const start = (mine ? data.mineOffset : data.offset) || 0,
      total = mine ? data.mineTotal : data.total;
    if (!total || total <= size) return null;
    const load = (offset) =>
      go(
        view,
        null,
        '',
        mine ? { offset: data.offset, mineOffset: offset } : { offset, mineOffset: data.mineOffset },
      );
    return (
      <View style={s.row}>
        <Button label="이전" disabled={busy || !start} onPress={() => load(Math.max(0, start - size))} />
        <Text style={s.hint}>
          {start + 1}–{Math.min(total, start + size)} / {total}
        </Text>
        <Button label="다음" disabled={busy || start + size >= total} onPress={() => load(start + size)} />
      </View>
    );
  }
  const card = (item, sub) => (
    <Pressable
      key={item.id}
      style={s.card}
      disabled={item.state !== 'active'}
      onPress={() => go('detail', item.id)}
    >
      <View style={s.row}>
        <View style={{ flex: 1, gap: 5 }}>
          <Text style={s.title}>
            {item.name}
            {item.catalogCode ? ' · ' + item.catalogCode : ''}
          </Text>
          <Text style={s.hint}>
            {item.job} · {item.phase === 'opening' ? '개장 대기' : item.verified ? '본인 인증' : '팬 기록'}
          </Text>
        </View>
        <Text style={s.bold}>
          {item.state === 'active'
            ? item.marketAccess
              ? fmt(item.price) + ' PO  ›'
              : item.catalogCode
                ? '거래 대기 ›'
                : '기록 보기 ›'
            : '거래 중단'}
        </Text>
      </View>
      <Text numberOfLines={2} style={s.body}>
        {sub || item.bio}
      </Text>
      {item.closure && (
        <Text style={s.hint}>
          거래 종료 · 보유 기록은 남습니다. 미체결 주문은 반환하며 잔여 리워드만 보유 시간에 따라 배분합니다.
          매입가는 보장하지 않습니다.
        </Text>
      )}
    </Pressable>
  );
  return (
    <ScrollView
      ref={ref}
      style={{ backgroundColor: '#f2f5fa' }}
      contentContainerStyle={s.page}
      keyboardShouldPersistTaps="handled"
      refreshControl={
        <RefreshControl refreshing={busy} onRefresh={() => (view === 'hub' ? go(view, author) : go(view))} />
      }
    >
      {view === 'list' && (
        <Intro name="hero" title="인물 사전" subtitle="처음 알아본 순간부터 함께 기록해요." />
      )}
      {view === 'hub' && (
        <Intro name="trophy" title="발견·기여" subtitle="내가 남긴 기록과 발견자 순위를 확인해요." />
      )}
      {view === 'new' && (
        <Intro name="write" title="새 인물 등록" subtitle="공식 채널과 활동 출처를 준비해 주세요." />
      )}
      <View style={s.row}>
        {[
          ['list', '인물 사전'],
          ['hub', '발견·기여'],
          ['new', '등록'],
          ['mine', '내 기록'],
          ...(directory.admin ? [['admin', '심사']] : []),
        ].map(([v, title]) => (
          <Button key={v} label={title} primary={view === v} disabled={busy} onPress={() => go(v, null)} />
        ))}
      </View>
      {!!notice && (
        <Text
          selectable
          style={[s.body, { color: '#204c94', backgroundColor: '#e3edff', padding: 14, borderRadius: 15 }]}
        >
          {notice}
        </Text>
      )}
      {!!retry && (
        <Button label="다시 불러오기" disabled={busy}
          onPress={() => go(retry.next, retry.id, retry.message, retry.params, retry.resume, retry.section)} />
      )}
      {view === 'detail' && page?.id && stalePage === page.id && (
        <View style={s.card}>
          <Text style={s.body} accessibilityLiveRegion="polite">
            {page.marketAccess ? '시세를 갱신하지 못해 새 주문을 잠시 중단했어요. 내 기록에서 기존 주문을 확인하거나 취소할 수 있어요.' : '최신 정보를 가져오지 못했어요. 이전 기록을 표시하고 있어요.'}
          </Text>
          {!retry && <Button label="다시 불러오기" disabled={busy} onPress={() => go('detail', page.id)} />}
        </View>
      )}
      {prompt && (
        <View style={s.card}>
          <Text style={s.bold}>{page.name} · {prompt.label}</Text>
          <Text style={s.hint}>로그인 전에 선택했어요. 지금 참여할까요?</Text>
          <View style={s.row}>
            <Button label="참여 확인" primary disabled={busy}
              onPress={() => send('/' + page.id + prompt.path, prompt.body)} />
            <Button label="취소" onPress={() => setIntent(null)} />
          </View>
        </View>
      )}
      {busy && <ActivityIndicator />}
      {view === 'hub' && (
        <DiscoveryHub
          key={author || 'all'}
          initial={author}
          open={(id) => go('detail', id)}
          login={requireUser}
          authenticated={isAuthenticated}
          register={() => go('new')}
        />
      )}
      {view === 'list' && (
        <>
          <View style={s.card}>
            <Text style={s.title}>내가 먼저 알아본 사람</Text>
            <Text style={s.body}>
              공개 활동을 함께 기록하고 공식 참여를 요청해 보세요. 본인 인증과 계약 확인, 발행 심사 후 모의
              거래가 열려요.
            </Text>
            <Button label="최초 발견자와 기여 보상 보기  ›" onPress={() => go('hub', null)} />
            <Field label="이름·소속·작품·채널 주소 검색" value={query} onChange={setQuery} max={80} />
            <Button primary label="인물 검색" onPress={() => go('list')} />
            <View style={s.row}>
              {[
                '전체',
                '국내',
                '해외',
                '연예인',
                '인플루언서',
                '유튜버',
                '스트리머',
                'SOOP',
                '백상',
                '스트리미',
                '트로트',
                '틱톡',
                '인스타그램',
                '배우',
                '가수',
                '축구',
                'KBO',
                'MLB',
                'NHL',
              ].map((label) => (
                <Button
                  key={label}
                  label={label}
                  onPress={() => {
                    const q = label === '전체' ? '' : label;
                    setQuery(q);
                    go('list', null, '', { q });
                  }}
                />
              ))}
            </View>
            <Text style={s.hint}>
              검색 결과 {directory.total || 0}명 · 국내외 구분은 활동 무대 기준입니다.
            </Text>
          </View>
          {directory.pages.map((p) => card(p))}
          {pager(directory, 100)}
          {!busy && !notice && !directory.pages.length && (
            <View style={s.card}>
              <Text style={s.body}>아직 일치하는 인물이 없어요.</Text>
              <Button label="첫 인물 등록하기" onPress={() => go('new')} />
            </View>
          )}
          {!!directory.mine.length && (
            <View style={s.card}>
              <Text style={s.title}>내 신청 내역</Text>
              {pager(directory, 20, true)}
              {directory.mine.map((r) => (
                <View key={r.id} style={{ gap: 5 }}>
                  <Text style={s.bold}>
                    {r.data.name || r.data.pageName || ''} {kinds[r.kind]} ·{' '}
                    {r.kind === 'listing' && r.state === 'pending' && r.note ? '보류' : statuses[r.state]}
                  </Text>
                  {r.state === 'pending' && r.data.challenge && (
                    <Text selectable style={s.body}>
                      본인 공식 계정 소개에 게시할 코드 · {r.data.challenge}
                    </Text>
                  )}
                  {!!r.note && <Text style={s.hint}>{r.note}</Text>}
                </View>
              ))}
            </View>
          )}
        </>
      )}
      {view === 'new' && editor(true)}
      {view === 'mine' && portfolio && (
        <>
          <Text style={s.title}>인물 보유와 실현손익</Text>
          <Text style={s.hint}>인물 적립분의 개별 지급 내역은 PO 지갑에서 확인하세요.</Text>
          {portfolio.sandboxOrders?.rows.map((o) => (
            <Text key={o.id} style={s.hint}>
              모의 주문 {o.id.slice(0, 8)} · {fmt(o.amount)} ·{' '}
              {{ captured: '정산 대기', settled: '정산 완료', cancelled: '취소' }[o.state]}
            </Text>
          ))}
          {portfolio.legacy?.map((h) => (
            <View style={s.card} key={h.stockId}>
              <Text style={s.bold}>이전 계정 종목 · 거래 종료</Text>
              <Text style={s.body}>
                {h.stockId} · {h.shares}주 · 평균 매입가 {fmt(h.averagePrice)} PO
              </Text>
            </View>
          ))}
          {!portfolio.positions.length && !portfolio.legacy?.length && (
            <Text style={s.body}>첫 구매를 마치면 여기에 보유 수량이 표시돼요.</Text>
          )}
          {portfolio.positions.map((p) =>
            card(
              p.page,
              '보유 ' +
                p.shares +
                '주 · 판매 중 ' +
                p.reserved +
                '주 · 매입액 ' +
                fmt(p.cost) +
                ' PO · 실현손익 ' +
                fmt(p.realized) +
                ' PO',
            ),
          )}
          {portfolio.bids?.map((b) => (
            <View style={s.card} key={b.id}>
              <Text>
                {b.primarySale ? '발행' : '매수'} · {fmt(b.price)} PO × {b.remaining}주
              </Text>
              <Button
                label="매수 예약 취소"
                onPress={() => send('/' + b.pageId + '/cancel', { bidId: b.id }, 'mine')}
              />
            </View>
          ))}
          {portfolio.offers.map((o) => (
            <View key={o.id} style={s.card}>
              <Text style={s.bold}>
                {portfolio.positions.find((x) => x.pageId === o.pageId)?.page.name} · {fmt(o.price)} PO ×{' '}
                {o.remaining}주
              </Text>
              <Button
                label="남은 판매 주문 취소"
                onPress={() => send('/' + o.pageId + '/cancel', { offerId: o.id }, 'mine')}
              />
            </View>
          ))}
          {portfolio.owned.map((p) => card(p, '인증 계정 · 누적 지급 ' + fmt(p.paid) + ' PO'))}
          <View style={s.card}>
            <Text style={s.title}>최근 거래</Text>
            {pager(
              { ...portfolio, total: Math.max(portfolio.total, portfolio.sandboxOrders?.count || 0) },
              50,
            )}
            {portfolio.entries.map((e, i) => (
              <Text key={i} style={s.body}>
                {day(e.createdAt)} {e.name} {tradeNames[e.kind]}{' '}
                {e.kind === 'contribution' ? fmt(e.quantity) + '주' : fmt(e.amount) + ' PO'}
              </Text>
            ))}
          </View>
        </>
      )}
      {view === 'admin' && reviews && (
        <>
          <View style={s.card}>
            <Stat label="누적 플랫폼 수수료" value={fmt(reviews.platform) + ' PO'} />
            <Stat label="기존 지급 보류액" value={fmt(reviews.escrow) + ' PO'} />
          </View>
          <Text style={s.hint}>
            발행은 계약 승인 후 별도로 심사합니다. 기존 인물의 병합·거래 전환·종료는 해당 인물의 인증·신고
            탭에서 관리하세요.
          </Text>
          <Text style={s.hint}>
            최근 48시간 인물·위키 승인 각 100건 중 승인 전후 24시간 거래 일치 · 수동 확인 필요
          </Text>
          {reviews.clubQueue?.map(p => <Button key={p.id} label={p.name + ' · 팬 사진 및 신고 검수'} onPress={() => openClub(p.id,'review')} />)}
          {reviews.signals?.map((a) => (
            <Text key={a.reviewId + a.role} style={s.hint}>
              심사 {a.reviewId} · {a.role === 'author' ? '기여자' : '검수자'} 거래 {a.count}건 · 종목{' '}
              {a.pageId}
            </Text>
          ))}
          {!!reviews.pulse && (
            <View style={s.card}>
              <Text style={s.title}>
                최근 28일 회원 활동 {reviews.pulse.truncated ? '· 표본 2만 건' : ''}
              </Text>
              <Text style={s.body}>
                인물 방문 {reviews.pulse.visitors}명 · 관심 {reviews.pulse.interest}명 · 희망 수량 제출{' '}
                {reviews.pulse.demand}명 · 기여 승인 {reviews.pulse.contributed}명
              </Text>
              <Text style={s.hint}>
                검색 성공 {reviews.pulse.search}명 · 결과 없음 {reviews.pulse.empty}명 · 같은 인물 2~7일
                재방문 {reviews.pulse.returned}/{reviews.pulse.eligible}쌍
              </Text>
              {!!reviews.pulse.oldest && (
                <Text style={s.hint}>가장 오래된 신청 {new Date(reviews.pulse.oldest).toLocaleString()}</Text>
              )}
              {reviews.pulse.waitingWiki?.map((w) => (
                <Text key={w.slug} style={s.hint}>
                  {w.name} · 공식 참여 요청 {w.count}명 · 기존 위키에 인물 연결 필요
                </Text>
              ))}
              {reviews.pulse.outreach.map((o) => (
                <View key={o.id}>
                  <Link title={o.name + ' · 요청 ' + o.count + ' · ' + o.status} url={o.handle} />
                  <Text style={s.hint}>별도 연락 후 상태만 기록합니다.</Text>
                  <View style={s.row}>
                    {[
                      ['reviewing', '확인 중'],
                      ['sent', '전달 완료'],
                      ['declined', '거절'],
                    ].map(([status, label]) => (
                      <Button
                        key={status}
                        label={label}
                        onPress={() => send('/' + o.id + '/outreach', { status }, 'admin')}
                      />
                    ))}
                  </View>
                </View>
              ))}
            </View>
          )}
          {!reviews.pending.length && <Text style={s.hint}>대기 중인 신청이 없어요.</Text>}
          {pager(reviews, 100)}
          {reviews.pending.map((r) => (
            <Moderation key={r.id} review={r} send={send} />
          ))}
          {reviews.hidden?.map((w) => (
            <Operations key={w.slug} wiki={w} send={send} />
          ))}
          {reviews.paused
            .filter((p) => !reviews.hidden?.some((w) => w.pageId === p.id))
            .map((p) => (
              <View style={s.card} key={p.id}>
                <Text style={s.bold}>{p.name} · 중단됨</Text>
                <Button
                  label="인물 페이지 공개 재개"
                  onPress={() => send('/' + p.id + '/state', { state: 'active' }, 'admin')}
                />
              </View>
            ))}
        </>
      )}
      {view === 'detail' && page && (
        <>
          <View style={s.card}>
            <Text style={s.link}>
              {page.catalogCode ? page.catalogCode + ' · ' : ''}
              {page.job} · {page.verified ? '공식 인증' : '본인 미인증'}
            </Text>
            <Clay seed={page.name} size={62} />
            <Text style={s.title}>{page.name}</Text>
            {page.channels?.map((channel, index) => (
              <Link
                key={channel.url}
                url={channel.url}
                title={channel.label + ' · ' + (channel.handle || '활동 채널 ' + (index + 1))}
              />
            ))}
            {mode === '마켓' && page.marketAccess && (
              <>
                <Text style={{ fontSize: 30, fontWeight: '800', color: '#152238' }}>
                  {fmt(page.price)} PO
                </Text>
                <Text style={s.hint}>{stalePage === page.id ? '연결 중단 전 마지막 가격' : '최근 재판매 체결가 · 거래 전 기본가 100 PO'}</Text>
                {stalePage !== page.id && <MarketClock detail={detail} />}
                <Button label={page.verified ? '친구에게 공유' : '당사자에게 공유하기'} onPress={share} />
                {!page.verified && (
                  <Button label={'제가 ' + page.name + '입니다'} onPress={() => choose('인증·신고')} />
                )}
                <View style={s.row}>
                  <Stat label="보유자" value={detail.holders + '명'} />
                  <Stat
                    label={page.verified ? '누적 인물 지급' : '인증 대기 적립'}
                    value={fmt(page.verified ? page.paid : page.escrow) + ' PO'}
                  />
                </View>
                <Text style={s.body} numberOfLines={3}>
                  {page.bio}
                </Text>
              </>
            )}
            {mode === '마켓' && !page.marketAccess && (
              <>
                <Text style={s.body}>{page.bio}</Text>
                <Text style={s.hint}>
                  {page.verified ? '본인 인증 완료 · 계약 확인 전' : '팬이 함께 만드는 인물 기록'} · 모의 거래
                  미개시 · 발행 심사 통과 후 첫 배정과 3시간 단일가 거래가 시작됩니다.
                </Text>
                <Button label="당사자에게 공유하기" onPress={share} />
                {(!page.verified || detail.owner) && (
                  <Button
                    label={detail.owner ? '콘텐츠 운영 · 계약 확인' : '본인 인증 신청'}
                    onPress={() => choose('인증·신고')}
                  />
                )}
              </>
            )}
            {mode === '마켓' && detail.demand && (
              <View style={s.card}>
                <Text style={s.title}>모의 발행 수요 조사</Text>
                <Text style={s.hint}>
                  최근 30일 {detail.demand.count}명 · 희망 {detail.demand.quantity}주 · 상장 심사 기준 유효
                  관심 {detail.demand.minimum}명. 중복 등 제외 후 심사합니다. 예약이나 배정이 아니며 무료예요.
                </Text>
                {!detail.owner && (
                  <View style={s.row}>
                    {[1, 3, 5, 10, 0].map((quantity) => (
                      <Button
                        key={quantity}
                        primary={quantity > 0 && detail.demand.mine === quantity}
                        label={quantity ? quantity + '주 희망' : '취소'}
                        onPress={() => requireUser(() => send('/' + page.id + '/demand', { quantity }))}
                      />
                    ))}
                  </View>
                )}
              </View>
            )}
            {mode === '마켓' && detail.fans && (
              <>
                <Text style={s.bold}>
                  관심 {detail.fans.interests}명 · 공식 참여 요청 {detail.fans.requests}명{' '}
                  {detail.fans.early ? '· 초기 팬' : ''}
                </Text>
                <Button
                  label={detail.fans.following ? '관심 해제' : '관심 등록'}
                  onPress={() =>
                    requireUser(() =>
                      send('/' + page.id + '/fans', { kind: 'interest', enabled: !detail.fans.following }),
                      { kind: 'interest' }
                    )
                  }
                />
                {!page.verified && (
                  <>
                    <Text style={s.hint}>
                      초대 진행 ·{' '}
                      {{ reviewing: '운영자 확인 중', sent: '전달 완료', declined: '참여 거절' }[
                        page.outreach
                      ] || '요청 집계 중'}{' '}
                      · 자동 발송하지 않습니다.
                    </Text>
                    <Button
                      label={detail.fans.requested ? '참여 요청 취소' : '공식 참여 요청'}
                      onPress={() =>
                        requireUser(() =>
                          send('/' + page.id + '/fans', { kind: 'invite', enabled: !detail.fans.requested }),
                          { kind: 'invite' }
                        )
                      }
                    />
                  </>
                )}
              </>
            )}
          </View>
          <View style={[s.row, { flexWrap: 'wrap' }]}>
            {[
              '마켓',
              '성장 기록',
              ...(page.marketAccess
                ? ['공식소식', ...(detail.benefits && detail.benefits.policy.lounge !== 'off' ? ['주주라운지'] : []), '리워드', ...(detail.owner ? ['스튜디오'] : [])]
                : page.contentConsent
                  ? ['공식소식', ...(detail.owner ? ['스튜디오'] : [])]
                  : []),
              '인물 정보',
              '편집 이력',
              '인증·신고',
            ].map((m) => (
              <Pressable
                key={m}
                onPress={() => {
                  choose(m);
                  update({});
                  tell('');
                }}
                style={{
                  minHeight: 44,
                  justifyContent: 'center',
                  paddingHorizontal: 6,
                  flexGrow: 1,
                  borderRadius: 13,
                  backgroundColor: mode === m ? '#fff' : 'transparent',
                }}
              >
                <Text
                  style={{
                    textAlign: 'center',
                    fontWeight: '700',
                    color: mode === m ? '#215dcd' : '#606f84',
                  }}
                >
                  {m === '마켓' && !page.marketAccess ? '팬 참여' : m}
                </Text>
              </Pressable>
            ))}
          </View>
          {mode === '마켓' && (
            <>
              <Button label="팬 공간 · 퀴즈, 채팅, 사진첩, 내 카드" onPress={() => openClub(page.id)} />
              <BenefitPreview benefits={detail.benefits} />
              <DailyFan daily={detail.daily} vote={vote => requireUser(() => send('/' + page.id + '/daily', vote), { kind: 'daily', ...vote })} />
            </>
          )}
          {mode === '마켓' && page.marketAccess && (
            <>
              {!!page.primaryLimit && (
                <Text style={s.hint}>
                  발행 매수는 계정당 누적 {page.primaryLimit}주까지 가능하며 예약량도 포함됩니다.
                </Text>
              )}
              <View style={s.card}>
                <View style={s.row}>
                  <Stat label="보유 수량" value={(position?.shares || 0) + '주'} />
                  <Stat label="판매 가능" value={unreserved + '주'} />
                  <Stat label="실현손익" value={fmt(position?.realized) + ' PO'} />
                </View>
                {!!position?.shares && (
                  <Text style={s.hint}>
                    평균 매입가 {fmt(position.cost / position.shares)} PO · 평가손익{' '}
                    {fmt(position.shares * page.price - position.cost)} PO
                  </Text>
                )}
              </View>
              {stalePage !== page.id && <Book
                key={page.id + ':' + serial.current + detail.phase}
                detail={detail}
                send={send}
                requireUser={requireUser}
              />}
            </>
          )}
          {(page.marketAccess || page.contentConsent) &&
            ['공식소식', '주주라운지', '리워드', '스튜디오'].includes(mode) && (
              <Studio
                key={page.id + mode + detail.position?.shares + ':' + (page.studioPolicy?.revision || 0)}
                onPolicy={policy => setDetail(old => old?.page.id !== page.id ? old : ({
                  ...old, page: {...old.page, studioPolicy:policy},
                  daily:policy.daily ? old.daily : null,
                  benefits:old.benefits ? {...old.benefits, policy} : null,
                }))}
                mode={mode}
                detail={detail}
                requireUser={requireUser}
              />
            )}
          {detail.sandbox && mode === '공식소식' && (
            <Sandbox
              key={page.id}
              data={detail.sandbox}
              send={(body) => send('/' + page.id + '/sandbox', body)}
            />
          )}
          {mode === '성장 기록' && (
            <Growth
              open={(id) => go('detail', id)}
              key={page.id}
              detail={detail}
              busy={busy}
              profile={(id) => go('hub', id)}
              login={requireUser}
              edit={() =>
                requireUser(() => {
                  choose('인물 정보');
                  update({ ...page, edit: true });
                })
              }
              submit={(data) => send('/' + page.id + '/review', data, 'list')}
            />
          )}
          {mode === '인물 정보' &&
            (form.edit ? (
              editor(false)
            ) : (
              <View style={s.card}>
                <Text style={s.title}>활동 이력과 작품</Text>
                <Text selectable style={s.body}>
                  {page.bio}
                </Text>
                <Link title={page.catalogCode ? '등록 근거' : '공식 채널'} url={page.handle} />
                <Wiki info={page} />
                <Link title="출처" url={page.source} />
                <Button
                  label="문서 편집 제안"
                  onPress={() => requireUser(() => update({ ...page, edit: true }))}
                />
              </View>
            ))}
          {mode === '편집 이력' &&
            detail.history.map((h) => (
              <View key={h.version} style={s.card}>
                <Text style={s.hint}>
                  {day(h.updatedAt)} · 버전 {h.version + 1}
                </Text>
                <Text style={s.bold}>
                  {h.data.name} · {h.data.job}
                </Text>
                <Text style={s.body}>{h.data.bio}</Text>
                <Wiki info={h.data} />
                <Link title="출처" url={h.data.source} />
              </View>
            ))}
          {mode === '인증·신고' && (
            <View style={s.card}>
              <Link title={page.catalogCode ? '등록 근거' : '공식 채널'} url={page.handle} />
              {!page.verified && detail.myClaim?.state === 'pending' && (
                <>
                  <Text style={s.title}>본인 인증 심사 중</Text>
                  <Text style={s.body}>아래 코드를 신청한 공식 계정 소개에 게시하고 심사가 끝날 때까지 유지해 주세요. 다른 사람이 보낸 코드는 게시하지 마세요.</Text>
                  {!!detail.myClaim.proofUrl && <Link title="신청한 공식 계정 열기" url={detail.myClaim.proofUrl} />}
                  <Text selectable style={s.bold}>{detail.myClaim.challenge}</Text>
                  <Button label="심사 상태 새로고침" disabled={busy}
                    onPress={() => go('detail', page.id, '', {}, null, 'claim')} />
                </>
              )}
              {!page.verified && detail.myClaim?.state !== 'pending' && (
                <>
                  {detail.myClaim?.state === 'rejected' && (
                    <Text style={s.bold}>인증 반려 · {detail.myClaim.note || '신청 정보를 확인해 주세요.'}</Text>
                  )}
                  <Text style={s.body}>
                    신청 후 내 신청 내역에서 인증 코드를 확인해 공식 계정에 게시하세요.
                    인증 후 콘텐츠 운영에 동의하면 소식과 투표를 올릴 수 있어요. 모의 거래는 별도 계약과 심사를 거쳐요.
                    코드는 이 화면에서 직접 신청한 경우에만 게시하세요. 다른 사람이 보낸 코드는 게시하지
                    마세요.
                  </Text>
                  {isAuthenticated && !!page.catalogCode &&
                    field('proofUrl', '인증 코드를 게시할 본인 공식 계정 주소 (https://)')}
                  <Button
                    label={!isAuthenticated ? '로그인하고 본인 인증 시작' : detail.myClaim?.state === 'rejected' ? '본인 인증 재신청' : '본인 인증 신청'}
                    primary
                    disabled={busy}
                    onPress={() =>
                      requireUser(() =>
                        send('/' + page.id + '/review', { kind: 'claim', proofUrl: form.proofUrl }),
                        { kind: 'claim' }
                      )
                    }
                  />
                </>
              )}
              {detail.owner && !page.marketAccess && (
                <View style={s.card}>
                  <Text style={s.title}>공식 콘텐츠 운영</Text>
                  <Text style={s.body}>
                    소식·일정·질문·투표를 게시하고 팬들의 참여를 받습니다. 게시 권한이 있는 콘텐츠만
                    공개하세요. 동의를 철회하면 이곳의 게시물과 첨부가 비공개됩니다. 마켓 계약 시에는 계약에
                    따른 공개 조건이 적용됩니다.
                  </Text>
                  <Button
                    label={page.contentConsent ? '콘텐츠 동의 철회' : '콘텐츠 운영에 동의하고 시작'}
                    onPress={() =>
                      send('/' + page.id + '/content-consent', {
                        enabled: !page.contentConsent,
                        terms: 'content-v1',
                      })
                    }
                  />
                </View>
              )}
              {page.finalized && (
                <Text style={s.body}>
                  종료 심사가 완료된 종목입니다. 보유 내역은 내 기록에서 확인할 수 있습니다.
                </Text>
              )}
              {page.listingPending && <Text style={s.body}>계약 확인 완료 · 발행 심사 중</Text>}
              {detail.owner &&
                !page.listingPending &&
                !page.closure &&
                !page.finalized &&
                !page.marketAccess && (
                  <>
                    <Text style={s.title}>모의 마켓 이용 신청</Text>
                    <Text style={s.body}>
                      별도로 체결한 계약의 관리번호를 입력하세요. 신분증이나 연락처는 입력하지 마세요. 실제
                      주식 발행과 현금 환전은 지원하지 않습니다.
                    </Text>
                    {field('reference', '계약 관리번호', 80)}
                    {[
                      ['identityUse', '계약 범위 내 성명·초상 이용에 동의합니다'],
                      ['simulation', '가상 PO 모의 거래와 수수료에 동의합니다'],
                    ].map(([k, label]) => (
                      <Button
                        key={k}
                        label={(form[k] ? '✓ ' : '') + label}
                        primary={!!form[k]}
                        onPress={() => update({ ...form, [k]: !form[k] })}
                      />
                    ))}
                    <Button
                      label="계약 확인 요청"
                      disabled={!form.identityUse || !form.simulation || !form.reference?.trim()}
                      onPress={() =>
                        send(
                          '/' + page.id + '/review',
                          {
                            kind: 'license',
                            terms: 'virtual-v1',
                            identityUse: true,
                            simulation: true,
                            reference: form.reference,
                          },
                          'list',
                        )
                      }
                    />
                  </>
                )}
              {detail.liquidity && (
                <Text style={s.hint}>
                  7일 재거래 {detail.liquidity.trades}건 · {detail.liquidity.participants}명 · 거래 상대 조합{' '}
                  {detail.liquidity.pairs}쌍 · 최대 비중 {detail.liquidity.topPairPercent}% (실시간 전환 한도
                  50%)
                </Text>
              )}
              {directory.admin && <Operations page={page} send={send} />}
              {(detail.owner || directory.admin) && !page.closure && !page.finalized && (
                <>
                  <Text style={s.hint}>
                    철회하면 신청과 모의 거래가 중단되고 미체결 주문이 반환돼요. 기존 보유 내역은 유지돼요.
                  </Text>
                  <Button
                    danger
                    label={form.confirmRevoke ? '철회 확정' : '마켓 이용 또는 신청 철회'}
                    onPress={() =>
                      form.confirmRevoke
                        ? send('/' + page.id + '/revoke', {})
                        : update({ ...form, confirmRevoke: true })
                    }
                  />
                </>
              )}
              {field('reason', '정정·비공개 요청 사유', 250, true)}
              <Button
                danger
                label="신고 접수"
                onPress={() =>
                  requireUser(() =>
                    send('/' + page.id + '/review', { kind: 'report', reason: form.reason }, 'list'),
                  )
                }
              />
              {directory.admin && (
                <Button
                  danger
                  label="인물 페이지 및 거래 중단"
                  onPress={() => send('/' + page.id + '/state', { state: 'paused' }, 'admin')}
                />
              )}
            </View>
          )}
        </>
      )}
      <Text style={s.hint}>
        HIPO 모의 거래 전용입니다. 실제 주식이나 수익 배분 권리를 제공하지 않으며 가상 PO는 현금으로 바꿀 수
        없어요. 아래로 당기면 갱신됩니다.
      </Text>
    </ScrollView>
  );
}
const s = StyleSheet.create({
  page: { padding: 16, gap: 13, paddingBottom: 54, width: '100%', maxWidth: 680, alignSelf: 'center' },
  card: { backgroundColor: '#fff', borderRadius: 21, padding: 19, gap: 14 },
  row: { flexDirection: 'row', gap: 8, alignItems: 'center', flexWrap: 'wrap' },
  btn: {
    paddingHorizontal: 12,
    paddingVertical: 14,
    borderRadius: 13,
    backgroundColor: '#e5efff',
    flexGrow: 1,
  },
  primary: { backgroundColor: '#2366e8' },
  title: { fontSize: 20, fontWeight: '800', letterSpacing: -0.5, color: '#18283e' },
  bold: { fontSize: 16, fontWeight: '700', color: '#253650' },
  body: { fontSize: 15, lineHeight: 24, color: '#374960' },
  hint: { fontSize: 13, lineHeight: 20, color: '#667992' },
  link: { fontSize: 14, fontWeight: '700', color: '#2467db' },
  input: { padding: 14, fontSize: 16, color: '#1a2b46', backgroundColor: '#f2f5fa', borderRadius: 12 },
});
