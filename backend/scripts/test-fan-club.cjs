const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
Object.assign(process.env, {
  NODE_ENV: 'test',
  DB_STORAGE: ':memory:',
  POSTGRES_URL: '',
  DATABASE_URL: '',
  JWT_SECRET: randomUUID(),
  REAL_MONEY_ENABLED: 'false',
});
const app = require('../server');
const db = require('../src/models');
const games = require('../src/services/fanGames');
const { entries } = require('../src/services/personDirectory');
const request = require('supertest')(app);
const jwt = require('jsonwebtoken');
const day = 86400000;
async function main() {
  assert.equal(db.sequelize.options.storage, ':memory:');
  await db.sequelize.sync();
  const users = [];
  for (const username of ['creator', 'fan', 'visitor', 'mod'])
    users.push(
      await db.User.create({
        username,
        email: username + '@example.test',
        password: randomUUID(),
        role: username === 'mod' ? 'admin' : 'user',
      }),
    );
  const auth = (i) => 'Bearer ' + jwt.sign({ userId: users[i].id }, process.env.JWT_SECRET);
  const e = entries.find((x) => x.info.catalogCode === 'EDAM-01');
  const page = await db.PersonPage.create({
    id: e.id,
    name: e.name,
    handle: e.handle,
    ownerId: users[0].id,
    state: 'active',
    info: { ...e.info, marketAccess: true, expiresAt: new Date(Date.now() + 20 * day).toISOString() },
  });
  const pageId = page.id,
    base = '/api/virtual/people/' + pageId;
  const call = async (i, suffix, body, status = 200) => {
    const req = request[body ? 'post' : 'get'](base + suffix);
    if (i != null) req.set('Authorization', auth(i));
    const res = await req.send(body);
    assert.equal(res.status, status, suffix + ' ' + JSON.stringify(res.body).slice(0, 180));
    return res.body;
  };
  const quiz = await call(1, '/club/quiz');
  assert.equal(quiz.correct, undefined);
  const answer = games.quiz(page, games.today()).correct;
  const payload = { choice: answer, date: quiz.date, version: quiz.version };
  const trial = await call(null, '/try-quiz', payload);
  assert.equal(trial.correct, games.trialQuiz(page, games.today()).correct);
  assert.notEqual(trial.question, quiz.question);
  assert.notDeepEqual(trial.options, quiz.options);
  assert.equal(await db.PersonAction.count(), 0);
  await call(1, '/save-trial', payload);
  assert.equal((await call(1, '/club/quiz')).choice, null);
  const solved = await call(1, '/club/quiz', payload);
  assert.equal(solved.correct, answer);
  await call(1, '/club/quiz', payload, 409);
  assert.equal((await call(2, '/club/quiz')).choice, null);
  for (const row of entries) assert(games.quiz(row, games.today()), row.info.catalogCode);
  const home = async (i, path = 'feed', body, status = 200) => {
    const req = request[body ? 'post' : 'get']('/api/virtual/people/home/' + path);
    if (i != null) req.set('Authorization', auth(i));
    const res = await req.send(body);
    assert.equal(res.status, status, JSON.stringify(res.body).slice(0, 220));
    return res.body;
  };
  assert.equal((await home(null)).stats, null);
  assert.equal((await home(1)).stats.xp, 20);
  assert.equal((await home(1, 'save', { kind: 'check' })).created, true);
  assert.equal((await home(1, 'save', { kind: 'check' })).created, false);
  assert.equal((await home(1)).stats.xp, 30);
  assert.equal((await home(1)).board[0].total, 1);
  const room = { kind: 'room', theme: 'mint', topics: ['배우'], open: true };
  const { code } = await home(1, 'save', room);
  await home(2, 'save', { kind: 'friend', code });
  assert.equal((await home(2)).friends.length, 1);
  assert.equal((await home(null, 'visit/' + code)).theme, 'mint');
  await home(1, 'save', { ...room, open: false });
  await home(null, 'visit/' + code, null, 404);
  assert.equal((await home(2)).friends.length, 0);
  await home(1, 'report', null, 403);
  await home(3, 'report');
  const prediction = await call(1, '/club/predict');
  const pick = { choice: 1, date: prediction.date };
  await call(1, '/club/predict', pick);
  await call(1, '/club/predict', pick, 409);
  const tomorrow = Date.now() + day;
  const daily = require('../src/services/fanDaily');
  const check = (ok, msg) => assert(ok, msg);
  await daily(page, users[2].id, {}, pick, check, tomorrow);
  const results = await games.play(page, users[1].id, 'predict', null, {}, check, tomorrow + day);
  assert.equal(results.history[0].hit, true);
  await call(1, '/club/chat', { text: '반가워요' });
  const chat = (await call(2, '/club/chat')).rows[0];
  assert.equal(chat.text, '반가워요');
  await call(2, '/club/items/' + chat.id, { action: 'remove' }, 403);
  await call(2, '/club/items/' + chat.id, { action: 'report', reason: '검수 요청' });
  assert.equal((await call(null, '/club/chat')).rows.length, 0);
  await call(3, '/club/items/' + chat.id, { action: 'approve' });
  await call(1, '/club/guest', { text: '응원합니다' });
  assert.equal((await call(2, '/club/guest')).rows.length, 1);
  const bytes = await require('sharp')({ create: { width: 32, height: 32, channels: 3, background: 'blue' } })
    .png()
    .toBuffer();
  const sendPhoto = (rights, file) =>
    request
      .post(base + '/club-photo')
      .set('Authorization', auth(1))
      .field('rights', rights)
      .field('caption', '응원색')
      .attach('photo', file, 'fan.png');
  await sendPhoto('no', bytes).expect(400);
  await sendPhoto('yes', Buffer.from('invalid')).expect(400);
  const photo = (await sendPhoto('yes', bytes).expect(200)).body.id;
  await call(2, '/club/photo/' + photo, null, 403);
  await call(2, '/club/review', null, 403);
  assert.equal((await call(3, '/club/review')).rows[0].id, photo);
  await call(0, '/club/items/' + photo, { action: 'approve' });
  assert.match((await call(2, '/club/photo/' + photo)).url, /^data:image\/webp/);
  const info = await call(1, '/club');
  assert(info.earned.includes('퀴즈 정답자') && info.earned.includes('사진 기록가'));
  assert.equal(info.card, null);
  await db.PersonPosition.create({ userId: users[1].id, pageId, shares: 10 });
  assert.equal((await call(1, '/club')).card.level, '실버');
  const rules = (await call(0, '/studio')).policy;
  await call(0, '/studio-policy', {
    ...rules,
    lounge: 'tier1',
    features: { ...rules.features, album: 'tier1', chat: 'member', guest: 'off' },
  });
  await call(2, '/club/photo/' + photo, null, 403);
  await call(1, '/club/photo/' + photo);
  await call(null, '/club/chat', null, 403);
  await call(2, '/club/guest', null, 403);
  await call(1, '/club/items/' + photo, { action: 'remove' });
  assert.equal(await db.PersonAsset.count(), 0);
  const news = require('../src/services/fanNews');
  const r = {
    title: '수빈 투모로우바이투게더',
    publishedAt: new Date().toISOString(),
    url: 'https://example.test/news',
  };
  assert.equal(
    news.filter([r, r, { ...r, title: '수빈 우주소녀' }], ['수빈'], '투모로우바이투게더', Date.now()).length,
    1,
  );
  await page.update({ state: 'paused' });
  await call(1, '/club', null, 404);
  console.log('FAN CLUB PASS');
}
main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => db.sequelize.close());
