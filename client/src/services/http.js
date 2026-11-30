// Shared HTTP layer for all backend services.

import { SERVICE_URLS } from "../config";
import { recordFreshness } from "./freshness";
import { isOfflineRead, isRentalWrite, sessionScope, storage, pendingWrites, notifyOffline, clearOfflineSession } from './offline';

export function getToken() {
  try {
    return localStorage.getItem("token");
  } catch {
    return null;
  }
}

function handleUnauthorized(res) {
  if (res.status === 401 && window.location.pathname !== "/login") {
    void clearOfflineSession(getToken()).catch(() => {});
    localStorage.removeItem("token");
    sessionStorage.removeItem("mfaToken");
    sessionStorage.setItem("authNotice", "session-ended");
    window.location.href = "/login";
  }
}

/**
 * @param {"users"|"projects"|"hardware"|"visualization"} service  Service that owns the route
 * @param {string} path                            Route path, e.g. "/api/projects"
 * @param {{method?: string, body?: object, auth?: boolean, headers?: object}} [options]
 *        body is a plain object. request() converts it to JSON.
 *        auth=false means "do not redirect on 401" (login, signup, etc.).
 * @returns {Promise<Response>}
 */
export async function request(service, path, options = {}) {
  const { method = "GET", body, auth = true, headers = {} } = options;
  const token = getToken();

  const baseUrl = SERVICE_URLS[service];
  if (baseUrl === undefined) throw new Error(`Unknown service: ${service}`);
  const url = `${baseUrl}${service === "projects" ? "/api/projects-service" : ""}${path}`;
  const read = isOfflineRead(service, path, method);
  const rental = isRentalWrite(service, path, method);
  const scope = read || rental ? await sessionScope(token) : null;
  const key = JSON.stringify([scope, url, method, body]);
  const send = (requestBody = body) => fetch(url, {
      method,
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...headers,
      },
      ...(requestBody !== undefined && { body: JSON.stringify(requestBody) }),
      ...(read && { signal: AbortSignal.timeout(10000) }),
      ...(rental && { signal: AbortSignal.timeout(15000) }),
    });
  let res;
  if (rental && scope) {
    const write = async () => {
      const id = crypto.randomUUID();
      const row = { key: id, scope, url, body: { ...body, requestId: id }, createdAt: Date.now(), status: 'pending' };
      // Persist before transmission so closing the tab or losing a response cannot lose an action.
      const earlier = await pendingWrites(token);
      row.createdAt = Math.max(Date.now(), (earlier.at(-1)?.createdAt || 0) + 1);
      if (getToken() !== token) throw new Error('Session changed. Please try again.');
      await storage('writes', 'put', row);
      let response;
      if (navigator.onLine && !earlier.length) {
        try { response = await send(row.body); } catch { /* Replay the same request ID later. */ }
      }
      if (getToken() !== token) {
        await storage('writes', 'delete', id);
        throw new Error('Session changed. Check equipment status after signing in.');
      }
      if (response && response.status < 500 && response.status !== 429) {
        await storage('writes', 'delete', id);
        if (response.ok) {
          for (const read of await storage('reads', 'getAll')) {
            if (read.scope === scope && read.service === 'hardware') await storage('reads', 'delete', read.key);
          }
        }
        notifyOffline();
        return response;
      }
      notifyOffline();
      window.dispatchEvent(new Event('rental-queued'));
      return new Response(JSON.stringify({ queued: true, requestId: id, message: 'Saved on this device. Awaiting server confirmation.' }), { status: 202, headers: { 'Content-Type': 'application/json' } });
    };
    res = await (navigator.locks ? navigator.locks.request('haas-rental-sync', write) : write());
  } else {
    let failure;
    try { res = await send(); } catch (error) { failure = error; }
    if (read && scope && (!res || res.status >= 500)) {
      const saved = await storage('reads', 'get', key).catch(() => null);
      if (saved && token === getToken()) {
        const meta = { source: 'cache', stale: true, savedAt: saved.savedAt };
        recordFreshness(JSON.stringify([service, path, method, body]), service, meta);
        return new Response(JSON.stringify(saved.payload), { headers: { 'Content-Type': 'application/json', 'X-HaaS-Offline': 'true' } });
      }
    }
    if (failure) throw failure;
  }

  if (auth && service === "users") handleUnauthorized(res);
  if (res.ok && (service === "hardware" || service === "projects")) {
    try {
      const payload = await res.clone().json();
      if (token === getToken()) {
        recordFreshness(JSON.stringify([service, path, method, body]), service, payload.meta || { source: 'live' });
        if (read && scope) {
          await storage('reads', 'put', { key, scope, service, payload, savedAt: payload.meta?.savedAt || new Date().toISOString() }).catch(() => {});
          if (token !== getToken()) await storage('reads', 'delete', key).catch(() => {});
        }
      }
    } catch {
      // The consumer handles malformed responses. Preserve the original body.
    }
  }
  return res;
}
