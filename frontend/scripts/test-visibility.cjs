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
  for (const file of ['records/jin.html', 'records/index.html', 'sitemap.xml', 'index.html']) {
    const html = await get(file, 200);
    assert(!html.includes('/v.html') && !html.includes('href="v.html"'));
  }
  global.fetch = async () => ({ ok: false, status: 503 });
  await get('records/jin.html', 503);
  assert(!(await get('index.html', 200)).includes('/jin.html'));
  console.log('VISIBILITY PASS');
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
