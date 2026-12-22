// Refresh the build from approved public revisions. No login or admin credentials.
const fs = require('node:fs'),
  path = require('node:path');
const build = require('./build-records.cjs');
async function main(dist) {
  const api = process.env.HIPO_WIKI_API || 'https://hipo-backend.fly.dev/api/virtual/people/wiki';
  const source = path.join(__dirname, '../content/records');
  const docs = fs.readdirSync(source).filter((f) => f.endsWith('.json'));
  const revisions = {};
  for (const f of docs) {
    const slug = f.slice(0, -5);
    const res = await fetch(api + '/' + slug, { signal: AbortSignal.timeout(15000) });
    if (!res.ok) throw Error(slug + ' HTTP ' + res.status);
    const { blocks, history, version } = await res.json();
    if (!Array.isArray(blocks) || !Number.isInteger(version)) throw Error(slug + ' invalid snapshot');
    revisions[slug] = { blocks, history, version };
  }
  build(dist, revisions);
}
module.exports = main;
if (require.main === module)
  main(path.resolve(process.argv[2] || path.join(__dirname, '../dist'))).catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
  });
