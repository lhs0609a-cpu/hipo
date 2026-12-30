module.exports = ({ config }) => {
  const googleFile = process.env.GOOGLE_SERVICES_JSON?.trim();
  if (googleFile && (/^(?:\{|\[)/.test(googleFile) || /[\r\n]/.test(googleFile))) {
    throw new Error('GOOGLE_SERVICES_JSON must point to a Firebase Android client file.');
  }
  return {
    ...config,
    scheme: 'hipo',
    ...(googleFile && { android: { ...config.android, googleServicesFile: googleFile } }),
    extra: { ...config.extra, eas: {
      ...config.extra?.eas,
      projectId: process.env.EXPO_PUBLIC_EAS_PROJECT_ID?.trim() || config.extra?.eas?.projectId,
    } },
  };
};
