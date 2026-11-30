import { pendingWrites, storage, notifyOffline } from './offline';
import { getToken } from './http';

let running;
export function syncRentals() {
  if (running) return running;
  const work = async () => {
    if (!navigator.onLine) return;
    const token = getToken();
    for (const row of await pendingWrites(token)) {
      if (getToken() !== token || row.status === 'blocked') break;
      let response;
      try {
        response = await fetch(row.url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify(row.body),
          signal: AbortSignal.timeout(15000),
        });
      } catch { break; }
      if (getToken() !== token) break;
      if (response.ok) {
        await storage('writes', 'delete', row.key);
        // Old snapshots must not masquerade as the result of this write.
        const reads = await storage('reads', 'getAll');
        for (const read of reads) {
          if (read.scope === row.scope && read.service === 'hardware') await storage('reads', 'delete', read.key);
        }
        window.dispatchEvent(new Event('rentals-synced'));
        notifyOffline();
      } else {
        if (response.status < 500 && response.status !== 429) {
          const payload = await response.json().catch(() => ({}));
          await storage('writes', 'put', { ...row, status: 'blocked', error: payload.error || `Sync stopped (${response.status}). Sign in again or review this action.` });
          notifyOffline();
        }
        break;
      }
    }
  };
  running = (navigator.locks ? navigator.locks.request('haas-rental-sync', work) : work()).finally(() => { running = null; });
  return running;
}

export function startRentalSync() {
  const sync = () => { syncRentals().catch(() => {}); };
  window.addEventListener('online', sync);
  window.addEventListener('focus', sync);
  window.addEventListener('rental-queued', sync);
  document.addEventListener('visibilitychange', sync);
  setInterval(sync, 30000);
  sync();
}
