import React from 'react';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';

const PERIODS = [
  { key: '1D', label: '1일', timeframe: '1h', limit: 24 },
  { key: '1W', label: '1주', timeframe: '1d', limit: 7 },
  { key: '1M', label: '1개월', timeframe: '1d', limit: 30 },
  { key: '3M', label: '3개월', timeframe: '1d', limit: 90 },
  { key: '1Y', label: '1년', timeframe: '1d', limit: 365 },
];

export default function TimePeriodSelector({ selected, onChange }) {
  return (
    <View style={styles.container}>
      {PERIODS.map((period) => (
        <TouchableOpacity
          key={period.key}
          style={[styles.periodButton, selected === period.key && styles.selectedPeriodButton]}
          onPress={() => onChange(period.key, period.timeframe, period.limit)}
          activeOpacity={0.7}
        >
          <Text style={[styles.periodText, selected === period.key && styles.selectedPeriodText]}>
            {period.label}
          </Text>
        </TouchableOpacity>
      ))}
    </View>
  );
}

// 기간별 설정 반환 함수 export
export const getPeriodConfig = (periodKey) => {
  const period = PERIODS.find((p) => p.key === periodKey);
  return period || PERIODS[2]; // 기본값: 1개월
};

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    backgroundColor: '#f3f6fa',
    borderRadius: 14,
    marginHorizontal: 14,
    padding: 3,
  },
  periodButton: { flex: 1, minHeight: 42, alignItems: 'center', justifyContent: 'center', borderRadius: 11 },
  selectedPeriodButton: {
    backgroundColor: '#fff',
    shadowColor: '#385071',
    shadowOpacity: 0.09,
    shadowRadius: 4,
    elevation: 2,
  },
  periodText: { fontSize: 13, fontWeight: '600', color: '#627288' },
  selectedPeriodText: { color: '#205de3', fontWeight: '800' },
});
