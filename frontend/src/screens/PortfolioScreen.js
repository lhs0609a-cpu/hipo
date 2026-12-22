import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  FlatList,
  StyleSheet,
  RefreshControl,
  TouchableOpacity,
} from 'react-native';
import { getMyHoldings } from '../api/stocks';
import { COLORS } from '../constants/colors';
import { LoadingState, ErrorState, EmptyState } from '../components/StateDisplay';

export default function PortfolioScreen({ navigation }) {
  const [holdings, setHoldings] = useState([]);
  const [summary, setSummary] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    loadHoldings();
  }, []);

  const loadHoldings = async () => {
    try {
      setError(null);
      const data = await getMyHoldings();
      setHoldings(data.holdings || []);
      setSummary(data.summary);
    } catch (error) {
      console.error('보유 크리에이터 조회 오류:', error);
      setError('포트폴리오를 불러오는데 실패했습니다');
    } finally {
      setLoading(false);
    }
  };

  const onRefresh = async () => {
    setRefreshing(true);
    await loadHoldings();
    setRefreshing(false);
  };

  const renderHolding = ({ item }) => {
    const currentValue = item.stock.sharePrice * item.shares;
    const investedValue = item.averagePrice * item.shares;
    const profit = currentValue - investedValue;
    const profitRate = ((profit / investedValue) * 100).toFixed(2);
    const isProfit = profit >= 0;

    return (
      <TouchableOpacity
        style={styles.holdingCard}
        onPress={() => navigation.navigate('StockDetail', { stockId: item.stock.id })}
        activeOpacity={0.7}
        accessibilityLabel={`${item.stock.issuer.username}, ${item.shares}주 보유, 현재가 ${item.stock.sharePrice.toLocaleString()} PO, 수익률 ${isProfit ? '플러스' : '마이너스'} ${Math.abs(profitRate)}%`}
        accessibilityRole="button"
        accessibilityHint="상세 정보 보기"
      >
        <View style={styles.holdingHeader}>
          <Text style={styles.holdingName}>{item.stock.issuer.username}</Text>
          <View style={styles.holdingPriceInfo}>
            <Text style={styles.currentPrice}>{item.stock.sharePrice.toLocaleString()} PO</Text>
            <Text style={[styles.profitRate, { color: isProfit ? COLORS.up : COLORS.down }]}>
              {isProfit ? '+' : ''}{profitRate}%
            </Text>
          </View>
        </View>

        <View style={styles.holdingDetails}>
          <View style={styles.detailItem}>
            <Text style={styles.detailLabel}>보유 수량</Text>
            <Text style={styles.detailValue}>{item.shares.toLocaleString()}주</Text>
          </View>
          <View style={styles.detailItem}>
            <Text style={styles.detailLabel}>평가 금액</Text>
            <Text style={styles.detailValue}>{currentValue.toLocaleString()} PO</Text>
          </View>
          <View style={styles.detailItem}>
            <Text style={styles.detailLabel}>평가 손익</Text>
            <Text style={[styles.detailValue, { color: isProfit ? COLORS.up : COLORS.down }]}>
              {isProfit ? '+' : ''}{profit.toLocaleString()} PO
            </Text>
          </View>
        </View>
      </TouchableOpacity>
    );
  };

  if (loading) {
    return (
      <View style={styles.centerContainer}>
        <LoadingState message="포트폴리오 불러오는 중..." />
      </View>
    );
  }

  if (error) {
    return (
      <View style={styles.centerContainer}>
        <ErrorState
          title="포트폴리오 로드 실패"
          description={error}
          onRetry={loadHoldings}
        />
      </View>
    );
  }

  return (
    <View style={styles.container}>
      {summary && (
        <View style={styles.summarySection}>
          <View style={styles.totalValue}>
            <Text style={styles.summaryLabel}>총 평가 금액</Text>
            <Text style={styles.summaryAmount}>{summary.totalValue.toLocaleString()}</Text>
            <Text style={styles.currency}>PO</Text>
          </View>

          <View style={styles.summaryDetails}>
            <View style={styles.summaryItem}>
              <Text style={styles.summaryItemLabel}>총 투자 금액</Text>
              <Text style={styles.summaryItemValue}>{summary.totalInvested.toLocaleString()} PO</Text>
            </View>
            <View style={styles.summaryDivider} />
            <View style={styles.summaryItem}>
              <Text style={styles.summaryItemLabel}>총 평가 손익</Text>
              <Text style={[
                styles.summaryItemValue,
                { color: summary.profitAmount >= 0 ? COLORS.up : COLORS.down }
              ]}>
                {summary.profitAmount >= 0 ? '+' : ''}{summary.profitAmount.toLocaleString()} PO
              </Text>
            </View>
            <View style={styles.summaryDivider} />
            <View style={styles.summaryItem}>
              <Text style={styles.summaryItemLabel}>수익률</Text>
              <Text style={[
                styles.summaryItemValue,
                { color: summary.profitRate >= 0 ? COLORS.up : COLORS.down }
              ]}>
                {summary.profitRate >= 0 ? '+' : ''}{summary.profitRate}%
              </Text>
            </View>
          </View>
        </View>
      )}

      <View style={styles.listHeader}>
        <Text style={styles.listTitle}>보유 크리에이터</Text>
        <Text style={styles.listCount}>{holdings.length}개</Text>
      </View>

      <FlatList
        data={holdings}
 ListHeaderComponent={<Allocation holdings={holdings}/>}
        renderItem={renderHolding}
        keyExtractor={(item) => item.id}
        contentContainerStyle={styles.list}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} />
        }
        ListEmptyComponent={
          <EmptyState
            emoji="📊"
            title="보유 중인 크리에이터가 없습니다"
            description="홈에서 관심있는 크리에이터를 매수해보세요"
            actionLabel="크리에이터 둘러보기"
            onAction={() => navigation.navigate('StockMarket')}
          />
        }
      />
    </View>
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
  summarySection: {
    backgroundColor: COLORS.surface,
    padding: 24,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
  },
  totalValue: {
    alignItems: 'center',
    marginBottom: 24,
  },
  summaryLabel: {
    fontSize: 14,
    color: COLORS.textSecondary,
    marginBottom: 8,
  },
  summaryAmount: {
    fontSize: 40,
    fontWeight: '700',
    color: COLORS.text,
  },
  currency: {
    fontSize: 18,
    color: COLORS.textSecondary,
    marginTop: 4,
  },
  summaryDetails: {
    flexDirection: 'row',
    justifyContent: 'space-around',
  },
  summaryItem: {
    flex: 1,
    alignItems: 'center',
  },
  summaryItemLabel: {
    fontSize: 12,
    color: COLORS.textSecondary,
    marginBottom: 6,
  },
  summaryItemValue: {
    fontSize: 15,
    fontWeight: '600',
    color: COLORS.text,
  },
  summaryDivider: {
    width: 1,
    backgroundColor: COLORS.divider,
  },
  listHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingVertical: 16,
    backgroundColor: COLORS.surface,
  },
  listTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: COLORS.text,
  },
  listCount: {
    fontSize: 14,
    color: COLORS.textSecondary,
  },
  list: {
    padding: 20,
    gap: 12,
  },
  holdingCard: {
    backgroundColor: COLORS.surface,
    borderRadius: 16,
    padding: 20,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  holdingHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 16,
    paddingBottom: 16,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.divider,
  },
  holdingName: {
    fontSize: 18,
    fontWeight: '700',
    color: COLORS.text,
  },
  holdingPriceInfo: {
    alignItems: 'flex-end',
  },
  currentPrice: {
    fontSize: 16,
    fontWeight: '600',
    color: COLORS.text,
    marginBottom: 4,
  },
  profitRate: {
    fontSize: 14,
    fontWeight: '600',
  },
  holdingDetails: {
    gap: 10,
  },
  detailItem: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  detailLabel: {
    fontSize: 14,
    color: COLORS.textSecondary,
  },
  detailValue: {
    fontSize: 15,
    fontWeight: '600',
    color: COLORS.text,
  },
  emptyContainer: {
    padding: 60,
    alignItems: 'center',
  },
  emptyIcon: {
    fontSize: 48,
    marginBottom: 16,
  },
  emptyText: {
    fontSize: 16,
    fontWeight: '600',
    color: COLORS.text,
    marginBottom: 8,
  },
  emptySubtext: {
    fontSize: 14,
    color: COLORS.textSecondary,
    textAlign: 'center',
  },
});

function Allocation({holdings}){
 const items=holdings.map(h=>({name:h.stock.issuer.username,value:h.stock.sharePrice*h.shares})).filter(x=>x.value>0).sort((a,b)=>b.value-a.value);
 const total=items.reduce((sum,x)=>sum+x.value,0);
 if(!total)return null;
 const rows=items.slice(0,3);
 if(items.length>3)rows.push({name:'기타',value:items.slice(3).reduce((sum,x)=>sum+x.value,0)});
 const colors=['#276aff','#18b697','#8969ed','#96a5bb'];
 return <View style={{backgroundColor:'white',borderRadius:18,padding:17,marginBottom:14,gap:13}}>
 <Text style={{fontWeight:'800',fontSize:16,color:'#18283e'}}>평가액 비중</Text>
 <View style={{flexDirection:'row',borderRadius:8,height:13,overflow:'hidden'}}>{rows.map((r,i)=><View key={i} style={{backgroundColor:colors[i],flex:r.value}}/>)}</View>
 <View style={{flexDirection:'row',flexWrap:'wrap',gap:10}}>{rows.map((r,i)=><Text key={i} style={{color:'#40516a',fontSize:13,flexShrink:1}}><Text style={{color:colors[i]}}>● </Text>{r.name} {(r.value/total*100).toFixed(1)}%</Text>)}</View></View>
}
