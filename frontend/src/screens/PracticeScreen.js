import React, { useState } from 'react';
import { View, Text, ScrollView, Pressable, Share } from 'react-native';
import { useAuth } from '../contexts/AuthContext';

const scenarios = [
  { name: '하루', bio: '첫 자작곡을 발표한 싱어송라이터', prices: [100, 110, 95, 115, 125], events: ['첫 곡 공개', '라이브 초대', '공연 연기', '새 영상 공개', '첫 단독 공연'] },
  { name: '모루', bio: '일상을 그리는 일러스트레이터', prices: [200, 180, 210, 190, 165], events: ['연재 시작', '휴재 공지', '복귀', '전시 연기', '시즌 종료'] }
];
const initial = { day: 0, cash: 10000, shares: 0, log: [] };
const fmt = n => n.toLocaleString('ko-KR');
export default function PracticeScreen({navigation}) {
  const {isAuthenticated} = useAuth();
  const [index, choose] = useState(0);
  const [state, set] = useState(initial);
  const {day, cash, shares, log} = state;
  const {name, bio, prices, events} = scenarios[index];
  const price = prices[day];
  const pnl = cash + shares * price - initial.cash;
  const trade = qty => set(prev => {
    const cost = qty * prices[prev.day];
    if (prev.cash < cost || prev.shares + qty < 0) return prev;
    return {...prev, cash:prev.cash-cost, shares:prev.shares+qty,
      log:[(prev.day+1)+'일차  '+(qty>0?'매수':'매도')+'  '+Math.abs(qty)+'주 × '+prices[prev.day]+' PO', ...prev.log]};
  });
  const button = (title, action, disabled=false, color='#2764ed') => (
    <Pressable key={title} disabled={disabled} onPress={action} style={{flexGrow:1,opacity:disabled?0.4:1,padding:15,borderRadius:15,backgroundColor:color}}>
      <Text style={{color:'white',fontWeight:'700',textAlign:'center'}}>{title}</Text>
    </Pressable>
  );
  const row = {flexDirection:'row',gap:8,flexWrap:'wrap'};
  const heading = {fontSize:23,color:'#162234',fontWeight:'800'};
  return <ScrollView style={{backgroundColor:'white'}} contentContainerStyle={{maxWidth:620,width:'100%',alignSelf:'center',padding:20,gap:16}}>
    <Text style={{color:'#2661cd',lineHeight:21}}>연습 전용 · 가상 인물과 정해진 시세입니다. 실제 계정의 PO, 순위, 거래 기록에는 반영되지 않아요. 인물을 바꾸면 초기화돼요.</Text>
    <View style={row}>{scenarios.map((item,i)=>button(item.name,()=>{choose(i);set(initial)},i===index))}</View>
    <Text style={heading}>{name} · {fmt(price)} PO</Text><Text>{bio}</Text>
    <View style={{backgroundColor:'#f3f6fa',borderRadius:20,padding:20,gap:12}}>
      <Text style={{fontWeight:'700'}}>{day+1}일차  {events[day]}</Text>
      <View style={{...row,alignItems:'flex-end',height:126}}>{prices.slice(0,day+1).map((v,i)=><View key={i} style={{width:'17%',alignItems:'center',gap:5}}><Text>{v}</Text><View style={{width:'75%',height:v*0.45,borderRadius:6,backgroundColor:v>=prices[0]?'#ed5261':'#3278ef'}}/></View>)}</View>
      <Text>보유 {shares}주   ·   주문 가능 {fmt(cash)} PO</Text>
      <Text style={heading}>{fmt(10000+pnl)} PO</Text><Text>평가손익 {pnl>0?'+':''}{fmt(pnl)} PO</Text>
    </View>
    <View style={row}>{button('10주 매도',()=>trade(-10),shares<10)}{button('10주 매수',()=>trade(10),cash<price*10,'#e34452')}</View>
    {day<4 ? button('다음 날 시세 보기',()=>set(prev=>({...prev,day:Math.min(4,prev.day+1)})),false,'#24344b') :
    button('연습 결과 공유',()=>Share.share({message:'HIPO 가상 시나리오 · '+name+' 5일 연습 평가손익 '+fmt(pnl)+' PO'}))}
    <Text>연습에서는 표시 가격에 즉시 거래돼요. HIPO 마켓에서는 상대 주문이 있어야 매도할 수 있어요.</Text>
    <View style={row}>{button('다시 연습',()=>set(initial),false,'#667489')}{button(isAuthenticated?'마켓 보기':'가입하기',()=>navigation.navigate(isAuthenticated?'StockMarket':'Register'))}</View>
    {log.map((l,i)=><Text key={i}>{l}</Text>)}
  </ScrollView>;
}
