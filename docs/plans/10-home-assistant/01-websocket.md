# 01 — WebSocket transport

## Goal

Replace REST polling with Home Assistant's WebSocket API so states update live while the tool is open:
plug wattage moves, a door opening shows instantly, an AC changed from the phone updates its card.

## Current state

`utils/ha-client.ts` uses `/api/states`, `/api/states/<id>`, `/api/template`, `/api/services/...`.
`refreshSeconds` polls. `utils/pending.ts` keeps optimistic state until a refetch confirms.

## Behavior

- Backend opens `ws(s)://<host>/api/websocket` when the tool frontend connects (or on first omnibar
  lookup), authenticates with the long-lived token (`auth_required` → `auth` → `auth_ok`).
- After auth: `get_states` for the snapshot, then `subscribe_entities` (compressed diff stream:
  `a` added / `c` changed / `r` removed). Fallback to `subscribe_events` with `event_type: state_changed`
  if `subscribe_entities` is not supported (HA < 2022.4).
- Service calls go over WS (`call_service`); `/api/template` stays REST or moves to `render_template`
  (subscription; unsubscribe after the first result).
- Backend keeps one entity map, applies diffs, runs `attachRelatedMetrics` and pushes changed entities to
  the frontend through an event (`core.events` / IPC push), throttled to one push per animation-friendly
  window (~100 ms) so a chatty power sensor does not re-render 10×/s.
- Socket closes 30 s after the tool frontend disconnects and no omnibar lookup happened (no background
  socket while Nuxy is idle). Omnibar lookups reuse an open socket, otherwise keep today's cached REST fetch.
- Reconnect: exponential backoff 1 s → 2 → 4 → … capped at 30 s, with jitter; full `get_states` resync
  after every reconnect. Heartbeat: `ping` every 20 s, treat 2 missed `pong`s as a drop.
- Pending: an optimistic value is cleared when a `state_changed` for that entity arrives (or after the
  current timeout), not when a refetch happens.
- `refreshSeconds` setting is removed (migration: ignore the stored value). `R` still forces a resync.
- REST stays as the fallback transport if the WS handshake fails for a non-auth reason (proxy blocking
  upgrades); in that mode the old polling interval (fixed 10 s) applies and 02 shows "polling".

## Security

- Token never leaves the backend worker; the frontend only gets entity data.
- Only `ws:` for `http:` hosts and `wss:` for `https:` hosts — no downgrade.

## Tests

- `ha-ws.test.ts`: auth handshake (ok / invalid), message id sequencing, `result` correlation,
  `subscribe_entities` diff application (add / change / remove, compressed keys), fallback to
  `state_changed`, backoff schedule, ping timeout → reconnect → resync, idle close after 30 s.
- `pending.test.ts`: pending cleared by matching state event, kept on unrelated events.
- `backend.test.ts`: push throttle coalesces bursts; omnibar uses live map when socket open.

## Prerequisite: backend → frontend push (SDK)

Checked 2026-12-01: `core.ipc.broadcast(channel, data)` exists in the worker API and the main process
sends `ext:broadcast` to every window (`src/electron/spawn/host-handlers.ts`), but **nothing in preload
listens for it**, and the channel is not namespaced, so any extension could spoof another's events.
This spec therefore starts with an SDK change:

- Main process: `IPC_BROADCAST` sends `ext:broadcast` with the **sender's extension id** taken from the
  worker (never from the payload): `send('ext:broadcast', extId, channel, data)`.
- Preload: `window.core.ipc.on(extId, channel, handler) → unsubscribe`. A frontend may only subscribe to
  its own extension id unless the source extension declares the channel public in the manifest
  (`"broadcasts": { "public": ["media.state"] }`), which spec 11 uses.
- Types in `@nuxyorg/core`, mock in `extension-sdk/src/testing.ts`.
- Tests: `host-handlers.test.ts` (extId attached, payload extId ignored), preload subscription filter,
  unsubscribe, public-channel allow-list.

## Decisions

- Push mechanism: the SDK addition above (not polling the backend from the frontend).
- Throttle: 100 ms per entity batch; the frontend applies diffs into the controller store, so only
  changed tiles re-render (keyed by entity id).
- `subscribe_entities` is primary; `state_changed` is only the fallback for HA < 2022.4.
- `render_template` moves to WS; REST client is kept only as the transport fallback.
- `refreshSeconds` setting is deleted from `settings.json`, README and locales.
