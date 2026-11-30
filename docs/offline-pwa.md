# Install and use HaaS Hub offline

The production build includes a web app manifest, phone icons and a Workbox service
worker. The worker precaches the built app shell and navigation routes. API traffic
is excluded from service worker caching, including all Users and MFA routes.

Run `npm run build --prefix client` and serve `client/dist` through Flask or HTTPS
hosting with SPA fallback. Service workers require HTTPS, with a localhost exception.
A phone accessing a development PC over plain HTTP cannot install the worker.
The worker is intentionally disabled under `npm run dev` to avoid stale source assets.

Open the app online once and wait for “App ready for offline use.” In Chrome/Edge,
use **Install HaaS Hub** when offered, or the browser's install menu. On iPhone/iPad,
open in Safari and choose **Share → Add to Home Screen**.
The app's install button is shown only after successful login and MFA. Browser-owned
install menus may still be available before login; installing does not authenticate.

Browser API requests use `/api/...` on the page's origin, including when Flask serves
the app on port 5000 while the local proxy target is port 5050. Local
`VITE_API_BASE_URL` addresses configure Vite's development/preview proxy and are not
embedded in production as browser destinations. Set `VITE_PUBLIC_API_BASE_URL` only
when intentionally hosting the API on a separate public origin.

## Saved information

Successful Projects and Hardware reads are saved in Chrome's IndexedDB. Only explicit
read endpoints are eligible, including POST searches, budget reads, the catalog, and
allocation lists. Keys include the API URL, method, exact request body and a SHA-256
digest of the current session token. Credentials are not copied into IndexedDB.

Reads try the network with a ten-second deadline, then use the matching snapshot
on network failure or HTTP 5xx. HTTP 4xx never falls back to saved data. Snapshots
retain server freshness timestamps; the saved-data banner warns when fallback is
active. Only previously loaded requests are available offline. Browser storage can
be cleared or evicted, so this is a convenience cache rather than a backup.

After reopening offline, the Projects screen shows a library of saved projects even
when the network-only profile request fails. This library displays Projects snapshots
without reconstructing a Users profile. Account, login, MFA and password operations
remain network-only. A new login cannot succeed without the Users API.

## Queued check-in and check-out

Rental writes are persisted before transmission with a unique `requestId`. A failed
network request, timeout, HTTP 5xx or rate limit leaves the action queued. HTTP 202
means saved locally, **not** completed. The equipment screen retains confirmed
quantities and disables further actions for hardware with a pending action.

The app retries in order on reconnect, focus, reopening and every 30 seconds while
open. **Keep the app open to sync**: no background execution while closed is promised.
Web Locks prevent concurrent senders in supporting browsers; server idempotency
also protects duplicate transmissions. A rejected action pauses the queue with its
error and a Retry sync button. Later actions wait for it, preserving order.
Successful replay clears old hardware snapshots and refreshes the equipment screen.

Pending actions are tied to the existing login session. Logging out removes that
session's snapshots and queued actions. Another session cannot view or replay them.
No server authorization, agency validation, or stock validation is bypassed.

## Server replay storage

The Flask hardware adapter stores the exact upstream protobuf plan before sending
it. Retrying a partial check-in reuses its original checkout IDs, quantities, versions
and upstream idempotency IDs. It never computes a second return from changed stock.
Completed actions return their original successful outcome without mutating again.
Reusing an ID for different input returns HTTP 409.

For Heroku, multiple instances, or any ephemeral server filesystem, configure a
shared durable MongoDB database. The replay journal uses `RENTAL_REPLAY_MONGO_URI`,
then `EDGE_MONGO_URI`, then `MONGO_URI`; database defaults to `Haas_db`, overridable
with `RENTAL_REPLAY_MONGO_DATABASE` (or `EDGE_MONGO_DATABASE`). Plans live in the
`rental_replay` collection. MongoDB failures stop writes; there is no memory fallback.
Do not apply a TTL or delete journal records while browsers may retry old actions.

Without MongoDB, local development uses `server/instance/rental-replay.sqlite3`.
Set `RENTAL_REPLAY_DB` to explicitly choose SQLite; this overrides MongoDB discovery.
SQLite deployments require one host with a persistent shared file across Flask workers.
Losing a replay journal can make a later retry unsafe, particularly after a partial
check-in. Deploy the frontend and updated Flask adapter together.

## Verify

```powershell
npm test --prefix client -- src/test/offline.test.jsx
python -m unittest discover -s server/tests -p 'test_rental_replay.py'
npm run lint --prefix client
npm run test:offline --prefix client
```

The last command builds and runs an isolated mobile-sized Chromium smoke test with
local API fixtures. Install its browser with `npx playwright install chromium` from
`client`, or set `PWA_BROWSER_PATH` to an installed Chrome/Edge executable. It checks
offline deep-link reload, IndexedDB fallback, queue persistence across reload,
saved-project navigation, Users exclusion and reconnect replay without live writes.

The complete suites also have two failures reproduced against the unchanged HEAD:
`project-creation.test.jsx` expects a join payload without the existing `userName`,
and `test_trusted_project_context.py` expects HTTP 502 for another user's membership
results but receives 200. These are outside this offline change.

Browser behavior references: [service workers](https://developer.mozilla.org/en-US/docs/Web/API/Service_Worker_API/Using_Service_Workers)
and [offline operation](https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Guides/Offline_and_background_operation).
