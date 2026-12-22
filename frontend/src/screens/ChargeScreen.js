import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  TextInput,
  Alert,
  ScrollView,
  ActivityIndicator,
  Platform,
  Linking,
  AppState
} from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import api from '../api/client';

const ChargeScreen = ({ navigation }) => {
  const [balance, setBalance] = useState(0);
  const [selectedAmount, setSelectedAmount] = useState(null);
  const [customAmount, setCustomAmount] = useState('');
  const [loading, setLoading] = useState(false);
  const [loadingBalance, setLoadingBalance] = useState(true);

  // 충전 옵션 (금액, 보너스율)
  const chargeOptions = [
    { amount: 1000, bonus: 0, label: '1,000원' },
    { amount: 5000, bonus: 5, label: '5,000원', badgeText: '+5%' },
    { amount: 10000, bonus: 10, label: '10,000원', badgeText: '+10%' },
    { amount: 30000, bonus: 15, label: '30,000원', badgeText: '+15%' },
    { amount: 50000, bonus: 20, label: '50,000원', badgeText: '+20%' }
  ];

  useFocusEffect(React.useCallback(() => { fetchBalance(); }, []));
  useEffect(() => {
    const listener = AppState.addEventListener('change', state => { if (state === 'active') fetchBalance(); });
    return () => listener.remove();
  }, []);

  const fetchBalance = async () => {
    try {
      setLoadingBalance(true);
      const response = await api.get('/payment/my-balance');
      if (response.data.success) {
        setBalance(response.data.balance);
      }
    } catch (error) {
      console.error('잔액 조회 실패:', error);
    } finally {
      setLoadingBalance(false);
    }
  };

  const calculateBonus = (amount) => {
    let bonusRate = 0;
    if (amount >= 50000) bonusRate = 0.20;
    else if (amount >= 30000) bonusRate = 0.15;
    else if (amount >= 10000) bonusRate = 0.10;
    else if (amount >= 5000) bonusRate = 0.05;

    const bonusAmount = Math.floor(amount * bonusRate);
    const totalAmount = amount + bonusAmount;

    return { bonusAmount, totalAmount, bonusRate: bonusRate * 100 };
  };

  const handleAmountSelect = (amount) => {
    setSelectedAmount(amount);
    setCustomAmount('');
  };

  const handleCustomAmountChange = (text) => {
    // 숫자만 입력 가능
    const numericValue = text.replace(/[^0-9]/g, '');
    setCustomAmount(numericValue);
    setSelectedAmount(null);
  };

  const getSelectedAmount = () => {
    if (customAmount && parseInt(customAmount) > 0) {
      return parseInt(customAmount);
    }
    return selectedAmount;
  };

  const handleCharge = async () => {
    const amount = getSelectedAmount();

    if (!amount || amount < 1000) {
      Alert.alert('알림', '최소 충전 금액은 1,000원입니다.');
      return;
    }

    if (amount > 1000000) {
      Alert.alert('알림', '최대 충전 금액은 1,000,000원입니다.');
      return;
    }

    try {
      setLoading(true);

      // 1. 충전 요청 (주문 생성)
      const requestResponse = await api.post('/payment/charge/request', { amount, platform: Platform.OS === 'web' ? 'web' : 'native' });

      if (!requestResponse.data.success) {
        Alert.alert('오류', requestResponse.data.error || '충전 요청 실패');
        return;
      }

      const { checkoutUrl } = requestResponse.data;
      if (Platform.OS === 'web') window.location.assign(checkoutUrl);
      else await Linking.openURL(checkoutUrl);
    } catch (error) {
      console.error('충전 오류:', error);
      const message = error.response?.data?.error || '충전 요청 중 오류가 발생했습니다.';
      if (Platform.OS === 'web') window.alert(message); else Alert.alert('오류', message);
    } finally {
      setLoading(false);
    }
  };

  const renderAmountOption = (option) => {
    const isSelected = selectedAmount === option.amount;
    const bonus = calculateBonus(option.amount);

    return (
      <TouchableOpacity
        key={option.amount}
        style={[
          styles.amountOption,
          isSelected && styles.amountOptionSelected
        ]}
        onPress={() => handleAmountSelect(option.amount)}
      >
        <Text style={[
          styles.amountLabel,
          isSelected && styles.amountLabelSelected
        ]}>
          {option.label}
        </Text>
        {option.bonus > 0 && (
          <View style={styles.bonusBadge}>
            <Text style={styles.bonusBadgeText}>{option.badgeText}</Text>
          </View>
        )}
        {bonus.bonusAmount > 0 && (
          <Text style={[
            styles.totalAmountText,
            isSelected && styles.totalAmountTextSelected
          ]}>
            전환 가능 원금 {option.amount.toLocaleString()}원
          </Text>
        )}
      </TouchableOpacity>
    );
  };

  const selectedAmountValue = getSelectedAmount();
  const bonus = selectedAmountValue ? calculateBonus(selectedAmountValue) : null;

  return (
    <ScrollView style={styles.container}>
      {/* 잔액 카드 */}
      <View style={styles.balanceCard}>
        <Text style={styles.balanceLabel}>현재 잔액</Text>
        {loadingBalance ? (
          <ActivityIndicator size="large" color="#007AFF" />
        ) : (
          <Text style={styles.balanceAmount}>{balance.toLocaleString()}원</Text>
        )}
      </View>

      {/* 충전 금액 선택 */}
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>충전 금액 선택</Text>
        <View style={styles.amountGrid}>
          {chargeOptions.map(option => renderAmountOption(option))}
        </View>
      </View>

      {/* 직접 입력 */}
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>직접 입력</Text>
        <TextInput
          style={[
            styles.customInput,
            customAmount && styles.customInputActive
          ]}
          placeholder="금액 입력 (최소 1,000원)"
          keyboardType="numeric"
          value={customAmount}
          onChangeText={handleCustomAmountChange}
        />
        {customAmount && parseInt(customAmount) >= 1000 && (
          <View style={styles.customAmountInfo}>
            <Text style={styles.customAmountText}>
              충전 금액: {parseInt(customAmount).toLocaleString()}원
            </Text>
            {bonus && bonus.bonusAmount > 0 && (
              <>
                <Text style={styles.customBonusText}>
                  보너스: +{bonus.bonusAmount.toLocaleString()}원 ({bonus.bonusRate}%)
                </Text>
                <Text style={styles.customTotalText}>
                  전환 가능 원금 {selectedAmountValue.toLocaleString()}원
                </Text>
              </>
            )}
          </View>
        )}
      </View>

      {/* 결제 정보 요약 */}
      {selectedAmountValue && bonus && (
        <View style={styles.summaryCard}>
          <Text style={styles.summaryTitle}>결제 정보</Text>
          <View style={styles.summaryRow}>
            <Text style={styles.summaryLabel}>충전 금액</Text>
            <Text style={styles.summaryValue}>{selectedAmountValue.toLocaleString()}원</Text>
          </View>
          {bonus.bonusAmount > 0 && (
            <View style={styles.summaryRow}>
              <Text style={styles.summaryLabel}>보너스 ({bonus.bonusRate}%, 전환·출금 불가)</Text>
              <Text style={styles.summaryBonus}>+{bonus.bonusAmount.toLocaleString()}원</Text>
            </View>
          )}
          <View style={[styles.summaryRow, styles.summaryRowTotal]}>
            <Text style={styles.summaryLabelTotal}>전환 가능 원금</Text>
            <Text style={styles.summaryValueTotal}>{selectedAmountValue.toLocaleString()}원</Text>
          </View>
        </View>
      )}

      {/* 결제 수단 안내 */}
      <View style={styles.paymentMethodsCard}>
        <Text style={styles.paymentMethodsTitle}>사용 가능한 결제 수단</Text>
        <View style={styles.paymentMethodsGrid}>
          <Text style={styles.paymentMethod}>💳 신용카드</Text>
          <Text style={styles.paymentMethod}>🏦 계좌이체</Text>
          <Text style={styles.paymentMethod}>💙 토스페이</Text>
          <Text style={styles.paymentMethod}>💚 네이버페이</Text>
          <Text style={styles.paymentMethod}>💛 카카오페이</Text>
          <Text style={styles.paymentMethod}>📱 간편결제</Text>
        </View>
      </View>

      {/* 충전 버튼 */}
      <TouchableOpacity
        style={[
          styles.chargeButton,
          (!selectedAmountValue || loading) && styles.chargeButtonDisabled
        ]}
        onPress={handleCharge}
        disabled={!selectedAmountValue || loading}
      >
        {loading ? (
          <ActivityIndicator color="#FFF" />
        ) : (
          <Text style={styles.chargeButtonText}>
            {selectedAmountValue
              ? `${selectedAmountValue.toLocaleString()}원 충전하기`
              : '금액을 선택해주세요'
            }
          </Text>
        )}
      </TouchableOpacity>

      {/* 거래 내역 버튼 */}
      <TouchableOpacity
        style={styles.historyButton}
        onPress={() => navigation.navigate('PaymentHistory')}
      >
        <Text style={styles.historyButtonText}>거래 내역 보기</Text>
      </TouchableOpacity>

      {/* 안내사항 */}
      <View style={styles.noticeCard}>
        <Text style={styles.noticeTitle}>💡 안내사항</Text>
        <Text style={styles.noticeText}>• 충전 금액에 따라 최대 20% 보너스가 제공됩니다</Text>
        <Text style={styles.noticeText}>• 결제는 토스페이먼츠를 통해 안전하게 처리됩니다</Text>
        <Text style={styles.noticeText}>• 테스트 모드에서는 실제 결제가 이루어지지 않습니다</Text>
        <Text style={styles.noticeText}>• 환불은 고객센터를 통해 요청하실 수 있습니다</Text>
      </View>

      <View style={{ height: 40 }} />
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#f3f5f8'
  },
  balanceCard: {
    backgroundColor: '#2767ec',
    margin: 16,
    padding: 24,
    borderRadius: 16,
    alignItems: 'center'
  },
  balanceLabel: {
    fontSize: 14,
    color: '#FFF',
    opacity: 0.8,
    marginBottom: 8
  },
  balanceAmount: {
    fontSize: 32,
    fontWeight: 'bold',
    color: '#FFF'
  },
  section: {
    marginHorizontal: 16,
    marginBottom: 24
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: 'bold',
    color: '#243248',
    marginBottom: 12
  },
  amountGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between'
  },
  amountOption: {
    width: '48%',
    backgroundColor: '#FFF',
    padding: 16,
    borderRadius: 12,
    marginBottom: 12,
    borderWidth: 2,
    borderColor: '#e2e8f0',
    position: 'relative'
  },
  amountOptionSelected: {
    borderColor: '#2767ec',
    backgroundColor: '#F0F7FF'
  },
  amountLabel: {
    fontSize: 18,
    fontWeight: 'bold',
    color: '#243248',
    marginBottom: 4
  },
  amountLabelSelected: {
    color: '#2767ec'
  },
  bonusBadge: {
    position: 'absolute',
    top: 8,
    right: 8,
    backgroundColor: '#FF3B30',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 12
  },
  bonusBadgeText: {
    color: '#FFF',
    fontSize: 12,
    fontWeight: 'bold'
  },
  totalAmountText: {
    fontSize: 12,
    color: '#53647b',
    marginTop: 4
  },
  totalAmountTextSelected: {
    color: '#2767ec'
  },
  customInput: {
    backgroundColor: '#FFF',
    padding: 16,
    borderRadius: 12,
    fontSize: 16,
    borderWidth: 2,
    borderColor: '#e2e8f0'
  },
  customInputActive: {
    borderColor: '#2767ec'
  },
  customAmountInfo: {
    marginTop: 12,
    padding: 12,
    backgroundColor: '#F0F7FF',
    borderRadius: 8
  },
  customAmountText: {
    fontSize: 14,
    color: '#243248',
    marginBottom: 4
  },
  customBonusText: {
    fontSize: 14,
    color: '#FF3B30',
    marginBottom: 4,
    fontWeight: 'bold'
  },
  customTotalText: {
    fontSize: 16,
    color: '#2767ec',
    fontWeight: 'bold'
  },
  summaryCard: {
    backgroundColor: '#FFF',
    marginHorizontal: 16,
    marginBottom: 16,
    padding: 20,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#e2e8f0'
  },
  summaryTitle: {
    fontSize: 16,
    fontWeight: 'bold',
    color: '#243248',
    marginBottom: 16
  },
  summaryRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 8
  },
  summaryLabel: {
    fontSize: 14,
    color: '#53647b'
  },
  summaryValue: {
    fontSize: 14,
    fontWeight: '600',
    color: '#243248'
  },
  summaryBonus: {
    fontSize: 14,
    fontWeight: 'bold',
    color: '#FF3B30'
  },
  summaryRowTotal: {
    marginTop: 12,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: '#e2e8f0'
  },
  summaryLabelTotal: {
    fontSize: 16,
    fontWeight: 'bold',
    color: '#243248'
  },
  summaryValueTotal: {
    fontSize: 18,
    fontWeight: 'bold',
    color: '#2767ec'
  },
  paymentMethodsCard: {
    backgroundColor: '#FFF',
    marginHorizontal: 16,
    marginBottom: 16,
    padding: 20,
    borderRadius: 16
  },
  paymentMethodsTitle: {
    fontSize: 14,
    fontWeight: 'bold',
    color: '#243248',
    marginBottom: 12
  },
  paymentMethodsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap'
  },
  paymentMethod: {
    fontSize: 13,
    color: '#53647b',
    marginRight: 16,
    marginBottom: 8
  },
  chargeButton: { minHeight: 44, justifyContent: 'center',
    backgroundColor: '#2767ec',
    marginHorizontal: 16,
    padding: 18,
    borderRadius: 12,
    alignItems: 'center',
    marginBottom: 12
  },
  chargeButtonDisabled: {
    backgroundColor: '#CCC'
  },
  chargeButtonText: {
    color: '#FFF',
    fontSize: 16,
    fontWeight: 'bold'
  },
  historyButton: {
    backgroundColor: '#FFF',
    marginHorizontal: 16,
    padding: 16,
    borderRadius: 12,
    alignItems: 'center',
    marginBottom: 16,
    borderWidth: 1,
    borderColor: '#e2e8f0'
  },
  historyButtonText: {
    color: '#2767ec',
    fontSize: 14,
    fontWeight: '600'
  },
  noticeCard: {
    backgroundColor: '#FFF9E6',
    marginHorizontal: 16,
    padding: 16,
    borderRadius: 18
  },
  noticeTitle: {
    fontSize: 14,
    fontWeight: 'bold',
    color: '#243248',
    marginBottom: 8
  },
  noticeText: {
    fontSize: 12,
    color: '#53647b',
    marginBottom: 4,
    lineHeight: 18
  }
});

export default ChargeScreen;
