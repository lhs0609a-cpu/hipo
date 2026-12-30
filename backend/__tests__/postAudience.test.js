const request = require('supertest');
const app = require('../server');
const db = require('../src/models');
const auth = (req, actor) => req.set('Authorization', 'Bearer ' + actor.token);
const create = async (account, content, visibilityType = 'FOLLOWERS_ONLY') =>
  (await auth(request(app).post('/api/posts'), account).send({ content, visibilityType }).expect(201)).body.post;
const comment = (actor, id, content) => auth(request(app).post('/api/posts/' + id + '/comments'), actor).send({ content });
const inbox = actor => auth(request(app).get('/api/notifications'), actor).expect(200);
const toggle = (actor, id) => auth(request(app).post('/api/bookmarks/' + id), actor);
const posts = actor => auth(request(app).get('/api/bookmarks'), actor).expect(200);
let author, reader, stranger;
beforeAll(async () => {
  expect(db.sequelize.options.storage).toBe(':memory:');
  await db.sequelize.sync();
  const register = async username => (await request(app).post('/api/auth/register')
    .send({ username, email: username + '@example.test', password: 'Post-access-42' }).expect(201)).body;
  author = await register('creator77');
  reader = await register('reader77');
  stranger = await register('visitor77');
});
afterAll(() => db.sequelize.close());

test('private post and comment mentions notify only eligible recipients, and links expire on unfollow', async () => {
  const follow = await db.Follow.create({ followerId: reader.user.id, followingId: author.user.id });
  const post = await create(author, 'private @reader77 @visitor77');
  await comment(author, post.id, 'reply @reader77 @visitor77').expect(201);
  const received = (await inbox(reader)).body.notifications.filter(n => n.postId === post.id);
  expect(received).toHaveLength(2);
  expect(await db.Notification.count({ where: { userId: stranger.user.id, postId: post.id } })).toBe(0);
  await toggle(reader, post.id).expect(200);
  expect((await posts(reader)).body.posts[0].content).toContain('private');
  await follow.destroy();
  const after = await inbox(reader);
  expect(after.headers['cache-control']).toContain('no-store');
  expect(JSON.stringify(after.body)).not.toContain(post.id);
  expect(JSON.stringify(after.body)).not.toContain('creator77');
  const locked = (await posts(reader)).body.posts[0];
  expect(locked).toMatchObject({ contentLocked: true, content: '', imageUrl: null, comments: [] });
  await auth(request(app).get('/api/posts/' + post.id + '/comments'), reader).expect(403);
  await comment(reader, post.id, 'lost access').expect(403);
  await toggle(reader, post.id).expect(200);
  await toggle(reader, post.id).expect(403);
  expect((await posts(reader)).body.posts).toHaveLength(0);
});

test('monthly quota and comment counters remain consistent for simultaneous writes', async () => {
  const post = await create(author, 'quota', 'PUBLIC');
  const stock = await db.Stock.create({ userId: author.user.id });
  await db.Holding.create({ holderId: reader.user.id, stockId: stock.id, shares: 1 });
  const results = await Promise.all(['first', 'second'].map(content => comment(reader, post.id, content)));
  expect(results.map(r => r.status).sort()).toEqual([201, 403]);
  expect(await db.Comment.count({ where: { postId: post.id } })).toBe(1);
  expect((await db.Post.findByPk(post.id)).commentsCount).toBe(1);
  await comment(reader, post.id, { wrong: true }).expect(400);
  const saved = results.find(r => r.status === 201).body.comment;
  const url = '/api/posts/comments/' + saved.id;
  await auth(request(app).delete(url), stranger).expect(403);
  const removals = await Promise.all([1, 2].map(() => auth(request(app).delete(url), reader)));
  expect(removals.map(r => r.status).sort()).toEqual([200, 404]);
  expect((await db.Post.findByPk(post.id)).commentsCount).toBe(0);
  await comment(reader, post.id, 'quota retained after deletion').expect(403);
});

test('failed writes preserve quota, account mismatch blocks replies, closure clears bookmarks and sent social notices', async () => {
  const post = await create(author, 'public thread', 'PUBLIC');
  const stock = await db.Stock.findOne({ where: { userId: author.user.id } }) ||
    await db.Stock.create({ userId: author.user.id });
  await db.Holding.create({ holderId: stranger.user.id, stockId: stock.id, shares: 1 });
  await auth(request(app).post('/api/posts/' + post.id + '/comments'), stranger)
    .send({ accountId: reader.user.id, content: 'wrong session' }).expect(409);
  const failed = jest.spyOn(db.Comment, 'create').mockRejectedValueOnce(new Error('fixture'));
  try { await comment(stranger, post.id, 'discard').expect(500); } finally { failed.mockRestore(); }
  expect(await db.CommentLimit.count({ where: { userId: stranger.user.id } })).toBe(0);
  const sent = (await comment(stranger, post.id, 'first reply').expect(201)).body.comment;
  const url = '/api/posts/comments/' + sent.id;
  await auth(request(app).put(url), reader).send({ content: 'someone else' }).expect(403);
  await auth(request(app).put(url), stranger).send({ content: 'updated' }).expect(200);
  await toggle(stranger, post.id).expect(200);
  const accountId = stranger.user.id;
  const close = () => auth(request(app).post('/api/auth/account/close'), stranger)
    .send({ accountId, password: 'Post-access-42', confirmation: '탈퇴' });
  await close().expect(409);
  expect(await db.Notification.count({ where: { actorId: accountId, type: 'comment' } })).toBe(1);
  await db.Holding.destroy({ where: { holderId: accountId } });
  await close().expect(200);
  expect(await db.Bookmark.count({ where: { userId: accountId } })).toBe(0);
  expect(await db.Notification.count({ where: { actorId: accountId, type: 'comment' } })).toBe(0);
  expect((await db.Comment.findByPk(sent.id)).content).toBe('updated');
});
