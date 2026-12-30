// One non-mutating probe per invocation. Exit 1 on failure, write JSON for an external scheduler.
const fs = require('node:fs');
const path = require('node:path');
const backend = 'https://hipo-backend.fly.dev';
const checks = [
  ['web', 'https://frontend-ruddy-eight-75.vercel.app/app', async (response, request, options, url) => {
    if (!response.headers.get('content-type')?.includes('text/html')) return false;
    const match = (await response.text()).match(/<script\b[^>]*\ssrc=["'](\/_expo\/static\/js\/web\/[a-z0-9_.-]+\.js)["']/i);
    if (!match) return false;
    const asset = await request(new URL(match[1], url).href, {
      ...options, headers: { Range: 'bytes=0-255' },
    });
    try {
      if (![200, 206].includes(asset.status) || !/javascript/i.test(asset.headers.get('content-type'))) return false;
      if (!asset.body) return false;
      const reader = asset.body.getReader();
      try {
        const first = await reader.read();
        return !first.done && first.value.length > 0;
      } finally { reader.releaseLock(); }
    } finally {
      if (asset.body && !asset.body.locked) await asset.body.cancel();
    }
  }],
  ['health', backend + '/health', async response => {
    const data = await response.json();
    return data.status === 'OK' && data.economyMode === 'virtual';
  }],
  ['settlement', backend + '/ready', async response => {
    const data = await response.json();
    return data.ready === true && data.worker?.ready === true && data.overdue === 0;
  }],
];

async function probe(request = fetch) {
  const results = await Promise.all(checks.map(async ([name, url, validate]) => {
    const start = Date.now();
    let ok = false, status = null;
    try {
      const options = { signal: AbortSignal.timeout(15000), redirect: 'error', cache: 'no-store' };
      const response = await request(url, options);
      status = response.status;
      ok = status === 200 && await validate(response, request, options, url);
    } catch { /* report only status and duration, never response bodies or credentials */ }
    return { name, ok, status, ms: Date.now() - start };
  }));
  return { time: new Date().toISOString(), ok: results.every(r => r.ok), results };
}

function transition(previous, result) {
  const failed = result.results.filter(r => !r.ok).map(r => r.name);
  const prior = previous?.failed || [];
  const event = failed.length ? (prior.length ? 'ongoing' : 'incident') : prior.length ? 'recovered' : 'healthy';
  const changed = event === 'ongoing' &&
    (prior.length !== failed.length || failed.some(name => !prior.includes(name)));
  const started = previous?.since || result.time;
  const durationMs = prior.length ? Math.max(0, Date.parse(result.time) - Date.parse(started)) : 0;
  return { ...result, event, failed, changed, durationMs, since: failed.length ? started : null };
}

async function run() {
  const dir = path.resolve(__dirname, '../../tmp/operations');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'status.json');
  const previous = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
  const state = transition(previous, await probe());
  const line = JSON.stringify(state);
  fs.writeFileSync(file + '.' + process.pid, line);
  fs.renameSync(file + '.' + process.pid, file);
  if (state.event === 'incident' || state.event === 'recovered' || state.changed)
    fs.appendFileSync(path.join(dir, 'events.jsonl'), line + '\n');
  console.log(line);
  if (!state.ok) process.exitCode = 1;
}

module.exports = { probe, transition };
if (require.main === module) run().catch(e => { console.error(e.name); process.exitCode = 2; });
