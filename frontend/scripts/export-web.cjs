const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawnSync } = require('child_process');
const root = path.resolve(__dirname, '..');
const modules = fs.realpathSync(path.join(root, 'node_modules'));
let buildRoot = root;
// Metro cannot normalize module junctions spanning Windows drive letters.
// Stage only source/config/assets on the dependency drive, then return the export.
if (process.platform === 'win32' && path.parse(modules).root.toLowerCase() !== path.parse(root).root.toLowerCase()) {
  buildRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'hipo-web-export-'));
  fs.cpSync(root, buildRoot, { recursive: true, filter: source => !['node_modules', 'dist', '.expo', '.git'].includes(path.basename(source)) });
  fs.symlinkSync(modules, path.join(buildRoot, 'node_modules'), 'junction');
}
const cli = require.resolve('expo/bin/cli', { paths: [buildRoot] });
const result = spawnSync(process.execPath, [cli, 'export', '--platform', 'web', '--clear'], { cwd: buildRoot, windowsHide: true, stdio: 'inherit', env: process.env });
if (result.error) throw result.error;
if (result.status !== 0) process.exit(result.status || 1);
if (buildRoot !== root) fs.cpSync(path.join(buildRoot, 'dist'), path.join(root, 'dist'), { recursive: true });
