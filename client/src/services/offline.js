// Only explicit Projects/Hardware reads and rental writes enter browser storage.
const DB_NAME = 'haas-offline-v1';
const listeners = new Set();
export const subscribeOffline = (listener) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
export function notifyOffline() {
  listeners.forEach((listener) => listener());
  window.dispatchEvent(new Event('offline-data-changed'));
}

async function database() {
  return new Promise((resolve, reject) => {
    const opening = indexedDB.open(DB_NAME, 1);
    opening.onupgradeneeded = () => {
      for (const name of ['reads', 'writes']) opening.result.createObjectStore(name, { keyPath: 'key' });
    };
    opening.onsuccess = () => resolve(opening.result);
    opening.onerror = () => reject(opening.error);
  });
}

export async function storage(store, action, value) {
  const db = await database();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(store, action === 'get' || action === 'getAll' ? 'readonly' : 'readwrite');
      const operation = tx.objectStore(store)[action](value);
      tx.oncomplete = () => resolve(operation.result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || new Error('Offline storage unavailable'));
    });
  } finally { db.close(); }
}

// Hash the existing session token; never store credentials or Users responses here.
export async function sessionScope(token) {
  if (!token || !globalThis.indexedDB || !globalThis.crypto?.subtle) return null;
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export function isOfflineRead(service, path, method) {
  if (service === 'hardware') return method === 'POST' && ['/api/hardware', '/api/listAllocations'].includes(path);
  if (service !== 'projects') return false;
  return (method === 'GET' && /^\/projects\/[^/?]+\?orgId=/.test(path)) ||
    (method === 'POST' && ['/projects/search_project', '/get_unit_price', '/get_department_spend', '/get_budget_context'].includes(path));
}
export const isRentalWrite = (service, path, method) => service === 'hardware' && method === 'POST' && ['/api/hardware/checkin', '/api/hardware/checkout'].includes(path);

export async function savedProjects(token = localStorage.getItem('token')) {
  const scope = await sessionScope(token);
  if (!scope) return [];
  const rows = await storage('reads', 'getAll');
  const projects = new Map();
  for (const row of rows.filter((row) => row.scope === scope && row.service === 'projects')) {
    const candidates = row.payload.projectList || [row.payload.projectInfo || row.payload];
    for (const project of candidates) {
      if (project?.projectId && project?.orgId && project?.projectName) projects.set(JSON.stringify([project.orgId, project.projectId]), project);
    }
  }
  return [...projects.values()];
}

export async function pendingWrites(token = localStorage.getItem('token')) {
  const scope = await sessionScope(token);
  if (!scope) return [];
  return (await storage('writes', 'getAll')).filter((row) => row.scope === scope).sort((a, b) => a.createdAt - b.createdAt);
}

export async function clearOfflineSession(token) {
  const scope = await sessionScope(token);
  if (!scope) return;
  for (const store of ['reads', 'writes']) {
    for (const row of await storage(store, 'getAll')) {
      if (row.scope === scope) await storage(store, 'delete', row.key);
    }
  }
  notifyOffline();
}
