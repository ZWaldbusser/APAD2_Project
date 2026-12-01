# Projects compatibility reconciliation

PR #32 is reconciled with main `251842abfec03ea2d5bd44827bd0e827fa7afded`
(through team PR #40). It retains the accepted membership work from #27 and
#35's already-merged creator-only deletion/notification changes. The saved
typography/copy prototype is unchanged and reserved for its later PR.

## Resulting behavior

- Create/join/leave/delete preserve explicit provider outcomes. Declined or
  unconfirmed results cannot become UI success or trigger subsequent frontend
  allocation. Existing partial-allocation retries remain.
- Membership names come from the server-fetched Users profile, verified against
  token identity/agency. Browser actor/name fields cannot replace it.
- My projects/Discover, saved-search return context, confirmation dialogs,
  immediate membership-list refresh and rejoin remain. Failed follow-up reads
  do not repeat a confirmed write.
- Main's membership-gated equipment access, QR, availability/vendor dialogs,
  cache/fallback, auth/account and live Integration work remain intact.
- Both Projects transports share the 60-second cold-start minimum, while explicit
  shorter caller budgets still bound vendor comparisons. Retry-safe reads share
  a deadline; mutations do not automatically retry. Worker settings accommodate
  the transport budgets; diagnostics remain bounded and credential-redacted.
- The protobuf fields/types/presence and all nine RPCs match current main.
  Generated bindings were verified without a wire change.

## Before and after

- Before: http://127.0.0.1:5083/projects — exact main `251842a`.
- After: http://127.0.0.1:5084/projects — reconciled #32.

These run on Rohan's laptop, require normal authorized login/MFA, and reuse the
existing private configuration without committing it. Local edge snapshots use
memory rather than a shared Mongo store. Other laptops need their own checkout,
dependencies, private configuration and preview process.

1. Sign in, compare My projects/Discover, search and open details. Header Join then
   Cancel must retain the same view/search. Equipment access remains disabled
   until membership is confirmed.
2. Open a member project's equipment QR and close it. On creation inspect a
   supplied out-of-stock alternative-vendor dialog, then cancel.
3. On authorized dedicated test data, join/leave/rejoin without another login.
   Pending state includes the list refresh; failed reads do not repeat writes.
4. Confirm creator-only Delete remains visible where appropriate, then cancel
   unless deletion is intended. Automated fixtures cover declines; no need to
   manufacture a live failure. Explore freely and report regressions.

## Verification and limits

112 frontend and 96 backend tests pass. Production build, changed-source ESLint,
Python compilation, diff checks and independent protobuf comparison pass. Full
lint retains the same single main-baseline ResourceRental.jsx hooks error;
the existing bundle-size warning remains.

Desktop Chrome compares unconfirmed creation, declined deletion, zero subsequent
frontend allocations, membership gating/cycle/context, QR, availability and the
saved-data warning using browser-only API fixtures. Backend tests exercise real
loopback HTTP/gRPC boundaries and trusted identity/name handling. No runtime mock
mode or live provider write was added. The Windows preview does not verify target
Gunicorn/proxy lifecycle behavior or live notification authorization/delivery.

Main's pre-create/pre-delete reservation cleanup is deliberately retained in
this conflict-only fix. It can change reservations before a later project action
fails; the owner was asked whether to include a separate repair. Cross-service
atomicity, allocation-writer/mapping and live-provider/release gates stay open.

## Reproducing

Fetch `codex/projects-v17-compatibility` into an isolated checkout. Use root README
dependency/private environment setup, build with `npm run build --prefix client`
and start the normal Flask adapter on a loopback port. Use main `251842a` in a
second checkout for Before. Run `python -m unittest discover -s server/tests -v`
with isolated test targets/`EDGE_STORE=memory`, and
`npm test --prefix client -- --maxWorkers=2`. Keep real credentials out of tests.
