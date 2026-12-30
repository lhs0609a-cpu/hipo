const request = require('supertest');
const app = require('../server');
const db = require('../src/models');
const auth = (req, actor) => req.set('Authorization', 'Bearer ' + actor.token);
let author, reader, other;
beforeAll(async () => {
  expect(db.sequelize.options.storage).toBe(':memory:');
  await db.sequelize.sync();
  const register = async username => (await request(app).post('/api/auth/register')
    .send({ username, email: username + '@example.test', password: 'Post-access-42' }).expect(201)).body;
  author = await register('writer55');
  reader = await register('react55');
  other = await register('react66');
});
afterAll(() => db.sequelize.close());
const create = () => db.Post.create({ userId: author.user.id, content: 'picture', visibilityType: 'PUBLIC' });
const like = (id, actor, active) => auth(request(app).post('/api/posts/' + id + '/like'), actor)
  .send({ active, accountId: actor.user.id });
const save = (id, active) => auth(request(app).post('/api/bookmarks/' + id), reader).send({ active });

test('a repeated like does not undo the first request', async () => {
  const { id } = await create();
  await like(id, reader, true).expect(200);
  const retry = await like(id, reader, true).expect(200);
  expect(retry.body).toMatchObject({ isLiked: true, likesCount: 1 });
});
test('removing and restoring a like never credits the same post twice', async () => {
  const { id } = await create();
  for (const state of [true, false, true]) await like(id, reader, state).expect(200);
  const where = { userId: reader.user.id, relatedId: id, source: 'LIKE' };
  expect(await db.CoinTransaction.count({ where })).toBe(1);
  expect(await db.Notification.count({ where: { actorId: reader.user.id, postId: id, type: 'like' } })).toBe(1);
});
test('concurrent users get an accurate total, duplicate saves converge and account mismatch fails', async () => {
  const post = await create();
  const results = await Promise.all([reader, other, reader].map(actor => like(post.id, actor, true)));
  expect(results.map(r => r.status)).toEqual([200, 200, 200]);
  expect((await post.reload()).likesCount).toBe(2);
  expect(await db.Like.count({ where: { postId: post.id } })).toBe(2);
  const saves = await Promise.all([true, true].map(active => save(post.id, active)));
  expect(saves.map(r => r.body.isBookmarked)).toEqual([true, true]);
  await save(post.id, false).expect(200);
  await save(post.id, false).expect(200);
  expect(await db.Bookmark.count({ where: { postId: post.id } })).toBe(0);
  await save(post.id, 'false').expect(400);
  await auth(request(app).post('/api/posts/' + post.id + '/like'), reader)
    .send({ accountId: other.user.id, active: false }).expect(409);
  await post.update({ likesCount: 0 });
  await like(post.id, reader, false).expect(200);
  expect((await post.reload()).likesCount).toBe(1);
  const oldClient = await like(post.id, reader, undefined).expect(200);
  expect(oldClient.body.isLiked).toBe(true);
});
