const request = require('supertest');
const app = require('../server');
const db = require('../src/models');
const tag = name => request(app).get('/api/hashtags/' + name).expect(200);
const trends = () => request(app).get('/api/hashtags/trending').expect(200);
const auth = (req, account) => req.set('Authorization', 'Bearer ' + account.token);
let owner, reader;
const post = async (content, visibilityType = 'PUBLIC') =>
  (await auth(request(app).post('/api/posts'), owner).send({ content, visibilityType }).expect(201)).body.post;

beforeAll(async () => {
  expect(db.sequelize.options.storage).toBe(':memory:');
  await db.sequelize.sync();
  const register = async username => (await request(app).post('/api/auth/register')
    .send({ username, email: username + '@example.test', password: 'Private-posts42' }).expect(201)).body;
  owner = await register('author-test');
  reader = await register('reader-test');
});
afterAll(() => db.sequelize.close());

test('public hashtag discovery excludes restricted posts and legacy private associations', async () => {
  const hidden = await post('private #mixed #hidden', 'FOLLOWERS_ONLY');
  const visible = await post('public #mixed');
  const legacy = await db.Hashtag.create({ name: 'legacy', count: 11 });
  await (await db.Post.findByPk(hidden.id)).addHashtag(legacy);
  const result = (await tag('mixed')).body;
  expect(result.posts.map(p => p.id)).toEqual([visible.id]);
  expect(result.count).toBe(1);
  for (const name of ['hidden', 'legacy']) expect((await tag(name)).body).toEqual({ posts: [], count: 0 });
  expect((await trends()).body.hashtags).toEqual([{ name: 'mixed', count: 1 }]);
});

test('editing and deleting a post updates public tag counts and rolls back a failed save', async () => {
  const first = await post('#one #two');
  await post('#one');
  const url = '/api/posts/' + first.id;
  const edit = (actor, content) => auth(request(app).put(url), actor).send({ content });
  await edit(reader, '#three').expect(403);
  await auth(request(app).delete(url), reader).expect(403);
  const failure = jest.spyOn(db.Hashtag, 'findOrCreate').mockRejectedValueOnce(new Error('fixture'));
  try { await edit(owner, '#three').expect(500); } finally { failure.mockRestore(); }
  expect((await db.Post.findByPk(first.id)).content).toBe('#one #two');
  expect((await tag('one')).body.count).toBe(2);
  await edit(owner, '#three').expect(200);
  expect((await tag('one')).body.count).toBe(1);
  expect((await tag('two')).body.count).toBe(0);
  expect((await tag('three')).body.count).toBe(1);
  await auth(request(app).delete(url), owner).expect(200);
  expect((await tag('three')).body.count).toBe(0);
  expect(await db.Hashtag.count({ where: { name: 'three' } })).toBe(0);
  await auth(request(app).post('/api/posts'), reader)
    .send({ accountId: owner.user.id, content: 'stale' }).expect(409);
});
