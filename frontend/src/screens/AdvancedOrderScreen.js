import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  ActivityIndicator,
  Alert,
  TextInput,
  Modal,
  FlatList,
  Platform,
} from 'react-native';
import { Ionicons } from '../components/Clay';
import { stockOrderAPI } from '../services/api';

const AdvancedOrderScreen = ({ navigation, route }) => {
  const { stockId, stockName, currentPrice } = route.params || {};

  const [loading, setLoading] = useState(false);
  const [orders, setOrders] = useState([]);
  const [orderPage, setOrderPage] = useState(1);
  const [orderPages, setOrderPages] = useState(1);
  const [orderError, setOrderError] = useState('');
  const [account, setAccount] = useState(null);
  const [editing, setEditing] = useState(null);
  const [editQuantity, setEditQuantity] = useState('');
  const [editPrice, setEditPrice] = useState('');
  const [activeTab, setActiveTab] = useState(route.params?.tab || 'new'); // new, pending, history

  // Order form states
  const [orderType, setOrderType] = useState(route.params?.side || 'BUY'); // BUY, SELL
  const [orderMode, setOrderMode] = useState('limit'); // limit, stop_loss, take_profit, stop_limit
  const [quantity, setQuantity] = useState('');
  const [limitPrice, setLimitPrice] = useState((route.params?.price ?? currentPrice)?.toString() || '');
  const [expiresIn, setExpiry] = useState(24);
  const submitting = React.useRef(false);
  const conditionalMarket = ['take_profit', 'stop_loss'].includes(orderMode);
  const [stopPrice, setStopPrice] = useState('');
  const [triggerCondition, setTriggerCondition] = useState('gte'); // gte, lte

  const [infoModalVisible, setInfoModalVisible] = useState(false);
  const [selectedOrderMode, setSelectedOrderMode] = useState(null);

  useEffect(() => {
    fetchOrders();
    const timer = setInterval(fetchOrders, 5000);
    return () => clearInterval(timer);
  }, [orderPage, activeTab]);

  const requestId = React.useRef(0);
  const fetchOrders = async () => {
    const id = ++requestId.current;
    try {
      const [response, accountResponse] = await Promise.all([
        stockOrderAPI.getMyOrders({
          limit: 30,
          page: orderPage,
          status: activeTab === 'pending' ? 'open' : 'closed',
        }),
        stockId ? stockOrderAPI.getAccount(stockId) : Promise.resolve(null),
      ]);
      if (id !== requestId.current) return;
      setOrders(response.data.orders || []);
      setOrderPages(Math.max(1, response.data.pagination?.pages || 1));
      if (accountResponse) setAccount(accountResponse.data);
      setOrderError('');
    } catch (error) {
      if (id !== requestId.current) return;
      setOrderError('주문 내역을 불러오지 못했습니다. 잠시 후 다시 시도합니다.');
      console.error('Error fetching orders:', error);
    }
  };

  const formatNumber = (num) => {
    if (!num) return '0';
    return num.toLocaleString();
  };

  const formatDate = (dateString) => {
    const date = new Date(dateString);
    return date.toLocaleDateString('ko-KR', {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  };

  const orderModes = [
    {
      id: 'market',
      name: '시장가',
      icon: 'flash',
      color: '#7C3AED',
      description:
        '상대 호가 순서대로 즉시 체결합니다. 매수는 입력한 보호가격 이하, 매도는 보호가격 이상에서 체결하며 남은 수량은 취소합니다.',
    },
    {
      id: 'limit',
      name: '지정가',
      icon: 'pricetag',
      color: '#2767ec',
      description:
        '원하는 가격에 주문을 체결합니다. 지정한 가격 이하(매수) 또는 이상(매도)이 되면 자동으로 체결됩니다.',
    },
    {
      id: 'stop_loss',
      name: '손절',
      icon: 'trending-down',
      color: '#F04452',
      description:
        '손절가에 도달하면 시장가 매도를 시도해요. 상대 주문이 부족하면 일부만 체결되거나 체결되지 않을 수 있어요.',
    },
    {
      id: 'take_profit',
      name: '익절',
      icon: 'trending-up',
      color: '#00C471',
      description: '수익을 실현합니다. 가격이 설정한 익절가에 도달하면 자동으로 매도하여 수익을 확정합니다.',
    },
    {
      id: 'stop_limit',
      name: '스탑리밋',
      icon: 'swap-horizontal',
      color: '#FFB800',
      description:
        '트리거 가격에 도달하면 지정가 주문이 활성화됩니다. 스탑 가격과 지정가를 별도로 설정할 수 있습니다.',
    },
  ];

  const showAlert = (title, message, onConfirm) => {
    if (Platform.OS === 'web') {
      alert(`${title}\n${message}`);
      if (onConfirm) onConfirm();
    } else {
      Alert.alert(title, message, onConfirm ? [{ text: '확인', onPress: onConfirm }] : undefined);
    }
  };

  const handleSubmitOrder = async () => {
    if (submitting.current) return;
    if (!account || orderError) return showAlert('계좌 확인', '주문 가능 금액을 다시 조회해 주세요.');
    if (!stockId || !Number.isSafeInteger(Number(quantity)) || Number(quantity) <= 0) {
      showAlert('오류', '주문 수량을 입력해주세요');
      return;
    }

    if (!conditionalMarket && (!Number.isSafeInteger(Number(limitPrice)) || Number(limitPrice) <= 0)) {
      showAlert('오류', '주문 가격을 입력해주세요');
      return;
    }

    if (
      (orderMode === 'stop_loss' || orderMode === 'take_profit' || orderMode === 'stop_limit') &&
      (!Number.isSafeInteger(Number(stopPrice)) || Number(stopPrice) <= 0)
    ) {
      showAlert('오류', '트리거 가격을 입력해주세요');
      return;
    }

    const side = orderType === 'BUY' ? '매수' : '매도';
    const trigger = ['market', 'limit'].includes(orderMode)
      ? ''
      : ' · 발동가 ' +
        stopPrice +
        ' PO' +
        (orderMode === 'stop_limit' ? (triggerCondition === 'gte' ? ' 이상' : ' 이하') : '');
    const summary = [
      stockName + ' · ' + orderModes.find((m) => m.id === orderMode).name + ' ' + side,
      quantity + '주' + trigger,
      conditionalMarket
        ? '발동 후 시장가 · 체결 가격 미정'
        : (orderMode === 'market' ? '보호가격 ' : '주당 ') +
          limitPrice +
          ' PO · ' +
          formatNumber(Number(quantity) * Number(limitPrice)) +
          ' PO 기준',
      orderMode === 'market'
        ? '즉시 체결되지 않은 수량은 취소돼요.'
        : expiresIn + '시간 유효 · 체결이 보장되지 않아요.',
    ].join('\n');
    submitting.current = true;
    const confirmed =
      Platform.OS === 'web'
        ? window.confirm(summary)
        : await new Promise((resolve) =>
            Alert.alert(
              '모의 주문 확인',
              summary,
              [
                { text: '취소', style: 'cancel', onPress: () => resolve(false) },
                { text: side + ' 확정', onPress: () => resolve(true) },
              ],
              { cancelable: false },
            ),
          );
    if (!confirmed) {
      submitting.current = false;
      return;
    }
    setLoading(true);

    try {
      const orderData = {
        stockId,
        orderType,
        orderMode,
        quantity: Number(quantity),
        expiresIn,
        ...(conditionalMarket ? {} : { limitPrice: Number(limitPrice) }),
      };

      // 스탑 주문인 경우 stopPrice 추가
      if (!['limit', 'market'].includes(orderMode)) {
        orderData.stopPrice = Number(stopPrice);
        if (orderMode === 'stop_limit') orderData.triggerCondition = triggerCondition;
      }

      const response = await stockOrderAPI.create(orderData);
      const result = response.data.order;

      showAlert(
        '주문 결과',
        `${result.filledQuantity || 0}주 체결 / ${result.quantity}주 주문${result.cancelReason ? '\n' + result.cancelReason : ''}`,
        () => {
          setQuantity('');
          setLimitPrice(currentPrice?.toString() || '');
          setStopPrice('');
          fetchOrders();
          setOrderPage(1);
          setActiveTab(['PENDING', 'PARTIAL'].includes(result.status) ? 'pending' : 'history');
        },
      );
    } catch (error) {
      showAlert(
        '오류',
        error.response?.data?.error || error.response?.data?.message || '주문 등록에 실패했습니다',
      );
    } finally {
      submitting.current = false;
      setLoading(false);
    }
  };

  const handleCancelOrder = async (orderId) => {
    const confirmCancel = async () => {
      try {
        await stockOrderAPI.cancel(orderId);
        showAlert('성공', '주문이 취소되었습니다');
        fetchOrders();
      } catch (error) {
        showAlert(
          '오류',
          error.response?.data?.error || error.response?.data?.message || '주문 취소에 실패했습니다',
        );
      }
    };

    if (Platform.OS === 'web') {
      if (confirm('이 주문을 취소하시겠습니까?')) {
        confirmCancel();
      }
    } else {
      Alert.alert('주문 취소', '이 주문을 취소하시겠습니까?', [
        { text: '아니오', style: 'cancel' },
        {
          text: '취소하기',
          style: 'destructive',
          onPress: confirmCancel,
        },
      ]);
    }
  };

  const handleAmend = async () => {
    if (loading) return;
    setLoading(true);
    try {
      await stockOrderAPI.amend(editing.id, {
        quantity: Number(editQuantity),
        limitPrice: Number(editPrice),
      });
      setEditing(null);
      await fetchOrders();
    } catch (error) {
      showAlert('정정 실패', error.response?.data?.error || '주문을 정정하지 못했습니다');
    } finally {
      setLoading(false);
    }
  };

  const showOrderModeInfo = (mode) => {
    setSelectedOrderMode(mode);
    setInfoModalVisible(true);
  };

  const getStatusBadge = (status) => {
    const badges = {
      PENDING: { label: '대기', color: '#FFB800', bg: '#FFF5E0' },
      PARTIAL: { label: '부분체결', color: '#2767ec', bg: '#E8F3FF' },
      FILLED: { label: '체결', color: '#00C471', bg: '#E0FFF0' },
      CANCELLED: { label: '취소', color: '#718096', bg: '#F5F5F5' },
    };
    return badges[status] || badges.PENDING;
  };

  const renderOrderItem = ({ item }) => {
    const badge = getStatusBadge(item.status);
    const modeInfo = orderModes.find((m) => m.id === item.orderMode) || orderModes[0];

    return (
      <View style={styles.orderItem}>
        <View style={styles.orderHeader}>
          <View style={styles.orderModeTag}>
            <Ionicons name={modeInfo.icon} size={14} color={modeInfo.color} />
            <Text style={[styles.orderModeText, { color: modeInfo.color }]}>{modeInfo.name}</Text>
          </View>
          <View style={[styles.statusBadge, { backgroundColor: badge.bg }]}>
            <Text style={[styles.statusText, { color: badge.color }]}>{badge.label}</Text>
          </View>
        </View>

        <View style={styles.orderBody}>
          <View style={styles.orderInfo}>
            <Text style={styles.orderStock}>
              {item.stock?.issuer?.displayName || item.stock?.issuer?.username || '종목'}
            </Text>
            <Text style={[styles.orderTypeText, item.orderType === 'BUY' ? styles.buyText : styles.sellText]}>
              {item.orderType === 'BUY' ? '매수' : '매도'}
            </Text>
          </View>

          <View style={styles.orderDetails}>
            <View style={styles.detailRow}>
              <Text style={styles.detailLabel}>수량</Text>
              <Text style={styles.detailValue}>{formatNumber(item.quantity)}주</Text>
            </View>
            <View style={styles.detailRow}>
              <Text style={styles.detailLabel}>지정가</Text>
              <Text style={styles.detailValue}>{formatNumber(item.limitPrice)} PO</Text>
            </View>
            {item.stopPrice && (
              <View style={styles.detailRow}>
                <Text style={styles.detailLabel}>트리거</Text>
                <Text style={styles.detailValue}>{formatNumber(item.stopPrice)} PO</Text>
              </View>
            )}
          </View>
        </View>

        <Text style={{ color: '#445370', marginVertical: 8 }}>
          체결 {item.filledQuantity} / {item.quantity}주
          {Number(item.filledQuantity) > 0
            ? ' · 평균 ' + Number(item.averageFilledPrice).toLocaleString('ko-KR') + ' PO'
            : ''}
        </Text>
        {['PENDING', 'PARTIAL'].includes(item.status) && item.expiresAt && (
          <Text>만료 예정 {formatDate(item.expiresAt)}</Text>
        )}
        {!!item.cancelReason && <Text>{item.cancelReason}</Text>}
        <View style={styles.orderFooter}>
          {['PENDING', 'PARTIAL'].includes(item.status) && item.orderMode === 'limit' && (
            <TouchableOpacity
              onPress={() => {
                setEditing(item);
                setEditQuantity(String(item.quantity - item.filledQuantity));
                setEditPrice(String(item.limitPrice));
              }}
            >
              <Text style={{ color: '#2767ec' }}>정정</Text>
            </TouchableOpacity>
          )}
          <Text style={styles.orderDate}>{formatDate(item.createdAt)}</Text>
          {['PENDING', 'PARTIAL'].includes(item.status) && (
            <TouchableOpacity style={styles.cancelOrderButton} onPress={() => handleCancelOrder(item.id)}>
              <Text style={styles.cancelOrderText}>취소</Text>
            </TouchableOpacity>
          )}
        </View>
      </View>
    );
  };

  return (
    <View style={[styles.container, Platform.OS === 'web' && { maxHeight: '100vh', minHeight: 0 }]}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => navigation.goBack()}>
          <Ionicons name="arrow-back" size={24} color="#000" />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>{stockName || '내 주문'}</Text>
        <TouchableOpacity onPress={() => showOrderModeInfo(orderModes.find((m) => m.id === orderMode))}>
          <Ionicons name="help-circle-outline" size={24} color="#666" />
        </TouchableOpacity>
      </View>

      {/* 탭 */}
      {account && (
        <Text style={{ padding: 12, color: '#555', fontSize: 12 }}>
          주문 가능 {formatNumber(account.availableBalance)} PO · 매도 가능 {account.availableShares}주{'\n'}
          주문 예약 {formatNumber(account.reservedBalance)} PO · {account.reservedShares}주
        </Text>
      )}
      <View style={styles.tabContainer}>
        <TouchableOpacity
          style={[styles.tab, activeTab === 'new' && styles.activeTab]}
          onPress={() => {
            setOrderPage(1);
            setActiveTab('new');
          }}
        >
          <Text style={[styles.tabText, activeTab === 'new' && styles.activeTabText]}>새 주문</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.tab, activeTab === 'pending' && styles.activeTab]}
          onPress={() => {
            setOrderPage(1);
            setActiveTab('pending');
          }}
        >
          <Text style={[styles.tabText, activeTab === 'pending' && styles.activeTabText]}>대기중</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.tab, activeTab === 'history' && styles.activeTab]}
          onPress={() => {
            setOrderPage(1);
            setActiveTab('history');
          }}
        >
          <Text style={[styles.tabText, activeTab === 'history' && styles.activeTabText]}>체결·취소</Text>
        </TouchableOpacity>
      </View>

      {activeTab === 'new' ? (
        <>
          <ScrollView style={{ flex: 1, minHeight: 0 }} contentContainerStyle={styles.content}>
            {!!orderError && <Text onPress={fetchOrders}>{orderError} · 재시도</Text>}
            {stockName && (
              <Text style={{ color: '#51637e', marginBottom: 10 }}>
                선택 시점 현재가 {formatNumber(currentPrice)} PO · 모의 주문
              </Text>
            )}
            {/* 매수/매도 선택 */}
            <View style={styles.section}>
              <View style={styles.orderTypeButtons}>
                <TouchableOpacity
                  style={[styles.orderTypeButton, orderType === 'BUY' && styles.buyButton]}
                  onPress={() => {
                    setOrderType('BUY');
                    if (conditionalMarket) setOrderMode('limit');
                  }}
                >
                  <Text style={[styles.orderTypeButtonText, orderType === 'BUY' && styles.buyButtonText]}>
                    매수
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.orderTypeButton, orderType === 'SELL' && styles.sellButton]}
                  onPress={() => setOrderType('SELL')}
                >
                  <Text style={[styles.orderTypeButtonText, orderType === 'SELL' && styles.sellButtonText]}>
                    매도
                  </Text>
                </TouchableOpacity>
              </View>
            </View>

            <View style={{ flexDirection: 'row', gap: 4, marginBottom: 12, flexWrap: 'wrap' }}>
              {orderModes.map((m) => (
                <TouchableOpacity
                  key={m.id}
                  style={{
                    borderRadius: 10,
                    paddingVertical: 13,
                    paddingHorizontal: 8,
                    flexGrow: 1,
                    backgroundColor: m.id === orderMode ? '#233654' : '#fff',
                  }}
                  onPress={() => {
                    setOrderMode(m.id);
                    if (['stop_loss', 'take_profit'].includes(m.id)) {
                      setOrderType('SELL');
                      setTriggerCondition(m.id === 'stop_loss' ? 'lte' : 'gte');
                    }
                  }}
                >
                  <Text
                    style={{
                      color: m.id === orderMode ? 'white' : '#54627a',
                      textAlign: 'center',
                      fontWeight: '700',
                    }}
                  >
                    {m.name}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
            {/* 주문 수량 */}
            <View style={styles.section}>
              <Text style={styles.sectionTitle}>주문 수량</Text>
              <NumberField value={quantity} update={setQuantity} label="수량 입력" unit="주" />
            </View>

            <View style={styles.priceButtons}>
              {[25, 50, 75, 100].map((p) => (
                <TouchableOpacity
                  key={p}
                  style={styles.priceButton}
                  disabled={!account}
                  onPress={() => {
                    const max =
                      orderType === 'SELL'
                        ? account.availableShares
                        : Number(limitPrice) > 0
                          ? Math.floor(account.availableBalance / Number(limitPrice))
                          : 0;
                    setQuantity(String(Math.floor((max * p) / 100)));
                  }}
                >
                  <Text style={styles.priceButtonText}>{p === 100 ? '최대' : p + '%'}</Text>
                </TouchableOpacity>
              ))}
            </View>
            {orderMode !== 'market' && (
              <View style={styles.section}>
                <Text style={styles.sectionTitle}>주문 유효기간</Text>
                <View style={styles.priceButtons}>
                  {[1, 24, 168, 720].map((h) => (
                    <TouchableOpacity
                      key={h}
                      onPress={() => setExpiry(h)}
                      style={[styles.priceButton, expiresIn === h && { backgroundColor: '#dceaff' }]}
                    >
                      <Text style={styles.priceButtonText}>{h < 24 ? h + '시간' : h / 24 + '일'}</Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </View>
            )}
            {!conditionalMarket && (
              <>
                <View style={styles.section}>
                  <Text style={styles.sectionTitle}>
                    {orderMode === 'market'
                      ? '체결 보호가격'
                      : orderMode === 'limit'
                        ? '지정가'
                        : '체결 가격'}
                  </Text>
                  <NumberField value={limitPrice} update={setLimitPrice} label="가격 입력" unit="PO" />
                  <View style={styles.priceButtons}>
                    {[-5, -1, 0, 1, 5].map((percent) => (
                      <TouchableOpacity
                        key={percent}
                        style={styles.priceButton}
                        onPress={() => {
                          const newPrice = Math.floor(currentPrice * (1 + percent / 100));
                          setLimitPrice(newPrice.toString());
                        }}
                      >
                        <Text style={styles.priceButtonText}>
                          {percent === 0 ? '현재가' : `${percent > 0 ? '+' : ''}${percent}%`}
                        </Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                </View>
              </>
            )}
            {/* 트리거 가격 (손절/익절/스탑리밋) */}
            {(orderMode === 'stop_loss' || orderMode === 'take_profit' || orderMode === 'stop_limit') && (
              <View style={styles.section}>
                <Text style={styles.sectionTitle}>트리거 가격</Text>
                <NumberField value={stopPrice} update={setStopPrice} label="트리거 가격 입력" unit="PO" />

                <View style={styles.conditionButtons}>
                  <TouchableOpacity
                    style={[styles.conditionButton, triggerCondition === 'gte' && styles.activeCondition]}
                    disabled={orderMode !== 'stop_limit'}
                    onPress={() => setTriggerCondition('gte')}
                  >
                    <Ionicons
                      name="arrow-up"
                      size={16}
                      color={triggerCondition === 'gte' ? '#fff' : '#666'}
                    />
                    <Text
                      style={[styles.conditionText, triggerCondition === 'gte' && styles.activeConditionText]}
                    >
                      이상이면 실행
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.conditionButton, triggerCondition === 'lte' && styles.activeCondition]}
                    disabled={orderMode !== 'stop_limit'}
                    onPress={() => setTriggerCondition('lte')}
                  >
                    <Ionicons
                      name="arrow-down"
                      size={16}
                      color={triggerCondition === 'lte' ? '#fff' : '#666'}
                    />
                    <Text
                      style={[styles.conditionText, triggerCondition === 'lte' && styles.activeConditionText]}
                    >
                      이하면 실행
                    </Text>
                  </TouchableOpacity>
                </View>
              </View>
            )}

            {/* 주문 요약 */}
            {!conditionalMarket && !!quantity && !!limitPrice && (
              <View style={styles.summaryCard}>
                <Text style={styles.summaryTitle}>주문 요약</Text>
                <View style={styles.summaryRow}>
                  <Text style={styles.summaryLabel}>예상 체결 금액</Text>
                  <Text style={styles.summaryValue}>
                    {formatNumber(parseInt(quantity || 0) * parseInt(limitPrice || 0))} PO
                  </Text>
                </View>
              </View>
            )}
          </ScrollView>
          <TouchableOpacity
            style={[
              styles.submitButton,
              { marginHorizontal: 16, marginBottom: 20, marginTop: 8 },
              orderType === 'BUY' ? styles.buySubmitButton : styles.sellSubmitButton,
              (loading || !account) && styles.disabledButton,
            ]}
            onPress={handleSubmitOrder}
            disabled={loading || !account}
          >
            {loading ? (
              <ActivityIndicator color="#fff" />
            ) : (
              <Text style={styles.submitButtonText}>{orderType === 'BUY' ? '매수' : '매도'} 주문</Text>
            )}
          </TouchableOpacity>
        </>
      ) : (
        <FlatList
          ListHeaderComponent={
            <Text style={{ padding: 16, color: '#53647b' }}>
              {orderError || `주문 ${orderPage} / ${orderPages} 페이지 · 5초마다 갱신`}
            </Text>
          }
          ListFooterComponent={
            <View style={{ flexDirection: 'row', justifyContent: 'space-around', padding: 20 }}>
              <TouchableOpacity disabled={orderPage <= 1} onPress={() => setOrderPage((p) => p - 1)}>
                <Text style={{ opacity: orderPage <= 1 ? 0.3 : 1 }}>이전 페이지</Text>
              </TouchableOpacity>
              <TouchableOpacity disabled={orderPage >= orderPages} onPress={() => setOrderPage((p) => p + 1)}>
                <Text style={{ opacity: orderPage >= orderPages ? 0.3 : 1 }}>다음 페이지</Text>
              </TouchableOpacity>
            </View>
          }
          data={orders.filter((o) =>
            activeTab === 'pending'
              ? o.status === 'PENDING' || o.status === 'PARTIAL'
              : o.status === 'FILLED' || o.status === 'CANCELLED',
          )}
          renderItem={renderOrderItem}
          keyExtractor={(item) => item.id}
          contentContainerStyle={styles.orderList}
          ListEmptyComponent={
            <View style={styles.emptyContainer}>
              <Ionicons name="document-text-outline" size={64} color="#ddd" />
              <Text style={styles.emptyText}>
                {activeTab === 'pending' ? '대기 중인 주문이 없습니다' : '체결 내역이 없습니다'}
              </Text>
            </View>
          }
        />
      )}

      {/* 주문 방식 설명 모달 */}
      <Modal visible={!!editing} transparent animationType="fade" onRequestClose={() => setEditing(null)}>
        <View style={styles.modalOverlay}>
          <View style={styles.infoModalContent}>
            <Text style={styles.infoModalTitle}>미체결 잔량 정정</Text>
            <Text style={styles.infoModalDesc}>
              정정 주문은 새 주문 순서를 받습니다. 이미 체결된 거래는 유지됩니다.
            </Text>
            <Text>새 주문 잔량</Text>
            <TextInput
              accessibilityLabel="정정 수량"
              style={styles.input}
              value={editQuantity}
              onChangeText={setEditQuantity}
              keyboardType="number-pad"
            />
            <Text>지정가 (PO)</Text>
            <TextInput
              accessibilityLabel="정정 가격"
              style={styles.input}
              value={editPrice}
              onChangeText={setEditPrice}
              keyboardType="number-pad"
            />
            <TouchableOpacity disabled={loading} style={styles.infoModalButton} onPress={handleAmend}>
              <Text>정정하기</Text>
            </TouchableOpacity>
            <TouchableOpacity disabled={loading} onPress={() => setEditing(null)}>
              <Text>닫기</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
      <Modal visible={infoModalVisible} transparent animationType="fade">
        <TouchableOpacity
          style={styles.modalOverlay}
          activeOpacity={1}
          onPress={() => setInfoModalVisible(false)}
        >
          <View style={styles.infoModalContent}>
            {selectedOrderMode && (
              <>
                <View style={[styles.infoModalIcon, { backgroundColor: selectedOrderMode.color + '20' }]}>
                  <Ionicons name={selectedOrderMode.icon} size={32} color={selectedOrderMode.color} />
                </View>
                <Text style={styles.infoModalTitle}>{selectedOrderMode.name} 주문</Text>
                <Text style={styles.infoModalDesc}>{selectedOrderMode.description}</Text>
              </>
            )}
            <TouchableOpacity style={styles.infoModalButton} onPress={() => setInfoModalVisible(false)}>
              <Text style={styles.infoModalButtonText}>확인</Text>
            </TouchableOpacity>
          </View>
        </TouchableOpacity>
      </Modal>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#f3f5f8',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingTop: Platform.OS === 'web' ? 14 : 50,
    paddingBottom: 16,
    backgroundColor: '#fff',
  },
  headerTitle: {
    fontSize: 18,
    fontWeight: '600',
  },
  tabContainer: {
    flexDirection: 'row',
    backgroundColor: '#fff',
    paddingHorizontal: 16,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#f0f0f0',
  },
  tab: {
    flex: 1,
    paddingVertical: 12,
    alignItems: 'center',
  },
  activeTab: {
    borderBottomWidth: 2,
    borderBottomColor: '#2767ec',
  },
  tabText: {
    fontSize: 15,
    color: '#718096',
    fontWeight: '600',
  },
  activeTabText: {
    color: '#2767ec',
  },
  content: {
    padding: 16,
    paddingBottom: 40,
  },
  stockInfo: {
    backgroundColor: '#fff',
    borderRadius: 12,
    padding: 16,
    marginBottom: 16,
  },
  stockName: {
    fontSize: 18,
    fontWeight: '700',
    marginBottom: 4,
  },
  currentPriceLabel: {
    fontSize: 14,
    color: '#53647b',
  },
  currentPriceValue: {
    fontWeight: '600',
    color: '#172337',
  },
  section: {
    backgroundColor: '#fff',
    borderRadius: 12,
    padding: 12,
    marginBottom: 8,
  },
  sectionTitle: {
    fontSize: 15,
    fontWeight: '600',
    marginBottom: 12,
  },
  orderTypeButtons: {
    flexDirection: 'row',
    gap: 12,
  },
  orderTypeButton: {
    minHeight: 44,
    justifyContent: 'center',
    flex: 1,
    paddingVertical: 14,
    alignItems: 'center',
    borderRadius: 8,
    backgroundColor: '#f0f0f0',
  },
  buyButton: {
    backgroundColor: '#F04452',
  },
  sellButton: {
    backgroundColor: '#1261C4',
  },
  orderTypeButtonText: {
    fontSize: 16,
    fontWeight: '600',
    color: '#53647b',
  },
  buyButtonText: {
    color: '#fff',
  },
  sellButtonText: {
    color: '#fff',
  },
  modeGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
  },
  modeCard: {
    width: '47%',
    backgroundColor: '#f8f8f8',
    borderRadius: 18,
    padding: 16,
    alignItems: 'center',
    borderWidth: 2,
    borderColor: 'transparent',
  },
  modeIcon: {
    width: 48,
    height: 48,
    borderRadius: 24,
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 8,
  },
  modeName: {
    fontSize: 14,
    fontWeight: '600',
  },
  modeCheck: {
    position: 'absolute',
    top: 8,
    right: 8,
  },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  input: {
    flex: 1,
    backgroundColor: '#f3f5f8',
    borderRadius: 8,
    padding: 14,
    fontSize: 18,
    fontWeight: '600',
  },
  inputSuffix: {
    fontSize: 16,
    color: '#53647b',
    marginLeft: 12,
  },
  priceButtons: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 12,
    gap: 8,
  },
  priceButton: {
    minHeight: 44,
    justifyContent: 'center',
    flex: 1,
    backgroundColor: '#f0f0f0',
    paddingVertical: 10,
    borderRadius: 6,
    alignItems: 'center',
  },
  priceButtonText: {
    fontSize: 13,
    color: '#53647b',
    fontWeight: '600',
  },
  conditionButtons: {
    flexDirection: 'row',
    gap: 12,
    marginTop: 12,
  },
  conditionButton: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#f0f0f0',
    padding: 14,
    borderRadius: 8,
    gap: 8,
  },
  activeCondition: {
    backgroundColor: '#2767ec',
  },
  conditionText: {
    fontSize: 14,
    color: '#53647b',
    fontWeight: '600',
  },
  activeConditionText: {
    color: '#fff',
  },
  summaryCard: {
    backgroundColor: '#E8F3FF',
    borderRadius: 18,
    padding: 16,
    marginBottom: 16,
  },
  summaryTitle: {
    fontSize: 14,
    color: '#2767ec',
    marginBottom: 8,
  },
  summaryRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  summaryLabel: {
    fontSize: 14,
    color: '#53647b',
  },
  summaryValue: {
    fontSize: 18,
    fontWeight: '700',
    color: '#2767ec',
  },
  submitButton: {
    minHeight: 44,
    justifyContent: 'center',
    paddingVertical: 16,
    borderRadius: 8,
    alignItems: 'center',
  },
  buySubmitButton: {
    backgroundColor: '#F04452',
  },
  sellSubmitButton: {
    backgroundColor: '#1261C4',
  },
  disabledButton: {
    opacity: 0.7,
  },
  submitButtonText: {
    fontSize: 18,
    fontWeight: '700',
    color: '#fff',
  },
  orderList: {
    padding: 16,
  },
  orderItem: {
    backgroundColor: '#fff',
    borderRadius: 12,
    padding: 16,
    marginBottom: 12,
  },
  orderHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  orderModeTag: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  orderModeText: {
    fontSize: 13,
    fontWeight: '600',
  },
  statusBadge: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12,
  },
  statusText: {
    fontSize: 12,
    fontWeight: '600',
  },
  orderBody: {},
  orderInfo: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 12,
  },
  orderStock: {
    fontSize: 16,
    fontWeight: '600',
  },
  orderTypeText: {
    fontSize: 13,
    fontWeight: '600',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 4,
  },
  buyText: {
    backgroundColor: '#FFF0F1',
    color: '#F04452',
  },
  sellText: {
    backgroundColor: '#E8F3FF',
    color: '#1261C4',
  },
  orderDetails: {
    backgroundColor: '#f3f5f8',
    borderRadius: 8,
    padding: 12,
  },
  detailRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 6,
  },
  detailLabel: {
    fontSize: 13,
    color: '#53647b',
  },
  detailValue: {
    fontSize: 13,
    fontWeight: '600',
  },
  orderFooter: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 12,
  },
  orderDate: {
    fontSize: 12,
    color: '#718096',
  },
  cancelOrderButton: {
    backgroundColor: '#f0f0f0',
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 6,
  },
  cancelOrderText: {
    fontSize: 13,
    color: '#53647b',
    fontWeight: '600',
  },
  emptyContainer: {
    alignItems: 'center',
    paddingVertical: 60,
  },
  emptyText: {
    fontSize: 16,
    color: '#718096',
    marginTop: 16,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 32,
  },
  infoModalContent: {
    backgroundColor: '#fff',
    borderRadius: 16,
    padding: 24,
    alignItems: 'center',
    width: '100%',
  },
  infoModalIcon: {
    width: 64,
    height: 64,
    borderRadius: 32,
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 16,
  },
  infoModalTitle: {
    fontSize: 20,
    fontWeight: '700',
    marginBottom: 12,
  },
  infoModalDesc: {
    fontSize: 15,
    color: '#53647b',
    textAlign: 'center',
    lineHeight: 22,
    marginBottom: 20,
  },
  infoModalButton: {
    backgroundColor: '#2767ec',
    paddingHorizontal: 32,
    paddingVertical: 12,
    borderRadius: 8,
  },
  infoModalButtonText: {
    fontSize: 16,
    color: '#fff',
    fontWeight: '600',
  },
});

export default AdvancedOrderScreen;

function NumberField({ value, update, label, unit }) {
  const button = (direction) => {
    const disabled = direction < 0 ? Number(value) <= 1 : Number(value) >= 9999999999;
    return (
      <TouchableOpacity
        accessibilityRole="button"
        accessibilityLabel={label + (direction < 0 ? ' 감소' : ' 증가')}
        disabled={disabled}
        onPress={() => update(String(Number(value) + direction))}
        style={{
          width: 44,
          height: 46,
          borderRadius: 13,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: '#ebf2ff',
          opacity: disabled ? 0.45 : 1,
        }}
      >
        <Text style={{ color: '#2059cd', fontSize: 23, fontWeight: '600' }}>{direction < 0 ? '−' : '+'}</Text>
      </TouchableOpacity>
    );
  };
  return (
    <View style={[styles.inputRow, { gap: 7 }]}>
      {button(-1)}
      <View
        style={{
          flex: 1,
          minWidth: 0,
          flexDirection: 'row',
          alignItems: 'center',
          backgroundColor: '#f3f5f8',
          borderRadius: 12,
          paddingHorizontal: 7,
        }}
      >
        <TextInput
          style={{
            minWidth: 0,
            flex: 1,
            paddingVertical: 12,
            textAlign: 'center',
            fontWeight: '700',
            fontSize: 16,
            color: '#18283e',
          }}
          accessibilityLabel={label}
          value={value}
          maxLength={10}
          onChangeText={(n) => update(n.replace(/[^0-9]/g, ''))}
          placeholderTextColor="#718096"
          placeholder={label}
          keyboardType="number-pad"
        />
        <Text style={{ color: '#576980', fontSize: 13 }}>{unit}</Text>
      </View>
      {button(1)}
    </View>
  );
}
