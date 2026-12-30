const request = require('supertest');
const sharp = require('sharp');
const app = require('../server');
const db = require('../src/models');

afterAll(() => db.sequelize.close());

test('profile photos are decoded, stripped of metadata and removed with their owner only', async () => {
  expect(db.sequelize.options.storage).toBe(':memory:');
  await db.sequelize.sync();
  const password = 'Photo-password42';
  const register = async username => (await request(app).post('/api/auth/register')
    .send({ username, email: username + '@example.test', password }).expect(201)).body;
  const owner = await register('photo-owner');
  const other = await register('other-photo');
  const upload = (session, data) => request(app).post('/api/upload/profile')
    .set('Authorization', 'Bearer ' + session.token).attach('image', data, 'image.png');
  await upload(owner, Buffer.from('invalid')).expect(400);
  const png = await sharp({ create: { width: 1000, height: 500, channels: 3, background: 'blue' } })
    .withMetadata().png().toBuffer();
  const save = async session => (await upload(session, png).expect(200)).body.imageUrl;
  const get = url => request(app).get(new URL(url).pathname);
  const original = await save(owner);
  const result = await get(original).expect(200).expect('Cache-Control', 'no-store').expect('Content-Type', 'image/webp');
  const metadata = await sharp(result.body).metadata();
  expect(metadata.width).toBe(768);
  expect(metadata.exif).toBeUndefined();
  const saveProfile = (session, profileImage, fields = {}) => request(app).put('/api/users/' + session.user.id)
    .set('Authorization', 'Bearer ' + session.token).send({ profileImage, ...fields });
  await saveProfile(other, original).expect(400);
  await saveProfile(owner, original).expect(200);
  const discarded = await save(owner);
  const draft = await save(owner);
  const unrelated = await save(other);
  await get(discarded).expect(404);
  await get(original).expect(200);
  await get(draft).expect(200);
  await saveProfile(owner, discarded).expect(400);
  await saveProfile(owner, draft, { username: 'other-photo' }).expect(400);
  await get(original).expect(200);
  await saveProfile(owner, draft).expect(200);
  await get(original).expect(404);
  await saveProfile(owner, null).expect(200);
  await get(draft).expect(404);
  const current = await save(owner);
  await saveProfile(owner, current).expect(200);
  const staged = await save(owner);
  const close = confirmation => request(app).post('/api/auth/account/close')
    .set('Authorization', 'Bearer ' + owner.token).send({ accountId: owner.user.id, password, confirmation });
  await close('').expect(400);
  await get(current).expect(200);
  await close('탈퇴').expect(200);
  await get(current).expect(404);
  await get(staged).expect(404);
  await get(original).expect(404);
  await get(draft).expect(404);
  await get(unrelated).expect(200);
});
