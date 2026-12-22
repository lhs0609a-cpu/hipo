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
import { getStockDetail, getStockStats, subscribeStock } from '../api/stocks';
import { getSavedUser } from '../api/auth';
import { COLORS } from '../constants/colors';
import StockChart from '../components/ExchangeChart';
import PriceDisplay from '../components/stock/PriceDisplay';
import StockTabNavigation from '../components/stock/StockTabNavigation';
import OrderBook from '../components/stock/OrderBook';
import { watchlistAPI, stockOrderAPI } from '../services/api';

export default function StockDetailScreen({ route, navigation }) {
  const insets = useSafeAreaInsets();
  const { stockId } = route.params;
  const { height } = useWindowDimensions();
  const headerHeight = useHeaderHeight();

  // 기본 상태
  const [stock, setStock] = useState(null);
  const [stats, setStats] = useState(null);
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [recentTrades, setRecentTrades] = useState([]);

  // 탭 상태
  const [activeTab, setActiveTab] = useState('chart');

  // 차트 상태

  // 거래 상태
  const [shares, setShares] = useState('1');
  const [error, setError] = useState('');
  const [issue, setIssue] = useState(false);
  const openOrder = (price, side, tab = 'new') => {
    if (!user) return navigation.navigate('Login');
    navigation.navigate('AdvancedOrder', {
      stockId,
      stockName: stock.issuer?.displayName || stock.issuer?.username,
      currentPrice: stock.sharePrice,
      price,
      side,
      tab,
    });
  };
  const [isTrading, setIsTrading] = useState(false);

  // 데이터 로드
  const loadData = useCallback(async () => {
    try {
      const [stockData, statsData, userData] = await Promise.all([
        getStockDetail(stockId),
        getStockStats(stockId),
        getSavedUser(),
      ]);
      setError('');
      setStock(stockData.stock);
      setStats(statsData);
      if (userData) {
        const account = await stockOrderAPI.getAccount(stockId);
        setUser({
          ...userData,
          poBalance: account.data.availableBalance,
          sellable: account.data.availableShares,
        });
      } else {
        setUser(null);
      }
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
    const timer = setInterval(loadData, 5000);
    return () => clearInterval(timer);
  }, [loadData]);

  // 거래 처리
  const buyIssue = async () => {
    if (isTrading) return;
    setIsTrading(true);
    try {
      const { transaction } = await subscribeStock(stockId, Number(shares), stock.sharePrice);
      const message = transaction.shares + '주 매수 완료 · ' + transaction.totalCost.toLocaleString() + ' PO';
      setIssue(false);
      setShares('1');
      Platform.OS === 'web' ? alert(message) : Alert.alert('신규 발행분', message);
      await loadData();
    } catch (e) {
      const message = e.response?.data?.error || '결과를 확인할 수 없어요. 재주문 전에 내역을 확인하세요.';
      Platform.OS === 'web' ? alert(message) : Alert.alert('주문 확인', message);
      await loadData();
    } finally {
      setIsTrading(false);
    }
  };
  const remaining = (stock?.availableShares || 0) - (stock?.issuedShares || 0);
  const cost = Number(shares) * stock?.sharePrice;
  const valid =
    Number.isSafeInteger(Number(shares)) &&
    Number(shares) > 0 &&
    Number(shares) <= remaining &&
    cost <= user?.poBalance;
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
        <View style={{ flexDirection: 'row', gap: 20, padding: 16 }}>
          <TouchableOpacity
            onPress={async () => {
              try {
                await watchlistAPI.add(stockId);
                navigation.navigate('Watchlist');
              } catch (error) {
                const message = error.response?.data?.error || '관심종목 추가에 실패했습니다';
                Platform.OS === 'web' ? alert(message) : Alert.alert('알림', message);
              }
            }}
          >
            <Text style={{ color: COLORS.primary }}>☆ 관심종목 추가</Text>
          </TouchableOpacity>
          <TouchableOpacity onPress={() => navigation.navigate('StockAlert')}>
            <Text style={{ color: COLORS.primary }}>가격 알림</Text>
          </TouchableOpacity>
        </View>

        {remaining > 0 && stock.status === 'active' && user?.id !== stock.userId && (
          <View
            style={{
              padding: 16,
              marginHorizontal: 16,
              backgroundColor: '#eff5ff',
              borderRadius: 16,
              gap: 10,
            }}
          >
            <TouchableOpacity onPress={() => (user ? setIssue(!issue) : navigation.navigate('Login'))}>
              <Text style={{ fontWeight: '800', color: '#235aca' }}>
                신규 발행분 {remaining.toLocaleString()}주 남음 · {issue ? '닫기' : '참여하기 ›'}
              </Text>
            </TouchableOpacity>
            {issue && (
              <>
                <Text>
                  1주 {stock.sharePrice.toLocaleString()} PO · 발행자에게 직접 지급해요. 매도하려면 상대 매수
                  주문이 필요해요.
                </Text>
                <TextInput
                  accessibilityLabel="발행분 매수 수량"
                  value={shares}
                  onChangeText={(v) => setShares(v.replace(/[^0-9]/g, ''))}
                  keyboardType="number-pad"
                  maxLength={8}
                  style={{ backgroundColor: 'white', padding: 12, borderRadius: 10, fontSize: 18 }}
                />
                <TouchableOpacity
                  disabled={!valid || isTrading || !!error}
                  onPress={buyIssue}
                  style={{ backgroundColor: valid ? '#2967ed' : '#788599', padding: 13, borderRadius: 12 }}
                >
                  <Text style={{ color: 'white', textAlign: 'center', fontWeight: '800' }}>
                    {isTrading
                      ? '처리 중'
                      : valid
                        ? shares + '주 · ' + cost.toLocaleString() + ' PO 매수 확정'
                        : '잔액과 수량을 확인해 주세요'}
                  </Text>
                </TouchableOpacity>
              </>
            )}
          </View>
        )}
      </ScrollView>

      <View
        style={{
          flexShrink: 0,
          padding: 14,
          paddingBottom: Math.max(12, insets.bottom),
          borderTopWidth: 1,
          borderColor: '#eef1f5',
          backgroundColor: 'white',
          gap: 12,
        }}
      >
        <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
          <Text style={{ color: '#566378' }}>
            {user
              ? '주문 가능 ' + user.poBalance?.toLocaleString() + ' PO · ' + user.sellable + '주'
              : '로그인 후 모의 주문 가능'}
          </Text>
          <Text
            onPress={() => openOrder(null, 'BUY', 'pending')}
            style={{ color: '#2464e7', fontWeight: '700' }}
          >
            내 주문 ›
          </Text>
        </View>
        <View style={{ flexDirection: 'row', gap: 10 }}>
          {['SELL', 'BUY'].map((side) => (
            <TouchableOpacity
              key={side}
              onPress={() => openOrder(stock.sharePrice, side)}
              style={{
                flex: 1,
                backgroundColor: side === 'BUY' ? '#ec4755' : '#2875ee',
                padding: 17,
                borderRadius: 16,
              }}
            >
              <Text style={{ textAlign: 'center', fontWeight: '800', fontSize: 17, color: 'white' }}>
                {side === 'BUY' ? '구매하기' : '판매하기'}
              </Text>
            </TouchableOpacity>
          ))}
        </View>
      </View>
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
