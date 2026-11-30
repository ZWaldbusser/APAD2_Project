import { beforeEach, afterEach, expect, test, vi } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { webcrypto } from 'node:crypto';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { request } from '../services/http';
import { clearOfflineSession, pendingWrites, savedProjects, storage } from '../services/offline';
import { syncRentals } from '../services/sync';
import { clearFreshness, getFreshness } from '../services/freshness';
import OfflineProjects from '../components/OfflineProjects';

const json = (payload, status = 200) => new Response(JSON.stringify(payload), { status, headers: { 'Content-Type': 'application/json' } });
const read = () => request('projects', '/projects/search_project', { method: 'POST', body: { orgId: 'DAL', projectId: null } });
const rent = () => request('hardware', '/api/hardware/checkout', { method: 'POST', body: { hardwareId: 'hw-1', name: 'Monitor', projectId: 'P1', orgId: 'DAL', quantity: 2 } });

beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('crypto', webcrypto);
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
  localStorage.setItem('token', 'session-one');
});
afterEach(() => {
  clearFreshness();
  localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test('POST reads are persisted and returned on network failure without consuming live responses', async () => {
  const payload = { projectList: [{ projectId: 'P1', projectName: 'Bridge', orgId: 'DAL' }] };
  const live = json(payload);
  const fetcher = vi.fn().mockResolvedValueOnce(live).mockRejectedValue(new TypeError('offline'));
  vi.stubGlobal('fetch', fetcher);
  expect(await read()).toBe(live);
  expect(await live.json()).toEqual(payload);
  const cached = await read();
  expect(cached.headers.get('X-HaaS-Offline')).toBe('true');
  expect(await cached.json()).toEqual(payload);
  expect(Object.values(getFreshness())[0]).toMatchObject({ service: 'projects' });
  render(<MemoryRouter><OfflineProjects /></MemoryRouter>);
  expect(await screen.findByRole('link', { name: 'Bridge · DAL' })).toHaveAttribute('href', '/projects/P1?orgId=DAL');
});

test('server outages use saved data, but permission failures never do', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(json({ items: [] })).mockResolvedValueOnce(json({ error: 'down' }, 503)).mockResolvedValueOnce(json({ error: 'forbidden' }, 403)));
  const load = () => request('hardware', '/api/hardware', { method: 'POST', body: {} });
  await load();
  expect((await load()).headers.get('X-HaaS-Offline')).toBe('true');
  expect((await load()).status).toBe(403);
});

test('snapshot keys isolate sessions and request bodies', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(json({ projectList: [] })).mockRejectedValue(new TypeError('offline')));
  await read();
  await expect(request('projects', '/projects/search_project', { method: 'POST', body: { orgId: 'AUS' } })).rejects.toThrow('offline');
  localStorage.setItem('token', 'session-two');
  await expect(read()).rejects.toThrow('offline');
  expect(await savedProjects('session-two')).toEqual([]);
});

test.each(['/api/users-service/me', '/api/users-service/login'])('Users %s stays network-only', async (path) => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(json({ user: { id: 'private' } })).mockRejectedValue(new TypeError('offline')));
  await request('users', path);
  expect(await storage('reads', 'getAll')).toEqual([]);
  await expect(request('users', path)).rejects.toThrow('offline');
  expect(await storage('writes', 'getAll')).toEqual([]);
});

test('project mutations are never queued or used as snapshots', async () => {
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('offline')));
  await expect(request('projects', '/projects/create_project', { method: 'POST', body: {} })).rejects.toThrow('offline');
  expect(await storage('writes', 'getAll')).toEqual([]);
});

test('offline rentals persist and replay in order with the original request IDs', async () => {
  vi.spyOn(Date, 'now').mockReturnValue(1000);
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
  const fetcher = vi.fn().mockResolvedValue(json({ message: 'done' }));
  vi.stubGlobal('fetch', fetcher);
  expect((await rent()).status).toBe(202);
  expect((await rent()).status).toBe(202);
  expect(fetcher).not.toHaveBeenCalled();
  const pending = await pendingWrites('session-one');
  expect(pending).toHaveLength(2);
  expect(pending.map((row) => row.createdAt)).toEqual([1000, 1001]);
  expect(JSON.stringify(pending)).not.toContain('session-one');
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
  await syncRentals();
  expect(fetcher.mock.calls.map(([, init]) => JSON.parse(init.body).requestId)).toEqual(pending.map((row) => row.key));
  expect(await pendingWrites('session-one')).toEqual([]);
});

test('a lost response queues the exact transmitted ID and retries safely', async () => {
  const fetcher = vi.fn().mockRejectedValueOnce(new TypeError('lost response')).mockResolvedValue(json({ message: 'done' }));
  vi.stubGlobal('fetch', fetcher);
  expect((await rent()).status).toBe(202);
  await syncRentals();
  expect(fetcher.mock.calls[0][1].body).toBe(fetcher.mock.calls[1][1].body);
  expect(await pendingWrites('session-one')).toEqual([]);
});

test('a rejected queued action blocks later actions instead of silently dropping or reordering them', async () => {
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
  await rent();
  await rent();
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
  const fetcher = vi.fn().mockResolvedValue(json({ error: 'Not enough stock' }, 409));
  vi.stubGlobal('fetch', fetcher);
  await syncRentals();
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect((await pendingWrites('session-one'))[0]).toMatchObject({ status: 'blocked', error: 'Not enough stock' });
  await syncRentals();
  expect(fetcher).toHaveBeenCalledTimes(1);
});

test('another session cannot replay queued actions and logout clears only its own data', async () => {
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
  await rent();
  localStorage.setItem('token', 'session-two');
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
  vi.stubGlobal('fetch', vi.fn());
  await syncRentals();
  expect(fetch).not.toHaveBeenCalled();
  expect(await pendingWrites('session-one')).toHaveLength(1);
  await clearOfflineSession('session-one');
  expect(await storage('writes', 'getAll')).toEqual([]);
});
