import React from 'react';
import { View, Text } from 'react-native';
import { COLORS } from '../../constants/colors';
const fmt = (n) => (n == null ? '—' : Number(n).toLocaleString('ko-KR'));
export default function PriceDisplay({ stats, stockName, details = false }) {
  if (!stats) return null;
  const change = Number(stats.priceChange ?? 0),
    pct = Number(stats.priceChangePercent ?? 0),
    trend = change || pct;
  if (details)
    return (
      <View
        style={{
          margin: 16,
          padding: 14,
          borderRadius: 18,
          backgroundColor: '#f6f8fb',
          flexDirection: 'row',
          flexWrap: 'wrap',
          rowGap: 15,
        }}
      >
        {Object.entries({
          시가: stats.openPrice,
          고가: stats.highPrice,
          저가: stats.lowPrice,
          거래량: stats.volume,
          '52주 최고': stats.week52High,
          '52주 최저': stats.week52Low,
        }).map(([key, n]) => (
          <View key={key} style={{ width: '33.33%' }}>
            <Text style={{ color: '#627288', fontSize: 12 }}>{key}</Text>
            <Text style={{ marginTop: 4, color: '#24354b', fontWeight: '700', fontSize: 14 }}>{fmt(n)}</Text>
          </View>
        ))}
      </View>
    );
  return (
    <View style={{ paddingHorizontal: 19, paddingVertical: 12, gap: 4 }}>
      <Text style={{ color: '#465773', fontSize: 16, fontWeight: '700' }}>{stockName}</Text>
      <Text
        adjustsFontSizeToFit
        numberOfLines={1}
        style={{ color: '#141f31', fontSize: 32, letterSpacing: -0.9, fontWeight: '800' }}
      >
        {fmt(stats.currentPrice)} <Text style={{ fontSize: 20 }}>PO</Text>
      </Text>
      <Text style={{ fontWeight: '700', color: trend > 0 ? COLORS.up : trend < 0 ? COLORS.down : '#627288' }}>
        <Text style={{ color: '#627288', fontWeight: '500' }}>전일 대비 </Text>
        {change > 0 ? '+' : ''}
        {fmt(change)} PO ({pct > 0 ? '+' : ''}
        {pct.toFixed(2)}%)
      </Text>
    </View>
  );
}
