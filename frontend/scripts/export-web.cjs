const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawnSync } = require('child_process');
const root = path.resolve(__dirname, '..');
const modules = fs.realpathSync(path.join(root, 'node_modules'));
let buildRoot = root;
// Metro cannot normalize module junctions spanning Windows drive letters.
// Stage only source/config/assets on the dependency drive, then return the export.
if (
  process.platform === 'win32' &&
  path.parse(modules).root.toLowerCase() !== path.parse(root).root.toLowerCase()
) {
  buildRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'hipo-web-export-'));
  fs.cpSync(root, buildRoot, {
    recursive: true,
    filter: (source) => !['node_modules', 'dist', '.expo', '.git'].includes(path.basename(source)),
  });
  fs.symlinkSync(modules, path.join(buildRoot, 'node_modules'), 'junction');
}
const cli = require.resolve('expo/bin/cli', { paths: [buildRoot] });
// A shared Metro cache can be in use by a simultaneous native build.
const result = spawnSync(process.execPath, [cli, 'export', '--platform', 'web', '--max-workers', '4'], {
  cwd: buildRoot,
  windowsHide: true,
  stdio: 'inherit',
  env: process.env,
});
if (result.error) throw result.error;
if (result.status !== 0) process.exit(result.status || 1);
if (buildRoot !== root) fs.cpSync(path.join(buildRoot, 'dist'), path.join(root, 'dist'), { recursive: true });

const dist = path.join(root, 'dist');
fs.cpSync(path.join(root, 'assets', 'clay'), path.join(dist, 'clay'), { recursive: true });
fs.copyFileSync(path.join(dist, 'index.html'), path.join(dist, 'app.html'));
for (const file of [
  ...(process.env.VERCEL ? [] : ['index.html']),
  'discovery.css',
  'directory.js',
  'fan-club.js',
  'fan-home.js',
  'holders.js',
  'fan-home.css',
  'fan-club.css',
  'priceGrid.js',
  'intervals.js',
  'candles.js',
  'market.js',
  'market.css',
])
  fs.copyFileSync(path.join(root, 'web', file), path.join(dist, file));

if (process.env.VERCEL) fs.unlinkSync(path.join(dist,'index.html'));
if (process.env.HIPO_WIKI_API && !process.env.VERCEL) {
  require('./refresh-wiki.cjs')(dist).catch(error => {
    console.error(error);
    process.exitCode = 1;
  });
} else {
  require('./build-records.cjs')(dist);
}
