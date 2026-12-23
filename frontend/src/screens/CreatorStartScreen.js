import React from 'react';
import { ScrollView, Text, Pressable } from 'react-native';
export default function CreatorStartScreen({ navigation }) {
  return (
    <ScrollView contentContainerStyle={{ gap: 18, padding: 24 }}>
      <Text style={{ fontSize: 25, fontWeight: '800' }}>내 공식 페이지 시작하기</Text>
      {[
        '활동명으로 먼저 검색하세요. 등록된 인물이 있으면 해당 페이지의 인증·신고에서 본인 인증을 요청하세요.',
        '검색 결과가 없으면 공식 채널 주소와 공개 활동 출처를 첨부해 등록을 신청하세요.',
        '본인이 신청한 인증 코드만 공식 채널에 게시하세요. 관리자가 확인한 뒤 콘텐츠 운영에 동의하면 게시와 투표를 시작할 수 있어요.',
        '모의 마켓 발행은 별도 계약과 수요 심사를 거칩니다.',
      ].map((v, i) => (
        <Text key={v} style={{ fontSize: 16, color: '#29405a', lineHeight: 26 }}>
          {i + 1}. {v}
        </Text>
      ))}
      <Pressable
        accessibilityRole="button"
        style={{ padding: 18, backgroundColor: '#2454cf', borderRadius: 16 }}
        onPress={() => navigation.navigate('People', { directory: true })}
      >
        <Text style={{ fontWeight: '700', color: 'white' }}>내 인물 찾기 · 등록 신청</Text>
      </Pressable>
    </ScrollView>
  );
}
