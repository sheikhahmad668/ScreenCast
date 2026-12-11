# Realtime control-plane protocol (version 1)

Transport: Socket.IO 4 over WebSocket (polling fallback), path `/realtime`.
Schemas: `packages/shared-types/src/messages.ts` (Zod, shared by server and player).

## Namespaces

| Namespace | Who | Auth | Rooms |
|---|---|---|---|
| `/device` | Screens | `auth.token` = device credential (`scd_…`) | `device:<deviceId>` only |
| `/admin` | Dashboards | `auth.token` = user access JWT, needs `devices:read` | `org:<organizationId>` only |

Connection errors: `UNAUTHENTICATED`, `CREDENTIAL_REVOKED` (player wipes its credential and returns to pairing), `DEVICE_DEACTIVATED`, `ORG_SUSPENDED`.
A newer connection for the same device replaces the older one.

## Server → device

`hello` (after auth): `{ version, deviceId, organizationId, organizationName, screenCode, name, heartbeatIntervalSec, serverTime }`

`cmd` (command envelope):

```json
{
  "messageId": "uuid",          // idempotency key; also the broadcast_commands.id
  "version": 1,
  "type": "LOAD | PLAY | PAUSE | STOP | SEEK | SET_VOLUME | EMERGENCY_STOP | REVOKE",
  "organizationId": "uuid",
  "deviceId": "uuid",
  "broadcastId": "uuid",        // optional
  "issuedAt": "ISO-8601",
  "expiresAt": "ISO-8601",      // default issuedAt + 60 s
  "correlationId": "uuid",
  "payload": {
    "media": {...}, "config": {...}, "seekSeconds": 0, "volume": 50, "startPaused": false, "reason": "...",
    "playlist": [ {...media}, ... ],   // LOAD only, up to 200 items; media = the item to start with
    "startIndex": 0,                   // LOAD only, playlist position to start at
    "fallback": { ...media }           // LOAD only, shown if the main content cannot play
  }
}
```

With a playlist, `config.loop` means "start again from the first item after the last". The player advances on `ENDED` by itself; no command is needed per item.

## Device → server (each with a Socket.IO ack callback `{ ok, error? }`)

| Event | Payload | When |
|---|---|---|
| `ack` | `{ messageId, status: RECEIVED|EXECUTED|REJECTED|FAILED, errorCode?, errorMessage?, deviceTime? }` | For every command |
| `state` | `{ state, broadcastId, positionSeconds, volume, muted, errorCode?, errorMessage?, deviceTime?, itemIndex?, fallbackActive?, recovering? }` | On every player state change, and right after `hello` |
| `hb` | `{ playerVersion, resolution, orientation, rttMs, state, positionSeconds }` | Every `heartbeatIntervalSec` |

Rate limit: 60 events per 10 s per socket; payloads above 16 KB are refused.

## Device-side validation (before execution)

`validateIncomingCommand()` rejects with an ack `REJECTED` and code:
* `INVALID_PARAMETER`: schema or protocol version mismatch
* `COMMAND_NOT_FOR_DEVICE`: wrong `deviceId` or `organizationId`
* `COMMAND_EXPIRED`: `expiresAt` in the past
* `COMMAND_DUPLICATE`: `messageId` already processed (last 300 ids persisted in localStorage)

`itemIndex` is the playlist position shown; `fallbackActive` is true while fallback content plays. An `ERROR` with `recovering: true` means the player is retrying, skipping to the next playlist item or switching to fallback content, so the server records the error on the screen but does **not** mark the delivery as failed.

## Server-side processing at scale

* Device messages are queued per API instance and written in batches every `INGEST_FLUSH_MS` (25 ms) or 2,000 items, using set-based SQL (`unnest` arrays). Connect-time credential checks are batched in 5 ms windows. `hello` is sent only after the screen's presence row is written.
* Commands to many screens are published once per 1,000 device ids on the Redis channel `scgp:device-fanout`; every API instance emits to the screens it holds. Without Redis (single instance) emits are local.
* After a reconnect storm, screens are re-synced with one `LOAD` per broadcast (not one per screen).

## Guarantees

* **No replay of expired commands.** Commands are not queued. On reconnect the server sends a newly issued `LOAD` for the current valid assignment only.
* **Idempotent acks.** `(command_id, device_id, status)` is unique; duplicates are ignored.
* **Truthful status.** Target and dashboard states change only from device acks and state reports.
* **Stale content is stopped.** A reconnecting device that reports a broadcast that is no longer valid receives `STOP`.

## Versioning

`version` is a literal. A future v2 ships as a new literal; servers keep sending v1 to players that report an older `playerVersion` until they are upgraded.
