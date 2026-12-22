import Grid from '../../web/priceGrid';
import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  View,
  Text,
  Pressable,
  StyleSheet,
  ActivityIndicator,
  ScrollView,
  TextInput,
  useWindowDimensions,
  Platform,
} from 'react-native';
import Svg, { Line, Rect, Path, Circle, Defs, LinearGradient, Stop, Text as Label } from 'react-native-svg';
import { useIsFocused } from '@react-navigation/native';
import api from '../api/client';
import cfg from '../../web/intervals';

const up = '#ed4155',
  down = '#246bf2',
  gray = '#67778b';
const fmt = (n) => Number(n).toLocaleString('ko-KR', { maximumFractionDigits: 2 });
const stamp = (v, minutes = false) => {
  const d = new Date(Date.parse(v) + 32400000);
  if (!Number.isFinite(+d)) return '';
  const date = d.getUTCMonth() + 1 + '.' + d.getUTCDate();
  return minutes ? date + ' ' + d.toISOString().slice(11, 16) : date;
};
const valueLabel = (n) => (n >= 1e8 ? fmt(n / 1e8) + '억' : n >= 1e5 ? fmt(n / 1e4) + '만' : fmt(n));
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
export function PricePlot({
  rows,
  compact = false,
  candle = false,
  period,
  reference,
  averages = [],
  dates = {},
}) {
  const [width, setWidth] = useState(310);
  const { height } = useWindowDimensions();
  const [focus, setFocus] = useState(null);
  const origin = useRef(null);
  const gradient = React.useId().replace(/[^a-zA-Z0-9]/g, '');
  const data = useMemo(
    () => rows.filter((p) => [p.close, p.open, p.high, p.low].every((v) => Number.isFinite(+v) && +v > 0)),
    [rows],
  );
  const count = data.length;
  if (!count) {
    if (!(reference > 0)) return <Text style={s.caption}>기준가를 확인할 수 없어요.</Text>;
    const ticks = Grid.axis(reference),
      right = Math.max(90, width - 60),
      h = compact ? 140 : 212;
    const y = (v) => 15 + ((ticks[0] - v) / (ticks[0] - ticks[4])) * (h - 45);
    const end = dates.to ? Date.parse(dates.to + 'T23:59:59+09:00') : Date.now();
    const start = dates.from ? Date.parse(dates.from + 'T00:00:00+09:00') : cfg.step(end, period, -12);
    const label = (t) => cfg.stamp(new Date(t).toISOString(), period).slice(2);
    return (
      <View onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
        <Text style={s.caption}>기준가 {fmt(reference)} PO · 이 구간 체결량 0주</Text>
        <Svg width="100%" height={h}>
          {ticks.map((v) => (
            <React.Fragment key={v}>
              <Line x1={0} x2={right} y1={y(v)} y2={y(v)} stroke="#e3eaf5" />
              <Label x={right + 6} y={y(v) + 4} fontSize={11} fill={gray}>
                {valueLabel(v)}
              </Label>
            </React.Fragment>
          ))}
          <Line x1={0} x2={right} y1={y(reference)} y2={y(reference)} stroke={down} strokeDasharray="5 4" />
          <Label x={5} y={Math.max(11, y(reference) - 6)} fill={down} fontSize={11}>
            기준가
          </Label>
          <Label x={0} y={h - 6} fontSize={11} fill={gray}>
            {label(start)}
          </Label>
          <Label x={right} y={h - 6} textAnchor="end" fontSize={11} fill={gray}>
            {label(end)}
          </Label>
        </Svg>
        <Text style={s.caption}>거래가 체결되면 해당 시점부터 차트가 그려져요.</Text>
      </View>
    );
  }
  const index = focus == null ? count - 1 : data.findIndex((p) => p.timestamp === focus);
  const selected = index >= 0 && focus != null;
  const i = selected ? index : count - 1,
    point = data[i];
  const left = 6,
    right = Math.max(48, width - (compact ? 8 : 61)),
    top = 20,
    bottom = compact ? 112 : clamp(height * 0.265, 134, 262);
  const volBottom = bottom + (compact ? 0 : 48),
    h = volBottom + 26;
  const low = Math.min(...data.map((p) => +p.low)),
    high = Math.max(...data.map((p) => +p.high));
  const overlay = averages.flatMap((n) => data.map((p) => p['ma' + n]).filter((n) => n != null));
  const floor = Math.min(low, ...overlay),
    ceiling = Math.max(high, ...overlay);
  const pad = Math.max(1, (ceiling - floor) * 0.12);
  const min = Math.max(0, floor - pad),
    max = ceiling + pad;
  const unit = (right - left) / count;
  const x = (j) => left + (j + 0.5) * unit;
  const y = (v) => top + ((max - v) / (max - min)) * (bottom - top);
  const maxVolume = Math.max(1, ...data.map((p) => +p.volume || 0));
  const ink =
    +point.close > +(reference || data[0].open)
      ? up
      : +point.close < +(reference || data[0].open)
        ? down
        : gray;
  const line = data.map((p, j) => (j ? 'L' : 'M') + x(j) + ' ' + y(p.close)).join(' ');
  const bodyWidth = clamp(unit * 0.66, 0.65, 14);
  const stepper = (dir) => setFocus(data[clamp(i + dir, 0, count - 1)].timestamp);
  const move = (e) => {
    const xx = e.nativeEvent.locationX;
    if (Number.isFinite(xx)) setFocus(data[clamp(Math.floor((xx - left) / unit), 0, count - 1)].timestamp);
  };
  const labelY = clamp(y(point.close), top, bottom);
  const lineColor = +data[count - 1].close >= +data[0].open ? up : down;
  return (
    <View
      onLayout={(e) => {
        if (e.nativeEvent.layout.width > 0) setWidth(e.nativeEvent.layout.width);
      }}
    >
      <View style={s.legend}>
        <Text style={s.strong}>
          {cfg.stamp(point.timestamp, period)} · {fmt(point.close)} PO
        </Text>
        <Text style={s.caption}>
          {compact ? fmt(point.volume) + '주' : selected ? '선택한 봉' : '최근 종가'}
        </Text>
        {selected && (
          <Pressable hitSlop={8} onPress={() => setFocus(null)}>
            <Text style={s.link}>최신으로</Text>
          </Pressable>
        )}
      </View>
      <View
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel="가격 그래프"
        accessibilityValue={{ min: 0, max: count - 1, now: i, text: fmt(point.close) + ' PO' }}
        accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
        onAccessibilityAction={(e) => stepper(e.nativeEvent.actionName === 'increment' ? 1 : -1)}
        style={Platform.OS === 'web' ? { touchAction: 'pan-y' } : null}
        onTouchStart={(e) => {
          origin.current = e.nativeEvent.pageX;
          move(e);
        }}
        onStartShouldSetResponder={() => false}
        onMoveShouldSetResponder={(e) =>
          origin.current != null && Math.abs(e.nativeEvent.pageX - origin.current) > 5
        }
        onResponderMove={move}
        onResponderRelease={() => {
          origin.current = null;
        }}
        {...(Platform.OS === 'web'
          ? {
              onPointerMove: (e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                if (e.buttons || e.pointerType === 'touch')
                  move({ nativeEvent: { locationX: e.clientX - rect.left } });
              },
              onClick: (e) =>
                move({
                  nativeEvent: { locationX: e.clientX - e.currentTarget.getBoundingClientRect().left },
                }),
            }
          : {})}
      >
        <View pointerEvents="none">
          <Svg width={width} height={h}>
            <Defs>
              <LinearGradient id={'fill' + gradient} x1="0%" y1="0%" x2="0%" y2="100%">
                <Stop offset="0%" stopColor={lineColor} stopOpacity={0.19} />
                <Stop offset="100%" stopColor={lineColor} stopOpacity={0.01} />
              </LinearGradient>
            </Defs>
            {[0, 1, 2, 3, 4].map((n) => {
              const price = min + ((max - min) * n) / 4;
              return (
                <React.Fragment key={n}>
                  <Line x1={left} x2={right} y1={y(price)} y2={y(price)} stroke="#edf1f6" />
                  {!compact && Math.abs(y(price) - labelY) > 16 && (
                    <Label x={width - 4} y={y(price) + 4} textAnchor="end" fontSize="11" fill={gray}>
                      {valueLabel(price)}
                    </Label>
                  )}
                </React.Fragment>
              );
            })}
            {!candle && count > 1 && (
              <>
                <Path
                  d={line + ' L' + x(count - 1) + ' ' + bottom + ' L' + x(0) + ' ' + bottom + ' Z'}
                  fill={'url(#fill' + gradient + ')'}
                />
                <Path
                  d={line}
                  strokeWidth={2.5}
                  fill="none"
                  stroke={lineColor}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                />
              </>
            )}
            {reference >= min && reference <= max && (
              <Line
                x1={left}
                x2={right}
                y1={y(reference)}
                y2={y(reference)}
                stroke="#a0afc2"
                strokeDasharray="3 4"
              />
            )}
            {data.map((p, j) => {
              const color = +p.close > +p.open ? up : +p.close < +p.open ? down : gray;
              const bh = ((+p.volume || 0) * 34) / maxVolume;
              return (
                <React.Fragment key={j}>
                  {candle && (
                    <>
                      <Line x1={x(j)} x2={x(j)} y1={y(p.high)} y2={y(p.low)} stroke={color} strokeWidth={1} />
                      <Rect
                        x={x(j) - bodyWidth / 2}
                        y={Math.min(y(p.open), y(p.close))}
                        width={bodyWidth}
                        height={Math.max(1, Math.abs(y(p.open) - y(p.close)))}
                        rx={Math.min(1, bodyWidth / 3)}
                        fill={color}
                      />
                    </>
                  )}
                  {!compact && bh > 0 && (
                    <Rect
                      x={x(j) - bodyWidth / 2}
                      y={volBottom - bh}
                      width={bodyWidth}
                      height={bh}
                      fill={color}
                      opacity={selected && i === j ? 1 : 0.48}
                    />
                  )}
                </React.Fragment>
              );
            })}
            {averages.map((n) => {
              const d = data.flatMap((p, j) => (p['ma' + n] == null ? [] : [x(j) + ' ' + y(p['ma' + n])]));
              return d.length > 1 ? (
                <Path
                  key={n}
                  d={'M' + d.join(' L')}
                  stroke={cfg.colors[cfg.averages.indexOf(n)]}
                  strokeWidth={1.55}
                  fill="none"
                />
              ) : null;
            })}
            {selected && (
              <Line x1={x(i)} x2={x(i)} y1={top - 8} y2={volBottom} stroke="#576479" strokeDasharray="4 3" />
            )}
            <Line
              x1={left}
              x2={right}
              y1={labelY}
              y2={labelY}
              stroke={ink}
              strokeOpacity={0.4}
              strokeDasharray="3 3"
            />
            {(!candle || selected) && (
              <Circle cx={x(i)} cy={labelY} r={4.5} fill={ink} stroke="white" strokeWidth={2} />
            )}
            {!compact && (
              <>
                <Rect x={right + 2} y={labelY - 10} width={58} height={20} rx={6} fill={ink} />
                <Label
                  x={right + 31}
                  y={labelY + 4}
                  textAnchor="middle"
                  fontSize={11}
                  fontWeight="bold"
                  fill="#fff"
                >
                  {valueLabel(point.close)}
                </Label>
              </>
            )}
            {(count === 1
              ? [0]
              : count > 3 && width >= 310
                ? [0, Math.floor(count / 2), count - 1]
                : [0, count - 1]
            ).map((j) => (
              <Label
                key={j}
                x={j === 0 ? left : j === count - 1 ? right : x(j)}
                y={h - 6}
                fontSize={11}
                fill={gray}
                textAnchor={j === 0 ? 'start' : j === count - 1 ? 'end' : 'middle'}
              >
                {cfg.stamp(data[j].timestamp, period).slice(2)}
              </Label>
            ))}
          </Svg>
        </View>
      </View>
      {!compact && (
        <View style={s.metrics}>
          {[
            ['시', point.open],
            ['고', point.high],
            ['저', point.low],
            ['종', point.close],
            ['거래량', point.volume],
          ].map(([name, v]) => (
            <Text key={name} style={s.caption}>
              {name}{' '}
              <Text
                style={{ fontWeight: '700', color: name === '고' ? up : name === '저' ? down : '#23344b' }}
              >
                {fmt(v)}
              </Text>
            </Text>
          ))}
        </View>
      )}
    </View>
  );
}
export default function ExchangeChart({
  stockId,
  reference,
  compact = false,
  type = 'stock',
  initial = '1d',
  chartType = 'candle',
}) {
  const [unit, setUnit] = useState(initial),
    [mode, setMode] = useState(chartType),
    [ma, setMA] = useState([5, 20]);
  const [range, setRange] = useState({}),
    [from, setFrom] = useState(''),
    [to, setTo] = useState(''),
    [invalid, warn] = useState(false);
  const [data, setData] = useState(null),
    [error, setError] = useState(false),
    [retry, refresh] = useState(0);
  const [size, zoom] = useState(compact ? 7 : 50),
    [back, pan] = useState(0),
    [pages, setPages] = useState([]);
  const focused = useIsFocused(),
    before = pages.at(-1);
  const reset = () => {
    pan(0);
    setPages([]);
  };
  const dates = (a, b) => {
    const valid = (v) =>
      !v ||
      (/^\d{4}-\d{2}-\d{2}$/.test(v) &&
        Number.isFinite(Date.parse(v)) &&
        new Date(v).toISOString().slice(0, 10) === v);
    if (!valid(a) || !valid(b) || (a && b && a > b)) {
      warn(true);
      return;
    }
    warn(false);
    setFrom(a);
    setTo(b);
    setRange({ from: a || undefined, to: b || undefined });
    reset();
  };
  useEffect(() => {
    if (!focused) return;
    let active = true,
      busy = false;
    setData(null);
    setError(false);
    const load = async () => {
      if (busy) return;
      busy = true;
      try {
        const res = await api.get('/virtual/people/ticker/' + type + '/' + stockId + '/candles', {
          params: { interval: unit, before, ...range },
        });
        if (active) {
          setData(res.data);
          setError(false);
        }
      } catch {
        if (active) setError(true);
      } finally {
        busy = false;
      }
    };
    load();
    const timer = setInterval(load, 8000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [type, stockId, unit, range, before, focused, retry]);
  const all = data?.rows || [],
    end = Math.max(1, all.length - back),
    rows = all.slice(Math.max(0, end - size), end);
  function btn(label, active, click, ink = '#245dd3', off = false) {
    return (
      <Pressable
        key={label}
        accessibilityRole="button"
        accessibilityState={{ selected: active, disabled: off }}
        disabled={off}
        onPress={click}
        style={{
          paddingVertical: 9,
          paddingHorizontal: 9,
          backgroundColor: active ? '#ebf1ff' : '#f6f8fc',
          opacity: off ? 0.4 : 1,
          borderRadius: 9,
        }}
      >
        <Text style={{ fontSize: 13, color: active ? ink : gray, fontWeight: '700' }}>{label}</Text>
      </Pressable>
    );
  }
  const strip = (children) => (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={{ gap: 5, paddingVertical: 4 }}
    >
      {children}
    </ScrollView>
  );
  return (
    <View style={{ paddingHorizontal: compact || type === 'person' ? 0 : 14 }}>
      {!compact && (
        <>
          {strip([
            btn('캔들', mode === 'candle', () => setMode('candle')),
            btn('선', mode === 'line', () => setMode('line')),
            ...cfg.units.slice(16).map(([k, label]) =>
              btn(label, unit === k, () => {
                setUnit(k);
                reset();
              }),
            ),
          ])}
          {strip(
            cfg.units.slice(0, 16).map(([k, label]) =>
              btn(label, unit === k, () => {
                setUnit(k);
                reset();
              }),
            ),
          )}
          {strip(
            cfg.averages.map((n, i) =>
              btn(
                '━ ' + n,
                ma.includes(n),
                () => setMA((old) => (old.includes(n) ? old.filter((v) => v !== n) : [...old, n])),
                cfg.colors[i],
              ),
            ),
          )}
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5, marginVertical: 6 }}>
            {[
              [from, setFrom, '시작일'],
              [to, setTo, '종료일'],
            ].map(([value, set, label]) => (
              <TextInput
                key={label}
                accessibilityLabel={label}
                style={{
                  flex: 1,
                  padding: 7,
                  fontSize: 13,
                  borderWidth: 1,
                  borderColor: '#dfE5f1',
                  borderRadius: 8,
                }}
                value={value}
                onChangeText={set}
                placeholder={label}
                maxLength={10}
              />
            ))}
            {btn('조회', true, () => dates(from, to))}
            {btn('전체', false, () => dates('', ''))}
          </View>
          <Text style={{ fontSize: 12, color: invalid ? up : gray }}>
            {invalid ? '날짜와 순서를 확인하세요. ' : ''}YYYY-MM-DD · 한국 시간 ·{' '}
            {cfg.units.find((u) => u[0] === unit)?.[1]}
          </Text>
        </>
      )}
      {error && (
        <Pressable onPress={() => refresh(retry + 1)}>
          <Text style={s.link}>조회 실패 · 다시 불러오기</Text>
        </Pressable>
      )}
      {!data && !error && <ActivityIndicator style={{ height: 150 }} />}
      {data && (
        <PricePlot
          key={stockId + unit + back + size}
          rows={rows}
          period={unit}
          compact={compact}
          candle={mode === 'candle'}
          reference={reference}
          averages={compact ? [] : ma}
          dates={range}
        />
      )}
      {!compact &&
        data &&
        strip([
          btn(
            '이전',
            false,
            () => {
              if (end > size) pan(back + size);
              else if (data.more) {
                setPages([...pages, Date.parse(all[0].timestamp)]);
                pan(0);
              }
            },
            gray,
            end <= size && !data.more,
          ),
          btn(
            '다음',
            false,
            () => {
              if (back) pan(Math.max(0, back - size));
              else {
                setPages(pages.slice(0, -1));
                pan(Math.max(0, 400 - size));
              }
            },
            gray,
            !pages.length && !back,
          ),
          btn('− 축소', false, () => zoom(Math.min(200, size * 2)), gray, size >= 200),
          btn('＋ 확대', false, () => zoom(Math.max(5, Math.floor(size / 2))), gray, size <= 5),
          btn('최신', true, () => dates('', '')),
        ])}
    </View>
  );
}

const s = StyleSheet.create({
  legend: { flexDirection: 'row', gap: 8, alignItems: 'center', paddingHorizontal: 5, flexWrap: 'wrap' },
  switches: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    flexWrap: 'wrap',
    paddingHorizontal: 4,
    marginBottom: 3,
  },
  metrics: { flexDirection: 'row', flexWrap: 'wrap', gap: 9, padding: 6, justifyContent: 'space-between' },
  strong: { color: '#18283e', fontSize: 15, fontWeight: '800', fontVariant: ['tabular-nums'] },
  caption: { color: gray, fontSize: 12, lineHeight: 18 },
  link: { color: '#2465df', fontSize: 13, fontWeight: '700' },
  empty: { alignItems: 'center', justifyContent: 'center', minHeight: 154, gap: 7 },
});
