import { useEffect, useState } from 'react';
import { useAuth } from '../context/useAuth';
import { pendingWrites, storage, subscribeOffline, notifyOffline } from '../services/offline';
import { syncRentals } from '../services/sync';
import '../styles/Offline.css';

export default function OfflineStatus() {
  const { token } = useAuth();
  const [online, setOnline] = useState(navigator.onLine);
  const [rows, setRows] = useState([]);
  const [install, setInstall] = useState(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let active = true;
    const refresh = () => {
      setOnline(navigator.onLine);
      pendingWrites(token).then((items) => { if (active) setRows(items); }).catch(() => {});
    };
    const offerInstall = (event) => { event.preventDefault(); setInstall(event); };
    const installed = () => setInstall(null);
    const offlineReady = () => setReady(true);
    refresh();
    const unsubscribe = subscribeOffline(refresh);
    window.addEventListener('online', refresh);
    window.addEventListener('offline', refresh);
    window.addEventListener('beforeinstallprompt', offerInstall);
    window.addEventListener('appinstalled', installed);
    window.addEventListener('pwa-ready', offlineReady);
    navigator.serviceWorker?.ready.then(() => { if (active) setReady(true); });
    return () => {
      active = false;
      unsubscribe();
      window.removeEventListener('online', refresh);
      window.removeEventListener('offline', refresh);
      window.removeEventListener('beforeinstallprompt', offerInstall);
      window.removeEventListener('appinstalled', installed);
      window.removeEventListener('pwa-ready', offlineReady);
    };
  }, [token]);
  const blocked = rows.find((row) => row.status === 'blocked');
  if (!token) return null;
  if (online && !ready && !rows.length && !install) return null;
  return (
    <aside className="offline-status" aria-label="App and sync status">
      <div role="status" aria-live="polite">
        {!online ? 'Offline — showing saved information when available. ' : ready ? 'App ready for offline use. ' : ''}
        {rows.length > 0 && `${rows.length} hardware ${rows.length === 1 ? 'action' : 'actions'} awaiting confirmation. `}
        {blocked && `Sync paused: ${blocked.error} `}
      </div>
      {rows.length > 0 && <p>Keep the app open to sync. Quantities change after server confirmation. Logging out removes saved data and queued actions from this session.</p>}
      {online && rows.length > 0 && <button type="button" onClick={async () => {
        if (blocked) await storage('writes', 'put', { ...blocked, status: 'pending', error: null });
        await syncRentals().catch(() => {});
        notifyOffline();
      }}>Retry sync</button>}
      {rows.length > 0 && <details><summary>Pending hardware actions</summary><ul>{rows.map((row) => <li key={row.key}>
        {row.url.endsWith('/checkin') ? 'Check in' : 'Check out'} {row.body.quantity} × {row.body.name} · Project {row.body.projectId} · {row.status === 'blocked' ? row.error : 'Pending'}
      </li>)}</ul></details>}
      {install && <button type="button" onClick={async () => { await install.prompt(); setInstall(null); }}>Install HaaS Hub</button>}
    </aside>
  );
}
