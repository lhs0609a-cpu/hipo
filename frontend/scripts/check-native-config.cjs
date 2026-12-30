// Offline checks only. Do not print tokens, Firebase identifiers or local paths.
const fs = require('node:fs');
const path = require('node:path');

function inspect(config, read = file => fs.readFileSync(path.resolve(__dirname, '..', file), 'utf8')) {
  const issues = [];
  const project = config.extra?.eas?.projectId;
  if (!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(project || '') ||
      /^0{8}-0{4}-0{4}-0{4}-0{12}$/.test(project)) issues.push('EAS_PROJECT_ID');
  if (config.android?.package !== 'com.hipo.app') issues.push('ANDROID_PACKAGE');
  if (config.android?.allowBackup !== false) issues.push('ANDROID_APP_BACKUP');
  if (config.ios?.bundleIdentifier !== 'com.hipo.app') issues.push('IOS_BUNDLE');
  if (!config.android?.googleServicesFile) issues.push('ANDROID_FIREBASE_FILE');
  else {
    try {
      const data = JSON.parse(read(config.android.googleServicesFile));
      if (data.private_key || data.type === 'service_account' || !data.project_info?.project_number ||
          !config.extra?.firebaseProjectId?.trim() || data.project_info.project_id !== config.extra.firebaseProjectId ||
          !data.client?.some(c => c.client_info?.android_client_info?.package_name === config.android.package))
        issues.push('ANDROID_FIREBASE_CLIENT');
    } catch { issues.push('ANDROID_FIREBASE_UNREADABLE'); }
  }
  return issues;
}
module.exports = inspect;
if (require.main === module) {
  const local = path.resolve(__dirname, '..', '.env.local');
  if (fs.existsSync(local) && !process.env.GOOGLE_SERVICES_JSON) process.loadEnvFile(local);
  const config = require('../app.config.js')({config:require('../app.json').expo});
  const issues = inspect(config);
  console.log(JSON.stringify({nativeConfig: !issues.length, issues, signingAndDeliveryVerified:false}));
  if (issues.length) process.exitCode=1;
}
