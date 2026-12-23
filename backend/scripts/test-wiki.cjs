// Integration test confined to a fresh, nonpersistent SQLite database.
const { randomUUID } = require('node:crypto');
const assert = require('node:assert/strict');
Object.assign(process.env, {
  NODE_ENV: 'test',
  DB_STORAGE: ':memory:',
  DATABASE_URL: '',
  POSTGRES_URL: '',
  JWT_SECRET: randomUUID(),
  REAL_MONEY_ENABLED: 'false',
});
const app = require('../server');
const db = require('../src/models');
const jwt = require('jsonwebtoken');
async function main() {
  assert.equal(db.sequelize.options.storage, ':memory:');
  assert.equal(db.sequelize.getDialect(), 'sqlite');
  await db.sequelize.sync();
  const users = await Promise.all(
    ['staff', 'reader', 'other', 'moderator'].map((username, i) =>
      db.User.create({
        username,
        email: username + '@example.test',
        password: 'local',
        role: i === 0 || i === 3 ? 'admin' : 'user',
        poBalance: 10000,
      }),
    ),
  );
  const srv = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => srv.once('listening', resolve));
  const url = 'http://127.0.0.1:' + srv.address().port + '/api/virtual/people/wiki/';
  async function call(path, n, data, status = 200) {
    const headers = { 'Content-Type': 'application/json' };
    if (n != null)
      headers.Authorization =
        'Bearer ' + jwt.sign({ userId: users[n].id }, process.env.JWT_SECRET, { expiresIn: '5m' });
    const res = await fetch(url + path, {
      headers,
      method: data ? 'POST' : 'GET',
      body: data ? JSON.stringify(data) : undefined,
    });
    const body = await res.json();
    assert.equal(res.status, status, path + ': ' + res.status + ' ' + JSON.stringify(body).slice(0, 120));
    return body;
  }
  try {
    const source = 'https://example.test/source',
      suggest = {
        type: 'section',
        reason: '문단 추가',
        title: '새 기록',
        text: '테스트용 자료',
        source,
        version: 1,
      };
    const decision = (id, reward = false, approve = true) => ({ id, note: '검토 결과', approve, reward });
    const queue = async (n) => (await call('v', n)).queue;
    await call('unknown', null, null, 404);
    await call('v/suggest', null, suggest, 401);
    await call('v/suggest', 1, { ...suggest, source: 'http://example.test' }, 400);
    await call('v/suggest', 1, { ...suggest, type: 'media' }, 400);
    await call('v/suggest', 1, { ...suggest, type: 'event', date: '2023-02-30' }, 400);
    await call('v/suggest', 1, suggest);
    await call('v/suggest', 1, suggest, 409);
    await call('v/suggest', 2, { ...suggest, title: '동시 편집' });
    const id = (await queue(1))[0].id,
      other = (await queue(2))[0].id;
    assert.equal((await queue(null)).length, 0);
    assert.equal((await call('v')).version, 1);
    await call('v/moderate', 2, decision(id), 403);
    await call('v/moderate', 0, decision(id, true));
    await call('v/moderate', 0, decision(id, true), 409);
    await call('v/moderate', 0, decision(other), 409);
    await call('v/moderate', 0, decision(other, false, false));
    await users[1].reload();
    assert.equal(users[1].poBalance, 10000);
    assert.equal((await call('v')).history[0].xp,10);
    const current = await call('v');
    assert.equal(current.version, 2);
    assert.equal(current.blocks.at(-1).text, suggest.text);
    assert.equal(current.ranking[0].count, 1);
    await call('v/suggest', 1, {
      ...suggest,
      version: 2,
      type: 'event',
      title: '공연',
      text: '공연 활동',
      date: '2025-01-01',
      category: '콘서트',
    });
    const second = (await queue(1))[0].id;
    await call('v/moderate', 0, decision(second, true), 409);
    await call('v/moderate', 0, decision(second));
    await call('v/suggest', 0, { restoreVersion: 1, version: 3, reason: '원본 복구' });
    const restore = (await queue(0))[0].id;
    await call('v/moderate', 0, decision(restore), 403);
    await call('v/moderate', 3, decision(restore, true));
    const reverted = await call('v');
    assert.equal(reverted.version, 4);
    assert.deepEqual(reverted.blocks, (await call('v?version=1')).blocks);
    assert.deepEqual(current.blocks, (await call('v?version=2')).blocks);
    await call('v/discuss', 1, { kind: 'talk', text: '검토 요청' });
    const target = (await call('v')).comments[0].id;
    await call('v/remove', 2, { id: target }, 403);
    await call('v/discuss', 2, { kind: 'report', target, text: '신고' });
    await call('v/moderate', 0, decision((await queue(0))[0].id));
    assert.equal((await call('v')).comments.length, 0);
    const page = await db.PersonPage.create({
      name: '뷔',
      info: { name: '뷔' },
      handle: source,
      state: 'active',
    });
    await call('v/policy', 1, { locked: true, handle: source, pageId: page.id }, 403);
    await call('jin/policy', 0, { locked: true, handle: source, pageId: page.id }, 400);
    const fan = { kind: 'interest', enabled: true };
    await call('v/fans', null, fan, 401);
    await call('v/fans', 1, fan);
    await call('../' + page.id + '/fans', 1, fan);
    await call('v/fans', 2, { kind: 'invite', enabled: true });
    await call('v/policy', 0, { locked: true, handle: source, pageId: page.id });
    assert.equal((await call('v', 1)).fans.interests, 1);
    assert.equal((await call('../' + page.id, 2)).fans.requested, true);
    await call('../' + page.id + '/fans', 1, { ...fan, enabled: false });
    assert.equal((await call('v', 1)).fans.interests, 0);
    assert.equal((await call('linked/' + page.id)).slug, 'v');
    await call('v/suggest', 1, { ...suggest, version: 4 }, 403);
    await call('v/policy', 0, { locked: false });
    assert.equal((await call('linked/' + page.id)).slug, null);
    assert.equal((await users[1].reload()).poBalance, 10000);
    await call('jin/suggest', 1, { ...suggest, title: undefined, type: 'related', related: 'v' });
    await call('jimin/suggest', 1, { ...suggest, type: 'media', media: source }, 400);
    await call('jimin/suggest', 1, { ...suggest, type: 'media', media: source, rights: '공식 채널 링크' });
    console.log('WIKI TEST PASS');
  } finally {
    srv.close();
  }
}
main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
