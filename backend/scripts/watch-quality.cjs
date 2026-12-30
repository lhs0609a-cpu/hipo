// Local source checks only. No deployment, live credentials or production requests.
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const root = path.resolve(__dirname, '../..');
const folder = path.join(root, 'tmp', 'quality');
fs.mkdirSync(folder, { recursive: true });
const lock = path.join(folder, 'pid');
const stop = path.join(folder, 'stop');
const status = path.join(folder, 'status.json');
if (process.argv.includes('--stop')) {
  if (fs.existsSync(lock)) fs.writeFileSync(stop, 'stop');
  return;
}
if (fs.existsSync(lock)) {
  const pid = Number(fs.readFileSync(lock, 'utf8'));
  try { process.kill(pid, 0); console.log('Already running', pid); return; }
  catch (e) { if (e.code !== 'ESRCH') throw e; }
  fs.unlinkSync(lock);
}
fs.writeFileSync(lock, String(process.pid), { flag: 'wx' });
if (fs.existsSync(stop)) fs.unlinkSync(stop);
process.on('exit', () => {
  if (fs.existsSync(lock) && fs.readFileSync(lock, 'utf8') === String(process.pid)) fs.unlinkSync(lock);
});
const env = { ...process.env, NODE_ENV: 'test', DB_STORAGE: ':memory:', POSTGRES_URL: '',
  DATABASE_URL: '', REAL_MONEY_ENABLED: 'false', JWT_SECRET: randomUUID() };
const watchers = [];
let running = false, queued = false, stopping = false, timer;
const history = path.join(folder, 'cycles.jsonl');
let cycle = 0;
try { cycle = Number(JSON.parse(fs.readFileSync(status,'utf8')).cycle) || 0; } catch {}
let checkRestart = true;
const hourly = process.argv.includes('--hourly');
const intervalMs = 60 * 60 * 1000;
let periodic;
function armPeriodicCheck() {
  if (!hourly || stopping) return;
  clearTimeout(periodic);
  periodic = setTimeout(() => {
    checkRestart = true;
    schedule();
  }, intervalMs);
}
function shutdown() {
  stopping = true;
  clearTimeout(periodic);
  clearTimeout(timer);
  for (const w of watchers) w.close();
  if (!running) process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
setInterval(() => { if (fs.existsSync(stop)) shutdown(); }, 1500).unref();
function check(dir, args, log) {
  return new Promise(resolve => {
    const child = spawn(process.execPath, args, {
      cwd: path.join(root, dir), env, windowsHide: true, stdio: ['ignore', log, log],
    });
    child.once('error', () => resolve(false));
    child.once('close', code => resolve(code === 0));
  });
}
async function run() {
  if (stopping || running) return;
  running = true;
  clearTimeout(periodic);
  queued = false;
  const restart = checkRestart;
  checkRestart = false;
  const current = { pid: process.pid, cycle: ++cycle, started: new Date(), results: [], state: 'checking' };
  const save = () => fs.writeFileSync(status, JSON.stringify(current, null, 2));
  const log = fs.openSync(path.join(folder, 'latest.log'), 'w');
  save();
  try {
    for (const [dir, ...args] of [
      ['frontend', 'scripts/audit-source.cjs'],
      ['frontend', 'scripts/feature-map.cjs'],
      ['frontend', 'scripts/test-session.cjs'],
      ['frontend', 'scripts/test-visibility.cjs'],
      ...(restart ? [['backend', 'scripts/test-login-restart.cjs']] : []),
      ['backend', 'scripts/test-market-restore.cjs'],
      ['backend', 'node_modules/jest/bin/jest.js', '--maxWorkers=2', '--silent', '--verbose=false', '--forceExit'],
    ]) {
      if (stopping) break;
      const start = Date.now();
      const passed = await check(dir, args, log);
      current.results.push({ dir, check: args[0], passed, durationMs: Date.now() - start });
      save();
    }
  } finally {
    fs.closeSync(log);
    running = false;
    current.finished = new Date();
    if (hourly && !stopping && !queued) current.nextCheck = new Date(Date.now() + intervalMs);
    current.state = stopping ? 'stopped' : current.results.every(r => r.passed) ? 'passed' : 'failed';
    save();
    // Keep only measurements, not API logs or account data, across cycles.
    if (fs.existsSync(history) && fs.statSync(history).size > 1024 * 1024) {
      const recent = fs.readFileSync(history, 'utf8').trim().split('\n').slice(-250);
      fs.writeFileSync(history, recent.join('\n') + '\n');
    }
    fs.appendFileSync(history, JSON.stringify(current) + '\n');
    if (stopping) process.exit(0);
    if (queued) schedule();
    else armPeriodicCheck();
  }
}
function schedule() {
  if (stopping) return;
  queued = true;
  clearTimeout(timer);
  timer = setTimeout(run, 2500);
}
for (const dir of ['backend/src', 'backend/__tests__', 'backend/scripts', 'frontend/src', 'frontend/scripts', 'frontend/web']) {
  watchers.push(fs.watch(path.join(root, dir), { recursive: true }, (_, file) => {
    if (!file || /login|auth|googleIdentity|migrate-integrations|tradingTransaction|securityController/i.test(file)) {
      checkRestart = true;
    }
    if (!file || /\.(c?js|tsx?|jsx|json|html|css|py)$/.test(file)) schedule();
  }));
}
for (const file of ['frontend/app.json', 'frontend/app.config.js', 'frontend/App.js', 'frontend/index.js', 'backend/server.js', 'docs/feature-map.md']) {
  watchers.push(fs.watch(path.join(root, file), schedule));
}
run();
