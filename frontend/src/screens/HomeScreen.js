import {Clay} from '../components/Clay';
import React,{useState,useCallback,useMemo,useRef} from 'react';
import {View,Text,Pressable,ScrollView,RefreshControl,StyleSheet,Image,Share,Platform,ActivityIndicator} from 'react-native';
import {SafeAreaView} from 'react-native-safe-area-context';
import {useFocusEffect} from '@react-navigation/native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {Ionicons} from '../components/Clay';
import api from '../api/client';
import {getMyHoldings} from '../api/stocks';
import {walletAPI} from '../services/api';
import {useAuth} from '../contexts/AuthContext';

const categories={all:'전체',entertainment:'음악·예능',creator:'창작',influencer:'인플루언서',sports:'스포츠',business:'사업',other:'기타'};
const fmt=n=>Number(n).toLocaleString('ko-KR');
const label=s=>s.issuer.displayName||s.issuer.username;
const color=n=>n>0?'#e34251':n<0?'#2469dc':'#667589';
const age=date=>Math.max(0,(Date.now()-Date.parse(date))/86400000);
function score(s,interest){
  const p=s.post;
  const activity=p?20/(1+age(p.createdAt)/7):0;
  const engagement=p?Math.min(15,3*Math.log1p(p.likesCount+p.commentsCount)):0;
  return (interest!=='all'&&s.category===interest?30:0)+activity+engagement+
    15/(1+age(s.createdAt)/14)+(s.issuer.bio?5:0)+(s.issuer.profileImage?5:0)+Math.min(10,Math.max(0,s.priceChangePercent));
}
function Portrait({stock}){
  return stock.issuer.profileImage?<Image source={{uri:stock.issuer.profileImage}} style={s.avatar}/>:
    <Clay seed={label(stock)} size={43}/>;
}
function Action({title,onPress,primary}){
  return <Pressable accessibilityRole="button" onPress={onPress} style={({pressed})=>[s.action,primary&&{backgroundColor:'#2365ee'},pressed&&{opacity:0.68}]}>
    <Text style={{fontWeight:'700',color:primary?'white':'#275ab7',fontSize:15}}>{title}</Text>
  </Pressable>;
}
export default function HomeScreen({navigation}){
  const {user,isAuthenticated}=useAuth();
  const [stocks,setStocks]=useState([]);
  const [interest,pick]=useState('all');
  const [skip,setSkip]=useState(0);
  const [sort,sortBy]=useState('거래량');
  const [busy,loading]=useState(true);
  const [error,fail]=useState(false);
  const [account,setAccount]=useState(null);
  const [records,save]=useState([]);
  const [notice,tell]=useState('');
  const [expanded,expand]=useState(false);
  const seq=useRef(0);
  const key='hipo:interest:'+(user?.id||'guest');
  const go=(name,params)=>navigation.navigate(name,params);
  const personal=name=>go(isAuthenticated?name:'Login');
  const detail=x=>go('StockDetail',{stockId:x.id});
  const load=useCallback(async()=>{
    const id=++seq.current;
    loading(true);
    const valid=()=>seq.current===id;
    const market=api.get('/stocks/discover').then(({data})=>{
      if(valid()){setStocks(data.stocks);fail(false);}
    }).catch(()=>{if(valid())fail(true);}).finally(()=>{if(valid())loading(false);});
    if(isAuthenticated){
      Promise.all([walletAPI.getBalance(),getMyHoldings(),api.get('/virtual/people/portfolio').catch(()=>null)]).then(([{data},{summary},people])=>{
        const personReserved=people?.data.bids?.reduce((sum,b)=>sum+b.remaining*b.price,0)||0;
        const personValue=people?.data.positions.reduce((sum,x)=>sum+x.shares*x.page.price,0);
        if(valid())setAccount({...summary,cash:Number(data.availableBalance),personValue,personReserved,total:personReserved+Number(data.poBalance??data.balance)+summary.totalValue+(personValue||0)});
      }).catch(()=>{if(valid())setAccount(false);});
      api.get('/stocks/me/discoveries').then(({data})=>{if(valid())save(data.records);}).catch(()=>{if(valid())save(null);});
    }
    await market;
  },[isAuthenticated,user?.id]);
  useFocusEffect(useCallback(()=>{
    let alive=true;
    AsyncStorage.getItem(key).then(v=>{if(alive&&categories[v])pick(v);}).catch(()=>{});
    load();
    return ()=>{alive=false;seq.current++;};
  },[key,load]));
  const choices=useMemo(()=>stocks.filter(x=>x.userId!==user?.id).sort((a,b)=>score(b,interest)-score(a,interest)),[stocks,interest,user?.id]);
  const hero=choices[skip%choices.length];
  const list=useMemo(()=>[...stocks].filter(x=>sort!=='초기 주주'||x.holders<10).sort((a,b)=>
    sort==='거래량'?b.dayVolume-a.dayVolume:sort==='상승률'?b.priceChangePercent-a.priceChangePercent:Date.parse(b.createdAt)-Date.parse(a.createdAt)).slice(0,6),[stocks,sort]);
  const share=async record=>{
    const message='HIPO 모의투자 · '+record.name+'의 '+record.rank+'번째 매수자 · '+record.date.slice(0,10)+' 첫 매수';
    try{
      if(Platform.OS==='web'&&!navigator.share){await navigator.clipboard.writeText(message);tell('발견 기록을 복사했어요.');}
      else await Share.share({message});
    }catch{tell('기록을 공유하지 못했어요.');}
  };
  return <SafeAreaView style={{flex:1,backgroundColor:'#f3f5f8'}} edges={['top']}>
    <ScrollView contentContainerStyle={s.page} refreshControl={<RefreshControl refreshing={busy} onRefresh={load}/>}>
      <View style={[s.row,{paddingHorizontal:6,paddingVertical:8}]}>
        <Text style={{flex:1,fontWeight:'900',fontSize:27,letterSpacing:-1.2,color:'#15233b'}}>HIPO<Text style={{color:'#2769f6'}}>.</Text></Text>
        {['Search','Watchlist','Notification'].map((v,i)=><Pressable key={v} accessibilityLabel={['검색','관심종목','알림'][i]} style={{width:40,height:44,alignItems:'center',justifyContent:'center'}} onPress={()=>i?personal(v):go(v)}><Clay name={['search','star','bell'][i]} size={29}/></Pressable>)}
      </View>
      <View style={[s.card,{shadowColor:'#243a68',shadowOffset:{width:0,height:5},shadowOpacity:.06,shadowRadius:15,elevation:2}]}>
        <Text style={[s.meta,{fontWeight:'700',color:'#205bd1'}]}>{isAuthenticated?'내 자산  ·  모의투자':'모의투자  ·  현금 교환 불가'}</Text>
        {isAuthenticated ? account?<Pressable onPress={()=>go('Portfolio')} style={{gap:7}}>
          <Text style={s.amount}>{fmt(account.total)} PO ›</Text>
          <Text style={{color:color(account.profitRate),fontWeight:'700'}}>일반 종목 평가손익 {fmt(account.totalValue-account.totalInvested)} PO ({account.profitRate}%)</Text>
          {!!account.personReserved&&<Text style={s.meta}>인물 매수 예약금 {fmt(account.personReserved)} PO 포함</Text>}
          <Text style={s.meta}>{account.personValue==null?'인물 마켓 제외':('인물 마켓 평가액 '+fmt(account.personValue)+' PO')}</Text>
          <Text style={s.meta}>주문 가능 {fmt(account.cash)} PO</Text>
        </Pressable>:<Text onPress={load}>{account===false?'자산 조회 실패 · 다시 시도':'자산 확인 중…'}</Text>:<Text style={s.title}>10,000 PO로 시작하는 첫 투자</Text>}
        <View style={s.row}>
          <Action title={isAuthenticated?'보유 종목':'무료 가입'} primary onPress={()=>go(isAuthenticated?'Portfolio':'Register')}/>
          <Action title={isAuthenticated?'거래 내역':'5일 투자 연습'} onPress={()=>go(isAuthenticated?'TransactionHistory':'Practice')}/>
        </View>
      </View>
      <View style={[s.card,{backgroundColor:'#e6eeff'}]}>
        <Pressable accessibilityRole="button" onPress={()=>go('People')} style={{flexDirection:'row',alignItems:'center'}}>
          <View style={{flex:1,gap:6}}><Text style={s.title}>인물 마켓  ›</Text>
          <Text style={s.meta}>성장 기록을 채우고 가상 주식으로 응원하세요.</Text></View>
          <Clay name="hero" style={{width:'44%',height:100}}/>
        </Pressable>
        <Action title="발견자 랭킹과 기여 센터" onPress={()=>go('People',{hub:true})}/>
      </View>
      <View style={s.card}>
        <Text style={s.title}>먼저 발견해 보세요</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{gap:7}}>
          {Object.entries(categories).map(([k,v])=><Pressable key={k} style={[s.chip,k===interest&&{backgroundColor:'#202e46'}]} onPress={()=>{pick(k);setSkip(0);AsyncStorage.setItem(key,k).catch(()=>{});}}>
            <Text style={{color:k===interest?'white':'#56657c',fontWeight:'700'}}>{v}</Text></Pressable>)}
        </ScrollView>
        {error&&<Text style={{color:'#ae4806'}} onPress={load}>시세 갱신 실패 · {stocks.length?'이전 조회 결과입니다. ':''}다시 시도 ›</Text>}
        {hero?<><Pressable onPress={()=>detail(hero)} style={{gap:12}}>
          <View style={s.row}><Portrait stock={hero}/><View style={{flex:1}}><Text style={s.name}>{label(hero)}</Text>
            <Text style={s.meta}>{categories[hero.category]} · 주주 {fmt(hero.holders)}명</Text></View>
            <Text style={s.name}>{fmt(hero.sharePrice)} PO</Text></View>
          {hero.post?.imageUrl&&<Image source={{uri:hero.post.imageUrl}} style={{width:'100%',height:176,borderRadius:16}}/>}
          <Text style={{fontSize:16,lineHeight:24,color:'#34435a'}} numberOfLines={4}>{hero.post?.content||hero.issuer.bio||'프로필과 최근 거래를 살펴보세요.'}</Text>
          <Text style={s.meta}>{hero.available?'신규 발행분 '+fmt(hero.available)+'주 남음':'매수 전 매도 호가를 확인하세요'}</Text>
        </Pressable>
        <View style={s.row}>{choices.length>1&&<Action title="다음 사람" onPress={()=>setSkip(skip+1)}/>}<Action primary title="차트와 주문 보기" onPress={()=>detail(hero)}/></View></>:busy?<ActivityIndicator/>:<>
          {!error&&<Text style={s.meta}>추천할 종목을 기다리는 동안 가상 인물로 매매를 연습해 보세요.</Text>}
          <Action primary title="연습 마켓 열기" onPress={()=>go('Practice')}/></>}
      </View>
      {!!stocks.length&&<View style={s.card}>
        <View style={s.row}><Text style={[s.title,{flex:1}]}>발견 종목 순위</Text><Text style={s.meta} onPress={()=>go('StockMarket')}>전체 마켓 ›</Text></View>
        <View style={{...s.row,flexWrap:'wrap'}}>{['거래량','상승률','신규','초기 주주'].map(v=><Text key={v} onPress={()=>sortBy(v)} style={{fontWeight:'700',paddingVertical:7,color:sort===v?'#2464ea':'#798697'}}>{v}</Text>)}</View>
        {list.map((x,i)=><Pressable key={x.id} onPress={()=>detail(x)} style={s.row}><Text style={s.meta}>{i+1}</Text><Portrait stock={x}/>
          <View style={{flex:1}}><Text numberOfLines={1} style={s.name}>{label(x)}</Text><Text style={s.meta}>{sort==='초기 주주'?'주주 '+x.holders+'명':'거래량 '+fmt(x.dayVolume)+'주'}</Text></View>
          <View style={{alignItems:'flex-end'}}><Text style={s.name}>{fmt(x.sharePrice)} PO</Text><Text style={{fontWeight:'700',color:color(x.priceChangePercent)}}>{x.priceChangePercent>0?'+':''}{x.priceChangePercent.toFixed(2)}%</Text></View>
        </Pressable>)}
        {!list.length&&<Text>주주가 10명 미만인 종목이 없어요.</Text>}
      </View>}
      {isAuthenticated&&<View style={s.card}><Text style={s.title}>초기 투자 기록</Text>
        {records===null?<Text onPress={load}>기록 조회 실패 · 재시도</Text>:!records.length?<Text style={s.meta}>처음 매수한 순서는 전량 매도해도 남아요.</Text>:records.slice(0,expanded?records.length:3).map(r=>
          <View key={r.id} style={s.row}><Pressable style={{flex:2}} onPress={()=>detail(r)}><Text style={s.name}>{r.name} · {r.rank}번째 매수자</Text>
            <Text style={s.meta}>{r.rank===1?'첫 투자자':r.rank<=10?'첫 10인':r.rank<=100?'초기 100인':'발견자'} · {r.date.slice(0,10)}</Text></Pressable>
            <Action title="공유" onPress={()=>share(r)}/></View>)}
        {records?.length>3&&<Text onPress={()=>expand(!expanded)}>{expanded?'접기':'기록 전체 보기'}</Text>}
        {!!notice&&<Text>{notice}</Text>}
        <View style={s.row}><Action title="친구 초대" onPress={()=>go('Invite')}/><Action title="친구 순위" onPress={()=>go('FriendRanking')}/></View>
      </View>}
      <View style={s.card}><Text style={s.title}>크리에이터로 시작하기</Text>
        <Text style={s.meta}>대표 작품과 다음 목표를 공개 글로 소개하고 첫 주주를 모아 보세요.</Text>
        <View style={s.row}><Action title="글 쓰기" onPress={()=>personal('CreatePost')}/><Action title="발행 안내" onPress={()=>personal('CreatorStart')}/></View>
        {isAuthenticated&&<Text style={s.meta} onPress={()=>go('Practice')}>계정과 분리된 5일 투자 연습 ›</Text>}
      </View>
      <Text style={[s.meta,{textAlign:'center'}]}>가상 PO 전용 · 실제 증권 주문이나 현금 지급은 없어요.</Text>
    </ScrollView>
  </SafeAreaView>;
}
const s=StyleSheet.create({
  page:{width:'100%',maxWidth:690,alignSelf:'center',padding:14,gap:13,paddingBottom:40},
  row:{flexDirection:'row',alignItems:'center',gap:12},
  card:{backgroundColor:'white',padding:20,borderRadius:23,gap:15},
  chip:{paddingHorizontal:14,paddingVertical:10,borderRadius:20,backgroundColor:'#f1f4f8'},
  action:{flex:1,backgroundColor:'#ecf3ff',paddingVertical:14,borderRadius:14,alignItems:'center'},
  title:{fontSize:20,color:'#192539',fontWeight:'800',letterSpacing:-0.6},
  amount:{fontSize:32,color:'#111f34',fontWeight:'800',letterSpacing:-1},
  meta:{fontSize:13,lineHeight:20,color:'#647389'},
  name:{fontSize:16,fontWeight:'700',color:'#253349'},
  avatar:{width:43,height:43,borderRadius:22,alignItems:'center',justifyContent:'center',backgroundColor:'#e4edff'}
});