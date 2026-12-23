const assert = require('node:assert/strict');
const handler = require('../api/records');
async function get(file, status) {
  const res = {
    setHeader() {},
    status(n) {
      assert.equal(n, status);
      return this;
    },
    end(body) {
      return body;
    },
  };
  return handler({ query: { file } }, res);
}
(async () => {
  global.fetch = async () => ({ ok: true, json: async () => ({ visible: ['jin'] }) });
  await get('records/v.html', 410);
  const nativeId = '11111111-1111-4111-8111-111111111111';
  global.fetch = async () => ({ ok: true, json: async () => ({ visible: ['jin'], native: [nativeId] }) });
  assert((await get('sitemap.xml', 200)).includes('/records/' + nativeId + '.html'));
  for (const file of ['records/jin.html', 'records/index.html', 'sitemap.xml', 'index.html']) {
    const html = await get(file, 200);
    assert(!html.includes('/v.html') && !html.includes('href="v.html"'));
  }
  global.fetch = async () => ({
    ok: true,
    json: async () => ({
      visible: ['v'],
      revisions: {
        v: {
          version: 2,
          blocks: [
            { type: 'lead', text: '승인된 최신 소개', source: 'https://example.test' },
            {
              type: 'event',
              title: '공연',
              category: '공연',
              date: '2025-03-01',
              text: '공연 기록',
              source: 'https://example.test',
            },
          ],
          history: [{ date: '2025-03-02' }],
        },
      },
    }),
  });
  const revised = await get('records/v.html', 200);
  assert(revised.includes('승인된 최신 소개') && revised.includes('data-version="2"'));
  const id = '11111111-1111-4111-8111-111111111111';
  global.fetch = async (url) => ({
    ok: true,
    json: async () =>
      url.endsWith(id)
        ? { pageId: id, version: 1, name: '신규 인물', blocks: [{ type: 'lead', text: '공개 소개' }] }
        : { visible: [] },
  });
  assert((await get('records/' + id + '.html', 200)).includes('공개 소개'));
  global.fetch = async () => ({ ok: false, status: 503 });
  await get('records/jin.html', 503);
  assert(!(await get('index.html', 200)).includes('/jin.html'));
  console.log('VISIBILITY PASS');
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
