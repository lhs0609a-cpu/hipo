import {ClayEmoji} from '../components/Clay';
import React, { useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  ScrollView,
  Image,
  ActivityIndicator,
  Alert,
  Platform,
} from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { useAuth } from '../contexts/AuthContext';
import { SafeAreaView } from 'react-native-safe-area-context';
import PostPhoto from '../components/PostPhoto';
import { createPost, updatePost, uploadImage } from '../api/posts';
import { COLORS } from '../constants/colors';

export default function CreatePostScreen({ navigation, route }) {
  const { user } = useAuth();
  const lock = React.useRef(false);
  const original = route.params?.edit;
  const editing = !!original;
  const [retained, setRetained] = useState(original?.imageUrl || null);
  const [content, setContent] = useState(original?.content || '');
  const [errorText, setErrorText] = useState('');
  const author = React.useRef(user?.id);
  const [image, setImage] = useState(null);
  const [visibilityType, setVisibilityType] = useState('PUBLIC');
  const [minimumShares, setMinimumShares] = useState('');
  const [loading, setLoading] = useState(false);

  if (!user?.id || author.current !== user.id || (editing && original.userId !== user.id)) return null;
  const handlePickImage = async () => {
    try {
      if (Platform.OS !== 'web') {
        const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
        if (!permission.granted) {
          Alert.alert('권한 필요', '갤러리 접근 권한이 필요합니다');
          return;
        }
      }

      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsEditing: true,
        aspect: [4, 3],
        quality: 0.8,
      });

      if (!result.canceled && result.assets[0]) {
        setImage(result.assets[0]);
      }
    } catch (error) {
      setErrorText('사진을 열지 못했어요. 접근 권한을 확인해 주세요.');
    }
  };

  const handlePost = async () => {
    if (!content.trim() && !image && !retained) {
      const message = '내용 또는 이미지를 입력해주세요';
      Platform.OS === 'web' ? alert(message) : Alert.alert('알림', message);
      return;
    }

    if (visibilityType === 'MINIMUM_SHARES' && (!/^[1-9]\d*$/.test(minimumShares) || Number(minimumShares) > 2147483647)) {
      const message = '최소 보유 주식 수를 입력해주세요';
      Platform.OS === 'web' ? alert(message) : Alert.alert('알림', message);
      return;
    }

    if (lock.current) return;
    lock.current = true;
    setErrorText('');
    setLoading(true);
    try {
      const imageUrl = image ? (await uploadImage(image, 'post', user.id)).imageUrl : retained;
      if (!navigation.isFocused()) return;
      if (editing) await updatePost(original.id, content, imageUrl);
      else await createPost(content, imageUrl, visibilityType,
        visibilityType === 'MINIMUM_SHARES' ? Number(minimumShares) : 0, user.id);
      if (!navigation.isFocused()) return;
      if (!editing) {
        const message = '게시글이 작성되었습니다';
        Platform.OS === 'web' ? alert(message) : Alert.alert('성공', message);
      }
      navigation.goBack();
    } catch (error) {
      setErrorText(error.response?.data?.error || '저장 결과를 확인하지 못했어요. 피드에서 먼저 확인해 주세요.');
    } finally {
      lock.current = false;
      setLoading(false);
    }
  };

  return (
    <SafeAreaView style={styles.container}>
      {/* 헤더 */}
      <View style={styles.header}>
        <TouchableOpacity onPress={() => navigation.goBack()}>
          <Text style={styles.cancelButton}>취소</Text>
        </TouchableOpacity>
        <Text style={styles.headerTitle}>{editing ? '게시물 수정' : '새 게시물'}</Text>
        <TouchableOpacity onPress={handlePost} disabled={loading}>
          <Text style={[styles.postButton, loading && styles.postButtonDisabled]}>
            {loading ? '저장 중…' : editing ? '수정 저장' : '작성'}
          </Text>
        </TouchableOpacity>
      </View>

      {!!errorText && <Text accessibilityRole="alert" style={{ color: '#AF1B35', padding: 16 }}>{errorText}</Text>}
      <ScrollView keyboardShouldPersistTaps="handled" style={styles.content} showsVerticalScrollIndicator={false}>
        {/* 이미지 선택 */}
        <TouchableOpacity style={styles.imagePickerButton} onPress={handlePickImage}>
          {image ? (
            <Image accessibilityLabel="선택한 게시물 사진" source={{ uri: image.uri }} style={styles.selectedImage} />
          ) : retained ? <PostPhoto url={retained} style={styles.selectedImage} /> : (
            <View style={styles.imagePlaceholder}>
              <ClayEmoji style={styles.imagePlaceholderIcon}>📷</ClayEmoji>
              <Text style={styles.imagePlaceholderText}>사진 추가</Text>
            </View>
          )}
        </TouchableOpacity>

        {!!(image || retained) && <View style={{ flexDirection: 'row', justifyContent: 'center' }}>
          <TouchableOpacity disabled={loading} onPress={handlePickImage}><Text style={styles.change}>사진 교체</Text></TouchableOpacity>
          <TouchableOpacity disabled={loading} onPress={() => { setImage(null); setRetained(null); }}>
            <Text style={[styles.change, { color: '#B62735' }]}>사진 제거</Text>
          </TouchableOpacity>
        </View>}
        {/* 내용 입력 */}
        <TextInput
          style={styles.contentInput}
          placeholder="무슨 생각을 하고 계신가요?"
          placeholderTextColor={COLORS.textTertiary}
          value={content}
          onChangeText={setContent}
          multiline
          textAlignVertical="top"
        />

        {/* 공개 범위 설정 */}
        {editing ? <Text style={{ padding: 20, color: COLORS.textSecondary }}>저장해도 기존 공개 범위는 유지돼요.</Text> :
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>공개 범위</Text>

          <TouchableOpacity
            style={[styles.optionCard, visibilityType === 'PUBLIC' && styles.optionCardSelected]}
            onPress={() => setVisibilityType('PUBLIC')}
          >
            <View style={styles.radioButton}>
              {visibilityType === 'PUBLIC' && <View style={styles.radioButtonSelected} />}
            </View>
            <View style={styles.optionContent}>
              <Text style={styles.optionTitle}>전체 공개</Text>
              <Text style={styles.optionDescription}>모든 사용자가 볼 수 있습니다</Text>
            </View>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.optionCard, visibilityType === 'FOLLOWERS_ONLY' && styles.optionCardSelected]}
            onPress={() => setVisibilityType('FOLLOWERS_ONLY')}
          >
            <View style={styles.radioButton}>
              {visibilityType === 'FOLLOWERS_ONLY' && <View style={styles.radioButtonSelected} />}
            </View>
            <View style={styles.optionContent}>
              <Text style={styles.optionTitle}>팔로워 전용</Text>
              <Text style={styles.optionDescription}>나를 팔로우하는 사람만 볼 수 있습니다</Text>
            </View>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.optionCard, visibilityType === 'SHAREHOLDERS_ONLY' && styles.optionCardSelected]}
            onPress={() => setVisibilityType('SHAREHOLDERS_ONLY')}
          >
            <View style={styles.radioButton}>
              {visibilityType === 'SHAREHOLDERS_ONLY' && <View style={styles.radioButtonSelected} />}
            </View>
            <View style={styles.optionContent}>
              <Text style={styles.optionTitle}>주주 전용</Text>
              <Text style={styles.optionDescription}>내 주식을 보유한 사람만 볼 수 있습니다</Text>
            </View>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.optionCard, visibilityType === 'MINIMUM_SHARES' && styles.optionCardSelected]}
            onPress={() => setVisibilityType('MINIMUM_SHARES')}
          >
            <View style={styles.radioButton}>
              {visibilityType === 'MINIMUM_SHARES' && <View style={styles.radioButtonSelected} />}
            </View>
            <View style={styles.optionContent}>
              <Text style={styles.optionTitle}>주식 수량 제한</Text>
              <Text style={styles.optionDescription}>내 주식을 일정 수량 이상 보유한 사람만 볼 수 있습니다</Text>
            </View>
          </TouchableOpacity>

          {visibilityType === 'MINIMUM_SHARES' && (
            <View style={styles.sharesInputContainer}>
              <TextInput
                style={styles.sharesInput}
                placeholder="최소 보유 주식 수"
                placeholderTextColor={COLORS.textTertiary}
                value={minimumShares}
                onChangeText={setMinimumShares}
                keyboardType="numeric"
              />
              <Text style={styles.sharesInputUnit}>주 이상</Text>
            </View>
          )}
        </View>}
      </ScrollView>

      {loading && (
        <View style={styles.loadingOverlay}>
          <ActivityIndicator size="large" color={COLORS.primary} />
        </View>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  change: { padding: 14, color: COLORS.primaryDark, fontSize: 16, fontWeight: '700' },
  container: {
    flex: 1,
    backgroundColor: COLORS.background,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingVertical: 16,
    backgroundColor: COLORS.surface,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
  },
  cancelButton: {
    fontSize: 16,
    color: COLORS.textSecondary,
  },
  headerTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: COLORS.text,
  },
  postButton: {
    fontSize: 16,
    fontWeight: '600',
    color: COLORS.primary,
  },
  postButtonDisabled: {
    color: COLORS.textTertiary,
  },
  content: {
    flex: 1,
  },
  imagePickerButton: {
    margin: 20,
    marginBottom: 0,
  },
  selectedImage: {
    width: '100%',
    height: 300,
    borderRadius: 12,
    backgroundColor: COLORS.background,
  },
  imagePlaceholder: {
    height: 200,
    borderRadius: 12,
    backgroundColor: COLORS.surface,
    borderWidth: 2,
    borderColor: COLORS.border,
    borderStyle: 'dashed',
    justifyContent: 'center',
    alignItems: 'center',
  },
  imagePlaceholderIcon: {
    fontSize: 48,
    marginBottom: 8,
  },
  imagePlaceholderText: {
    fontSize: 15,
    color: COLORS.textSecondary,
    fontWeight: '500',
  },
  contentInput: {
    margin: 20,
    padding: 16,
    minHeight: 120,
    fontSize: 16,
    color: COLORS.text,
    backgroundColor: COLORS.surface,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  section: {
    margin: 20,
    marginTop: 0,
  },
  sectionTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: COLORS.text,
    marginBottom: 16,
  },
  optionCard: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 16,
    backgroundColor: COLORS.surface,
    borderRadius: 18,
    borderWidth: 2,
    borderColor: COLORS.border,
    marginBottom: 12,
  },
  optionCardSelected: {
    borderColor: COLORS.primary,
    backgroundColor: COLORS.surface,
  },
  radioButton: {
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 2,
    borderColor: COLORS.border,
    marginRight: 12,
    justifyContent: 'center',
    alignItems: 'center',
  },
  radioButtonSelected: {
    width: 14,
    height: 14,
    borderRadius: 7,
    backgroundColor: COLORS.primary,
  },
  optionContent: {
    flex: 1,
  },
  optionTitle: {
    fontSize: 16,
    fontWeight: '600',
    color: COLORS.text,
    marginBottom: 4,
  },
  optionDescription: {
    fontSize: 13,
    color: COLORS.textSecondary,
    lineHeight: 18,
  },
  sharesInputContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: COLORS.surface,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: COLORS.border,
    paddingHorizontal: 16,
    marginTop: 4,
  },
  sharesInput: {
    flex: 1,
    paddingVertical: 16,
    fontSize: 16,
    color: COLORS.text,
  },
  sharesInputUnit: {
    fontSize: 15,
    color: COLORS.textSecondary,
    marginLeft: 8,
  },
  loadingOverlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(0, 0, 0, 0.5)',
    justifyContent: 'center',
    alignItems: 'center',
  },
});
