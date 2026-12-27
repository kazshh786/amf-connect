import type { ConfigContext, ExpoConfig } from 'expo/config';

export default ({ config }: ConfigContext): ExpoConfig => {
  const projectId = process.env.EXPO_PUBLIC_EAS_PROJECT_ID;
  if (projectId && !/^[a-f0-9-]{36}$/i.test(projectId))
    throw new Error('Use the real EAS project UUID.');
  return {
    ...config,
    name: config.name ?? 'AMF Connect',
    slug: config.slug ?? 'amf-connect',
    extra: { ...config.extra, ...(projectId ? { eas: { projectId } } : {}) },
  };
};
