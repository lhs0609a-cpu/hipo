import AsyncStorage from '@react-native-async-storage/async-storage';

let queue = Promise.resolve();
const listeners = new Set();
function serialize(work) {
  const result = queue.then(work);
  queue = result.catch(() => {});
  return result;
}

export function onSessionExpired(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

let generation = 0;
export function invalidateAuthentication() {
  generation++;
}

export function beginAuthentication(signal) {
  const expected = ++generation;
  return () => expected === generation && !signal?.aborted;
}

export function saveSession(token, user, active = beginAuthentication()) {
  return serialize(async () => {
    if (!active()) return false;
    if (typeof token !== 'string' || !token || !user?.id) throw Error('로그인 정보를 확인하지 못했어요.');
    const [oldToken, oldUser] = await Promise.all([
      AsyncStorage.getItem('token'), AsyncStorage.getItem('user'),
    ]);
    if (!active()) return false;
    await AsyncStorage.multiSet([['token', token], ['user', JSON.stringify(user)]]);
    if (active()) return true;
    // Native storage may complete after navigation. Never undo another tab's login.
    if (await AsyncStorage.getItem('token') === token) {
      if (oldToken && oldUser) await AsyncStorage.multiSet([['token', oldToken], ['user', oldUser]]);
      else await AsyncStorage.multiRemove(['token', 'user']);
    }
    return false;
  });
}

export function clearSession(expectedToken) {
  return serialize(async () => {
    if (expectedToken !== undefined && expectedToken !== await AsyncStorage.getItem('token')) return false;
    await AsyncStorage.multiRemove(['token', 'user']);
    return true;
  });
}

export function saveProfile(authorization, user) {
  return serialize(async () => {
    const token = await AsyncStorage.getItem('token');
    if (!token || authorization !== 'Bearer ' + token || !user?.id) return false;
    const saved = JSON.parse(await AsyncStorage.getItem('user') || 'null');
    if (saved?.id !== user.id) return false;
    await AsyncStorage.setItem('user', JSON.stringify(user));
    return true;
  });
}

export function rejectedSession(status, data) {
  return status === 401 || (status === 403 && (
    ['TOKEN_EXPIRED', 'INVALID_TOKEN', 'ACCOUNT_RESTRICTED'].includes(data?.code) ||
    ['토큰이 만료되었습니다', '유효하지 않은 토큰입니다', '이용이 제한된 계정입니다.'].includes(data?.error)
  ));
}

export async function handleAuthError(error) {
  const authorization = error.config?.headers?.Authorization;
  if (authorization && rejectedSession(error.response?.status, error.response?.data)) {
    await serialize(async () => {
      const current = await AsyncStorage.getItem('token');
      if (!current || authorization !== 'Bearer ' + current) return;
      await AsyncStorage.multiRemove(['token', 'user']);
      listeners.forEach(listener => listener());
    }).catch(() => {});
  }
  throw error;
}
