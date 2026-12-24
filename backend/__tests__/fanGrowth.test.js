process.env.REAL_MONEY_ENABLED = 'false';
const { randomUUID } = require('node:crypto');
const jwt = require('jsonwebtoken');
const db = require('../src/models');
const request = require('supertest')(require('../server'));
const dir = require('../src/services/personDirectory');
const { today } = require('../src/services/fanGames');
const anniversary = require('../src/services/anniversary');
const root = '/api/virtual/people';
let owner, fan, admin, page, p;
function send(user, url, body) {
  const r = request[body ? 'post' : 'get'](url);
  if (user) r.set('Authorization', 'Bearer ' + jwt.sign({ userId: user.id }, process.env.JWT_SECRET));
  return r.send(body);
}
const save = (user, kind, extras = {}) => send(user, root + '/home/save', { kind, ...extras });
beforeAll(async () => {
  expect(db.sequelize.options.storage).toBe(':memory:');
  await db.sequelize.sync();
  [owner, fan, admin] = await db.User.bulkCreate(
    ['owner', 'fan', 'admin'].map((username) => ({
      username,
      role: username === 'admin' ? 'admin' : 'user',
      password: 'fixture',
      email: username + '@example.test',
    })),
  );
  const e = dir.entries[0];
  page = await db.PersonPage.create({
    ...e,
    ownerId: owner.id,
    state: 'active',
    info: { ...e.info, marketAccess: true, expiresAt: new Date(Date.now() + 86400000).toISOString() },
  });
  p = root + '/' + page.id;
});
afterAll(() => db.sequelize.close());
test('guestbook respects consent, privacy, daily limit and deletion', async () => {
  const code = (await save(owner, 'room', { open: true, book: true }).expect(200)).body.code;
  const stamp = (user, index = 0) => save(user, 'stamp', { index, code });
  await stamp(owner).expect(403);
  await stamp(fan, -1).expect(400);
  await stamp(fan).expect(200);
  await stamp(fan).expect(409);
  const notes = (await send(null, root + '/home/visit/' + code).expect(200)).body.book.notes;
  expect(notes).toHaveLength(1);
  expect(JSON.stringify(notes)).not.toContain(fan.id);
  await save(admin, 'eraseStamp', { id: notes[0].id }).expect(403);
  await save(owner, 'eraseStamp', { id: notes[0].id }).expect(200);
  await stamp(fan).expect(409);
  await save(owner, 'room', { open: false, book: true }).expect(200);
  await stamp(admin).expect(403);
  await send(null, root + '/home/visit/' + code).expect(404);
});
test('source attribution is first touch and reporting is private', async () => {
  await save(fan, 'source', { channel: 'cup' }).expect(200);
  await save(fan, 'source', { channel: 'direct' }).expect(200);
  await send(fan, root + '/home/report').expect(403);
  expect((await send(admin, root + '/home/report')).body.sources).toEqual([{ channel: 'cup', count: 1 }]);
  await save(fan, 'readNews').expect(200);
  expect((await send(fan, root + '/home/feed?view=inbox')).body.readAt).toBeGreaterThan(0);
});
test('schedule stays private, cancels, publishes once and checks owner again', async () => {
  const queue = require('../src/services/studioQueue');
  const payload = { title: 'hello', body: 'test', publishAt: Date.now() + 180000 };
  await page.update({ info: { ...page.info, contentConsent: true } });
  const schedule = async () => (await send(owner, p + '/stories', payload).expect(200)).body.id;
  const id = await schedule();
  expect((await send(fan, p + '/studio')).body.scheduled).toEqual([]);
  expect((await send(owner, p + '/studio')).body.scheduled).toHaveLength(1);
  await send(fan, p + '/schedule-cancel', { id }).expect(404);
  await send(owner, p + '/schedule-cancel', { id }).expect(200);
  await send(owner, p + '/stories', { ...payload, publishAt: Date.now() }).expect(400);
  async function due() {
    const r = await db.FanEvent.findByPk(await schedule());
    await r.update({ day: 0, data: { ...r.data, at: 1 } });
  }
  await due();
  await Promise.all([queue.tick(), queue.tick()]);
  await queue.tick();
  expect(await db.PersonStory.count()).toBe(1);
  await due();
  await page.update({ ownerId: fan.id });
  await queue.tick();
  expect(await db.PersonStory.count()).toBe(1);
  expect((await queue.list(owner.id, page.id))[0].failed).toBe(true);
});
test('collectibles are earned and monthly attendance is persisted', async () => {
  await save(fan, 'room', { decoration: '🌟' }).expect(403);
  await save(fan, 'check').expect(200);
  await save(fan, 'room', { decoration: '🌟' }).expect(200);
  const data = (await send(fan, root + '/home/feed?view=room')).body;
  expect(data.stats.summary.attendance).toBe(1);
  expect(data.room.decoration).toBe('🌟');
  await save(fan, 'room', { decoration: '👑' }).expect(403);
});
test('challenge link ignores inactive profiles', async () => {
  const u = root + '/home/feed?view=play&ids=' + page.id;
  expect((await send(null, u)).body.suggest).toHaveLength(1);
  await page.update({ state: 'paused' });
  expect((await send(null, u)).body.suggest).toEqual([]);
});
