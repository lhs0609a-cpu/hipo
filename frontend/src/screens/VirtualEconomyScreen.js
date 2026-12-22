import {Clay} from '../components/Clay';
import React from 'react';
import { View, Text, Pressable } from 'react-native';
export default function VirtualEconomyScreen({ navigation }) {
  return <View style={{ flex: 1, padding: 28, justifyContent: 'center', alignItems: 'center', backgroundColor: '#F6F8FB' }}>
    <Clay name="wallet" size={124}/>
    <Text style={{ fontSize: 26, fontWeight: '800', color: '#172640' }}>PO로 발견하고 거래하세요</Text>
    <Text style={{ fontSize: 16, lineHeight: 26, color: '#59687C', textAlign: 'center', marginVertical: 20 }}>현재 HIPO는 가상 PO로 이용합니다.{`\n`}현금 충전·출금 없이 출석과 활동으로 PO를 모으세요.{`\n`}PO는 현금이나 실물 자산으로 교환되지 않습니다.</Text>
    <Pressable onPress={() => navigation.navigate('Attendance')} style={{ padding: 18, backgroundColor: '#2767ec', borderRadius: 14 }}><Text style={{ color: 'white', fontWeight: '800' }}>출석하고 PO 받기</Text></Pressable>
  </View>;
}
