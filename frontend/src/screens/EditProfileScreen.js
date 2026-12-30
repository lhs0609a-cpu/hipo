import React, { useState } from 'react';
import { ActivityIndicator, Image, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { SafeAreaView } from 'react-native-safe-area-context';
import { uploadImage } from '../api/upload';
import { Ionicons } from '../components/Clay';
import { useAuth } from '../contexts/AuthContext';
import { userAPI } from '../services/api';

export default function EditProfileScreen({ navigation }) {
  const { user, updateUser } = useAuth();
  const [username, setUsername] = useState(user?.username || '');
  const [bio, setBio] = useState(user?.bio || '');
  const [profileImage, setProfileImage] = useState(user?.profileImage || '');
  const [saving, setSaving] = useState(false);

  const [asset, setAsset] = useState(null);
  const [errorText, setErrorText] = useState('');
  const [failedPreview, setFailedPreview] = useState('');
  const preview = asset?.uri || profileImage.trim();
  const lock = React.useRef(false);
  const pick = async () => {
    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'], allowsEditing: true, aspect: [1, 1], quality: 0.85,
      });
      if (result.canceled) return;
      const photo = result.assets[0];
      if (photo.fileSize > 5 * 1024 * 1024) return setErrorText('5MB 이하 사진을 선택해 주세요.');
      setAsset(photo);
      setFailedPreview('');
      setErrorText('');
    } catch { setErrorText('사진을 열지 못했어요. 사진 접근 권한을 확인해 주세요.'); }
  };

  const save = async () => {
    if (lock.current) return;
    if (username.trim().length < 2) return setErrorText('사용자명을 두 글자 이상 입력해 주세요.');
    lock.current = true;
    setErrorText('');
    try {
      setSaving(true);
      const url = asset ? (await uploadImage(asset, 'profile', user.id)).imageUrl : profileImage.trim();
      const response = await userAPI.updateProfile(user.id, {
        username: username.trim(), bio: bio.trim(), profileImage: url || null,
      });
      if (!await updateUser({ ...user, ...response.data.user }, response.config.headers.Authorization)) return;
      if (navigation.isFocused()) navigation.goBack();
    } catch (error) {
      setErrorText(error.response?.data?.error || '프로필을 수정하지 못했습니다.');
    } finally { lock.current = false; setSaving(false); }
  };

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => navigation.goBack()}><Ionicons name="arrow-back" size={24} color="#111827" /></TouchableOpacity>
        <Text style={styles.headerTitle}>프로필 수정</Text><View style={styles.spacer} />
      </View>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <View style={styles.avatar}>{preview && preview !== failedPreview
          ? <Image accessibilityLabel="프로필 사진 미리보기" source={{ uri: preview }} style={styles.photo} onError={() => setFailedPreview(preview)} />
          : <Text style={styles.avatarText}>{username.charAt(0).toUpperCase() || '?'}</Text>}</View>
        <View style={styles.actions}>
          <TouchableOpacity disabled={saving} onPress={pick}><Text style={styles.action}>사진 선택</Text></TouchableOpacity>
          {!!preview && <TouchableOpacity disabled={saving} onPress={() => { setAsset(null); setProfileImage(''); setErrorText(''); }}>
            <Text style={[styles.action, styles.error]}>사진 제거</Text>
          </TouchableOpacity>}
        </View>
        <Text style={styles.label}>사용자명</Text>
        <TextInput editable={!saving} style={styles.input} value={username} onChangeText={setUsername} maxLength={100} autoCapitalize="none" />
        <Text style={styles.label}>소개</Text>
        <TextInput editable={!saving} style={[styles.input, styles.multiline]} value={bio} onChangeText={setBio} maxLength={300} multiline placeholder="나를 소개해주세요" />
        {!asset && <><Text style={styles.label}>프로필 이미지 URL</Text>
        <TextInput editable={!saving} style={styles.input} value={profileImage} onChangeText={setProfileImage} autoCapitalize="none" keyboardType="url" placeholder="https://" /></>}
        {!!errorText && <Text accessibilityRole="alert" style={styles.error}>{errorText}</Text>}
        <TouchableOpacity style={[styles.button, saving && styles.disabled]} onPress={save} disabled={saving}>
          {saving ? <ActivityIndicator color="#FFFFFF" /> : <Text style={styles.buttonText}>변경사항 저장</Text>}
        </TouchableOpacity>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  photo: { width: 88, height: 88, borderRadius: 44 },
  actions: { flexDirection: 'row', justifyContent: 'center' },
  action: { color: '#245EDC', fontSize: 16, padding: 14, fontWeight: '700' },
  error: { color: '#B62735', marginTop: 0 },
  container: { flex: 1, backgroundColor: '#F7F8FA' },
  header: { padding: 18, backgroundColor: '#FFFFFF', flexDirection: 'row', alignItems: 'center', borderBottomWidth: 1, borderBottomColor: '#E5E8EB' },
  headerTitle: { flex: 1, textAlign: 'center', fontSize: 18, fontWeight: '800', color: '#191F28' }, spacer: { width: 24 },
  content: { padding: 20, paddingBottom: 40 }, avatar: { width: 88, height: 88, borderRadius: 44, backgroundColor: '#2767ec', alignSelf: 'center', alignItems: 'center', justifyContent: 'center', marginVertical: 18 },
  avatarText: { color: '#FFFFFF', fontSize: 34, fontWeight: '900' }, label: { fontSize: 14, color: '#4E5968', fontWeight: '700', marginBottom: 8, marginTop: 10 },
  input: { minHeight: 50, backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#D1D6DB', borderRadius: 13, paddingHorizontal: 14, fontSize: 16, color: '#191F28' },
  multiline: { minHeight: 112, paddingTop: 14, textAlignVertical: 'top' }, button: { minHeight: 54, borderRadius: 14, backgroundColor: '#2767ec', alignItems: 'center', justifyContent: 'center', marginTop: 28 },
  buttonText: { color: '#FFFFFF', fontSize: 16, fontWeight: '800' }, disabled: { opacity: 0.55 },
});
