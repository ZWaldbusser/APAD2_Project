# Hardware rental project

React frontend with Flask adapters for the Users/MFA gRPC service,
the Projects gRPC and budget REST APIs, and the Hardware gRPC API.

## Run locally

1. Create a private root `.env`. Confirm `PROJECTS_GRPC_TARGET`,
   `USERS_GRPC_TARGET`, `HARDWARE_API_BASE_URL_grpc`, `HARDWARE_API_KEY`,
   and `HARDWARE_API_TEAM` with their owners. Projects requires an explicit target;
   Users retains its documented default. Hardware host/key must be supplied privately.
   Keep all provider credentials server-side without a `VITE_` prefix. The repository
   does not currently include an `.env.example`; never commit your `.env`.
2. Install dependencies: `npm install`, `npm install --prefix client`, and
   `python -m pip install -r server/requirements.txt`.
3. Run `npm run dev` from the repository root.

Vite reads the root `.env`. `VITE_API_BASE_URL` points to Flask (locally
`http://127.0.0.1:5050`). In production, leave it empty for same-origin requests.
Restart Vite/rebuild after changing Vite variables. Users/MFA, Projects and Hardware
always use real adapters: their browser mocks, demo accounts and review-scenario
controls have been removed. Old `VITE_USE_MOCKS`/`VITE_MOCK_DELAY_MS` settings are
ignored. Real sign-in and MFA are required; `demo/demo` and arbitrary six-digit
codes are no longer review credentials.

Integration reads live summary metrics from the authenticated `GET /api/visualization`
route. It combines the caller’s verified agency project count with shared
Hardware inventory. If either source fails, the other can still report its
metrics. `VITE_USE_VISUALIZATION_MOCKS=true` enables labelled sample summary
metrics for presentations.

| Browser API (Flask) | Upstream contract | Configuration |
| --- | --- | --- |
| `/api/users-service/*` | Users/MFA gRPC | `USERS_GRPC_TARGET` (default in `server/users/client.py`) |
| POST `/api/projects-service/get_budget_context` | Projects REST with gRPC fallback | `PROJECTS_API_BASE_URL`, `PROJECTS_GRPC_TARGET` |
| Other `/api/projects-service/*` routes | Projects gRPC, supplied proto v0.2 | `PROJECTS_GRPC_TARGET` |
| POST `/api/hardware`, `/api/listAllocations` and existing hardware write routes | Hardware gRPC | `HARDWARE_API_BASE_URL_grpc`, `HARDWARE_API_KEY`, `HARDWARE_API_TEAM` |

The Projects gRPC contract is `server/projects/projects.proto` v0.2.
For budget estimates, `server/projects/client.py` also calls the REST transport
in `server/services/projects.py`.
Hardware's active transport is documented in `server/hardware/hardware.proto`,
`server/hardware/hardware_openapi.yaml` and the gRPC adapter. The root `hardware.yaml`
describes a different REST/session interface; it is not the browser's current transport.
Endpoint contracts do not prove credentials, reachability or end-to-end acceptance.

## Alternate vendor rankings

Open Integration and select a joined project, hardware item, and requested
quantity. The panel compares Hardware's out-of-stock vendor suggestions against
the project's total budget and displays the Projects cost benchmark when
available. Estimates use median historical unit prices for model-name matches
or mapped procurement commodities. The panel labels category estimates and
excludes records outside those matches. When matching procurement records
include a supported tag, the tag preference moves matching vendors earlier
within their budget group while keeping all results and estimates.
Flask also calls Vendors `ListVendors` and `GetVendorRecords` with the verified
session token. It resolves exact names with case and whitespace normalized and
rejects ambiguous identities or records from another agency. The default order
is budget fit, verified directory identity, lowest median unit price, then count
of relevant historical records as a tie breaker. This is procurement evidence,
not a reliability rating. Vendor transaction amounts are never treated as unit
prices. History reads share a 12-second deadline, cover up to 10 candidates,
and read at most 10 directory search pages and 5 history pages per candidate.
Partial history and directory outages are explicitly reported.
The Users watchlist puts saved vendors first within the same budget and
procurement-tag group, preserving the base ranking within each group. Hardware
supplies vendor names, so Flask matches saved vendors by exact name with case and
whitespace normalized. If the watchlist is unavailable, the panel still returns
the budget rankings. Use **Watchlist** on a vendor
row to save it to your Users account or **Remove** to take it off the watchlist.
The saved indicator and displayed order update immediately. Saving resolves the name through the Vendors
vendor directory. Removing uses the vendor ID from the signed-in watchlist. Configure
`VENDORS_GRPC_API_BASE_URL` with the Vendors gRPC host or service URL (without an
API path). Both Vendors methods send the Users access token in metadata as
`authorization: Bearer <access_token>`.

During project creation, out-of-stock hardware offers **See alternative vendor**.
The dialog calls authenticated Flask `POST /api/hardware/availability` with
`{"hardware_id":"..."}`; Flask calls Hardware `GetAvailability`. It displays up
to 10 returned procurement records, preserving repeated vendors and distinguishing
historical quantities/prices from current stock. Requests are cancelled when the
dialog unmounts. Vendor lookup failures and empty results have separate messages.

## Service boundaries

- `client/src/services/http.js`: shared browser HTTP/session transport.
- `client/src/services/projects.js`: Projects API operations.
- `client/src/services/hardware.js`: inventory, allocations, retry orchestration,
  and joined allocation/catalog data for project details and resource rental.
- `client/src/services/users.js`: Users-service registration/login/MFA/profile client.
- `server/app.py`: Flask entry point, users, authentication, and hardware routes.
- `server/routes/projects.py`: authenticated Projects API routes under
  `/api/projects-service`, separate from React's `/projects/...` navigation.
- `server/projects/client.py`: Projects gRPC transport using `PROJECTS_GRPC_TARGET`;
  maps camelCase browser requests into protobuf messages and back to JSON.
- `server/projects/projects.proto`: supplied v0.2 schema and generated bindings.
  Search supports optional `userId` and returns `joined_users` in each summary.
- `server/hardwareDatabase.py`: hardware application operations and response mapping.
- `server/hardware/client.py`: working gRPC transport and checkout lookup logic.
- `server/hardware/hardware.proto` and generated bindings: hardware wire contract.
- `server/users/client.py`: Users gRPC transport and access-token validation.
- `server/usersDatabase.py` and `server/db.py`: retained legacy persistence files;
  the current authentication path uses the Users service.

`server/projectsDatabase.py` is retained as legacy code and is not used by the
application. Project creation, search, details, membership, and price-context
requests all use the Projects API. Hardware operations validate projects there,
so projects do not need a duplicate local MongoDB record.

## Project and hardware synchronization

Create sends the project and its planned `hardwareList` (`hardwareId`,
`allocation`) to the Projects API, then reserves the selected quantities through
Flask's gRPC bridge. Allocation versions come from the latest inventory. Successful
allocations are recorded in the form so retries after a partial failure only
process remaining items and never recreate the project. Project fields and planned
quantities are locked after creation. These are separate services, so creation and
allocation are not an atomic transaction; a failed reservation leaves the project
available with a retry message.

The Hardware API owns actual reservations and checkout quantities. Project details
and resource rental read all allocation pages and join them to hardware names.
Remaining project capacity is `quantity - out`; check-in/out refreshes these values.
Check-in reads all outstanding checkouts for the authenticated Users-service ID before
returning units. An excessive return is rejected before any writes. A return across
multiple checkout records uses multiple RPCs; if a later RPC fails, the client
reloads the allocations to show earlier completed returns.

## Trusted identity and agency

Protected requests validate the Users access token. CreateProject's creator ID,
JoinProject/LeaveProject's acting user ID, and an optional membership-search filter
come from that verified identity; browser actor values cannot select another user.
The temporary owner-approved policy restricts project operations to the verified
agency. Omitted agency context is filled server-side; a foreign `orgId` or `org_id`
is rejected with HTTP 403 before contacting Projects or Hardware. The creation and
join forms show a fixed account agency. Unfiltered discovery still lists agency
projects; the My Projects UI is separate follow-up work.

Hardware allocations, checkout and returns first verify the project in the caller's
agency. Allocation reads require a project ID. Because Hardware still stores only
plain project IDs, known cross-agency duplicate IDs are refused with HTTP 409 before
a Hardware call. This is an interim ambiguity check, not a namespacing migration or
an atomic cross-service isolation guarantee. Agree a mapping and existing-record
migration with the service owners before supporting those IDs. Existing equipment
eligibility and allocation-writer ownership are not changed by this repair.

## Projects gRPC configuration

`PROJECTS_GRPC_TARGET` is a required host/port or service URL without a path. The supplied
service currently uses plaintext HTTP/2; a bare host/port selects that transport.
Use the target supplied by Projects if its deployment address changes. The Flask
adapter validates the user's token and agency because Projects itself does not
authenticate the caller. To use the REST budget context endpoint first, set
`PROJECTS_API_BASE_URL` to
`https://projects-api.jollypond-07d76cbc.northcentralus.azurecontainerapps.io`
in the server environment. The ranking panel and Flask budget route share this
adapter. With no REST base URL or a failed REST service call, the adapter uses
`GetBudgetContext` over gRPC. Read-only RPCs may retry transient unavailability
within their deadline. Create,
join and leave are not automatically retried.

The Flask adapter sends the existing project ID unchanged for `GetProject`, for
example `project_id="P1"` with the agency in the separate `org_id="AUS"` field.
This includes the project lookup that loads the budget before ranking vendors.
`GetBudgetContextRequest` itself has no project
ID field: it receives the verified `org_id`, retrieved budget, and requested items.

## Hardware gRPC configuration

`HARDWARE_API_BASE_URL_grpc` is a service host without `/api`. HTTPS and bare
`host:port` targets use TLS; `http://localhost:50051` is plaintext for local tests.
`HARDWARE_API_KEY` and `HARDWARE_API_TEAM` (default `front-end`) are sent as Basic
authorization metadata and stay on the server. All hardware calls use gRPC;
`HARDWARE_API_BASE_URL` and old browser proxy URLs are not used.

`HARDWARE_API_TIMEOUT_SECONDS` defaults to 10 seconds;
`PROJECTS_API_TIMEOUT_SECONDS` defaults to 60 seconds.
Hardware mutations have unique request IDs; a transient `UNAVAILABLE` retry reuses
the same ID within the original deadline. Version conflicts return HTTP 409.
Project mutations are not automatically retried.

Regenerate bindings after changing the proto:

```powershell
python -m pip install -r server/requirements-dev.txt
python -m grpc_tools.protoc -I server --python_out=server --grpc_python_out=server server/hardware/hardware.proto server/projects/projects.proto
```

## Verification

```powershell
python -m unittest discover -s server/tests
npm run build --prefix client
npm run lint --prefix client
```

Backend tests use loopback Users/Projects/Hardware gRPC providers and isolated
external-boundary responses. They exercise real protobuf serialization without
creating live accounts, projects or reservations.

## Heroku deployment

Use Node.js then Python buildpacks. Configure the same server environment variables
as local development, and leave `VITE_API_BASE_URL` empty. The root
`heroku-postbuild` script builds React; the included `Procfile` starts
`gunicorn server.app:app`, which serves Flask and `client/dist` together.
`GET /api/health` reports Flask liveness, the selected edge snapshot store, metrics
and circuit state. It does not establish dependency health. See
[live-first read fallback](docs/edge-store.md) for MongoDB configuration, coverage,
expiry policies and failure boundaries.
