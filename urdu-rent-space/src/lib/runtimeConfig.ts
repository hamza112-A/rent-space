// Reads config set at container start (window.__APP_CONFIG__, served as
// /env.js) before build-time Vite env, before a hardcoded default. This lets
// one built image work in every environment (local, staging, prod) without
// baking an API URL or publishable key into the bundle.
declare global {
  interface Window {
    __APP_CONFIG__?: Record<string, string>;
  }
}

const defaults: Record<string, string> = {
  API_BASE_URL: '/api/v1',
  STRIPE_PUBLISHABLE_KEY: '',
  CHAT_API_BASE_URL: '/chatbot'
};

export const getConfig = (key: keyof typeof defaults): string => {
  const runtimeValue = window.__APP_CONFIG__?.[key];
  if (runtimeValue) return runtimeValue;

  const buildTimeValue = import.meta.env[`VITE_${key}`] as string | undefined;
  if (buildTimeValue) return buildTimeValue;

  return defaults[key];
};
