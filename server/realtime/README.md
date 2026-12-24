# Nexus Chat realtime server (Centrifugo)

This folder holds the deployment files for a self-hosted [Centrifugo](https://centrifugal.dev) v6
instance (open source, Apache-2.0) that Nexus Chat uses to route call signaling and notifications.

- `config.json` - Centrifugo server configuration (v6 format).
- `docker-compose.yml` - runs the `centrifugo/centrifugo:v6` image and exposes port 8000.
- `README.md` - this document.

## What Centrifugo does here

Nexus Chat's WebRTC call handshake currently runs on Supabase Realtime. This Centrifugo server is
additive and opt-in: when `VITE_REALTIME_URL` is set, the browser/WebView client also connects here
to relay call signaling, expose presence ("who is online"), retain messages published while a device
is offline via history, and guarantee delivery once connectivity returns (the client keeps a bounded
outbox and replays it on reconnect). Payloads can be end-to-end encrypted, so the relay only ever
carries ciphertext. When `VITE_REALTIME_URL` is unset the client stays inert and existing Supabase
Realtime behavior is unchanged.

The client wiring lives in `src/lib/realtimeSignaling.js`; token minting lives in
`server/realtime/centrifugoToken.js`.

## How to run

From this folder:

```sh
export CENTRIFUGO_TOKEN_HMAC_SECRET="$(openssl rand -base64 48)"
docker compose up -d
```

Centrifugo then listens on `:8000`, with the client WebSocket endpoint at `/connection/websocket`.
Generate the secret with a CSPRNG; `openssl rand -base64 48` is one way. Use the same value wherever
the app server mints tokens. `docker compose` refuses to start when `CENTRIFUGO_TOKEN_HMAC_SECRET` is
unset or empty. Stop with `docker compose down`.

The Compose file passes the secret into the container as
`CENTRIFUGO_CLIENT_TOKEN_HMAC_SECRET_KEY`, the environment variable Centrifugo maps to
`client.token.hmac_secret_key`. Environment variables override file options, so the key is never
written to `config.json`. Centrifugo does **not** expand `${VAR}` placeholders in a config file, so
the secret must go through the environment (run `centrifugo defaultenv` in the container to list the
recognised variable names).

## Configuration notes

`config.json` uses the Centrifugo v6 configuration layout. The HMAC secret is not set in the file; it
arrives through `CENTRIFUGO_CLIENT_TOKEN_HMAC_SECRET_KEY` as described above. `client.allowed_origins`
lists the origins allowed to open a client connection: the web app
(`https://nexus-chat-world.com`, `https://www.nexus-chat-world.com`), the
Capacitor WebViews (Android sends `Origin: https://localhost`, iOS sends `Origin: capacitor://localhost`),
and the Vite dev server (`http://localhost:5173`). An empty list would reject every cross-origin
browser or WebView client with `403 Forbidden`, so keep this in sync with the app's real origins. Each of the three
channel namespaces enables presence (with join/leave), a 50-message history with a 300s TTL,
`force_recovery` so messages published while a device was offline are replayed on reconnect, and the
permissions the client needs to subscribe, publish a subscriber message, and read presence/history.
`health.enabled` turns on the `/health` liveness endpoint (off by default in Centrifugo v6). It is
only reachable on loopback: the Caddy site block in `vm-bootstrap.sh` publishes just
`/connection/websocket` and answers everything else with `404`, so the API, health and debug
endpoints are never exposed to the internet. No `admin` or `http_api` section is configured, so no
extra secrets are required.

## Channel namespaces

Three namespaces, each with presence, 50-message history and a 300s TTL, matching the channel
prefixes used by `server/realtime/centrifugoToken.js`:

| Namespace | Channel form | Carries |
| --- | --- | --- |
| `nexus-call-inbox` | `nexus-call-inbox:<supabase-user-id>` | Per-user inbox of incoming call invitations and notifications |
| `nexus-call` | `nexus-call:<call-id>` | Signaling for one call (offer/answer/ICE), optionally E2E-encrypted |
| `nexus-presence` | `nexus-presence:<supabase-user-id>` | Online presence for one user |

A signed-in user is granted their own inbox and presence channels; per-call channels are granted on
demand.

## Token model

The app server mints short-lived HS256 JWTs signed with `client.token.hmac_secret_key` (the same
`CENTRIFUGO_TOKEN_HMAC_SECRET`). A connection token carries `sub` set to the Supabase user id; each
subscription token additionally carries `channel`, so a client can only join the channels it was
explicitly granted. See `server/realtime/centrifugoToken.js`. The endpoint that issues these tokens
is `POST /api/realtime/token` (documented separately).

## TLS

Terminate TLS at the load balancer or reverse proxy in front of Centrifugo and have clients connect
over `wss://`. Set `VITE_REALTIME_URL` to that `wss://` URL, for example
`wss://rt.example.com/connection/websocket`. The compose file here serves plain HTTP on `:8000` and
is meant to sit behind a TLS-terminating proxy.

## Health

Centrifugo exposes its default `/health` endpoint; point your load balancer or probe at it, for
example `http://localhost:8000/health`.

## Horizontal scaling

Run one or more Centrifugo instances behind a load balancer. With more than one instance, enable the
Redis engine so every node shares presence and history: set the engine type to `redis` and the Redis
address (Centrifugo v6's `engine.redis.address`), configured through the
`CENTRIFUGO_ENGINE_REDIS_ADDRESS` environment variable. Without a shared engine each instance keeps
its own in-memory state, so presence and history are not shared across nodes.
