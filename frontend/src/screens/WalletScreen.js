import React, { useCallback, useRef, useState } from 'react';
import { useFocusEffect } from '@react-navigation/native';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  KeyboardAvoidingView,
  ScrollView,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Ionicons } from '../components/Clay';
import { walletAPI } from '../services/api';
import { useAuth } from '../contexts/AuthContext';
import { REAL_MONEY_ENABLED } from '../config';

const notify = (title, message) =>
  Platform.OS === 'web' ? window.alert(`${title}\n${message}`) : Alert.alert(title, message);
const number = (value) => Number(value || 0).toLocaleString('ko-KR');
const txMeta = {
  deposit: ['현금에서 PO로', 'arrow-down', '#15A06D', '#EAF8F3'],
  withdraw: ['환전 신청', 'arrow-up', '#F06D55', '#FFF0ED'],
  buy: ['사람 주식 매수', 'add', '#7656D6', '#F2EEFF'],
  sell: ['사람 주식 매도', 'remove', '#2F6BFF', '#EAF1FF'],
  dividend: ['응원 보상', 'gift', '#E89A24', '#FFF6E8'],
  transfer: ['PO 송금', 'paper-plane', '#2F6BFF', '#EAF1FF'],
};

export default function WalletScreen({ navigation, route }) {
  const ledger = route.params?.ledger === true;
  const openLedger = () => navigation.push('Wallet', { ledger: true });
  const { isAuthenticated } = useAuth();
  const [balance, setBalance] = useState(0);
  const [available, setAvailable] = useState(0);
  const [reserved, setReserved] = useState(0);
  const [funded, setFunded] = useState({});
  const [requestId, setRequestId] = useState('');
  const openSheet = (mode) => {
    if (funded.blocked)
      return notify('원장 확인 중', '확인 전까지 전환과 환전이 보류돼요. 추가 납부는 없어요.');
    setRequestId(Date.now().toString(36) + '-' + Math.random().toString(36).slice(2));
    setModalType(mode);
  };
  const {
    withdrawablePO: paidPO = 0,
    pendingPO = 0,
    krwPerPO = 100,
    minPO = 100,
    feePercent = 10,
    history = [],
  } = funded;
  const [cash, setCash] = useState(0);
  const [transactions, setTransactions] = useState([]);
  const [total, setTotal] = useState(0);
  const [paging, setPaging] = useState(false);
  const [pageError, setPageError] = useState(false);
  const pageLock = useRef(false);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [modalType, setModalType] = useState(null);
  const [amount, setAmount] = useState('');
  const [bankName, setBankName] = useState('');
  const [accountNumber, setAccountNumber] = useState('');
  const [accountHolder, setAccountHolder] = useState('');
  const [processing, setProcessing] = useState(false);

  const revision = useRef(0);
  const load = useCallback(async () => {
    const version = ++revision.current;
    setPageError(false);
    if (!isAuthenticated) {
      setLoading(false);
      return;
    }
    try {
      const [balanceRes, txRes] = await Promise.all([
        ledger ? null : walletAPI.getBalance(),
        walletAPI.getTransactions({ limit: ledger ? 20 : 5 }),
      ]);
      if (version !== revision.current) return;
      if (!Array.isArray(txRes.data.transactions)) throw new Error('Invalid history');
      setTransactions(txRes.data.transactions);
      setTotal(txRes.data.pagination?.total ?? txRes.data.transactions.length);
      if (ledger) {
        setError('');
        return;
      }
      const { totalBalance, availableBalance, reservedBalance } = balanceRes.data;
      if (![totalBalance, availableBalance, reservedBalance].every(Number.isFinite)) throw new Error('Invalid wallet response');
      setBalance(totalBalance);
      setAvailable(availableBalance);
      setReserved(reservedBalance);
      setCash(Number(balanceRes.data.cashBalance || 0));
      setFunded(balanceRes.data.funded || {});
      setError('');
    } catch (e) {
      if (version === revision.current) setError('지갑 정보를 불러오지 못했어요.');
    } finally {
      if (version === revision.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [isAuthenticated, ledger]);
  const more = async () => {
    if (pageLock.current || refreshing) return;
    const version = revision.current;
    pageLock.current = true;
    setPaging(true);
    setPageError(false);
    try {
      const { data } = await walletAPI.getTransactions({ limit: 20, offset: transactions.length });
      if (version !== revision.current) return;
      const seen = new Set(transactions.map(item => item.id));
      const rows = data.transactions.filter(item => !seen.has(item.id));
      if (rows.length !== data.transactions.length || !rows.length) throw new Error('History changed');
      setTransactions(previous => previous.concat(rows));
      setTotal(data.pagination.total);
    } catch {
      if (version === revision.current) setPageError(true);
    } finally {
      pageLock.current = false;
      setPaging(false);
    }
  };
  useFocusEffect(useCallback(() => {
    load();
    return () => { revision.current++; };
  }, [load]));
  const refresh = useCallback(() => {
    setRefreshing(true);
    load();
  }, [load]);

  const resetSheet = () => {
    setModalType(null);
    setAmount('');
    setBankName('');
    setAccountNumber('');
    setAccountHolder('');
  };
  const gross = Number(amount) * krwPerPO;
  const fee = Math.floor((gross * feePercent) / 100);
  const closeSheet = () => {
    if (!processing) resetSheet();
  };
  const submit = async () => {
    if (processing) return;
    if (modalType === 'withdraw') {
      if (Number(amount) < minPO)
        return notify('최소 환전 금액', number(minPO) + ' PO부터 신청할 수 있어요.');
      if (!bankName.trim() || !accountHolder.trim() || !accountNumber)
        return notify('계좌를 확인해 주세요', '은행명, 계좌번호, 예금주를 모두 입력해 주세요.');
    }
    const value = Number(amount);
    if (!Number.isSafeInteger(value) || value <= 0)
      return notify('금액을 확인해주세요', '1 PO 이상의 정수 금액을 입력해주세요.');
    if (modalType === 'deposit' && gross > cash)
      return notify('결제 원금이 부족해요', '보너스와 가상 PO는 유료 PO로 바꿀 수 없어요.');
    if (modalType === 'withdraw' && value > paidPO)
      return notify('유료 PO가 부족해요', `현재 ${number(paidPO)} PO까지 신청할 수 있어요.`);
    setProcessing(true);
    try {
      if (modalType === 'deposit') await walletAPI.deposit(value, requestId);
      else
        await walletAPI.withdraw(value, {
          requestId,
          bankName: bankName.trim(),
          accountNumber,
          accountHolder: accountHolder.trim(),
        });
      notify(
        '신청을 완료했어요',
        modalType === 'deposit'
          ? `${number(value)} PO로 전환했어요.`
          : `${number(value)} PO 환전을 접수했어요.`,
      );
      resetSheet();
      load();
    } catch (e) {
      notify(
        '처리하지 못했어요',
        e.response?.data?.error || e.response?.data?.message || '잠시 후 다시 시도해주세요.',
      );
    } finally {
      setProcessing(false);
    }
  };

  if (!isAuthenticated)
    return (
      <SafeAreaView style={styles.safe}>
        <View style={styles.guest}>
          <View style={styles.guestIcon}>
            <Ionicons name="wallet" size={34} color="#2F6BFF" />
          </View>
          <Text style={styles.guestTitle}>내 자산을 한눈에</Text>
          <Text style={styles.guestText}>
            로그인하면 PO와 보유한 사람,{`\n`}모든 거래 흐름을 이어서 볼 수 있어요.
          </Text>
          <Pressable style={styles.primary} onPress={() => navigation.navigate('Login')}>
            <Text style={styles.primaryText}>로그인</Text>
          </Pressable>
        </View>
      </SafeAreaView>
    );
  if (loading)
    return (
      <SafeAreaView style={styles.safe}>
        <View style={styles.center}>
          <ActivityIndicator color="#2F6BFF" />
        </View>
      </SafeAreaView>
    );

  const renderTransaction = ({ item }) => {
    const [fallback, icon, color, tint] = txMeta[item.type] || [
      'PO 변동',
      'swap-horizontal',
      '#59687C',
      '#EFF3F8',
    ];
    const positive = Number(item.amount) > 0;
    if (ledger) {
      const date = new Date(item.createdAt || item.created_at);
      const when = date.toLocaleString('ko-KR', {
        year: '2-digit', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
      });
      return (
        <View style={styles.ledgerRow} accessible>
          <View style={styles.ledgerLine}>
            <Text style={styles.ledgerName}>{item.description || fallback}</Text>
            <Text style={[styles.ledgerAmount, positive && { color: '#087650' }]}>
              {positive ? '+' : ''}{number(item.amount)} PO
            </Text>
          </View>
          <View style={styles.ledgerLine}>
            <Text style={styles.ledgerDetail}>{when}</Text>
            {item.balanceAfter != null && <Text style={styles.ledgerDetail}>거래 후 {number(item.balanceAfter)} PO</Text>}
          </View>
        </View>
      );
    }
    return (
      <View style={styles.txRow}>
        <View style={[styles.txIcon, { backgroundColor: tint }]}>
          <Ionicons name={icon} size={18} color={color} />
        </View>
        <View style={styles.txCopy}>
          <Text style={styles.txTitle}>{item.description || fallback}</Text>
          <Text style={styles.txDate}>
            {new Date(item.createdAt || item.created_at).toLocaleDateString('ko-KR', {
              month: 'long',
              day: 'numeric',
            })}
          </Text>
        </View>
        <Text style={[styles.txAmount, { color: positive ? '#15A06D' : '#273447' }]}>
          {positive ? '+' : Number(item.amount) < 0 ? '-' : ''}
          {number(Math.abs(Number(item.amount || 0)))} PO
        </Text>
      </View>
    );
  };

  return (
    <SafeAreaView style={styles.safe}>
      <View style={styles.shell}>
        <View style={styles.header}>
          <Pressable accessibilityRole="button" accessibilityLabel="뒤로 가기" testID="wallet-back" style={styles.headerButton} onPress={() => navigation.goBack()}>
            <Ionicons name="arrow-back" size={22} color="#273447" />
          </Pressable>
          <Text style={styles.headerTitle}>{ledger ? 'PO 전체 내역' : '내 지갑'}</Text>
          {ledger ? <View style={styles.headerButton} /> : <Pressable accessibilityRole="button" accessibilityLabel="PO 전체 내역" style={styles.headerButton} onPress={openLedger}>
            <Ionicons name="receipt-outline" size={21} color="#273447" />
          </Pressable>}
        </View>
        {error ? (
          <View style={styles.center}>
            <Text accessibilityRole="alert" style={styles.errorText}>{error}</Text>
            <Pressable accessibilityRole="button" style={styles.primary} onPress={refresh} disabled={refreshing}>
              <Text style={styles.primaryText}>{refreshing ? '조회 중…' : '지갑 다시 불러오기'}</Text>
            </Pressable>
          </View>
        ) : <FlatList
          data={transactions}
          renderItem={renderTransaction}
          keyExtractor={(item, index) => String(item.id || index)}
          showsVerticalScrollIndicator={false}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor="#2F6BFF" />}
          contentContainerStyle={styles.page}
          ListHeaderComponent={ledger ? (
            <View style={styles.sectionHead}>
              <Text style={styles.sectionTitle}>전체 {number(total)}건</Text>
              <Pressable accessibilityRole="button" onPress={() => navigation.navigate('TransactionHistory')}>
                <Text style={styles.more}>주식 매매 내역</Text>
              </Pressable>
            </View>
          ) :
            <>
              <View style={styles.balanceCard}>
                <View style={styles.cardGlow} />
                <Text style={styles.balanceLabel}>{'모의 거래용 PO'}</Text>
                <Text style={styles.balanceValue}>
                  {number(balance)} <Text style={styles.balanceUnit}>PO</Text>
                </Text>
                <View style={styles.balanceLine} />
                <View style={styles.breakdown}>
                  <View>
                    <Text style={styles.breakLabel}>사용 가능</Text>
                    <Text style={styles.breakValue}>{number(available)} PO</Text>
                  </View>
                  <View>
                    <Text style={styles.breakLabel}>주문 예약</Text>
                    <Text style={styles.breakValue}>{number(reserved)} PO</Text>
                  </View>
                  {REAL_MONEY_ENABLED && (
                    <View>
                      <Text style={styles.breakLabel}>결제 원금</Text>
                      <Text style={styles.breakValue}>{number(cash)}원</Text>
                    </View>
                  )}
                </View>
              </View>
              {REAL_MONEY_ENABLED && (
                <View
                  style={{ padding: 18, marginTop: 12, gap: 9, backgroundColor: 'white', borderRadius: 18 }}
                >
                  <Text style={{ fontSize: 15, fontWeight: '700' }}>환전 가능한 유료 PO</Text>
                  <Text style={{ fontSize: 25, fontWeight: '800', color: '#195ede' }}>
                    {number(paidPO)} PO
                  </Text>
                  <Text>
                    환전 대기 {number(pendingPO)} PO · 1 유료 PO = {number(krwPerPO)}원
                  </Text>
                  <Text style={{ fontSize: 13, lineHeight: 20, color: '#566780' }}>
                    확인된 결제 원금만 전환할 수 있어요. 가입 보상과 모의 거래 수익, 인물 리워드로는 출금할 수
                    없어요.
                  </Text>
                  {funded.blocked && (
                    <Text style={{ color: '#ac4a24' }}>
                      원장 확인 중 · 유료 {number(funded.paidPO)} PO 보류 · 추가 납부 없음
                    </Text>
                  )}
                  {funded.requests?.map((r) => (
                    <Text key={r.id} style={{ fontWeight: '700', color: '#205de3' }}>
                      {
                        { PENDING: '승인 대기', APPROVED: '은행 지급 대기', PROCESSING: '은행 처리 중' }[
                          r.status
                        ]
                      }{' '}
                      · {number(r.amount)} PO → {number(r.netAmount)}원
                    </Text>
                  ))}
                  {history.map((item) => (
                    <Text key={item.id} style={{ fontSize: 13, color: '#53647b' }}>
                      {new Date(item.createdAt).toLocaleDateString('ko-KR')} ·{' '}
                      {
                        {
                          payment: '결제 원금',
                          convert: '유료 PO 전환',
                          hold: '환전 예약',
                          release: '지급 거절 · 전액 반환',
                          complete: '지급 완료',
                        }[item.kind]
                      }{' '}
                      ·{' '}
                      {item.kind === 'payment' || item.kind === 'complete'
                        ? number(item.cashKRW || item.outKRW) + '원'
                        : number(Math.abs(item.paidPO)) + ' PO'}
                    </Text>
                  ))}
                </View>
              )}
              <View style={styles.actions}>
                {(REAL_MONEY_ENABLED
                  ? [
                      ['add-circle', '현금 충전', () => navigation.navigate('Charge')],
                      ['repeat', 'PO 전환', () => openSheet('deposit')],
                      ['paper-plane', '송금', () => navigation.navigate('Transfer')],
                      ['cash', '환전', () => openSheet('withdraw')],
                    ]
                  : [
                      ['calendar', 'PO 받기', () => navigation.navigate('Attendance')],
                      ['paper-plane', 'PO 보내기', () => navigation.navigate('Transfer')],
                      ['trophy', '대회', () => navigation.navigate('Competition')],
                      ['help-circle', '이용 안내', () => navigation.navigate('POCharge')],
                    ]
                ).map(([icon, label, action]) => (
                  <Pressable key={label} style={styles.action} onPress={action}>
                    <View style={styles.actionIcon}>
                      <Ionicons name={icon} size={21} color="#2F6BFF" />
                    </View>
                    <Text style={styles.actionText}>{label}</Text>
                  </Pressable>
                ))}
              </View>
              <View style={styles.sectionHead}>
                <Text style={styles.sectionTitle}>최근 PO 내역</Text>
                <Pressable accessibilityRole="button" onPress={openLedger}>
                  <Text style={styles.more}>전체보기</Text>
                </Pressable>
              </View>
            </>
          }
          ListEmptyComponent={
            <View style={styles.empty}>
              <Ionicons name="receipt-outline" size={34} color="#B7C0CC" />
              <Text style={styles.emptyTitle}>아직 모의 거래 내역이 없어요</Text>
              <Text style={styles.emptyText}>첫 번째 사람을 발견하거나 출석하고 PO를 받아보세요.</Text>
            </View>
          }
          ListFooterComponent={ledger && transactions.length < total ? (
            <Pressable accessibilityRole="button" style={styles.primary} disabled={paging || refreshing}
              onPress={pageError ? refresh : more}>
              <Text style={styles.primaryText}>{paging || refreshing ? '조회 중…' : pageError ? '내역 처음부터 새로고침' : '이전 내역 더 보기'}</Text>
            </Pressable>
          ) :
            <Text style={styles.notice}>
              {REAL_MONEY_ENABLED
                ? '지급이 거절되면 예약한 유료 PO가 돌아와요. 별도 납부는 없어요.'
                : 'PO는 가상 거래용 포인트이며 현금·실물 자산으로 교환되지 않습니다.'}
            </Text>
          }
        />}

        <Modal visible={!!modalType} transparent animationType="slide" onRequestClose={closeSheet}>
          <KeyboardAvoidingView
            style={styles.overlay}
            behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          >
            <Pressable accessibilityLabel="닫기" onPress={closeSheet} style={StyleSheet.absoluteFill} />
            <View style={styles.sheet}>
              <ScrollView keyboardShouldPersistTaps="handled">
                <Pressable onPress={closeSheet} style={{ padding: 12, alignSelf: 'flex-end' }}>
                  <Text>닫기</Text>
                </Pressable>
                <View style={styles.handle} />
                <View style={styles.sheetIcon}>
                  <Ionicons name={modalType === 'deposit' ? 'repeat' : 'cash'} size={23} color="#2F6BFF" />
                </View>
                <Text style={styles.sheetTitle}>
                  {modalType === 'deposit' ? '원금을 유료 PO로 바꿀까요?' : 'PO를 현금으로 바꿀까요?'}
                </Text>
                <Text style={styles.sheetSub}>
                  {modalType === 'deposit'
                    ? `결제 원금 ${number(cash)}원 · 전환에 필요한 금액 ${number(gross)}원`
                    : `환전 가능 ${number(paidPO)} PO · 최소 ${number(minPO)} PO`}
                </Text>
                <Text style={styles.label}>금액</Text>
                <View style={styles.amountWrap}>
                  <TextInput
                    style={styles.amountInput}
                    value={amount}
                    maxLength={12}
                    onChangeText={(v) => setAmount(v.replace(/\D/g, ''))}
                    keyboardType="number-pad"
                    placeholder="0"
                    placeholderTextColor="#B0B8C1"
                  />
                  <Text style={styles.amountUnit}>PO</Text>
                </View>
                {modalType === 'withdraw' && (
                  <>
                    <View
                      style={{
                        backgroundColor: '#edf4ff',
                        borderRadius: 14,
                        padding: 15,
                        gap: 8,
                        marginTop: 12,
                      }}
                    >
                      <Text>
                        환전 수수료 {feePercent}% · {number(fee)}원
                      </Text>
                      <Text style={{ fontWeight: '800', fontSize: 17, color: '#205de3' }}>
                        {Number(amount) >= minPO && Number(amount) <= paidPO
                          ? '예상 입금액 ' + number(gross - fee) + '원'
                          : Number(amount) > paidPO
                            ? '환전 가능한 유료 PO를 초과했어요'
                            : number(minPO) + ' PO부터 신청 가능해요'}
                      </Text>
                    </View>
                    <Text style={styles.label}>받을 계좌</Text>
                    <TextInput
                      style={styles.sheetInput}
                      value={bankName}
                      onChangeText={setBankName}
                      placeholder="은행명"
                      placeholderTextColor="#B0B8C1"
                    />
                    <TextInput
                      style={styles.sheetInput}
                      value={accountNumber}
                      keyboardType="number-pad"
                      onChangeText={(v) => setAccountNumber(v.replace(/\D/g, ''))}
                      placeholder="계좌번호"
                      placeholderTextColor="#B0B8C1"
                    />
                    <TextInput
                      style={styles.sheetInput}
                      value={accountHolder}
                      onChangeText={setAccountHolder}
                      placeholder="예금주"
                      placeholderTextColor="#B0B8C1"
                    />
                  </>
                )}
                <Pressable
                  style={[styles.primary, processing && { opacity: 0.55 }]}
                  disabled={processing}
                  onPress={submit}
                >
                  {processing ? (
                    <ActivityIndicator color="#FFFFFF" />
                  ) : (
                    <Text style={styles.primaryText}>
                      {modalType === 'deposit' ? 'PO로 전환하기' : '환전 신청하기'}
                    </Text>
                  )}
                </Pressable>
              </ScrollView>
            </View>
          </KeyboardAvoidingView>
        </Modal>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#F6F8FB' },
  shell: { flex: 1, width: '100%', maxWidth: 680, alignSelf: 'center' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  header: {
    height: 64,
    paddingHorizontal: 13,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#FFFFFF',
  },
  headerButton: { width: 42, height: 42, alignItems: 'center', justifyContent: 'center' },
  headerTitle: { color: '#202B3C', fontSize: 16, fontWeight: '900' },
  page: { padding: 16, paddingBottom: 38 },
  balanceCard: {
    minHeight: 209,
    borderRadius: 28,
    backgroundColor: '#172640',
    padding: 22,
    overflow: 'hidden',
  },
  cardGlow: {
    position: 'absolute',
    width: 190,
    height: 190,
    borderRadius: 95,
    backgroundColor: 'rgba(70,120,255,0.17)',
    right: -60,
    top: -85,
  },
  balanceLabel: { color: '#91A2BB', fontSize: 12, fontWeight: '700' },
  balanceValue: { color: '#FFFFFF', fontSize: 32, fontWeight: '900', letterSpacing: -0.7, marginTop: 8 },
  balanceUnit: { color: '#91B0F4', fontSize: 15 },
  balanceLine: { height: 1, backgroundColor: 'rgba(255,255,255,0.09)', marginVertical: 22 },
  breakdown: { flexDirection: 'row', justifyContent: 'space-between' },
  breakLabel: { color: '#8293AD', fontSize: 12 },
  breakValue: { color: '#E8EEF8', fontSize: 12, fontWeight: '800', marginTop: 6 },
  actions: {
    flexDirection: 'row',
    backgroundColor: '#FFFFFF',
    borderRadius: 24,
    paddingVertical: 16,
    justifyContent: 'space-around',
    marginTop: 12,
  },
  action: { alignItems: 'center', minWidth: 68 },
  actionIcon: {
    width: 42,
    height: 42,
    borderRadius: 15,
    backgroundColor: '#EDF3FF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionText: { color: '#59687C', fontSize: 12, fontWeight: '700', marginTop: 7 },
  sectionHead: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 29,
    marginBottom: 10,
    paddingHorizontal: 3,
  },
  sectionTitle: { color: '#273447', fontSize: 18, fontWeight: '900' },
  more: { color: '#7A8799', fontSize: 12, fontWeight: '700' },
  ledgerRow: { padding: 15, borderRadius: 16, backgroundColor: '#FFF', marginBottom: 8, gap: 8 },
  ledgerLine: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: 6, alignItems: 'baseline' },
  ledgerName: { color: '#243349', fontWeight: '700', fontSize: 15, flexShrink: 1 },
  ledgerAmount: { color: '#19243A', fontSize: 16, fontWeight: '800', fontVariant: ['tabular-nums'] },
  ledgerDetail: { color: '#53647B', fontSize: 12, lineHeight: 18 },
  txRow: {
    minHeight: 75,
    paddingHorizontal: 15,
    backgroundColor: '#FFFFFF',
    flexDirection: 'row',
    alignItems: 'center',
    borderBottomWidth: 1,
    borderBottomColor: '#F0F2F5',
  },
  txIcon: { width: 40, height: 40, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  txCopy: { flex: 1, marginLeft: 11 },
  txTitle: { color: '#273447', fontSize: 13, fontWeight: '800' },
  txDate: { color: '#69788e', fontSize: 12, marginTop: 4 },
  txAmount: { fontSize: 12, fontWeight: '900' },
  empty: { alignItems: 'center', backgroundColor: '#FFFFFF', borderRadius: 22, paddingVertical: 40 },
  emptyTitle: { color: '#536071', fontSize: 14, fontWeight: '800', marginTop: 12 },
  emptyText: { color: '#9AA4B2', fontSize: 12, marginTop: 5 },
  notice: { color: '#69788e', fontSize: 12, lineHeight: 15, textAlign: 'center', marginTop: 18 },
  error: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#FFF4F1',
    borderRadius: 16,
    padding: 13,
    marginTop: 12,
  },
  errorText: { color: '#7F3427', fontSize: 16, marginBottom: 16 },
  retry: { color: '#F06D55', fontSize: 12, fontWeight: '800' },
  overlay: { flex: 1, backgroundColor: 'rgba(18,25,38,0.48)', justifyContent: 'flex-end' },
  sheet: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 30,
    borderTopRightRadius: 30,
    paddingHorizontal: 22,
    paddingTop: 12,
    paddingBottom: 30,
    maxHeight: '88%',
  },
  handle: {
    width: 38,
    height: 4,
    borderRadius: 2,
    backgroundColor: '#D8DDE5',
    alignSelf: 'center',
    marginBottom: 20,
  },
  sheetIcon: {
    width: 47,
    height: 47,
    borderRadius: 16,
    backgroundColor: '#EAF1FF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  sheetTitle: { color: '#182335', fontSize: 23, fontWeight: '900', letterSpacing: -0.5, marginTop: 17 },
  sheetSub: { color: '#7A8799', fontSize: 12, lineHeight: 19, marginTop: 8, marginBottom: 22 },
  label: { color: '#536071', fontSize: 12, fontWeight: '800', marginBottom: 8, marginTop: 10 },
  amountWrap: {
    height: 60,
    borderRadius: 17,
    backgroundColor: '#F3F5F8',
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 17,
  },
  amountInput: { flex: 1, fontSize: 23, fontWeight: '800', color: '#202B3C' },
  amountUnit: { color: '#7A8799', fontSize: 13, fontWeight: '800' },
  sheetInput: {
    height: 53,
    borderRadius: 15,
    backgroundColor: '#F3F5F8',
    paddingHorizontal: 16,
    marginBottom: 9,
    fontSize: 16,
    color: '#273447',
  },
  primary: {
    height: 57,
    borderRadius: 18,
    backgroundColor: '#2767ec',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 18,
  },
  primaryText: { color: '#FFFFFF', fontSize: 16, fontWeight: '800' },
  guest: {
    flex: 1,
    maxWidth: 500,
    width: '100%',
    alignSelf: 'center',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 24,
  },
  guestIcon: {
    width: 82,
    height: 82,
    borderRadius: 28,
    backgroundColor: '#EAF1FF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  guestTitle: { color: '#182335', fontSize: 25, fontWeight: '900', marginTop: 22 },
  guestText: { color: '#7A8799', fontSize: 13, lineHeight: 21, textAlign: 'center', marginTop: 10 },
});
