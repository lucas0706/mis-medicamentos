// Dynamic Expo configuration: keep production identity unchanged and
// give the development client its own Android application ID and URL scheme.
module.exports = ({ config }) => {
  const isDevelopment =
    process.env.APP_VARIANT === 'development' ||
    process.env.EAS_BUILD_PROFILE === 'development';

  if (!isDevelopment) {
    return config;
  }

  return {
    ...config,
    name: 'Mis Medicamentos Dev',
    scheme: 'mismedicamentos-dev',
    android: {
      ...config.android,
      package: 'com.lucas0706s.mismedicamentos.dev',
    },
  };
};
