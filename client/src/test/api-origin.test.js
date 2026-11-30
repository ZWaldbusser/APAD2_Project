import { afterEach, expect, test, vi } from 'vitest';

afterEach(() => { vi.unstubAllEnvs(); vi.resetModules(); });

test.each([true, false])('a local backend target stays server-side (production=%s)', async (production) => {
  vi.resetModules();
  vi.stubEnv('PROD', production);
  vi.stubEnv('VITE_API_BASE_URL', 'http://127.0.0.1:5050');
  vi.stubEnv('VITE_PUBLIC_API_BASE_URL', '');
  vi.stubEnv('VITE_VISUALIZATION_URL', '');
  const { SERVICE_URLS } = await import('../config');
  expect(SERVICE_URLS).toEqual({ users: '', projects: '', hardware: '', visualization: '' });
});

test('an explicitly public backend can use a separate origin', async () => {
  vi.resetModules();
  vi.stubEnv('VITE_PUBLIC_API_BASE_URL', 'https://api.example.org/');
  const { API_BASE_URL } = await import('../config');
  expect(API_BASE_URL).toBe('https://api.example.org');
});
