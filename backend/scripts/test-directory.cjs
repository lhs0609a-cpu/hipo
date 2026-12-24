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
const request = require('supertest')(require('../server'));
const db = require('../src/models');
const ex = require('../src/services/personExchange');
async function main() {
  assert.equal(db.sequelize.options.storage, ':memory:');
  await db.sequelize.sync();
  const users = [];
  for (const username of ['owner', 'buyer', 'staff'])
    users.push(
      await db.User.create({
        username,
        email: username + '@example.test',
        password: 'test',
        role: username === 'staff' ? 'admin' : 'user',
        poBalance: 10000,
      }),
    );
  const [owner, buyer] = users;
  const call = async (i, path, body, status = 200) => {
    const token = require('jsonwebtoken').sign({ userId: users[i].id }, process.env.JWT_SECRET);
    const res = await request[body ? 'post' : 'get']('/api' + path)
      .set('Authorization', 'Bearer ' + token)
      .send(body);
    assert.equal(res.status, status, path + ' ' + JSON.stringify(res.body).slice(0, 180));
    return res.body;
  };
  const seed = require('../src/services/seedDirectory');
  const base = '/virtual/people';
  const total = require('../src/services/personDirectory').entries.length;
  const dry = await seed();
  const entries = require('../src/services/personDirectory').entries;
  assert.equal(new Set(entries.map((e) => e.handle)).size, total);
  assert(entries.every((e) => e.info.source.startsWith('https://') && e.info.job.length <= 60));
  const first = await call(1, base + '/ticker/list');
  assert.deepEqual(first.items, []);
  assert.equal(dry.planned, total);
  assert.equal(await db.PersonPage.count(), 0);
  assert.equal((await seed(true)).linked, 5);
  assert.equal((await seed(true)).planned, 0);
  assert.equal(await db.PersonMarket.count(), total);
  assert.equal(await db.PersonPage.sum('issued'), 0);
  assert.equal(await db.PersonMarket.count({ where: { nextAt: null, opensAt: null, due: null } }), total);
  for (const [q, n] of Object.entries({
    수빈: 2,
    도영: 2,
    김재원: 2,
    침착맨: 1,
    '아리아나 그란데': 1,
    'Ryan Trahan': 1,
    우왁굳: 1,
    임영웅: 1,
    지드래곤: 1,
    GD: 1,
    비비: 1,
    '백상 강호동': 1,
    'https://ch.sooplive.co.kr/devil0108': 1,
    'https://www.sooplive.com/station/devil0108': 1,
    '미스터 비스트': 1,
    딜리버리없는채널: 0,
    '@MrBeastGaming': 1,
    'https://m.youtube.com/@mrbeast/videos?si=test': 1,
    'https://www.instagram.com/ggulggulsuna/': 1,
    'https://www.tiktok.com/@a.bite': 1,
    박진영: 2,
    우영: 2,
    BTS: 7,
    'TXT-01': 1,
    정우영: 2,
    김태훈: 3,
    'Elias Pettersson': 2,
    Ohtani: 1,
    류현진: 1,
    IVE: 6,
    V: 1,
    IU: 1,
    'Taylor Swift': 1,
    '톰 크루즈': 1,
    '인도 배우': 15,
    '국내 축구': 26,
    '해외 축구': 14,
    '빅히트 뮤직': 12,
    아이브: 6,
  })) {
    const data = await call(1, base + '/ticker/list?q=' + encodeURIComponent(q));
    assert.equal(data.items.length, n, q);
    assert.equal(new Set(data.items.map((p) => p.catalogCode)).size, n);
    assert(data.items.every((p) => p.phase === 'wiki' && p.price === null));
    const list = await call(1, base + '/?q=' + encodeURIComponent(q));
    assert.equal(list.total, n);
  }
  for (const [q, n] of Object.entries({
    KBO: 299,
    MLB: 1632,
    NHL: 701,
    국내: 1338,
    해외: 3318,
    인플루언서: 919,
    SOOP: 121,
    스트리미: 313,
    숲: 121,
    백상: 254,
    연예인: 1136,
  })) {
    const list = await call(1, base + '/?q=' + encodeURIComponent(q));
    assert.equal(list.total, n, q);
    assert.equal(list.pages.length, 100);
    const last = await call(1, base + '/ticker/list?offset=' + (n - 1) + '&q=' + encodeURIComponent(q));
    assert.equal(last.items.length, 1);
    assert.equal(last.more, false);
  }
  for (const [q, code] of [
    ['https://bj.afreecatv.com/devil0108', 'SBX-143'],
    ['이지은', 'EDAM-01'],
    ['Kris Collins', 'YGX-164'],
    ['권지용', 'GD-01'],
  ]) {
    const match = await call(1, base + '/?q=' + encodeURIComponent(q));
    assert.equal(match.pages[0].catalogCode, code);
    if (code === 'SBX-143')
      assert.deepEqual(
        match.pages[0].channels.map((c) => c.platform),
        ['YouTube', 'SOOP'],
      );
  }
  const mr = (await call(1, base + '/?q=MrBeast')).pages[0];
  assert.equal(mr.channels.length, 4);
  assert.equal((await call(1, base + '/?q=MrBeastGaming')).pages[0].id, mr.id);
  const handle = 'https://youtube.com/@MrBeastGaming/videos?si=test';
  await call(
    1,
    base + '/',
    { name: '다른 이름', handle, source: handle, bio: '같은 채널', job: '유튜버' },
    409,
  );
  await call(
    1,
    base + '/' + mr.id + '/review',
    { kind: 'claim', proofUrl: 'https://www.youtube.com/@dlwlrma' },
    400,
  );
  assert.equal((await call(1, base + '/?q=dlwlrma')).pages[0].catalogCode, 'EDAM-01');
  const directory = require('../src/services/personDirectory');
  const facts = require('../src/data/profileFacts.json');
  const catalog = new Map(entries.map(e => [e.info.catalogCode, e]));
  assert.equal(Object.keys(facts).length, entries.length);
  const photos = require('../src/data/profilePhotos.json');
  for (const [code, photo] of Object.entries(photos)) {
    assert(catalog.has(code) && photo.credit);
    assert(['thumb.wikimedia.org', 'upload.wikimedia.org'].includes(new URL(photo.url).host));
    assert(photo.source.startsWith('https://commons.wikimedia.org/wiki/File:'));
    assert(photo.terms.startsWith('https://creativecommons.org/licenses/'));
  }
  for (const [code, fact] of Object.entries(facts)) {
    assert(Object.keys(fact).length > 0, code);
    const entry = catalog.get(code);
    assert(entry, code);
    const p = directory.displayProfile(entry.id, entry.info);
    assert.equal(p.marketAccess, false);
    assert.equal(p.catalogCode, code);
    assert(p.bio.length <= 1200 && p.source.startsWith('https://'));
    if (p.birthDate) assert.equal(new Date(p.birthDate).toISOString().slice(0,10), p.birthDate);
    if (fact.channelSource) assert.equal(directory.channelOwner(fact.channelSource), entry.id);
    const blocks = directory.profileBlocks(entry.id, entry.info);
    assert(blocks.every(b => b.source.startsWith('https://') && b.text && b.text.length <= 2400), code);
    if (fact.subscribers) assert(fact.channelSource && fact.subscribers.includes('조회'));
    const edited = { ...entry.info, bio: '검수한 소개' };
    assert.equal(directory.displayProfile(entry.id, edited), edited);
  }
  const iu = catalog.get('EDAM-01');
  const iuDetail = await call(1, base + '/' + iu.id);
  assert.equal(iuDetail.page.portrait.source, photos['EDAM-01'].source);
  assert(!('portrait' in (await call(1, base + '/?q=EDAM-01')).pages[0]));
  const singer = (await call(1, base + '/?q=' + encodeURIComponent('별빛 같은 나의 사랑아'))).pages[0];
  assert.equal(singer.catalogCode, 'GD-04');
  assert(singer.debut.includes('2016'));
  assert.equal(singer.price, null);
  const record = await call(1, base + '/wiki/' + singer.id + '?version=1');
  assert(record.blocks.some(b => b.id === 'works' && b.source.includes('yna.co.kr')));
  const jay = (await call(1, base + '/?q=STY-2023-0000')).pages[0];
  assert(jay.nominations.includes('2023 Creator of the Year'));
  assert(!jay.awards.includes('2023 Creator of the Year'));
  const v = await call(1, base + '/wiki/v');
  assert.equal(v.catalogCode, 'BTS-06');
  assert.equal(v.marketOpen, false);
  const id = (await call(1, base + '/?q=TXT-01')).pages[0].id;
  const url = base + '/' + id;
  assert.equal((await call(1, base + '/wiki/' + id)).catalogCode, 'TXT-01');
  const detail = await call(1, url);
  assert.equal(detail.page.price, null);
  await call(1, url + '/buy', { kind: 'issue', quantity: 1, price: 100, key: randomUUID() }, 403);
  await call(0, url + '/review', { kind: 'claim' }, 400);
  await call(0, url + '/review', { kind: 'claim', proofUrl: 'https://example.org/account' });
  assert.equal(await db.PersonBid.count(), 0);
  const pending = (await call(2, base + '/review')).pending[0];
  assert.equal(pending.data.proofUrl, 'https://example.org/account');
  assert(!pending.data.challenge);
  const approve = async (kind, extra = {}, status = 200) => {
    const row = await db.PersonReview.findOne({ where: { pageId: id, kind, state: 'pending' } });
    return call(
      2,
      base + '/moderate/' + row.id,
      { action: 'approve', note: 'verified', checked: true, ...extra },
      status,
    );
  };
  await approve('claim', { challenge: (await db.PersonReview.findByPk(pending.id)).data.challenge });
  const reference = 'TEST-1234';
  await call(0, url + '/review', {
    kind: 'license',
    terms: 'virtual-v1',
    identityUse: true,
    simulation: true,
    reference,
  });
  await approve('license', { reference, expiresAt: new Date(Date.now() + 3 * ex.day).toISOString() });
  await approve('listing', {}, 409);
  await call(1, url + '/fans', { kind: 'interest', enabled: true });
  process.env.HIPO_LISTING_MIN = '1';
  await approve('listing');
  assert.equal((await call(1, url)).phase, 'opening');
  await call(1, url + '/buy', { kind: 'issue', quantity: 1, price: 100, key: randomUUID() });
  const market = await db.PersonMarket.findByPk(id);
  const past = new Date(Date.now() - 1000);
  await market.update({ opensAt: past, nextAt: past });
  await ex.tick();
  assert.equal((await call(1, url)).phase, 'batch');
  assert.equal((await db.PersonPage.findByPk(id)).issued, 1);
  await db.PersonPage.update({ state: 'paused' }, { where: { id } });
  assert.equal((await seed(true)).planned, 0);
  assert.equal((await call(1, base + '/?q=TXT-01')).total, 0);
  console.log('DIRECTORY PASS');
}
main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => db.sequelize.close());
