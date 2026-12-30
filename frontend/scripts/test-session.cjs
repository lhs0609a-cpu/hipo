const assert = require('node:assert/strict');
const fs = require('node:fs');
const { transformSync } = require('@babel/core');
const { test } = require('node:test');

function load(file, storage, modules = {}) {
  const source = fs.readFileSync(require.resolve(file), 'utf8');
  const { code } = transformSync(source, {
    configFile: false, babelrc: false, plugins: [require.resolve('@babel/plugin-transform-modules-commonjs')],
  });
  const exports = {};
  new Function('exports', 'require', code)(exports, name => {
    if (Object.hasOwn(modules, name)) return modules[name];
    assert.equal(name, '@react-native-async-storage/async-storage');
    return storage;
  });
  return exports;
}

const { fanReturn, confirmation, rememberPerson, takePerson } = load('../src/navigation/personResume');
const id = '4f2ec3ae-f699-50f5-a2a5-ecbcb9f4fd8f';

test('draft return preserves the selected name or edit target without unrelated URL parameters', () => {
  const { writeReturn } = load('../src/navigation/personResume');
  assert.equal(writeReturn('/write?name=A+%26+B&target=feed'), '/write?name=A+%26+B');
  assert.equal(writeReturn('/write?edit=' + id), '/write?edit=' + id);
  assert.equal(writeReturn('https://example.org/write?name=x'), '/write');
  assert.equal(writeReturn('/write?edit=invalid'), '/write');
});

test('watchlist category totals only include saved stocks and reflect removal', () => {
  const { watchlistCategories } = load('../src/screens/watchlistCategories');
  const items = [{ category: 'sports' }, { category: 'other' }, { category: null }];
  assert.deepEqual(watchlistCategories([]), []);
  assert.deepEqual(watchlistCategories(items).map(c => [c.id, c.stockCount]), [['sports', 1], ['other', 2]]);
  assert.deepEqual(watchlistCategories(items.slice(1)).map(c => c.id), ['other']);
});

test('notification navigation waits for startup and uses the destination identifier', () => {
  const calls = [];
  let ready = false;
  const { openNotification, flushNotification } = load('../src/navigation/navigationRef', null, {
    '@react-navigation/native': { createNavigationContainerRef: () => ({
      isReady: () => ready, navigate: (...args) => calls.push(args),
    }) },
  });
  openNotification({ screen: 'People', pageId: id });
  assert.equal(calls.length, 0);
  ready = true;
  flushNotification();
  flushNotification();
  openNotification({ screen: 'Post', postId: id });
  openNotification({ screen: 'StockDetail', stockId: id });
  openNotification({ screen: 'StockDetail', userId: id });
  assert.deepEqual(calls, [['People', { pageId: id }], ['PostDetail', { postId: id }],
    ['StockDetail', { stockId: id }], ['Notification', undefined]]);
});

test('creator invitation, fan room and shared quiz survive login without arbitrary redirects', () => {
  assert.equal(fanReturn('/?home=creator&personId=' + id + '&src=invite'), '/?home=creator&personId=' + id);
  assert.equal(fanReturn('/?home=visit&room=' + id), '/?home=visit&room=' + id);
  assert.equal(fanReturn('/?home=holders&personId=' + id), '/?home=holders&personId=' + id);
  assert.equal(fanReturn('/?home=play&game=quiz&src=youtube&ids=' + id), '/?home=play&game=quiz&ids=' + id);
  assert.equal(fanReturn('//other.example/?home=play'), '/?home=feed');
  assert.equal(fanReturn('/?home=pick&candidate=invalid'), '/?home=pick');
});

test('push setup checks configuration before asking, queues sign-out and ignores stale taps', async () => {
  const db = new Map(), writes = [];
  let permissions = 0, channels = 0, taps = 0, resolveLast;
  const constants = { expoConfig: { extra: { eas: { projectId: '' } } }, easConfig: {} };
  const service = load('../src/services/notificationService', {
    getItem: key => db.get(key), setItem: (key, value) => db.set(key, value), removeItem: key => db.delete(key),
  }, {
    'expo-constants': constants,
    'expo-device': { isDevice: true },
    'react-native': { Platform: { OS: 'android' } },
    '../api/client': { post: async (url, data) => { writes.push(data); } },
    'expo-notifications': {
      setNotificationHandler() {}, AndroidImportance: { MAX: 5 },
      setNotificationChannelAsync() { channels++; },
      getPermissionsAsync() { permissions++; return { status: 'granted' }; },
      getExpoPushTokenAsync: ({ projectId }) => ({ data: projectId === 'invalid' ? '   ' : projectId + '-device' }),
      getLastNotificationResponseAsync: () => new Promise(resolve => { resolveLast = resolve; }),
      addNotificationReceivedListener: () => ({ remove() {} }),
      addNotificationResponseReceivedListener: () => ({ remove() {} }),
    },
  }).default;
  assert.equal(await service.registerForPushNotifications(), null);
  assert.equal(permissions + channels, 0);
  constants.easConfig.projectId = 'test';
  const token = await service.registerForPushNotifications();
  assert.equal(token, 'test-device');
  assert.equal(channels, 1);
  constants.easConfig.projectId = 'invalid';
  assert.equal(await service.registerForPushNotifications(), null);
  assert.ok(service.registrationError);
  constants.easConfig.projectId = 'test';
  await Promise.all([service.sendTokenToBackend(token, id), service.unregister(id)]);
  assert.deepEqual(writes, [
    { pushToken: token, accountId: id, platform: 'android' },
    { pushToken: null, accountId: id, expectedPushToken: token },
  ]);
  assert.equal(db.size, 0);
  service.setupNotificationListeners(null, () => { taps++; }, id);
  service.removeNotificationListeners();
  resolveLast({ notification: {} });
  await Promise.resolve();
  assert.equal(taps, 0);
});

test('a delayed or repeated push cannot open another account or navigate twice', async () => {
  let tapped, received, resolveLast, handler;
  const calls = [];
  const service = load('../src/services/notificationService', {}, {
    'expo-constants': {}, 'expo-device': { isDevice: true },
    'react-native': { Platform: { OS: 'android' } }, '../api/client': {},
    'expo-notifications': {
      setNotificationHandler(value) { handler = value; },
      getLastNotificationResponseAsync: () => new Promise(resolve => { resolveLast = resolve; }),
      clearLastNotificationResponseAsync: async () => {},
      addNotificationReceivedListener(fn) { received = fn; return { remove() {} }; },
      addNotificationResponseReceivedListener(fn) { tapped = fn; return { remove() {} }; },
    },
  }).default;
  const event = (identifier, recipientId) => ({
    notification: { request: { identifier, content: { data: { recipientId, screen: 'Wallet' } } } },
  });
  const setup = account => service.setupNotificationListeners(
    () => calls.push('received'), () => calls.push('tap'), account);
  setup('first');
  const oldTap = tapped;
  const old = event('old', 'first');
  setup('second');
  oldTap(old);
  tapped(old);
  received(old.notification);
  tapped(event('unknown'));
  assert.deepEqual(calls, []);
  assert.equal((await handler.handleNotification(old.notification)).shouldShowBanner, false);
  const current = event('new', 'second');
  assert.equal((await handler.handleNotification(current.notification)).shouldShowBanner, true);
  received(current.notification);
  tapped(current);
  resolveLast(current);
  await Promise.resolve();
  assert.deepEqual(calls, ['received', 'tap']);
  setup('second');
  tapped(event('latest', 'second'));
  resolveLast(event('older', 'second'));
  await Promise.resolve();
  assert.deepEqual(calls, ['received', 'tap', 'tap'], 'late startup response replaced a newer tap');
  setup('second');
  const startup = event('startup', 'second');
  resolveLast(startup);
  await Promise.resolve();
  tapped(startup);
  assert.deepEqual(calls, ['received', 'tap', 'tap', 'tap'], 'valid startup tap must open exactly once');
  service.removeNotificationListeners();
  assert.equal((await handler.handleNotification(current.notification)).shouldPlaySound, false);
});

test('offline sign-out still removes just the old account’s displayed and scheduled notifications', async () => {
  const removed = [];
  const requests = ['old', 'new'].map(recipientId => ({
    identifier: recipientId + '-alert', content: { data: { recipientId } },
  }));
  const service = load('../src/services/notificationService', { getItem: async () => 'device' }, {
    'expo-constants': {}, 'expo-device': { isDevice: true },
    'react-native': { Platform: { OS: 'android' } },
    '../api/client': { post: async () => { throw new Error('offline'); } },
    'expo-notifications': {
      setNotificationHandler() {},
      getPresentedNotificationsAsync: async () => requests.map(request => ({ request })),
      getAllScheduledNotificationsAsync: async () => requests,
      dismissNotificationAsync: async key => removed.push('dismiss:' + key),
      cancelScheduledNotificationAsync: async key => removed.push('cancel:' + key),
    },
  }).default;
  await assert.rejects(service.signOutDevice('old'), /offline/);
  assert.deepEqual(removed.sort(), ['cancel:old-alert', 'dismiss:old-alert']);
});

test('notification waiting for navigation is discarded when its session ends', () => {
  const calls = [];
  let ready = false, active = true;
  const nav = load('../src/navigation/navigationRef', null, {
    '@react-navigation/native': { createNavigationContainerRef: () => ({
      isReady: () => ready, navigate: (...args) => calls.push(args),
    }) },
  });
  nav.openNotification({ screen: 'Wallet' }, () => active);
  active = false;
  ready = true;
  nav.flushNotification();
  assert.deepEqual(calls, []);
});

test('one-use return with blocked storage, invalid JSON and expired records', () => {
  const intent = { kind: 'interest' };
  global.window = { get sessionStorage() { throw new Error('blocked'); } };
  rememberPerson(id, intent);
  assert.deepEqual(takePerson(), { pageId: id, resume: intent });
  assert.equal(takePerson(), null);
  for (const raw of ['broken', JSON.stringify({ id, until: Date.now() - 1 })]) {
    let removed = false;
    global.window = { sessionStorage: { getItem: () => raw, removeItem: () => { removed = true; } } };
    assert.equal(takePerson(), null);
    assert.ok(removed);
  }
  delete global.window;
});

test('never undo existing interest or invite, or submit a stale vote', () => {
  const today = { date: '2026-12-28', choice: null, options: ['A', 'B'], question: 'Q' };
  const data = { daily: { today }, page: {}, fans: {} };
  const vote = { kind: 'daily', date: today.date, choice: 0 };
  assert.deepEqual(confirmation(vote, data).body, { date: today.date, choice: 0 });
  assert.equal(confirmation({ ...vote, choice: 3 }, data), null);
  assert.equal(confirmation({ ...vote, date: '2026-12-27' }, data), null);
  today.choice = '1';
  assert.equal(confirmation(vote, data), null);
  for (const [kind, key] of [['invite','requested'], ['interest','following']]) {
    assert.deepEqual(confirmation({ kind }, data).body, { kind, enabled: true });
    data.fans[key] = true;
    assert.equal(confirmation({ kind }, data), null);
  }
});

test('account restriction clears both cached values but not a newer account', async () => {
  const db = new Map();
  const s = load('../src/api/session', {
    getItem:k=>db.get(k), multiSet:items=>items.forEach(([k,v])=>db.set(k,v)),
    multiRemove:keys=>keys.forEach(k=>db.delete(k)),
  });
  await s.saveSession('B',{id:'B'});
  const denied = token => s.handleAuthError({config:{headers:{Authorization:'Bearer '+token}},
    response:{status:403,data:{code:'ACCOUNT_RESTRICTED'}}});
  await assert.rejects(denied('A'));
  assert.equal(db.get('token'),'B');
  await assert.rejects(denied('B'));
  assert.equal(db.size,0);
});

test('late profile and logout cannot overwrite a new session or revive a logged-out user', async () => {
  const db = new Map();
  const s = load('../src/api/session', {
    getItem:k=>db.get(k),setItem:(k,v)=>db.set(k,v),multiSet:items=>items.forEach(([k,v])=>db.set(k,v)),
    multiRemove:keys=>keys.forEach(k=>db.delete(k)),
  });
  await s.saveSession('token-a',{id:'A'});
  await s.saveSession('token-b',{id:'B'});
  assert.equal(await s.clearSession('token-a'),false);
  assert.equal(await s.saveProfile('Bearer token-a',{id:'A'}),false);
  assert.equal(await s.saveProfile('Bearer token-b',{id:'A'}),false);
  assert.equal(await s.saveProfile('Bearer token-b',{id:'B',bio:'updated'}),true);
  assert.equal(JSON.parse(db.get('user')).bio,'updated');
  await s.clearSession('token-b');
  assert.equal(await s.saveProfile('Bearer token-b',{id:'B'}),false);
  assert.equal(db.size,0);
});

test('an older sign-in cannot replace the newest account, including mid-write cancellation', async () => {
  const db = new Map();
  let cancelDuringWrite;
  const session = load('../src/api/session', {
    getItem:k=>db.get(k), multiRemove:keys=>keys.forEach(k=>db.delete(k)),
    multiSet:async entries=>{
      entries.forEach(([k,v])=>db.set(k,v));
      cancelDuringWrite?.abort();
    },
  });
  const first = session.beginAuthentication();
  const second = session.beginAuthentication();
  assert.equal(await session.saveSession('B',{id:'B'},second),true);
  assert.equal(await session.saveSession('A',{id:'A'},first),false);
  cancelDuringWrite = new AbortController();
  const third = session.beginAuthentication(cancelDuringWrite.signal);
  assert.equal(await session.saveSession('C',{id:'C'},third),false);
  assert.equal(db.get('token'),'B');
  assert.equal(JSON.parse(db.get('user')).id,'B');
  await assert.rejects(session.saveSession('broken',{}));
  assert.equal(db.get('token'),'B');
});

test('expired tokens sign out once, delayed errors and ordinary denials preserve the session', async () => {
  const db = new Map();
  const session = load('../src/api/session', {
    getItem: key => db.get(key),
    multiSet: entries => entries.forEach(([k,v]) => db.set(k,v)),
    multiRemove: keys => keys.forEach(k => db.delete(k)),
  });
  let count = 0;
  const unsubscribe = session.onSessionExpired(() => count++);
  const fail = (token, status, code) => {
    const error = { config: { headers: { Authorization: 'Bearer ' + token } }, response: { status, data: { code } } };
    return assert.rejects(session.handleAuthError(error), e => e === error);
  };
  await session.saveSession('new', {id:'current'});
  await fail('old', 401);
  await fail('new', 403, 'ACCESS_DENIED');
  assert.equal(db.get('token'), 'new');
  assert.equal(count, 0);
  await Promise.all([fail('new', 403, 'TOKEN_EXPIRED'), fail('new', 401)]);
  assert.equal(count, 1);
  assert.equal(db.size, 0);
  unsubscribe();
});

test('native push preflight checks project and matching Android client without leaking file contents', () => {
  const inspect = require('./check-native-config.cjs');
  const template = require('../app.json').expo;
  const projectId = '12345678-1234-4234-8234-123456789abc';
  const config = { ...template, extra:{eas:{projectId},firebaseProjectId:'qa-project'},
    android:{...template.android,googleServicesFile:'fixture.json'} };
  const client = name => JSON.stringify({project_info:{project_number:'123',project_id:'qa-project'},
    client:[{client_info:{android_client_info:{package_name:name}}}]});
  assert.deepEqual(inspect(config,()=>client('com.hipo.app')), []);
  assert.deepEqual(inspect({...config,extra:{...config.extra,firebaseProjectId:'other-project'}},
    ()=>client('com.hipo.app')), ['ANDROID_FIREBASE_CLIENT']);
  assert.deepEqual(inspect({...config,extra:{eas:{projectId}}},()=>client('com.hipo.app')), ['ANDROID_FIREBASE_CLIENT']);
  assert.deepEqual(inspect(config,()=>client('unrelated.app')), ['ANDROID_FIREBASE_CLIENT']);
  assert.deepEqual(inspect(config,()=>'{'), ['ANDROID_FIREBASE_UNREADABLE']);
  assert.deepEqual(inspect({...config, android:{...config.android, allowBackup:true}},
    ()=>client('com.hipo.app')), ['ANDROID_APP_BACKUP']);
  assert.deepEqual(inspect({...config, extra:{}, android:{package:'com.hipo.app',allowBackup:false}}),
    ['EAS_PROJECT_ID','ANDROID_FIREBASE_FILE']);
});

test('FCM sender metadata must match the intended Firebase project', () => {
  const { classify } = require('./fcm-status.cjs');
  const sender = projectIdentifier => ({googleServiceAccountKeyForFcmV1:{projectIdentifier}});
  assert.equal(classify(undefined, 'qa'), 'unknown');
  assert.equal(classify([], 'qa'), 'missing');
  assert.equal(classify([{}], 'qa'), 'missing');
  assert.equal(classify([sender('other')], 'qa'), 'mismatch');
  assert.equal(classify([sender('qa'),sender('other')], 'qa'), 'mismatch');
  assert.equal(classify([sender('qa')], 'qa'), 'matched');
});
