const request = require('supertest');
const sharp = require('sharp');
const db = require('../src/models');
const app = require('../server');

afterAll(() => db.sequelize.close());

test('uploaded post photo follows its post through publication, follower changes and deletion', async () => {
  expect(db.sequelize.options.storage).toBe(':memory:');
  await db.sequelize.sync();
  const register = async username => (await request(app).post('/api/auth/register')
    .send({ username, email: username + '@example.test', password: 'post-photo-password' }).expect(201)).body;
  const author = await register('picture-author');
  const viewer = await register('picture-reader');
  const auth = (req, account) => account ? req.set('Authorization', 'Bearer ' + account.token) : req;
  const source = await sharp({ create: { width: 52, height: 26, channels: 3, background: 'red' } }).png().toBuffer();
  const upload = bytes => auth(request(app).post('/api/upload/post'), author).attach('image', bytes, 'test.png');
  await upload(Buffer.from('not a photo')).expect(400);
  const save = async () => (await upload(source).expect(200)).body.imageUrl;
  const read = (url, viewer) => auth(request(app).get(new URL(url).pathname), viewer);
  const publish = (imageUrl, account, visibilityType = 'PUBLIC') => auth(request(app).post('/api/posts'), account)
    .send({ content: '사진 테스트', imageUrl, visibilityType });
  const url = await save();
  await read(url).expect(404);
  await publish(url, viewer).expect(400);
  const post = (await publish(url, author, 'FOLLOWERS_ONLY').expect(201)).body.post;
  await publish(url, author).expect(400);
  await read(url).expect(404);
  await read(url, viewer).expect(404);
  await read(url, author).expect(200).expect('Cache-Control', 'no-store');
  const follow = await db.Follow.create({ followerId: viewer.user.id, followingId: author.user.id });
  await read(url, viewer).expect(200);
  await follow.destroy();
  await read(url, viewer).expect(404);
  const replacement = await save();
  await auth(request(app).put('/api/posts/' + post.id), author)
    .send({ content: '사진 교체', imageUrl: replacement }).expect(200);
  await read(url, author).expect(404);
  await read(replacement, author).expect(200);
  await auth(request(app).delete('/api/posts/' + post.id), author).expect(200);
  await read(replacement, author).expect(404);
  expect(await db.PostPhoto.count()).toBe(0);
  const open = await save();
  await publish(open, author).expect(201);
  await read(open).expect(200).expect('Content-Type', 'image/webp');
});
