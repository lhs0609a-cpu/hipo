const request = require('supertest');
const app = require('../server');
const db = require('../src/models');
const passport = require('../src/config/passport');
const identity = require('../src/services/googleIdentity');
const { confirm } = require('../src/services/googleReauth');
const profile = { id: 'linked', emails: [{ verified: true, value: 'linked@example.test' }] };
const credentials = { email: profile.emails[0].value, username: 'linked', password: 'Testing-password12' };
const post = (path, body, token) => request(app).post('/api/auth/' + path)
  .set('Authorization', 'Bearer ' + token).send(body);

afterAll(() => db.sequelize.close());

test('Google verification binds subject, session and operation, expires and cannot be replayed or skip OTP', async () => {
  expect(db.sequelize.options.storage).toBe(':memory:');
  await db.sequelize.sync();
  const { token, user } = (await post('register', credentials).expect(201)).body;
  const other = (await post('login', credentials).expect(200)).body.token;
  expect(token).not.toBe(other);
  const mock = jest.spyOn(passport, '_strategy').mockReturnValue({});
  try {
    const accountId = user.id;
    const start = () => post('account/google-start', { action: 'recovery-code', accountId }, token);
    await start().expect(409);
    await identity(profile);
    await expect(identity({ ...profile, id: 'wrong' })).rejects.toThrow();
    const { challenge } = (await start().expect(200)).body;
    expect(await confirm(challenge, { ...profile, id: 'wrong' })).toBe(false);
    expect(await confirm(challenge, { ...profile, emails: [{ verified: false, value: credentials.email }] })).toBe(false);
    const { code } = await confirm(challenge, profile);
    expect(await confirm(challenge, profile)).toBe(false);
    const issue = (googleProof, session = token) => post('account/recovery-code', { googleProof }, session);
    await issue(code, other).expect(400);
    await post('account/close', { accountId, confirmation: '탈퇴', googleProof: code }, token).expect(400);
    await issue(code).expect(200);
    await issue(code).expect(400);
    const next = async () => (await confirm((await start().expect(200)).body.challenge, profile)).code;
    const expired = await next();
    await db.GoogleLink.update({ expiresAt: new Date(0) }, { where: { userId: accountId } });
    await issue(expired).expect(400);
    await db.User.update({ twoFactorEnabled: true, twoFactorSecret: require('speakeasy').generateSecret().base32 },
      { where: { id: accountId } });
    const result = await issue(await next()).expect(400);
    expect(result.body.error).toContain('6자리');
  } finally { mock.mockRestore(); }
});
