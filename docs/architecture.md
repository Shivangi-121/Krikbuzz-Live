# Krikbuzz Live — Architecture & Protocol

## High-Level System Diagram

```mermaid
flowchart LR
    Client["React + Vite Frontend\n(Stadium Glass UI + Web Audio / TTS)"]
    API["Stateless Express + TypeScript API Pods"]
    WS["Socket.IO Hub\n(@socket.io/redis-adapter + PG replay)"]
    Redis["Redis (TLS / Upstash)\n(Pub/Sub, Lua Rate Limit, Leader Leases)"]
    SportScore["SportScore Public API v1\n(Live Scores + Scorecards)"]
    Sportmonks["Sportmonks v2\n(Optional Captain/Photo Enrichment)"]
    Groq["Groq LLM\n(Ask the Match + Moderation + Commentary)"]
    PG["PostgreSQL 17 + Prisma\n(Users, Matches, Balls, Predictions, Chat)"]

    Client <-->|REST /api/*| API
    Client <-->|WebSocket / Replay| WS
    API <--> Redis
    WS <--> Redis
    API --> PG
    API --> Groq
    API -->|"Leader: krikbuzz:leader:cricket-data-sync"| SportScore
    API -->|"Leader only"| Sportmonks
```

## Distributed Coordination & Leader Election

When `REDIS_URL` is configured (or in production):
- **BallSimulator** acquires an atomic Redis lease (`krikbuzz:leader:ball-simulator`, TTL `SIMULATOR_LEASE_TTL_MS`, default `15000ms`) via `LeaderElector` + `RedisLeaderLeaseStore`.
- **CricketDataScheduler** acquires a separate atomic Redis lease (`krikbuzz:leader:cricket-data-sync`, TTL `CRICKET_SYNC_LEASE_TTL_MS`, default `30000ms`) so only one instance polls SportScore and Sportmonks.
- Leases use `SET NX PX` for acquisition and owner-checked atomic Lua scripts for renewal and release.
- **Fail-closed:** if renewal fails or Redis disconnects, leadership is immediately revoked and both the simulator and provider sync scheduler stop.
- **Single-instance local development:** when `REDIS_URL` is unset and `REDIS_REQUIRED !== true`, local dev runs without Redis coordination.

## Live-First Data Source Enforcement

Every live-match payload carries an explicit `matchSource`:
- **`LIVE_PROVIDER`**: One or more genuine ongoing matches returned by SportScore. Never mixed with simulated deliveries.
- **`DEMO_SIMULATOR`**: Activated **only** when zero genuine live matches exist (or explicitly accessed at `/demo-broadcast`).

## WebSocket Protocol & Reconnection Replay

- **Connection:** Socket.IO client connects with optional query parameters `?matchId=<id>&since=<seq>` (or emits `match:subscribe` and `events:replay`).
- **Sequenced Envelope:**
  ```json
  {
    "seq": 12,
    "type": "ball",
    "matchSource": "DEMO_SIMULATOR",
    "matchId": "demo",
    "timestamp": "2026-12-27T01:00:00.000Z",
    "payload": {}
  }
  ```
- **Deduplication & Ordering:** Clients track `lastSeqRef` and discard any event with `seq <= lastSeqRef`. On reconnect, `events:replay` replays every buffered event with `seq > lastSeq` in strict ascending order.

## AI Grounding & Guardrails

1. **Ask the Match (`POST /api/matches/:id/ask`, `/api/cricket/matches/:id/ask`)**: Backend computes verified stats in TypeScript (`topBatter`, `topBowler`, `inningsSummary`, `runRate`). Groq strictly verbalizes those verified facts and explicitly states when a statistic is unavailable.
2. **Fan Chat Moderation**: Fast deterministic rule-based filter runs first; Groq moderation runs second when configured; abusive messages return **HTTP 422**. On AI outage, the safe rule-based fallback remains active.
3. **Captain Enrichment**: Sequential FIFO queue, 6-hour persistent Prisma cache (`captain_enrichment_cache`), HTTP 429 exponential backoff + global cooldown, and strict rule that verified records are never overwritten by unverified LLM output.
