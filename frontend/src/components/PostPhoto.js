import React, { useEffect, useState } from 'react';
import { Image, Pressable, Text } from 'react-native';
import api from '../api/client';
import { useAuth } from '../contexts/AuthContext';

// Never send the session token to a user-supplied host.
export default function PostPhoto({ url, style }) {
  const { user } = useAuth();
  const path = url.match(/\/api(\/upload\/post\/[a-f0-9-]{36}\.webp)$/)?.[1];
  const [result, setResult] = useState(null);
  const [attempt, retry] = useState(0);
  const key = [path, user?.id, attempt].join(':');
  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    const reader = new FileReader();
    const finish = uri => { if (!controller.signal.aborted) setResult({ key, uri }); };
    reader.onload = () => finish(reader.result);
    reader.onerror = () => finish(null);
    api.get(path, { responseType: 'blob', signal: controller.signal })
      .then(({ data }) => { if (!controller.signal.aborted) reader.readAsDataURL(data); })
      .catch(() => finish(null));
    return () => { controller.abort(); if (reader.readyState === 1) reader.abort(); };
  }, [path, key]);
  if (path && result?.key !== key) return <Text>사진 불러오는 중…</Text>;
  if (path && !result.uri) return <Pressable accessibilityRole="button" onPress={() => retry(n => n + 1)}>
    <Text style={{ padding: 14 }}>사진 다시 불러오기</Text>
  </Pressable>;
  return <Image accessibilityLabel="게시물 사진" source={{ uri: path ? result.uri : url }} style={style} resizeMode="cover" />;
}
