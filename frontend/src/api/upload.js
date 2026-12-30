import { Platform } from 'react-native';
import api from './client';

export async function uploadImage(asset, target = 'post', accountId) {
  const form = new FormData();
  if (accountId) form.append('accountId', accountId);
  if (Platform.OS === 'web') {
    const file = asset.file || await (await fetch(asset.uri)).blob();
    form.append('image', file, asset.fileName || 'photo.jpg');
  } else {
    form.append('image', { uri: asset.uri, type: asset.mimeType || 'image/jpeg', name: asset.fileName || 'photo.jpg' });
  }
  const response = await api.post('/upload/' + target, form, {
    headers: { 'Content-Type': 'multipart/form-data' }, timeout: 30000,
  });
  return response.data;
}
