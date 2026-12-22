import React, { useState, useEffect } from 'react';
import { View, Text, TextInput, Pressable, ScrollView, ActivityIndicator, Alert, Platform } from 'react-native';
import api from '../api/client';
const notify = text => Platform.OS === 'web' ? window.alert(text) : Alert.alert('환전 처리', text);
const labels = { PENDING: '승인 대기', APPROVED: '은행 지급 대기', COMPLETED: '지급 확인 완료', REJECTED: '거절·PO 반환', PROCESSING: '처리 중' };
export default function WithdrawalAdminScreen() {
  const [items, setItems] = useState([]);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [reference, setReference] = useState({});
  const [error, setError] = useState('');
  const [forms, setForms] = useState({});
  const [integrations, setIntegrations] = useState(null);
  useEffect(() => { api.get('/admin/integrations').then(({ data }) => setIntegrations(data)).catch(() => {}); }, []);
  const field = (id, key, value) => setForms(current => ({ ...current, [id]: { ...current[id], [key]: value } }));
  const runPayout = async (item, action) => {
    const run = async () => {
      setBusy(true);
      try { const { data } = await api.post(`/wallet/withdrawals/${item.id}/${action}`, forms[item.id] || {}); notify(data.message); }
      catch (e) { notify(e.response?.data?.error || '지급 요청을 처리하지 못했습니다. 결과를 조회해주세요.'); }
      finally { await load(); setBusy(false); }
    };
    if (action !== 'payout') return run();
    const message = `${item.bankInfo?.accountHolder}님에게 ${Number(item.netAmount).toLocaleString()}원 은행 지급을 요청할까요?`;
    if (Platform.OS === 'web') { if (window.confirm(message)) await run(); }
    else Alert.alert('은행 지급 요청', message, [{ text: '취소', style: 'cancel' }, { text: '지급 요청', onPress: run }]);
  };
  const load = async () => {
    setLoading(true); setError('');
    try { const { data } = await api.get('/wallet/admin/withdrawals', { params: { page } }); setItems(data.withdrawals); setTotal(data.total); }
    catch (e) { setError(e.response?.data?.error || '신청 내역을 불러오지 못했습니다'); }
    finally { setLoading(false); }
  };
  useEffect(() => { load(); }, [page]);
  const process = async (item, status) => {
    const message = status === 'COMPLETED' ? `${Number(item.netAmount).toLocaleString()}원의 실제 은행 이체를 확인했습니까?` : status === 'REJECTED' ? '신청을 거절하고 PO를 반환할까요?' : '환전을 승인하고 은행 지급 대기 상태로 변경할까요?';
    const run = async () => {
      setBusy(true);
      try { const { data } = await api.patch(`/wallet/withdrawals/${item.id}/process`, { status, payoutReference: reference[item.id], rejectionReason: reference[item.id] }); notify(data.message); await load(); }
      catch (e) { notify(e.response?.data?.error || '처리하지 못했습니다'); }
      finally { setBusy(false); }
    };
    if (Platform.OS === 'web') { if (window.confirm(message)) await run(); }
    else Alert.alert('환전 처리', message, [{ text: '취소', style: 'cancel' }, { text: '확인', onPress: run }]);
  };
  const button = (label, action, disabled = false) => <Pressable disabled={disabled || busy} onPress={action} style={{ backgroundColor: '#2767ec', padding: 12, borderRadius: 10, marginTop: 10, opacity: disabled || busy ? 0.4 : 1 }}><Text style={{ color: 'white', textAlign: 'center', fontWeight: '700' }}>{label}</Text></Pressable>;
  return <ScrollView contentContainerStyle={{ padding: 22, gap: 16, maxWidth: 700, width: '100%', alignSelf: 'center' }}>
    <Text style={{ fontSize: 24, fontWeight: '800' }}>환전 지급 관리</Text>
    <Text>승인한 신청은 수취인 인증 후 자동 지급을 요청하거나, 직접 은행에서 이체한 뒤 확인 번호를 기록할 수 있습니다.</Text>
    {integrations && <View style={{ padding: 16, backgroundColor: '#EFF6FF', borderRadius: 12 }}>
      <Text style={{ fontWeight: '800' }}>외부 서비스 연결 설정</Text>
      {integrations.checks.map(check => <View key={check.id} style={{ marginTop: 8 }}><Text>{check.label}: {check.configured ? '설정됨' : '설정 필요'}</Text>{!check.configured && <Text style={{ color: '#B42318', fontSize: 12 }}>{check.missing.join(', ')}{check.note ? ` · ${check.note}` : ''}</Text>}</View>)}
      <Text style={{ marginTop: 10, fontSize: 12 }}>{integrations.note}</Text>
    </View>}
    {!!error && <Text accessibilityRole="alert" style={{ color: '#B42318' }}>{error}</Text>}
    {loading ? <ActivityIndicator /> : items.map(item => <View key={item.id} style={{ padding: 18, borderRadius: 16, backgroundColor: 'white', borderWidth: 1, borderColor: '#E5E7EB' }}>
      <Text style={{ fontWeight: '800' }}>{item.user?.username} · {labels[item.status]}</Text>
      <Text>신청 {Number(item.amount).toLocaleString()} PO / 지급 {Number(item.netAmount).toLocaleString()}원</Text>
      <Text>{item.bankInfo?.bankName} {item.bankInfo?.accountNumber} · {item.bankInfo?.accountHolder}</Text>
      {item.bankInfo?.payoutReference && <Text>이체 확인: {item.bankInfo.payoutReference}</Text>}
      {item.bankInfo?.sellerStatus && <Text>수취인 인증: {item.bankInfo.sellerStatus}</Text>}
      {item.bankInfo?.payout && <><Text>자동 지급: {item.bankInfo.payout.status}</Text>{!!item.bankInfo.payout.lastError && <Text style={{ color: '#B42318' }}>{item.bankInfo.payout.lastError}</Text>}</>}
      {['PENDING', 'APPROVED'].includes(item.status) && integrations?.checks.find(c => c.id === 'payouts')?.configured && <View style={{ marginTop: 12 }}>
        {!item.bankInfo?.sellerRequest && <>
          <TextInput accessibilityLabel="은행 코드" placeholder="은행 코드 3자리" keyboardType="number-pad" value={forms[item.id]?.bankCode || ''} onChangeText={v => field(item.id, 'bankCode', v)} style={{ borderWidth: 1, borderColor: '#D1D5DB', padding: 12, borderRadius: 8 }} />
          <TextInput accessibilityLabel="수취인 전화번호" placeholder="수취인 본인인증 전화번호" keyboardType="phone-pad" value={forms[item.id]?.phone || ''} onChangeText={v => field(item.id, 'phone', v)} style={{ borderWidth: 1, borderColor: '#D1D5DB', padding: 12, borderRadius: 8, marginTop: 8 }} />
        </>}
        {button(item.bankInfo?.sellerRequest ? '수취인 인증 상태 확인' : '자동 지급 수취인 등록', () => runPayout(item, 'seller'))}
        {item.status === 'APPROVED' && ['APPROVED', 'PARTIALLY_APPROVED'].includes(item.bankInfo?.sellerStatus) && <>
          <TextInput accessibilityLabel="예약 지급일" placeholder="예약 지급일 YYYY-MM-DD (비우면 당일 지급)" value={forms[item.id]?.payoutDate || ''} onChangeText={v => field(item.id, 'payoutDate', v)} style={{ borderWidth: 1, borderColor: '#D1D5DB', padding: 12, borderRadius: 8, marginTop: 8 }} />
          {button('자동 은행 지급 요청', () => runPayout(item, 'payout'))}
        </>}
      </View>}
      {item.status === 'PROCESSING' && item.bankInfo?.payout && button('은행 지급 결과 조회', () => runPayout(item, 'reconcile'))}
      {['PENDING', 'APPROVED'].includes(item.status) && <TextInput value={reference[item.id] || ''} onChangeText={text => setReference(v => ({ ...v, [item.id]: text }))} placeholder={item.status === 'APPROVED' ? '은행 이체 확인 번호 또는 미송금 거절 사유' : '거절 사유 (거절 시)'} style={{ borderWidth: 1, borderColor: '#D1D5DB', borderRadius: 8, padding: 12, marginTop: 12 }} />}
      {item.status === 'PENDING' && <>{button('승인', () => process(item, 'APPROVED'))}{button('거절·PO 반환', () => process(item, 'REJECTED'))}</>}
      {item.status === 'APPROVED' && !item.bankInfo?.payout && button('미송금 확인 후 거절·PO 반환', () => process(item, 'REJECTED'), !reference[item.id]?.trim())}
      {item.status === 'APPROVED' && !item.bankInfo?.payout && button('실제 은행 지급 확인', () => process(item, 'COMPLETED'), !reference[item.id]?.trim())}
    </View>)}
    {!loading && !error && !items.length && <Text>환전 신청이 없습니다.</Text>}
    {button('새로고침', load, loading)}
    <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>{button('이전', () => setPage(p => p - 1), page <= 1)}<Text>{page} 페이지</Text>{button('다음', () => setPage(p => p + 1), page * 30 >= total)}</View>
  </ScrollView>;
}
