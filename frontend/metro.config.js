const { getDefaultConfig } = require('expo/metro-config');
const fs = require('fs');
const path = require('path');
const config = getDefaultConfig(__dirname);
// Metro's file map must include the target of a Windows junction install.
const installed = fs.realpathSync(path.join(__dirname, 'node_modules'));
if (installed !== path.join(__dirname, 'node_modules')) {
  config.watchFolders = [...config.watchFolders, installed];
  config.resolver.nodeModulesPaths = [path.join(__dirname, 'node_modules'), installed];
}
module.exports = config;
