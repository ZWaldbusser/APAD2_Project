// Browser requests use Flask adapters; upstream URLs and credentials stay on the server.
const env = import.meta.env;
const clean = (url) => (url || "").replace(/\/$/, "");

// VITE_API_BASE_URL is also used as the local Vite proxy target. Never embed
// that machine's loopback address in a build opened on a phone or hosted server.
const legacyBase = clean(env.VITE_API_BASE_URL);
const isLoopback = (value) => {
  try { return ['localhost', '127.0.0.1', '[::1]'].includes(new URL(value).hostname); }
  catch { return false; }
};
export const API_BASE_URL = clean(env.VITE_PUBLIC_API_BASE_URL) ||
  (env.PROD && !isLoopback(legacyBase) ? legacyBase : '');
export const SERVICE_URLS = {
  users: API_BASE_URL,
  projects: API_BASE_URL,
  hardware: API_BASE_URL,
  visualization: (isLoopback(clean(env.VITE_VISUALIZATION_URL)) ? '' : clean(env.VITE_VISUALIZATION_URL)) || API_BASE_URL,
};
// Only the Integration summary may use an explicitly labelled sample.
// Users/MFA, Projects and Hardware always use the configured Flask adapters.
export const USE_VISUALIZATION_MOCKS =
  env.VITE_USE_VISUALIZATION_MOCKS === "true";

// Compatibility for the unmerged notification component in PR #22.
// This is never an environment-controlled mode and enables no app mocks.
export const USE_MOCKS = false;
