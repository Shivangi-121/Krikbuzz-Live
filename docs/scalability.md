# Scalability Review — Path to 100,000 Concurrent Fans

> **Honesty notice:** Current measured capacity is verified at **50 simultaneous local WebSocket clients** (`p50=9ms`, `p95=16ms`, `p99=17ms`). The system has **not** yet been load-tested at 100,000 concurrent fans.

## First Likely Bottleneck
**Single-node in-memory state & WebSocket fan-out:**
1. A single Node.js process holds ~20k–40k concurrent WebSocket connections before event-loop / GC / FD pressure degrades latency.
2. In-memory stores (`RealtimeEventBuffer`, `PredictionService`, `ChatService`, `InMemoryUserRepository`, rate-limit buckets) do **not** share state across horizontally scaled replicas.

## Practical Scaling Strategy

| Layer | Current (Milestone Evaluation) | Target at 100,000 Concurrent Fans |
|---|---|---|
| **WebSocket Fan-Out** | Single-process `SocketHub` | Multiple stateless API pods + **`@socket.io/redis-adapter`** (Redis Pub/Sub) |
| **API Auth & Sessions** | Stateless HS256 JWT (`auth.middleware.ts`) | Already horizontally scalable; migrate secret to KMS/Vault |
| **Users / Predictions / Chat** | In-memory repositories (with Prisma schema ready) | Switch repositories to PostgreSQL + **PgBouncer** transaction pooling |
| **Rate Limiting** | In-memory sliding-window maps | Move to Redis (`INCR` + `EXPIRE` Lua scripts) shared across pods |
| **External Provider Sync** | Centralized single-node `CricketDataScheduler` | Single leader-elected worker (Redis lock) writes to Redis + Postgres; API pods read cache only |
| **AI Commentary & Ask the Match** | Async fire-and-forget + per-event cache | Dedicated BullMQ/Redis worker queue; cache identical Q&A per match+over |
| **TTS Audio** | Browser `window.speechSynthesis` (**$0 server cost**) | Zero server load; if upgrading to neural TTS, synthesize **once per event** and serve MP3/Opus via CDN |
| **Backpressure & Observability** | Basic console logs | Structured JSON logs, OpenTelemetry traces, Prometheus latency/error alerts, slow-consumer drop policies |
