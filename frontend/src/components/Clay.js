import React from 'react';
import { Image, View, Text, StyleSheet } from 'react-native';
import { Ionicons as Vector } from '@expo/vector-icons';
const images = {
  bell: require('../../assets/clay/bell.png'),
  calendar: require('../../assets/clay/calendar.png'),
  camera: require('../../assets/clay/camera.png'),
  chart: require('../../assets/clay/chart.png'),
  chat: require('../../assets/clay/chat.png'),
  coins: require('../../assets/clay/coins.png'),
  face0: require('../../assets/clay/face0.png'),
  face1: require('../../assets/clay/face1.png'),
  face2: require('../../assets/clay/face2.png'),
  face3: require('../../assets/clay/face3.png'),
  face4: require('../../assets/clay/face4.png'),
  face5: require('../../assets/clay/face5.png'),
  face6: require('../../assets/clay/face6.png'),
  face7: require('../../assets/clay/face7.png'),
  face8: require('../../assets/clay/face8.png'),
  gift: require('../../assets/clay/gift.png'),
  heart: require('../../assets/clay/heart.png'),
  hero: require('../../assets/clay/hero.png'),
  home: require('../../assets/clay/home.png'),
  people: require('../../assets/clay/people.png'),
  search: require('../../assets/clay/search.png'),
  shield: require('../../assets/clay/shield.png'),
  star: require('../../assets/clay/star.png'),
  trophy: require('../../assets/clay/trophy.png'),
  wallet: require('../../assets/clay/wallet.png'),
  write: require('../../assets/clay/write.png'),
};
function face(seed) {
  let index = 0;
  for (const ch of String(seed || '')) index = (index * 31 + ch.codePointAt(0)) % 9;
  return 'face' + index;
}
export function Clay({ name, seed, size = 44, style, ...props }) {
  return (
    <Image
      accessible={false}
      resizeMode="contain"
      {...props}
      source={images[name || face(seed)]}
      style={[{ width: size, height: size }, style]}
    />
  );
}
const icons = {
  home: 'home',
  search: 'search',
  telescope: 'search',
  people: 'people',
  person: 'face0',
  'person-add': 'people',
  'people-circle': 'people',
  notifications: 'bell',
  trophy: 'trophy',
  gift: 'gift',
  chatbubbles: 'chat',
  chatbubble: 'chat',
  wallet: 'wallet',
  cash: 'coins',
  card: 'wallet',
  camera: 'camera',
  calendar: 'calendar',
  star: 'star',
  sparkles: 'star',
  'trending-up': 'chart',
  'bar-chart': 'chart',
  'stats-chart': 'chart',
  'shield-checkmark': 'shield',
  create: 'write',
  book: 'write',
  pencil: 'write',
  newspaper: 'write',
  heart: 'heart',
};
export function Ionicons(props) {
  const { name, size } = props;
  const asset = icons[name?.replace(/-outline$/, '')];
  if (
    !asset ||
    !(size >= 19) ||
    props.onPress ||
    props.style ||
    /^(heart|star|notifications|person)-outline$/.test(name)
  )
    return <Vector {...props} />;
  return <Clay name={asset} size={size + 3} accessibilityLabel={props.accessibilityLabel} />;
}
export function Intro({ name, title, subtitle }) {
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        backgroundColor: '#e7efff',
        borderRadius: 24,
        overflow: 'hidden',
        paddingLeft: 18,
        minHeight: 106,
      }}
    >
      <View style={{ flex: 1, paddingVertical: 16 }}>
        <Text style={{ fontSize: 21, fontWeight: '900', color: '#142b55', letterSpacing: -0.7 }}>
          {title}
        </Text>
        <Text style={{ fontSize: 13, lineHeight: 20, marginTop: 5, color: '#465e85' }}>{subtitle}</Text>
      </View>
      <Clay name={name} style={{ width: '42%', height: 110, marginBottom: -8 }} />
    </View>
  );
}

const byEmoji = {
  '📋': 'write',
  '📝': 'write',
  '📰': 'write',
  '✍': 'write',
  '💰': 'coins',
  '💵': 'coins',
  '🎈': 'gift',
  '🎉': 'gift',
  '🎁': 'gift',
  '📷': 'camera',
  '🎥': 'camera',
  '📹': 'camera',
  '📺': 'camera',
  '🖼': 'camera',
  '🎨': 'camera',
  '📊': 'chart',
  '📈': 'chart',
  '💬': 'chat',
  '💳': 'wallet',
  '🏦': 'wallet',
  '💼': 'wallet',
  '⭐': 'star',
  '💎': 'star',
  '👥': 'people',
  '👤': 'people',
  '🏆': 'trophy',
  '🎯': 'trophy',
  '🔔': 'bell',
  '🔍': 'search',
};
export function ClayEmoji({ style, children }) {
  const key = byEmoji[String(children).replace(/\uFE0F/g, '')];
  if (!key) return <Text style={style}>{children}</Text>;
  const { fontSize = 24, marginBottom, marginRight, marginLeft, marginTop } = StyleSheet.flatten(style) || {};
  return (
    <Clay name={key} size={fontSize * 1.16} style={{ marginBottom, marginLeft, marginRight, marginTop }} />
  );
}
