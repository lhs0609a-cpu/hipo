module.exports = ({ config }) => ({
  ...config,
  scheme: 'hipo',
  extra: { ...config.extra, eas: { projectId: process.env.EXPO_PUBLIC_EAS_PROJECT_ID || config.extra?.eas?.projectId } },
});
