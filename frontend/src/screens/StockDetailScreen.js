import { useSafeAreaInsets } from 'react-native-safe-area-context';
import React, { useState, useEffect, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  TextInput,
  Alert,
  ActivityIndicator,
  Platform,
  KeyboardAvoidingView,
  useWindowDimensions,
} from 'react-native';
import { useHeaderHeight } from '@react-navigation/elements';
import { Ionicons } from '../components/Clay';
import { getStockDetail, getStockStats } from '../api/stocks';

import { COLORS } from '../constants/colors';
import StockChart from '../components/ExchangeChart';
import PriceDisplay from '../components/stock/PriceDisplay';
import StockTabNavigation from '../components/stock/StockTabNavigation';
import OrderBook from '../components/stock/OrderBook';


export default function StockDetailScreen({ route, navigation }) {
  const insets = useSafeAreaInsets();
  const { stockId } = route.params;
  const { height } = useWindowDimensions();
  const headerHeight = useHeaderHeight();

  // 기본 상태
  const [stock, setStock] = useState(null);
  const [stats, setStats] = useState(null);

  const [loading, setLoading] = useState(true);
  const [recentTrades, setRecentTrades] = useState([]);

  // 탭 상태
  const [activeTab, setActiveTab] = useState('chart');

  // 차트 상태

  const [error,setError]=useState('');
  const openOrder=()=>navigation.navigate('People');
  // 데이터 로드
  const loadData = useCallback(async () => {
    try {
      const [stockData, statsData] = await Promise.all([
        getStockDetail(stockId),
        getStockStats(stockId),

      ]);
      setError('');
      setStock(stockData.stock);
      setStats(statsData);
      setRecentTrades(stockData.recentTrades || []);
    } catch (error) {
      setError('최신 정보를 가져오지 못했어요. 눌러서 다시 시도하세요.');
      console.error('주식 상세 조회 오류:', error);
    } finally {
      setLoading(false);
    }
  }, [stockId]);

  useEffect(() => {
    loadData();

  }, [loadData]);

  if (error && !stock)
    return (
      <TouchableOpacity style={styles.centerContainer} onPress={loadData}>
        <Text>{error}</Text>
      </TouchableOpacity>
    );

  // 기간 변경 처리


  // 로딩 화면
  if (loading || !stock) {
    return (
      <View style={styles.centerContainer}>
        <ActivityIndicator size="large" color={COLORS.primary} />
      </View>
    );
  }

  const priceChange = stats?.priceChangePercent ?? stock.priceChangePercent ?? 0;

  // 탭 콘텐츠 렌더링
  const renderTabContent = () => {
    switch (activeTab) {
      case 'chart':
        return (
          <View style={{ paddingTop: 12, backgroundColor: 'white' }}>
            <StockChart stockId={stockId} reference={stats?.previousClose || stock.previousClose || stock.sharePrice}
            />
            <PriceDisplay stats={stats} details />
          </View>
        );
      case 'orderbook':
        return (
          <View style={styles.tabContent}>
            <OrderBook
              onSelect={openOrder}
              stockId={stockId}
              currentPrice={stock.sharePrice}
              priceChangePercent={priceChange}
            />
          </View>
        );

      case 'info':
        return (
          <View style={styles.tabContent}>
            {/* 주식 정보 */}
            <View style={styles.infoSection}>
              <View style={styles.infoRow}>
                <Text style={styles.infoLabel}>시가총액</Text>
                <Text style={styles.infoValue}>{(stock.marketCapTotal || 0).toLocaleString()} PO</Text>
              </View>
              <View style={styles.infoDivider} />
              <View style={styles.infoRow}>
                <Text style={styles.infoLabel}>발행 주식</Text>
                <Text style={styles.infoValue}>
                  {stock.issuedShares.toLocaleString()} / {stock.totalShares.toLocaleString()}주
                </Text>
              </View>
              <View style={styles.infoDivider} />
              <View style={styles.infoRow}>
                <Text style={styles.infoLabel}>배당률</Text>
                <Text style={styles.infoValue}>{stock.dividendRate}%</Text>
              </View>
              <View style={styles.infoDivider} />
              <View style={styles.infoRow}>
                <Text style={styles.infoLabel}>보유자</Text>
                <Text style={styles.infoValue}>{stock.holderCount || 0}명</Text>
              </View>
            </View>

            {/* 소개 */}
            {stock.issuer?.bio && (
              <View style={styles.bioSection}>
                <Text style={styles.bioTitle}>소개</Text>
                <Text style={styles.bioText}>{stock.issuer.bio}</Text>
              </View>
            )}

            {/* 최근 거래 내역 */}
            {recentTrades.length > 0 && (
              <View style={styles.tradesSection}>
                <Text style={styles.tradesTitle}>최근 거래</Text>
                {recentTrades.slice(0, 5).map((trade, index) => (
                  <View key={index} style={styles.tradeRow}>
                    <Text style={styles.tradeUser}>{trade.buyer?.username || '익명'}</Text>
                    <Text
                      style={[
                        styles.tradeType,
                        trade.transactionType === 'buy' ? styles.buyType : styles.sellType,
                      ]}
                    >
                      {trade.transactionType === 'buy' ? '매수' : '매도'}
                    </Text>
                    <Text style={styles.tradeAmount}>
                      {trade.shares}주 × {trade.pricePerShare?.toLocaleString()} PO
                    </Text>
                  </View>
                ))}
              </View>
            )}
          </View>
        );

      default:
        return null;
    }
  };

  return (
    <KeyboardAvoidingView
      style={[
        styles.container,
        Platform.OS === 'web' && {
          height: height - headerHeight,
          maxHeight: height - headerHeight,
          minHeight: 0,
          overflow: 'hidden',
        },
      ]}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView
        style={styles.scrollView}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={styles.scrollContent}
      >
        {/* 가격 표시 섹션 */}
        {!!error && (
          <Text style={{ padding: 16, color: '#ad4100' }} onPress={loadData}>
            {error}
          </Text>
        )}
        <PriceDisplay
          stats={stats}
          stockName={stock.issuer?.displayName || stock.issuer?.username || '크리에이터'}
        />
        {/* 탭 네비게이션 */}
        <StockTabNavigation activeTab={activeTab} onTabChange={setActiveTab} />

        {/* 탭 콘텐츠 */}
        {renderTabContent()}
      </ScrollView>
      <TouchableOpacity style={{padding:20}} onPress={openOrder}><Text style={{color:COLORS.primary}}>이전 종목은 기록 조회 전용입니다. 인물 마켓 열기 ›</Text></TouchableOpacity>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: COLORS.background,
  },
  centerContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: COLORS.background,
  },
  scrollView: {
    minHeight: 0,
    flex: 1,
  },
  scrollContent: {
    paddingBottom: 20,
  },
  tabContent: {
    backgroundColor: COLORS.surface,
    minHeight: 300,
  },
  chartTypeSelector: {
    flexDirection: 'row',
    paddingHorizontal: 16,
    paddingVertical: 8,
    gap: 8,
  },
  chartTypeButton: {
    paddingHorizontal: 16,
    paddingVertical: 6,
    borderRadius: 16,
    backgroundColor: COLORS.background,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  chartTypeButtonActive: {
    backgroundColor: COLORS.text,
    borderColor: COLORS.text,
  },
  chartTypeText: {
    fontSize: 13,
    fontWeight: '600',
    color: COLORS.textSecondary,
  },
  chartTypeTextActive: {
    color: '#FFFFFF',
  },
  infoSection: {
    backgroundColor: COLORS.surface,
    padding: 20,
  },
  infoRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 12,
  },
  infoLabel: {
    fontSize: 15,
    color: COLORS.textSecondary,
  },
  infoValue: {
    fontSize: 15,
    fontWeight: '600',
    color: COLORS.text,
  },
  infoDivider: {
    height: 1,
    backgroundColor: COLORS.divider,
  },
  bioSection: {
    backgroundColor: COLORS.surface,
    padding: 20,
    marginTop: 8,
  },
  bioTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: COLORS.text,
    marginBottom: 12,
  },
  bioText: {
    fontSize: 14,
    color: COLORS.text,
    lineHeight: 22,
  },
  tradesSection: {
    backgroundColor: COLORS.surface,
    padding: 20,
    marginTop: 8,
  },
  tradesTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: COLORS.text,
    marginBottom: 12,
  },
  tradeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.divider,
  },
  tradeUser: {
    flex: 1,
    fontSize: 14,
    color: COLORS.text,
  },
  tradeType: {
    fontSize: 12,
    fontWeight: '600',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 4,
    marginRight: 8,
  },
  buyType: {
    backgroundColor: 'rgba(240, 68, 82, 0.1)',
    color: COLORS.up,
  },
  sellType: {
    backgroundColor: 'rgba(18, 97, 196, 0.1)',
    color: COLORS.down,
  },
  tradeAmount: {
    fontSize: 13,
    color: COLORS.textSecondary,
  },
});
