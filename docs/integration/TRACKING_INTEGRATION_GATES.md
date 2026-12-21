# Tracking Integration Gates

Tracking Operations remains absent from production navigation until Agent B and the Tech Lead approve all required contracts.

## Required before implementation

- Authorized Admin REST snapshot endpoint and exact latest-state DTO.
- Native WebSocket upgrade/authentication, scoped subscriptions, versioned event payloads, and expiry/revocation behavior.
- Ordering/version rules, mapping generation, and duplicate/out-of-order handling.
- Freshness/staleness thresholds and clock/future-tolerance behavior.
- Reconnect strategy and REST reconciliation semantics.
- Route-compliance status/event DTOs and history pagination/time-window rules.
- Explicit privacy fields and proof that no Traccar/service secret reaches the browser.
- Component-specific health contract for API/app DB, Traccar, Tracking Bridge, and device reporting.

## Prepared frontend boundary

Future code may depend on a `TrackingGateway` interface with snapshot, event stream, reconciliation, and connection-state methods. Any mock must live in an isolated development/test provider, be visibly labeled synthetic, and never be enabled in production builds.

## Acceptance gates

- Authorized global snapshot loads within Philippines map bounds.
- Newer ordered events update the correct vehicle; stale/duplicate events do not regress state.
- Disconnect/stale states are visible and never fabricate positions.
- Reconnect performs REST reconciliation before declaring data current.
- Route deviations and re-entry events use server-owned route/compliance semantics.
- 401/403 and cross-scope data attempts are handled safely.
- No credentials, raw provider response, or unapproved telemetry history is exposed.


## Client realtime direction (planned, not deployed)

Use the standard browser/WebView WebSocket API over WSS to a VALRYDE endpoint on Vercel Functions with Fluid compute. No Pusher client SDK is needed for this direction. Verify the actual VALRYDE function entry point and upgrade behavior before wiring clients. Endpoint names and authentication/message formats are not frozen by this document.

- Authorized scope: authenticated Admin for approved global/filtered operations; never accept client-selected scope without server authorization.
- Each connection stays on one function instance and can close at its duration limit. Do not assume in-memory broadcast reaches other instances. Verify shared server-side fan-out or authorized convergence across instances before acceptance.
- REST remains authoritative for initial/repair snapshots. After reconnect, resume, scope change or a revision gap, fetch a freshly authorized snapshot, atomically replace scope, then apply only valid newer messages. Back off with jitter while disconnected. Never present stale data as live.
- Traccar’s provider WebSocket remains private to the standalone Tracking Bridge. Clients do not connect to Traccar, the Bridge, or PostgreSQL. Only committed application state may feed delivery.
- Acceptance: role/scope denial, expiry/revocation, duplicate and out-of-order messages, lost delivery, reconnect/snapshot convergence and multi-instance behavior in preview. No performance or deployment result is implied.

[Vercel WebSockets documentation](https://vercel.com/docs/functions/websockets)
