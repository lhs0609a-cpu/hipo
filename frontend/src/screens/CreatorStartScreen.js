import React,{useState} from 'react';
import {ScrollView,Text,Pressable,View} from 'react-native';
import api from '../api/client';

export default function CreatorStartScreen({navigation}){
  const [category,select]=useState('creator');
  const [consent,agree]=useState(false);
  const [busy,setBusy]=useState(false);
  const [error,fail]=useState('');
  const [issued,done]=useState(false);
  async function start(){
    if(!consent||busy||issued)return;
    setBusy(true);
    try{
      await api.post('/stocks/issue',{initialPrice:100,totalShares:5000,initialOffering:100,dividendRate:0,category,publicConsent:true});
      done(true);fail('');
    }catch(e){fail(e.response?.data?.error||'발행 결과를 확인할 수 없어요. 마켓을 먼저 확인해 주세요.');}
    finally{setBusy(false);}
  }
  const title={fontSize:24,fontWeight:'800',color:'#17233c'};
  const body={fontSize:16,color:'#47566d',lineHeight:25};
  const button={padding:17,borderRadius:16,backgroundColor:'#2567ed'};
  const white={color:'white',textAlign:'center',fontWeight:'800',fontSize:16};
  return <ScrollView style={{backgroundColor:'white'}} contentContainerStyle={{padding:23,gap:20,maxWidth:620,width:'100%',alignSelf:'center'}}>
    <Text style={title}>{issued?'첫 발행이 완료됐어요':'나의 첫 주주 모집'}</Text>
    <Text style={body}>공개 프로필과 대표 글로 나를 소개하세요. 다음 목표와 달성 날짜를 함께 올리면 주주들이 진행 상황을 확인할 수 있어요.</Text>
    <Text style={{color:'#2464de',fontWeight:'700'}} onPress={()=>navigation.navigate('CreatePost')}>새 글 작성 ›</Text>
    {issued?<Pressable style={button} onPress={()=>navigation.navigate('Invite')}><Text style={white}>친구에게 알리기</Text></Pressable>:<>
      <Text style={{fontSize:18,fontWeight:'700'}}>내 활동 분야</Text>
      <View style={{flexDirection:'row',gap:8,flexWrap:'wrap'}}>
        {Object.entries({creator:'창작',entertainment:'음악·예능',sports:'스포츠',business:'사업',influencer:'인플루언서',other:'기타'}).map(([k,v])=>
          <Text key={k} onPress={()=>select(k)} style={{backgroundColor:category===k?'#dceaff':'#f2f4f7',color:'#214577',padding:13,borderRadius:14}}>{v}</Text>)}
      </View>
      <Text style={body}>총 5,000주 중 최초 100주를 주당 100 PO로 공개해요. 배당률은 0%이며 이후 가격은 변동될 수 있어요. PO는 현금으로 바꿀 수 없어요.</Text>
      <Text style={body}>발행 후에는 여기서 직접 취소할 수 없어요. 이미 발행했다면 추가로 발행할 수 없어요.</Text>
      <Pressable accessibilityRole="checkbox" accessibilityState={{checked:consent}} onPress={()=>agree(!consent)}>
        <Text style={{...body,color:'#2259ba',fontWeight:'700'}}>{consent?'☑':'☐'} 내 프로필 공개와 HIPO 모의 주식 발행에 동의합니다.</Text>
      </Pressable>
      {!!error&&<Text style={{color:'#bc303d'}}>{error}</Text>}
      <Pressable disabled={!consent||busy} onPress={start} style={[button,{opacity:consent?1:0.4}]}><Text style={white}>{busy?'발행 중…':'100주 공개 발행하기'}</Text></Pressable>
    </>}
  </ScrollView>;
}