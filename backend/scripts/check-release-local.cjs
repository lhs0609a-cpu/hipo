// A local pass never deploys, migrates a live database or contacts a push provider.
const { resolve } = require('node:path');
const { randomUUID } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const root = resolve(__dirname, '../..');
const node = process.execPath;
const isolated = {
  ...process.env, NODE_ENV: 'test', DB_STORAGE: ':memory:', DATABASE_URL: '', POSTGRES_URL: '',
  REAL_MONEY_ENABLED: 'false', JWT_SECRET: randomUUID(), PYTHONUTF8: '1',
};
const checks = [
  ['backend', node, 'node_modules/jest/bin/jest.js', '--maxWorkers=2', '--silent', '--verbose=false', '--forceExit'],
  ...['login-restart', 'socket-session', 'market-restore', 'lifecycle', 'transition', 'launch', 'fan-club', 'directory', 'wiki', 'scheduler']
    .map(name => ['backend', node, 'scripts/test-' + name + '.cjs']),
  ...['audit-source', 'feature-map', 'test-session', 'test-visibility', 'export-web']
    .map(name => ['frontend', node, 'scripts/' + name + '.cjs']),
  ['frontend', 'python', 'scripts/test-local-signup.py'],
  ['frontend', 'python', 'scripts/test-account-access.py'],
  ['frontend', 'python', 'scripts/test-login-return.py'],
  ['frontend', 'python', 'scripts/test-directory-browser.py'],
];
let passed = 0;
let built = false;
for (const [dir, binary, ...args] of checks) {
  const build = args[0] === 'scripts/export-web.cjs';
  if (binary === 'python' && !built) {
    console.error('SKIP (web build failed)', args[0]);
    continue;
  }
  const start = Date.now();
  const result = spawnSync(binary, args, {
    cwd: resolve(root, dir), windowsHide: true, stdio: 'inherit',
    env: build ? { ...process.env, NODE_ENV: 'production', HIPO_WIKI_API: '', VERCEL: '' } : isolated,
  });
  if (result.error) console.error(result.error.message);
  const ok = result.status === 0;
  if (build) built = ok;
  if (ok) passed++;
  console.log(ok ? 'PASS' : 'FAIL', dir, args[0], Date.now() - start, 'ms');
}
console.log('Local release checks', passed, '/', checks.length);
if (passed !== checks.length) process.exitCode = 1;
