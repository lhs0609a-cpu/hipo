// Read-only connection check. Never forward account names, token values or native app configs.
const path = require('node:path');
const fs = require('node:fs');
const { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');
const external = process.env.HIPO_CLI_DIR ||
  (process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'hipo', 'mobile-cli'));
const { expo } = require('../app.json');
const config = require('../app.config.js')({ config: expo });
function cliPath(name) {
  const file = name === 'eas' ? 'eas-cli/bin/run' : 'firebase-tools/lib/bin/firebase.js';
  return [root, external].filter(Boolean)
    .map(dir => path.join(dir, 'node_modules', file)).find(p => fs.existsSync(p));
}
function run(name, args) {
  const cmd = cliPath(name);
  if (!cmd) return { status:'missing' };
  const result = spawnSync(process.execPath, [cmd, ...args], {
    cwd: root, encoding:'utf8', windowsHide:true, timeout:60000,
    env:{...process.env, CI:'1', EXPO_NO_TELEMETRY:'1', FIREBASE_CLI_DISABLE_USAGE:'1'},
    maxBuffer:4194304,
  });
  if (result.error || result.status !== 0)
    return { status: result.error?.code || (/not logged in|not authenticated|please log in|login required|failed to authenticate/i.test(result.stdout + result.stderr) ? 'login_required' : 'unavailable') };
  if (!args.includes('--json')) return { status:'ok', output:result.stdout };
  try { return {status:'ok', value:JSON.parse(result.stdout)}; }
  catch { return {status:'invalid_response'}; }
}
const report = {androidPackage:config.android.package, projectLinked:!!config.extra?.eas?.projectId};
const projects = run('firebase',['projects:list','--non-interactive','--json']);
report.firebase = projects.status;
if (projects.status==='ok') {
  const items = projects.value.result || [];
  const target = config.extra?.firebaseProjectId;
  const selected = items.filter(p => target && p.projectId === target);
  report.matchingProjects = selected.length;
  if (selected.length===1) {
    const apps = run('firebase',['apps:list','ANDROID','--project',selected[0].projectId,'--json','--non-interactive']);
    report.androidRegistration = apps.status==='ok' ? apps.value.result.some(a=>a.packageName===config.android.package) : apps.status;
  }
}
const who = run('eas',['whoami']);
report.expo = who.status;
if (who.status==='ok' && report.projectLinked) {
  const info = run('eas',['project:info']);
  report.easAccess = info.status==='ok' ? info.output.includes(config.extra.eas.projectId) : info.status;
}

async function finish() {
  report.fcmSender = 'unknown';
  report.deliveryVerified = false;
  if (report.easAccess === true && report.androidRegistration === true) {
    const timer = setTimeout(() => printReport(), 30000);
    try {
      report.fcmSender = await require('./fcm-status.cjs').inspect(cliPath('eas'), config);
    } catch { /* Old CLI or network failure. Do not print credential errors. */ }
    clearTimeout(timer);
  }
  printReport();
}
function printReport() {
  const failed = report.androidRegistration !== true || report.easAccess !== true ||
    (process.argv.includes('--require-push') && report.fcmSender !== 'matched');
  process.stdout.write(JSON.stringify(report) + '\n', () => process.exit(failed ? 1 : 0));
}
finish();
