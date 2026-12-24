import Grid from '../../web/priceGrid';
import React, { useEffect, useRef, useState } from 'react';
import { Text, View, Pressable, TextInput, StyleSheet, Platform, Image, Linking } from 'react-native';
import { useVideoPlayer, VideoView } from 'expo-video';
import * as Picker from 'expo-image-picker';
import api from '../api/client';
import ExchangeChart from './ExchangeChart';
const fmt = (n) => Number(n || 0).toLocaleString('ko-KR');
const date = (t) => new Date(t).toLocaleDateString('ko-KR');
const red = '#ed4155',
  blue = '#245fdf';
const names = { batch: '일괄 거래', opening: '정규마켓 개장 대기', live: '정규마켓' };
const types = {
  post: '글·미디어',
  poll: '투표',
  event: '팬미팅 신청',
  qa: '질문과 답변',
  live: '라이브 링크',
  goods: '굿즈 우선 구매',
};
function tierOptions(policy) {
  return Object.fromEntries(policy.tiers.map((t, i) => ['tier' + i, t.name + ' · ' + t.minimum + '주 이상']));
}
function tierLabels(policy) {
  return [...Object.values(tierOptions(policy)), '90일 장기 보유'];
}
function PolicyPanel({ data, run }) {
  const [draft, edit] = useState(data.policy);
  const [kind, setKind] = useState('post');
  const [pending, confirm] = useState(false);
  const patch = fields => { edit(old => ({ ...old, ...fields })); confirm(false); };
  const tiers = tierOptions(draft);
  const visible = Object.fromEntries(Object.entries({
    ...types, chat:'팬 채팅', guest:'응원 방명록', album:'팬 사진첩', news:'뉴스',
    quiz:'인물 퀴즈', predict:'예상 맞히기',
  }).filter(([k]) => data.trading || !['live','goods'].includes(k)));
  const changeTier = (i, fields) => patch({ tiers: draft.tiers.map((t,j) => i === j ? {...t, ...fields} : t) });
  return (
    <View style={s.card}>
      <Text style={s.title}>팬 공간 운영</Text>
      <Text style={s.sub}>콘텐츠 종류를 고른 뒤 공개 범위를 정하세요. 운영 중단 시 기존 게시물도 숨겨집니다.</Text>
      <Choices items={visible} value={kind} set={setKind} />
      <Text style={s.title}>{visible[kind]} 공개 범위</Text>
      <Choices
        items={{ off: '사용 안 함', public: '전체', member: '로그인 회원', following: '관심 팬', ...(data.trading ? tiers : {}) }}
        value={draft.features[kind]}
        set={scope => patch({features: {...draft.features, [kind]: scope}})}
      />
      <Text style={s.title}>공식 게시물 댓글</Text>
      <Choices items={{on:'허용',off:'닫기'}} value={draft.comments ? 'on':'off'} set={v => patch({ comments:v==='on' })} />
      <Text style={s.title}>히포의 오늘의 팬 투표</Text>
      <Choices items={{on:'표시',off:'숨기기'}} value={draft.daily ? 'on':'off'} set={v => patch({ daily:v==='on' })} />
      {data.trading && <>
        <Text style={s.title}>주주라운지 입장 조건</Text>
        <Choices items={{off:'개설 안 함', ...tiers}} value={draft.lounge} set={lounge => patch({lounge})} />
        {draft.lounge !== 'off' && <>
          <Input num label="라운지 연속 보유 일수 · 0이면 수량만 적용" max={4}
            value={String(draft.loungeDays || '')} set={v => patch({loungeDays:Number(v)})} />
          {!!draft.loungeDays && <Choices items={{all:'수량과 기간 모두',any:'수량 또는 기간'}} value={draft.match} set={match => patch({match})} />}
        </>}
        <Text style={s.sub}>라운지를 닫으면 주주 전용 글과 첨부 파일도 닫힙니다. 라운지와 게시물의 조건을 모두 충족해야 열립니다.</Text>
        <Text style={s.title}>등급 이름과 최소 보유량</Text>
        {draft.tiers.map((t,i) => (
          <View key={i} style={s.row}>
            <View style={{flex:2}}><Input label={(i+1)+'단계 이름'} value={t.name} max={16} set={name => changeTier(i,{name})} /></View>
            <View style={{flex:1}}>{i ? <Input label="최소 수량" num max={4} value={String(t.minimum || '')} set={v => changeTier(i,{ minimum:Number(v) })} /> : <Text style={s.body}>1주부터</Text>}</View>
          </View>
        ))}
      </>}
      {pending && <Text style={s.body}>기존 글에도 새 설정을 적용하고 관심 팬에게 변경 알림을 보냅니다. 개별 글에 저장된 최소 수량과 기간은 유지됩니다.</Text>}
      <Btn on label={pending ? '변경 사항 적용' : '공개 설정 저장'} click={() => pending ? run('studio-policy',draft) : confirm(true)} />
      {pending && <Btn label="취소" click={() => confirm(false)} />}
    </View>
  );
}
export function BenefitPreview({ benefits }) {
  if (!benefits) return null;
  const { policy, perks } = benefits;
  const labels = tierLabels(policy);
  return (
    <View style={s.card}>
      <Text style={s.title}>주주 혜택</Text>
      {benefits.viewer?.shares > 0 && <Text style={s.body}>
        내 등급 · {benefits.viewer.level} / 연속 보유 {benefits.viewer.days}일
      </Text>}
      <Text style={s.body}>{policy.lounge === 'off' ? '주주라운지 미개설' : '라운지 입장 · ' + tierOptions(policy)[policy.lounge]}</Text>
      {policy.lounge !== 'off' && !!policy.loungeDays && <Text style={s.body}>
        {policy.match === 'any' ? '또는' : '그리고'} 연속 {policy.loungeDays}일 이상 보유 · 최소 1주 필요
      </Text>}
      {policy.lounge !== 'off' && Object.entries(policy.features).map(([kind,scope]) =>
        scope.startsWith('tier') ? <Text key={kind} style={s.sub}>{types[kind] || ({chat:'팬 채팅', guest:'방명록', album:'사진첩', news:'뉴스', quiz:'퀴즈', predict:'예상 맞히기'})[kind]} · {labels[+scope.slice(-1)]}</Text> : null)}
      {perks.some(Boolean) ? perks.map((text,i) => text ? <Text key={i} style={s.body}>{labels[i]} · {text}</Text> : null) :
        <Text style={s.sub}>인물이 등록한 추가 혜택이 없습니다.</Text>}
      <Text style={s.sub}>게시물마다 추가 보유 조건이 있을 수 있습니다. 혜택 안내가 별도 신청이나 배송을 대신하지는 않습니다.</Text>
    </View>
  );
}
export function DailyFan({ daily, vote }) {
  if (!daily) return null;
  const { today, yesterday, participated } = daily;
  const total = today.counts.reduce((a,b) => a+b,0);
  const voted = today.choice !== null;
  return (
    <View style={s.card}>
      <Text style={s.sub}>히포 팬 투표 · 최근 7일 중 {participated}일 참여</Text>
      <View style={s.line}>
        {daily.week.map(day => <Text key={day.date} style={[s.cell, {color: day.done ? blue : '#63738f'}]}>
          {day.date.slice(8)}일{'\n'}{day.done ? '●' : '○'}
        </Text>)}
      </View>
      <Text style={s.title}>{today.question}</Text>
      {today.options.map((text,i) => <Btn key={i} label={text + (voted ? ' · '+today.counts[i]+'표':'')}
        on={today.choice===String(i)} disabled={voted} click={() => vote({ date:today.date,choice:i })} />)}
      <Text style={s.sub}>{total}명 참여 · 매일 한국 시간 자정에 새 질문이 열립니다. 인물의 공식 투표와 별개입니다.</Text>
      {yesterday.counts.some(Boolean) && <Text style={s.body}>어제 · {yesterday.question}{'\n'}{yesterday.options.map((x,i)=>x+' '+yesterday.counts[i]+'표').join(' · ')}</Text>}
    </View>
  );
}

const cycles = { month: '매월', quarter: '분기별', manual: '직접 지급' };
function Btn({ label, click, on, disabled, tint = blue }) {
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      style={({ pressed }) => [
        s.btn,
        { backgroundColor: on ? tint : '#f0f4fa', opacity: disabled ? 0.45 : pressed ? 0.7 : 1 },
      ]}
      onPress={click}
    >
      <Text style={{ fontSize: 14, color: on ? 'white' : tint, fontWeight: '700', textAlign: 'center' }}>
        {label}
      </Text>
    </Pressable>
  );
}
function Choices({ items, value, set }) {
  return (
    <View style={s.row}>
      {Object.entries(items).map(([id, label]) => (
        <Btn key={id} label={label} on={id === value} click={() => set(id)} />
      ))}
    </View>
  );
}
function Input({ label, value, set, num, lines, max = 100 }) {
  return (
    <View style={{ gap: 5, flexGrow: 1 }}>
      <Text style={s.sub}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        style={[s.input, lines && { minHeight: 95, textAlignVertical: 'top' }]}
        value={value || ''}
        keyboardType={num ? 'number-pad' : 'default'}
        multiline={!!lines}
        maxLength={max}
        onChangeText={(v) => set(num ? v.replace(/[^0-9]/g, '') : v)}
      />
    </View>
  );
}
export function MarketClock({ detail: d }) {
  const [time, setTime] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setTime(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const live = d.phase === 'live';
  const offset = React.useMemo(() => d.serverTime - Date.now(), [d.serverTime]);
  const seconds = Math.max(0, Math.ceil((Date.parse(d.nextAt) - time - offset) / 1000));
  const clock = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map((n) => String(n).padStart(2, '0'))
    .join(':');
  return (
    <>
      <View style={[s.box, { backgroundColor: live ? '#e6f8f2' : '#eef4ff' }]}>
        <Text style={[s.title, { color: live ? '#08795f' : blue }]}>
          {names[d.phase]} {live ? ' · 실시간 체결' : d.phase === 'batch' ? ' · 3시간 단일가' : ''}
        </Text>
        {!live && (
          <>
            <Text style={s.big}>{!d.nextAt ? '주문 대기 중' : seconds ? clock : '체결 확인 중'}</Text>
            <Text style={s.sub}>
              {d.phase === 'batch' ? '다음 단일가 체결' : '개장 단일가 체결'}까지 ·{' '}
              {d.estimate
                ? '예상 ' + fmt(d.estimate.price) + ' PO / ' + d.estimate.volume + '주'
                : '교차하는 주문이 없어요'}
            </Text>
          </>
        )}
      </View>
      <ExchangeChart
        type="person"
        stockId={d.page.id}
        initial={live ? '60m' : '180m'}
        reference={d.page.price}
      />
    </>
  );
}
function levelsOf(rows, ask, price) {
  return Grid.levels(
    rows,
    ask,
    price,
    50,
    1000000,
    Math.max(5, Math.min(8, new Set(rows.map((o) => o.price)).size)),
  ).map((r) => [r.price, r.quantity]);
}
export function Book({ detail: d, send, requireUser }) {
  const p = d.page,
    [side, sideTo] = useState('buy'),
    [price, setPrice] = useState(String(p.price)),
    [qty, setQty] = useState('1'),
    [edit, replace] = useState(null),
    [ack, setAck] = useState(false);
  const asks = levelsOf(d.offers, true, p.price).reverse(),
    bids = levelsOf(d.bids || [], false, p.price);
  const size = Math.max(1, ...[...asks, ...bids].map((r) => r[1]));
  const sell = side === 'sell',
    issue = side === 'issue',
    cost = (issue ? 100 : +price) * +qty,
    lowest = Math.min(p.remaining ? 100 : Infinity, d.offers[0]?.price ?? Infinity);
  const premium = !sell && +price > lowest;
  function change(kind, order) {
    replace(order || null);
    sideTo(kind);
    setPrice(String(order?.price ?? (kind === 'issue' ? 100 : p.price)));
    setQty(String(order?.remaining || 1));
    setAck(false);
  }
  function line([v, n], ask) {
    return (
      <Pressable
        key={(ask ? 'ask' : 'bid') + v}
        style={s.line}
        onPress={() => {
          if (!edit) {
            if (n) change(ask ? 'buy' : 'sell');
            else if (issue) change('buy');
            setPrice(String(v));
          }
        }}
      >
        <View
          style={{
            position: 'absolute',
            height: '95%',
            width: (n / size) * 33 + '%',
            backgroundColor: ask ? '#dceaff' : '#ffe4e7',
            ...(ask ? { right: '67%' } : { left: '67%' }),
          }}
        />
        <Text style={s.cell}>{ask ? fmt(n) : ''}</Text>
        <Text
          style={[s.cell, { fontWeight: '800', color: v > p.price ? red : v < p.price ? blue : '#18283e' }]}
        >
          {fmt(v)}
        </Text>
        <Text style={s.cell}>{ask ? '' : fmt(n)}</Text>
      </Pressable>
    );
  }
  const mine = [
    ...(d.mine || []).map((o) => ({ ...o, side: o.primarySale ? 'issue' : 'buy' })),
    ...d.offers.filter((o) => o.mine).map((o) => ({ ...o, side: 'sell' })),
  ];
  const labels = { buy: '매수', sell: '매도', issue: '최초 발행' };
  const free = (d.position?.shares || 0) - (d.position?.reserved || 0);
  return (
    <>
      <View style={s.card}>
        <Text style={s.title}>호가</Text>
        <Text style={s.sub}>잔량 0은 주문이 없는 가격이에요. 눌러서 지정가를 입력하세요.</Text>
        <View style={s.line}>
          {['매도 잔량', '가격 · PO', '매수 잔량'].map((t) => (
            <Text style={s.cell} key={t}>
              {t}
            </Text>
          ))}
        </View>
        {asks.length ? asks.map((r) => line(r, true)) : <Text style={s.center}>매도 대기 없음</Text>}
        <Text style={[s.center, { backgroundColor: '#eef3fb', fontWeight: '800' }]}>
          현재가 {fmt(p.price)} PO
        </Text>
        {bids.length ? bids.map((r) => line(r, false)) : <Text style={s.center}>매수 대기 없음</Text>}
        {d.marketDepth && (
          <Text style={s.sub}>
            매수 대기 {d.marketDepth.buyers}명 · 총 {d.marketDepth.bidVolume}주 / 매도 대기{' '}
            {d.marketDepth.sellers}명 · 최근 재거래{' '}
            {d.marketDepth.last ? new Date(d.marketDepth.last).toLocaleString() : '없음'}. 표시가로 매도할 수
            있다는 보장은 없습니다.
          </Text>
        )}
        {d.phase === 'opening' && p.allocation === 'rounds' && (
          <Text style={s.sub}>
            현재 {d.marketDepth?.applicants}명 · {d.marketDepth?.pending}주 신청. 첫 신청순으로 계정당 1주씩
            반복 배정하고 미배정 PO를 반환합니다.
          </Text>
        )}
        <Text style={s.sub}>최초 발행은 별도 고정가 100 PO · 잔여 {p.remaining}주</Text>
      </View>
      <View style={s.card}>
        {edit ? (
          <Btn label={'정정 중 · ' + labels[edit.side] + '  취소'} click={() => change('buy')} />
        ) : (
          <Choices items={labels} value={side} set={change} />
        )}
        <Text style={s.sub}>
          주문 가능 {fmt(d.available)} PO · 판매 가능 {free}주
        </Text>
        {!issue && (
          <Input
            label="지정가 · PO"
            value={price}
            set={(n) => {
              setPrice(n);
              setAck(false);
            }}
            num
            max={7}
          />
        )}
        <Input label="수량 · 주" value={qty} set={setQty} num max={3} />
        <Text style={s.title}>
          {sell ? '지정가 기준 예상 수령' : '최대 예약'}{' '}
          {fmt(sell ? cost - 2 * Math.round(cost / 100) : cost)} PO
        </Text>
        <Text style={s.sub}>
          {issue ? '인물 99% · 플랫폼 1%' : '체결별 매도 수수료 1% · 인물 적립 1%'} · 정수 PO 반올림
        </Text>
        {d.phase !== 'live' && (
          <Text style={s.sub}>
            예약 후 단일가에 체결됩니다. 미체결 주문은 계속 유지되며 인증 승인 시 일괄 취소됩니다.
          </Text>
        )}
        {premium && (
          <Btn
            label={(ack ? '✓ ' : '') + '더 저렴한 ' + lowest + ' PO 물량 확인'}
            click={() => setAck(!ack)}
            on={ack}
          />
        )}
        <Btn
          on
          tint={sell ? blue : red}
          label={labels[side] + (edit ? ' 정정' : ' 주문')}
          disabled={!cost || (premium && !ack) || (!sell && d.owner)}
          click={() =>
            requireUser(() =>
              send('/' + p.id + (sell ? '/offer' : '/buy'), {
                price: +price,
                quantity: +qty,
                kind: side,
                key: Date.now().toString(36) + '-' + Math.random().toString(36).slice(2),
                replace: edit?.id,
                acknowledgedPrice: ack ? lowest : null,
              }),
            )
          }
        />
      </View>
      {mine.length > 0 && (
        <View style={s.card}>
          <Text style={s.title}>대기 중인 주문</Text>
          {mine.map((o) => (
            <View style={s.box} key={o.id}>
              <Text>
                {labels[o.side]} · {fmt(o.price)} PO × {o.remaining}주
              </Text>
              <View style={s.row}>
                <Btn label="정정" click={() => change(o.side, o)} />
                <Btn
                  label="주문 취소"
                  click={() =>
                    send('/' + p.id + '/cancel', o.side === 'sell' ? { offerId: o.id } : { bidId: o.id })
                  }
                />
              </View>
            </View>
          ))}
        </View>
      )}
      <View style={s.card}>
        <Text style={s.title}>최근 체결</Text>
        {!d.trades.length && <Text style={s.sub}>아직 체결 내역이 없어요.</Text>}
        {d.trades.map((t, i) => (
          <Text style={s.sub} key={i}>
            {date(t.createdAt)} · {t.kind === 'issue' ? '발행' : '재판매'} · {fmt(t.price)} PO × {t.quantity}
            주
          </Text>
        ))}
      </View>
    </>
  );
}
function Composer({ run, d, privateOnly=false }) {
  const [kind, type] = useState('post'),
    [title, name] = useState(''),
    [body, text] = useState(''),
    [minimum, min] = useState('1'),
    [days, day] = useState('0'),
    [options, choices] = useState(''),
    [file, attach] = useState(null),
    [when, schedule] = useState(''),
    [audience, scope] = useState(privateOnly?'holders':'public'),
    [error, warn] = useState('');
  const scopeRule = d.policy.features[kind];
  const holderAccess = d.trading && d.policy.lounge !== 'off';
  const disabled = scopeRule === 'off' || (!holderAccess && scopeRule.startsWith('tier'));
  const link = kind === 'live' || kind === 'goods';
  async function pick(record=false) {
    try {
      if(record===true && !(await Picker.requestCameraPermissionsAsync()).granted)return warn('촬영 권한이 필요해요.');
      const result = record===true ? await Picker.launchCameraAsync({mediaTypes:['videos'],videoMaxDuration:30}) : await Picker.launchImageLibraryAsync({
        mediaTypes: ['images', 'videos'],
        quality: 0.85,
      });
      if (!result.canceled) {
        const a = result.assets[0];
        if(a.fileSize>16777216)return warn('16MB 이하 영상을 선택해 주세요.');
        attach({
          uri: a.uri,
          name: a.fileName || 'file.mp4',
          type: a.mimeType || 'application/octet-stream',
        });
      }
    } catch {
      warn('파일을 열 수 없어요. 사진 접근 권한을 확인하세요.');
    }
  }
  async function submit() {
    const stamp = when.trim().replace(' ', 'T');
    const publishAt = stamp && Date.parse(stamp + ':00+09:00');
    if (stamp && (file || !Number.isFinite(publishAt) || new Date(publishAt + 32400000).toISOString().slice(0,16) !== stamp)) {
      return warn('첨부 없이 한국 날짜와 시간을 입력하세요. 예) 2027-01-02 18:30');
    }
    warn('');
    const data = {
      publishAt,
      holderOnly:kind==='post'&&audience==='holders',revision:d.policy.revision,
      kind,
      title,
      body,
      options,
      minimum: audience === 'holders' ? minimum : 0,
      days: audience === 'holders' ? days : 0,
      followers: audience === 'following',
    };
    let form;
    if (file) {
      form = new FormData();
      for (const k of Object.keys(data)) form.append(k, String(data[k]));
      form.append('asset', file);
    }
    if (await run(file ? 'upload' : 'stories', form || data)) {
      schedule('');
      name('');
      text('');
      choices('');
      attach(null);
    }
  }
  return (
    <View style={s.card}>
      <Text style={s.title}>{privateOnly?'주주에게 소식 쓰기':'공식 게시물 작성'}</Text>
      {d.scheduled?.map(job => (
        <View key={job.id}>
          <Text>{job.title} · {new Date(job.at+32400000).toISOString().slice(0,16).replace('T',' ')} KST</Text>
          <Btn label={job.failed ? '발행 중단 · 기록 삭제' : '예약 취소'} click={() => run('schedule-cancel',{id:job.id})} />
        </View>
      ))}
      <Choices
        items={
          d.trading
            ? types
            : Object.fromEntries(
                Object.entries(types).filter(([k]) => ['post', 'event', 'poll', 'qa'].includes(k)),
              )
        }
        value={kind}
        set={type}
      />
      {kind === 'poll' && <Btn label="첫 투표 예시 채우기" disabled={!!(title || body || options)} click={() => {
        name('다음에 어떤 소식이 보고 싶나요?');
        text('가장 궁금한 내용을 골라 주세요. 다음 게시물을 준비할 때 참고할게요.');
        choices(['준비 과정 사진','짧은 영상','질문에 대한 답변','일상 이야기'].join('\n'));
      }} />}
      <Input label={kind==='post'?'제목 · 선택':'제목'} value={title} set={name} />
      <Input
        label={link ? '참여 주소 · HTTPS' : '본문'}
        lines={!link}
        max={link ? 500 : 5000}
        value={body}
        set={text}
      />
      {kind === 'poll' && (
        <Input label="선택지 · 한 줄에 하나씩" lines max={600} value={options} set={choices} />
      )}
      {Platform.OS === 'web' ? (
        <input
          key={file?.name || 'select'}
          type="file"
          style={{ maxWidth: '100%' }}
          accept="image/jpeg,image/png,video/mp4,video/webm,audio/mpeg,audio/mp4"
          onChange={(e) => attach(e.target.files?.[0])}
        />
      ) : (
        <><Btn label="사진 또는 동영상 선택" click={()=>pick()} /><Btn label="영상 촬영" click={()=>pick(true)} /></>
      )}
      <Text style={s.sub}>{error || file?.name || '첨부 1개 · 최대 16MB'}</Text>
      {!!file && <Btn label="첨부 취소" click={() => attach(null)} />}
      <Choices
        items={privateOnly?{holders:'주주 전용'}:{ public: '기능 설정 따름', following: '관심 팬만', ...(holderAccess ? { holders: '주주 조건 추가' } : {}) }}
        value={audience}
        set={scope}
      />
      <Text style={s.sub}>{disabled ? '먼저 기능과 라운지를 열어 주세요.' : '기본 공개 범위 · ' + ({public:'전체',member:'회원',following:'관심 팬',...tierOptions(d.policy)})[scopeRule]}</Text>
      {audience === 'holders' && (
        <>
          <Choices items={tierOptions(d.policy)} value={''} set={v => min(String(d.policy.tiers[+v.slice(-1)].minimum))} />
          <Input num label="최소 보유 수량" value={minimum} set={min} max={4} />
          <Input num label="연속 보유 일수 · 0이면 제한 없음" value={days} set={day} max={4} />
        </>
      )}
      <Input label="예약 발행 · 한국 시간 YYYY-MM-DD HH:mm · 비워두면 즉시 게시" value={when} set={schedule} max={16} />
      <Text style={s.sub}>첨부 없이 1분 뒤부터 30일 이내 · 공개 설정이 변경되면 발행이 중단됩니다.</Text>
      <Btn
        label={when.trim() ? "예약하기" : "게시하기"}
        on
        click={submit}
        disabled={disabled || (kind!=='post' && !title) || (!body && !(file && kind==='post')) || (audience === 'holders' && (!holderAccess || !(+minimum > 0)))}
      />
    </View>
  );
}
function DevicePlayer({source}){
  const player=useVideoPlayer(source);
  return <VideoView player={player} nativeControls style={{width:'100%',height:240}} />;
}
function Media({ base, item }) {
  const [url, set] = useState(null),
    [error, warn] = useState('');
  useEffect(()=>()=>{ if(url?.uri?.startsWith('blob:')) URL.revokeObjectURL(url.uri); },[url]);
  async function open() {
    set(null);
    try {
      const { data,config } = await api.get(base + '/media/' + item.id);
      const uri =
        api.defaults.baseURL.replace(/\/$/, '') +
        base +
        '/file/' +
        item.id +
        '?ticket=' +
        encodeURIComponent(data.ticket);
      if(Platform.OS==='web'){
        const response=await api.get(uri,{responseType:'blob',timeout:90000});
        set({uri:URL.createObjectURL(response.data)});
      }else{
        const headers=config.headers.Authorization?{Authorization:config.headers.Authorization}:{};
        set({uri,headers,useCaching:false,cache:'reload'});
      }
      warn('');
    } catch {
      warn('열람 권한 또는 파일을 확인하세요.');
    }
  }
  return (
    <>
      {url &&
        (item.mime.startsWith('image') ? (
          <Image resizeMode="contain" source={url} style={{ height: 240, width: '100%' }} />
        ) : Platform.OS!=='web' ? <DevicePlayer source={url}/> : item.mime.startsWith('video') ? (
          <video src={url.uri} controls controlsList="nodownload" playsInline style={{ width: '100%' }} />
        ) : (
          <audio src={url.uri} controls controlsList="nodownload" style={{ width: '100%' }} />
        ))}
      <Btn
        label={
          url
            ? '미디어 링크 갱신'
            : item.mime.startsWith('image')
              ? '사진 보기'
              : item.mime.startsWith('video')
                ? '영상 재생'
                : '음성 듣기'
        }
        click={open}
      />
      {!!error && <Text style={s.sub}>{error}</Text>}
    </>
  );
}
function Story({ item: t, run, owner, base }) {
  const [reply, type] = useState('');
  const [parent,selectParent]=useState(null);
  const action = (kind, data = {}) => run('stories/' + t.id, { kind, ...data });
  return (
    <View style={s.card}>
      <Text style={s.sub}>
        {types[t.kind]} · {date(t.createdAt)} ·{' '}
        {!t.active ? '운영 중단' : [t.followers && '관심 팬', t.minimum && t.minimum + '주 이상', t.member && '회원'].filter(Boolean).join(' · ') || '전체 공개'}
        {t.days ? ' · ' + t.days + '일 이상' : ''}
      </Text>
      <Text style={s.title}>{t.title}</Text>
      {t.locked ? (
        <View style={s.box}>
          <Text style={s.title}>잠긴 게시물</Text>
          <Text style={s.sub}>공개 조건을 충족하면 열람할 수 있어요.</Text>
        </View>
      ) : (
        <>
          {['live', 'goods'].includes(t.kind) ? (
            <Btn label={types[t.kind] + ' 열기 ↗'} click={() => Linking.openURL(t.body)} />
          ) : (
            <Text style={s.body}>{t.body}</Text>
          )}
          {t.mime && <Media base={base} item={t} />}
          {t.options?.map((v, i) => (
            <Btn
              key={i}
              label={v + ' · ' + t.counts[i] + '표'}
              on={t.mine === String(i)}
              disabled={t.mine != null}
              click={() => action('vote', { text: String(i) })}
            />
          ))}
          {t.kind === 'event' && (
            <>
              <Btn
                label={(t.mine ? '신청 완료' : '신청하기') + ' · ' + t.joined + '명'}
                disabled={!!t.mine}
                click={() => action('join')}
              />
              {owner &&
                t.applicants.map((id) => (
                  <Text key={id} style={s.sub}>
                    신청 계정 {id}
                  </Text>
                ))}
            </>
          )}
          <Btn label={(t.liked?'♥ ':'♡ ')+(t.hearts||0)} on={t.liked} click={()=>action('heart',{enabled:!t.liked})}/>
          {t.comments.map((c) => (
            <View key={c.id}>
            <View style={s.row}>
              <Text style={[s.body, { flex: 1 }]}>
                {c.official ? '공식 답변 · ' : c.mine ? '나 · ' : ''}
                {c.text}
              </Text>
              {t.commentsEnabled&&<Btn label="답글" click={()=>selectParent(c)}/>}
              {(c.mine || owner) && <Btn label="삭제" click={async() => {if(await action('remove', { id: c.id })) selectParent(null);}} />}
            </View>
            {c.replies?.map(r=><View key={r.id} style={[s.row,{marginLeft:18}]}>
              <Text style={[s.body,{flex:1}]}>↳ {r.official?'공식 답글 · ':r.mine?'나 · ':''}{r.text}</Text>
              {(r.mine||owner)&&<Btn label="삭제" click={()=>action('remove',{id:r.id})}/>}
            </View>)}
            </View>
          ))}
          {parent&&<Btn label={'답글 취소 · '+parent.text.slice(0,20)} click={()=>selectParent(null)}/>}
          {t.commentsEnabled && <Input label="댓글 또는 질문" value={reply} set={type} max={400} />}
          <View style={s.row}>
            {t.commentsEnabled && <Btn
              label={parent?'답글 등록':'댓글 등록'}
              disabled={!reply.trim()}
              click={async () => {
                if (await action(parent?'reply':'comment', { text: reply,parent:parent?.id })) {type('');selectParent(null);}
              }}
            />}
            {owner && <Btn label="게시물 삭제" tint={red} click={() => action('hide')} />}
          </View>
        </>
      )}
    </View>
  );
}
function Settings({ data: d, run }) {
  const [cycle, change] = useState(d.cycle),
    [perks, update] = useState(d.perks);
  const levels = tierLabels(d.policy);
  const a = d.analytics;
  return (
    <>
      <View style={s.card}>
        <Text style={s.title}>크리에이터 스튜디오</Text>
        <Text style={s.sub}>이번 달 발생 적립 · 배분 전</Text>
        <Text style={s.big}>{fmt(a.income)} PO</Text>
        <Text style={s.body}>
          거래량 {fmt(a.volume)}주 · 주주 {a.holders}명 · 신규 {a.newHolders}명
        </Text>
        <Text style={s.sub}>
          평균 연속 보유 {a.days}일 · 관심 {d.followers}명
        </Text>
        <Text style={s.sub}>발행 한도 {d.cap}주 · 소진 후 주주 10명부터 90일마다 최대 20% 확대</Text>
        <Btn label="추가 발행 심사 신청" click={() => run('settings', { expand: true })} />
      </View>
      <Composer run={run} d={d} />
      <View style={s.card}>
        <Text style={s.title}>주주 리워드 설정</Text>
        <View style={s.box}>
          <Text style={s.title}>
            크리에이터 {100 - d.rate}% · 주주 {d.rate}% 고정
          </Text>
          <Text style={s.body}>
            인증 후 새로 발생한 인물 적립금에서만 나눠요. 분배할 때 개인 잔액에서 차감하거나 부족분을 청구하지
            않아요.
          </Text>
          <Text style={s.sub}>1 PO 미만은 다음 적립 계산에 합산해요.</Text>
        </View>
        <Text style={s.title}>지급 주기</Text>
        <Choices items={cycles} value={cycle} set={change} />
        <Text style={s.title}>등급별 혜택 안내</Text>
        {levels.map((v, i) => (
          <Input
            key={v}
            label={v + (i < 5 ? ' · ' + a.tiers[i] + '명' : '')}
            value={perks[i]}
            set={(value) => update(levels.map((_, j) => (j === i ? value : perks[j] || '')))}
          />
        ))}
        <Btn label="혜택 안내와 지급 주기 저장" on click={() => run('settings', { cycle, perks })} />
        <Btn
          label={'누적 ' + fmt(d.pool) + ' PO 지금 분배'}
          disabled={!d.pool}
          click={() => run('settings', { pay: true })}
        />
      </View>
    </>
  );
}
export function Studio({ detail, mode, requireUser, onPolicy }) {
  const base = '/virtual/people/' + detail.page.id;
  const [data, save] = useState(null),
    [message, tell] = useState(''),
    [busy, set] = useState(false);
  const lock = useRef(false);
  async function load() {
    try {
      save((await api.get(base + '/studio')).data);
    } catch {
      save(null);
      tell('정보를 가져오지 못했어요.');
    }
  }
  useEffect(() => {
    load();
  }, [base]);
  async function run(path, body) {
    let login = false;
    requireUser(() => {
      login = true;
    });
    if (!login || lock.current) return false;
    lock.current = true;
    set(true);
    tell('');
    try {
      const res = await api.post(
        base + '/' + path,
        body,
        path === 'upload' ? { headers: { 'Content-Type': 'multipart/form-data' }, timeout: 90000 } : {},
      );
      await load();
      if (res.data.policy) onPolicy(res.data.policy);
      tell(res.data.message);
      return true;
    } catch (e) {
      tell(e.response?.data?.error || '요청을 확인해 주세요.');
      return false;
    } finally {
      set(false);
      lock.current = false;
    }
  }
  if (!data) return <Btn label={message || '정보 불러오는 중'} click={load} />;
  const v = data.viewer,
    feed = data.feed.filter((t) =>
      mode === '공식소식' ? !t.minimum : mode === '주주라운지' ? !!t.minimum : true,
    );
  return (
    <View style={{ gap: 12 }} pointerEvents={busy ? 'none' : 'auto'}>
      <View style={s.card}>
        <Text style={s.title}>
          {data.trading ? v.level + ' · ' + v.shares + '주 · ' + v.days + '일 보유' : '공식 소식 · 팬 참여'}
        </Text>
        <Btn
          label={(v.following ? '관심 해제' : '관심 등록 · 소식 알림') + '  ' + data.followers + '명'}
          click={() => run('follow', {})}
        />
        {!!message && (
          <Text accessibilityRole="alert" style={s.body}>
            {message}
          </Text>
        )}
        {busy && <Text>처리 중…</Text>}
      </View>
      {mode === '리워드' ? (
        <View style={s.card}>
          <Text style={s.title}>인증 후 인물 적립금의 {data.rate}% 고정</Text>
          <Text style={s.big}>{fmt(data.pool)} PO</Text>
          <Text style={s.sub}>
            현재 누적분 · {cycles[data.cycle]} {data.due ? ' · ' + date(data.due) + ' 예정' : ''}
          </Text>
          <Text style={s.body}>
            실제 적립분만 보유 수량과 시간에 따라 나눠요. 적립이 없으면 지급도 없어요. 인증 계정은 제외하며
            가상 PO는 현금으로 바꿀 수 없어요.
          </Text>
          {data.rewards.map((r, i) => (
            <Text key={i} style={s.sub}>
              {date(r.createdAt)} · {r.kind === 'reward' ? '내 수령' : '전체 분배'} {fmt(r.gross)} PO
            </Text>
          ))}
        </View>
      ) : (
        <>
          {mode === '스튜디오' &&
            v.owner &&
            <><PolicyPanel key={data.policy.revision} data={data} run={run} />
              {data.trading ? <Settings key={data.policy.revision} data={data} run={run} /> : <Composer run={run} d={data} />}</>}
          {mode === '주주라운지' && (
            <>
              {v.owner && data.trading && data.policy.lounge!=='off' && <Composer run={run} d={data} privateOnly />}
              <BenefitPreview benefits={data} />
            </>
          )}
          {feed.map((t) => (
            <Story key={t.id} item={t} owner={v.owner} run={run} base={base} />
          ))}
          {!feed.length && <Text style={s.center}>등록된 게시물이 없어요.</Text>}
        </>
      )}
    </View>
  );
}
const s = StyleSheet.create({
  card: { backgroundColor: 'white', padding: 17, borderRadius: 20, gap: 12 },
  box: { padding: 14, borderRadius: 16, backgroundColor: '#f3f6fb', gap: 8 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 7, alignItems: 'center' },
  line: { flexDirection: 'row', alignItems: 'center', minHeight: 42 },
  cell: { flex: 1, textAlign: 'center', fontSize: 14, color: '#435777', fontVariant: ['tabular-nums'] },
  center: { padding: 12, textAlign: 'center', color: '#64748b', borderRadius: 10 },
  sub: { fontSize: 13, lineHeight: 20, color: '#60718a' },
  body: { fontSize: 15, lineHeight: 23, color: '#26374f' },
  title: { fontSize: 17, fontWeight: '800', color: '#1c2c45' },
  big: { fontSize: 28, fontWeight: '800', color: '#14223a', fontVariant: ['tabular-nums'] },
  btn: { flexGrow: 1, justifyContent: 'center', padding: 11, minHeight: 44, borderRadius: 13 },
  input: {
    padding: 12,
    minHeight: 48,
    backgroundColor: '#f1f4fa',
    borderRadius: 12,
    fontSize: 16,
    color: '#18283e',
  },
});
