# Krikbuzz Live

**Real-time cricket match centre with AI-powered match intelligence, distributed event delivery, and fan engagement.**

Krikbuzz Live is a full-stack TypeScript monorepo (`client/` + `server/`) combining live cricket score feeds, dual-protocol WebSocket streaming (raw RFC-6455 `/ws` and Socket.IO `/socket.io`), PostgreSQL persistence via Prisma, Redis-backed horizontal scaling with leader election and transactional fencing tokens, grounded Groq AI match Q&A and commentary, moderated real-time fan chat, and over-by-over prediction leaderboards.

![React](https://img.shields.io/badge/React-19-20232A?logo=react&logoColor=61DAFB)
![TypeScript](https://img.shields.io/badge/TypeScript-5.8-3178C6?logo=typescript&logoColor=white)
![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-v4-06B6D4?logo=tailwindcss&logoColor=white)
![Node.js](https://img.shields.io/badge/Node.js-Express_4-339933?logo=node.js&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-Prisma_6-4169E1?logo=postgresql&logoColor=white)
![Redis](https://img.shields.io/badge/Redis-Upstash_TLS-DC382D?logo=redis&logoColor=white)
![Socket.IO](https://img.shields.io/badge/Realtime-ws_%2B_Socket.IO-010101?logo=socket.io&logoColor=white)
![Groq](https://img.shields.io/badge/AI-Groq_SDK-F55036)

---

## Table of Contents

- [Product Overview](#product-overview)
- [Screenshots & Demo](#screenshots--demo)
- [Feature Breakdown](#feature-breakdown)
- [Architecture](#architecture)
- [Technology Stack](#technology-stack)
- [Repository Structure](#repository-structure)
- [Getting Started](#getting-started)
- [Environment Variables](#environment-variables)
- [API & WebSocket Documentation](#api--websocket-documentation)
- [Prediction & Cricket Scoring Rules](#prediction--cricket-scoring-rules)
- [Distributed Systems & Reliability](#distributed-systems--reliability)
- [Security](#security)
- [Testing & Verification](#testing--verification)
- [Deployment](#deployment)
- [Known Limitations & Roadmap](#known-limitations--roadmap)
- [Engineering Highlights](#engineering-highlights)
- [License & Contributing](#license--contributing)

---

## Product Overview

Krikbuzz Live is designed to feel like a live cricket broadcast rather than a static scorecard:

- **Live-first match discovery:** Fetches ongoing real-world cricket matches centrally via **SportScore** (default) or **Sportmonks** (optional). Real matches are always displayed separately from simulated data.
- **Match centre & statistics:** Balanced two-team scoreboard header with captain portrait enrichment (when available), tabs for Overview, Commentary, Scorecard, Squads, Statistics (including boundary split and innings comparison), AI Insights, and a quick link to Predictions.
- **Real-time delivery streaming:** Supports both raw RFC-6455 WebSocket (`/ws?matchId=<id>&since=<seq>`) and Socket.IO (`/socket.io`) on the same HTTP server with authoritative PostgreSQL replay and Redis Pub/Sub cross-instance delivery.
- **Always-live independent demo match:** Match ID `demo` is created idempotently on startup, generates one persisted delivery every 3 seconds under Redis leader election and PostgreSQL fencing, and cycles cleanly into new innings (`1 -> 2 -> 3 -> 4...`) without deleting history or resetting `seq`.
- **AI-powered Ask the Match:** Answers natural-language questions grounded strictly in verified backend match facts (`source: "verified_match_data"`), with rate limiting and factual fallback when Groq is unconfigured.
- **Fan Zone & Predictions:** Authenticated real-time match chat with pre-moderation and accepted-message distributed rate limits, AI/rule-based moderation, over-by-over predictions (`0-5`, `6-10`, `11+`), exact-once automatic settlement, crash-recovery reconciliation, and persisted leaderboards.
- **Local favourites & sharing:** Bookmark matches locally in the browser (`localStorage`, explicitly labeled as local-only) and share actual match URLs using the Web Share API with clipboard fallback.

> **Data Integrity Notice:** SportScore currently does not provide verified ball-by-ball text commentary through this integration. Real matches honestly display an unavailable commentary notice and **never** mix simulated deliveries or fabricated commentary into provider-sourced matches.

---

## Screenshots & Demo

No screenshots or public deployment URL are currently committed to this repository.

| View | Placeholder |
| :--- | :--- |
| Live Matches Dashboard & Saved Matches | `docs/screenshots/dashboard.png` *(add later)* |
| Broadcast Match Centre & Statistics Panel | `docs/screenshots/match-centre.png` *(add later)* |
| Prediction Leaderboard & Over Picker | `docs/screenshots/leaderboard.png` *(add later)* |
| Fan Zone Moderated Chat | `docs/screenshots/fan-zone.png` *(add later)* |
| Ask the Match (Grounded AI) | `docs/screenshots/ask-the-match.png` *(add later)* |

To add screenshots later, save PNG/WebP captures under `docs/screenshots/` and replace the table entries with Markdown image links (e.g., `![Dashboard](docs/screenshots/dashboard.png)`).

---

## Feature Breakdown

| Feature | Implementation Summary | Notes / Limitations |
| :--- | :--- | :--- |
| **Live Cricket Data Integration** | Centralized `CricketDataService` polling via `SportScoreProvider` (default) or `SportmonksProvider`. Shared Redis snapshot + per-resource TTL caching with single-flight coalescing. | SportScore does not return ball-by-ball commentary via this integration. |
| **Match Centre & Statistics** | `MatchCentrePage`, `MatchHeader`, `TeamScorePanel`, and `MatchStatisticsPanel` showing Fours, Sixes, Boundary Split bar, CRR, RRR, and Innings Comparison. | Displays `—` / unavailable states honestly when provider omits fields. |
| **Dual WebSocket Delivery (`/ws` & `/socket.io`)** | Single `SocketHub` mounting both Socket.IO (`/socket.io`) and raw RFC-6455 WebSocket (`/ws`) on the same HTTP server, sharing replay buffer, validation, and Redis Pub/Sub. | Raw `/ws` uses channel `krikbuzz:raw-ws:events`; Socket.IO uses `@socket.io/redis-adapter`. |
| **PostgreSQL Persistence (Prisma 6)** | Normalized models for `User`, `Match`, `Innings`, `Ball`, `Prediction`, `ChatMessage`, `CaptainEnrichmentCache`, and `LeaderFence` across 6 migrations. | Production fails fast if PostgreSQL is unreachable; no silent in-memory fallback. |
| **Redis Horizontal Scaling** | `connectRedisBundle` opens dedicated `command`, `pub`, and `sub` clients with credential-redacted error logging and exponential backoff reconnection. | Supports TLS (`rediss://`, verified with Upstash). |
| **Distributed Leader Election** | Three independent `LeaderElector` leases: `ball-simulator`, `cricket-data-sync`, and `prediction-reconciliation`. Atomic Lua `SET NX PX` + `INCR` epoch allocation. | Immediately revokes leadership on Redis `error` or `reconnecting` events (fail-closed). |
| **PostgreSQL Fencing Tokens** | `leader_fences` table enforces monotonic epochs transactionally (`assertAndAdvanceFence`) with equal-epoch `ownerId` validation and safe Redis counter fast-forward recovery. | Rejects stale writers with `StaleLeaderError` before committing authoritative writes. |
| **Distributed Rate Limiting** | Atomic Redis Lua sliding-window limiters for chat pre-moderation (`15/10s`), accepted chat (`5/10s`), Ask the Match (`15/min`), and enrichment refresh (`5/min`). | Fails closed with HTTP `503` when Redis is unavailable in production. |
| **Prediction Settlement & Recovery** | Automatic over settlement (`overSettlement.ts`) triggered after persisted end-of-over/innings balls, plus periodic `PredictionReconciliationScheduler` for crash recovery. | Atomic `settledAt: null` conditional updates prevent duplicate point awards. |
| **AI Commentary & Ask the Match** | `GroqClient` powers asynchronous grounded ball commentary (cached) and `MatchAssistantService` (`POST /api/matches/:id/ask` and `/api/cricket/matches/:id/ask`). | Degrades cleanly to factual summary when `GROQ_API_KEY` is unset. |
| **Authentication & RBAC** | `scrypt` password hashing, HS256 JWT (`timingSafeEqual` verification), `USER`/`ADMIN` roles, and mandatory strong `JWT_SECRET` in production. | Frontend currently stores JWT in `localStorage` (see [Security](#security)). |
| **Fan Zone & Moderation** | Authenticated match chat persisted in PostgreSQL, delivered in real time over Socket.IO, protected by pre-moderation rate limit and AI/rule-based moderation (`422` block). | Rejected messages are not persisted and do not consume the `5/10s` accepted quota. |
| **Favourites & Match Sharing** | `useFavoritesStore` (`localStorage`, max 20), `FavoriteButton`, Saved Matches panel on `HomePage`, and `ShareMatchButton` (Web Share API + clipboard fallback). | Favourites are local to the current browser (no cross-device backend sync). |
| **Always-Live Demo Simulator** | `BallSimulator` idempotently ensures `demo` exists, persists 1 ball every `3000ms`, and cycles across innings (`1 -> 2 -> 3...`) with strictly increasing `seq`. | Intentionally independent from SportScore live matches; never pauses for real matches. |

---

## Architecture

```mermaid
flowchart LR
  subgraph Clients["Browser & Realtime Clients"]
    UI["React 19 + Vite SPA\n(client/)"]
    RawWS["Raw WebSocket Client\n(/ws?matchId=...&since=...)"]
  end

  subgraph Backend["Node.js + Express Backend (server/)"]
    API["Express 4 REST API\n(Auth, Matches, Predictions,\nChat, AI, Cricket, Health/Ready)"]
    Hub["SocketHub\n(/socket.io + raw /ws)\nBounded Replay Buffer"]
    Sim["BallSimulator\n(always-live demo)"]
    Sync["CricketDataScheduler\n& CricketDataService"]
    Rec["PredictionReconciliation\nScheduler"]
    Enrich["PlayerResearchService\n(cached captain lookup)"]
  end

  subgraph Data["Shared Persistence & Coordination"]
    PG[("PostgreSQL\nPrisma ORM\n+ leader_fences")]
    Redis[("Redis / Upstash TLS\nPub/Sub, Lua Rate Limits,\nLeader Leases, Cache")]
  end

  subgraph External["External APIs"]
    SS["SportScore Public API"]
    SM["Sportmonks Cricket API\n(optional / supplementary)"]
    Groq["Groq AI API\n(Chat Mod, Ask, Commentary)"]
    Gem["Google Gemini API\n(optional research provider)"]
  end

  UI -->|HTTPS REST + JWT| API
  UI <-->|Socket.IO /socket.io| Hub
  RawWS <-->|RFC-6455 /ws| Hub

  API --> PG
  API --> Redis
  API --> Groq
  API --> Sync
  API --> Enrich

  Hub <-->|Redis Adapter + raw-ws channel| Redis
  Hub -->|Authoritative replay| PG

  Sim -->|Leader lease + epoch| Redis
  Sim -->|Fenced ball tx| PG
  Sim -->|Broadcast after commit| Hub

  Sync -->|Leader lease + snapshot cache| Redis
  Sync --> SS
  Sync -.->|optional| SM

  Rec -->|Leader lease| Redis
  Rec -->|Idempotent settlement| PG

  Enrich --> PG
  Enrich -.->|groq browser_search| Groq
  Enrich -.->|optional gemini| Gem
```

---

## Technology Stack

### Frontend (`client/`)
- **React 19**, **TypeScript 5.8**, **Vite 6**
- **Tailwind CSS v4** (`@tailwindcss/vite`)
- **React Router v7** (`react-router-dom`)
- **Zustand 5** (auth, audio, connection, and local favourites state)
- **Axios** (API client with bearer token & error normalization)
- **Socket.IO Client 4.8**
- **Lucide React** (icons)

### Backend (`server/`)
- **Node.js**, **Express 4**, **TypeScript 5.8**, **tsx**
- **Zod** (environment & request validation)
- **Helmet** & **CORS** (security headers & origin allowlist)
- **dotenv**

### Database
- **PostgreSQL** (verified locally on PostgreSQL 17)
- **Prisma ORM 6** (`@prisma/client`, `prisma`)

### Realtime Infrastructure
- **Socket.IO 4.8** + **`@socket.io/redis-adapter`**
- **Raw WebSocket (`ws`)** mounted at `/ws`
- **Redis (`redis` v6 client)** with TLS (`rediss://`) support (verified with Upstash Redis)

### AI Integrations
- **Groq SDK (`groq-sdk`)** — Ask the Match, async commentary generation, chat moderation, and optional captain web research (`GROQ_RESEARCH_API_KEY`)
- **Google GenAI SDK (`@google/genai`)** — optional behind `PLAYER_ENRICHMENT_PROVIDER=gemini`

### Testing
- **Node.js built-in test runner (`tsx --test`)** — unit, contract, PostgreSQL integration, Redis integration, leader election, cache, and rate-limit tests
- **Vitest 5**, **Testing Library**, **jsdom** — frontend component & store tests
- **Playwright 1.66** — real-browser desktop & mobile E2E tests
- **Custom 50-client load test** (`server/src/tests/wsLoadTest.ts`)

### Deployment Tooling
- Standard Node/Vite production builds (`npm run build`, `npm start`)
- Prisma migration deployment (`npm run db:migrate:deploy`)
- Separate deployment blueprint documented in [docs/deployment.md](docs/deployment.md)

---

## Repository Structure

This is a monorepo **without** a root `package.json`. Install and run commands inside `client/` or `server/`.

```text
Krikbuzz-Live/
├── README.md
├── .gitignore
├── docs/
│   ├── api.md
│   ├── architecture.md
│   ├── database.md
│   ├── deployment.md
│   └── scalability.md
├── client/
│   ├── package.json
│   ├── .env.example
│   ├── playwright.config.ts
│   ├── e2e/                     # Real-browser Playwright specs
│   └── src/
│       ├── audio/               # Stadium SFX & localized voice commentary queue
│       ├── components/
│       │   ├── auth/            # AuthModal
│       │   ├── broadcast/       # AudioControlPanel, charts, over strip, alerts
│       │   ├── layout/          # MainLayout, Navbar, Footer
│       │   ├── players/         # PlayerAvatar, TeamLogo, PlayingXI, TopPerformerCard
│       │   ├── predictions/     # PredictionCard
│       │   ├── scoreboard/      # HeroLiveMatch, LiveMatchCard, MatchHeader, MatchStatisticsPanel, CommentaryTimeline, AskTheMatchPanel
│       │   └── ui/              # Badge, ConnectionStatus, FavoriteButton, ShareMatchButton, MatchSelector
│       ├── data/                # Demo broadcast script metadata
│       ├── hooks/               # useBackendHealth, useCricketLiveFeed, useLiveMatchPolling, useLiveSocket
│       ├── pages/               # HomePage, MatchCentrePage, DemoBroadcastPage, LeaderboardPage, FanZonePage, AskTheMatchPage
│       ├── services/            # Axios client & API service modules
│       ├── store/               # useAuthStore, useAudioStore, useConnectionStore, useFavoritesStore
│       ├── test/                # Vitest unit/component tests
│       └── types/               # TypeScript DTO interfaces
└── server/
    ├── package.json
    ├── .env.example
    ├── prisma/
    │   ├── schema.prisma        # 8 PostgreSQL models + enums + indexes
    │   ├── seed.ts              # Idempotent dev seed (demo match + admin user)
    │   └── migrations/          # 6 ordered Prisma SQL migrations
    └── src/
        ├── app.ts               # Express app factory, middleware, routes
        ├── server.ts            # Bootstrap, Redis/PG init, leader electors, graceful shutdown
        ├── config/              # env.ts (Zod), database.ts, redis.ts
        ├── middleware/          # errorHandler.ts (production error sanitization)
        ├── modules/
        │   ├── ai/              # GroqClient, CommentaryGeneratorService, MatchAssistantService, routes
        │   ├── auth/            # AuthService, PrismaUserRepository, JWT middleware, routes
        │   ├── balls/           # scoring.engine.ts, ball.service.ts, ball.routes.ts
        │   ├── chat/            # ChatService, PrismaChatRepository, RedisChatRateLimiter, moderation
        │   ├── cricket-data/    # SportScore/Sportmonks providers, Redis cache, scheduler, captain enrichment
        │   ├── leaderboard/     # Leaderboard module
        │   ├── matches/         # Match listing service & routes
        │   ├── player-enrichment/ # Cached Groq/Gemini captain research & timing-safe admin refresh
        │   └── predictions/     # PredictionService, PrismaPredictionRepository, overSettlement, reconciliation
        ├── simulator/           # BallSimulator, outcomeGenerator, LeaderElector, RedisLeaderLeaseStore
        ├── tests/               # Unit, contract, PostgreSQL, Redis, and 50-client load tests
        ├── types/               # ws.d.ts ambient types for ws
        ├── utils/               # fencing.ts, rateLimiter.ts, password.ts, prismaErrors.ts, shutdown.ts
        ├── websocket/           # SocketHub (/socket.io + raw /ws + Redis Pub/Sub)
        └── workers/             # Worker scaffolding
```

---

## Getting Started

### 1. Prerequisites

- **Node.js** 20+ (tested on Node 24) and **npm**
- **PostgreSQL** 17 (or compatible 14+ instance)
- **Redis** (local Redis or managed TLS Redis such as Upstash) — optional only when `REDIS_REQUIRED=false` in local development

### 2. Clone the Repository

```powershell
git clone https://github.com/Shivangi-121/Krikbuzz-Live.git
cd Krikbuzz-Live
```

### 3. Install Backend & Frontend Dependencies

```powershell
# Backend dependencies
cd server
npm install

# Frontend dependencies
cd ..\client
npm install
cd ..
```

### 4. Configure Environment Variables

```powershell
Copy-Item server\.env.example server\.env
Copy-Item client\.env.example client\.env
```

Edit `server\.env` with your local `DATABASE_URL`, strong `JWT_SECRET`, `SEED_ADMIN_PASSWORD`, and optional `REDIS_URL` / `GROQ_API_KEY` values. Generate a strong JWT secret with:

```powershell
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```

### 5. Run Prisma Migrations & Seed

```powershell
cd server
npm run prisma:validate
npm run prisma:generate
npm run db:migrate:deploy
npm run db:seed
```

### 6. Start Backend & Frontend (Two Terminals)

**Terminal 1 — Backend (`http://localhost:5000`)**

```powershell
cd server
npm run dev
```

**Terminal 2 — Frontend (`http://localhost:5174`)**

```powershell
cd client
npm run dev -- --port 5174
```

Verify the backend is healthy and ready:

```powershell
Invoke-RestMethod http://localhost:5000/api/health
Invoke-RestMethod http://localhost:5000/api/ready
```

---

## Environment Variables

All backend environment variables are validated with Zod in [server/src/config/env.ts](server/src/config/env.ts) and documented in [server/.env.example](server/.env.example).

### Frontend (`client/.env`)

| Variable | Required | Default | Purpose |
| :--- | :--- | :--- | :--- |
| `VITE_API_URL` | Optional | `http://localhost:5000` | Base URL for backend REST API and Socket.IO connections |

### Server & Network (`server/.env`)

| Variable | Required | Default | Purpose |
| :--- | :--- | :--- | :--- |
| `PORT` | Optional | `5000` | HTTP server port |
| `NODE_ENV` | Optional | `development` | `development`, `test`, or `production` |
| `CLIENT_URL` | Optional | `http://localhost:5173` | Comma-separated allowed CORS origins |
| `TRUST_PROXY` | Optional | `false` | Trust `X-Forwarded-For` only behind a trusted reverse proxy |
| `SHUTDOWN_TIMEOUT_MS` | Optional | `15000` | Graceful shutdown deadline (ms) |

### Database & Seed

| Variable | Required | Default | Purpose |
| :--- | :--- | :--- | :--- |
| `DATABASE_URL` | **Required** | — | PostgreSQL connection string (`postgresql://...`) |
| `SEED_ADMIN_EMAIL` | Dev seed | `admin@krikbuzz.dev` | Seeded admin email (refused in production) |
| `SEED_ADMIN_PASSWORD` | Dev seed | — | Seeded admin password (min 8 chars, dev only) |

### Authentication & Security

| Variable | Required | Default | Purpose |
| :--- | :--- | :--- | :--- |
| `JWT_SECRET` | **Required in prod** | Ephemeral CSPRNG in dev | HS256 signing secret (min 32 chars; rejects placeholder/weak patterns in production) |
| `PLAYER_ENRICHMENT_ADMIN_TOKEN` | Optional | — | Admin token for `POST /api/cricket/matches/:id/player-enrichment/refresh` (`timingSafeEqual`) |

### Redis & Coordination

| Variable | Required | Default | Purpose |
| :--- | :--- | :--- | :--- |
| `REDIS_URL` | **Required in prod** | — | Redis connection string (`redis://...` or `rediss://...`) |
| `REDIS_REQUIRED` | Optional | `true` in prod | Set `false` only for explicit single-instance local dev without Redis |

### Distributed Leader Election & Reconciliation

| Variable | Required | Default | Purpose |
| :--- | :--- | :--- | :--- |
| `SIMULATOR_LEASE_KEY` | Optional | `krikbuzz:leader:ball-simulator` | Redis lease key for `BallSimulator` |
| `SIMULATOR_LEASE_TTL_MS` | Optional | `15000` | Lease TTL for `BallSimulator` (ms) |
| `CRICKET_SYNC_LEASE_KEY` | Optional | `krikbuzz:leader:cricket-data-sync` | Redis lease key for `CricketDataScheduler` |
| `CRICKET_SYNC_LEASE_TTL_MS` | Optional | `30000` | Lease TTL for `CricketDataScheduler` (ms) |
| `PREDICTION_RECONCILE_INTERVAL_MS` | Optional | `60000` | Periodic reconciliation scan interval (ms) |
| `PREDICTION_RECONCILE_LEASE_KEY` | Optional | `krikbuzz:leader:prediction-reconciliation` | Redis lease key for reconciliation |
| `PREDICTION_RECONCILE_LEASE_TTL_MS` | Optional | `30000` | Lease TTL for reconciliation (ms) |

### Rate Limiting

| Variable | Required | Default | Purpose |
| :--- | :--- | :--- | :--- |
| `CHAT_PREMOD_RATE_MAX` | Optional | `15` | Max chat submissions per window *before* invoking Groq moderation |
| `CHAT_PREMOD_RATE_WINDOW_MS` | Optional | `10000` | Pre-moderation window (ms) |
| `AI_ASK_RATE_MAX` | Optional | `15` | Max Ask the Match requests per window |
| `AI_ASK_RATE_WINDOW_MS` | Optional | `60000` | Ask the Match window (ms) |
| `ENRICHMENT_REFRESH_RATE_MAX` | Optional | `5` | Max admin enrichment refreshes per window |
| `ENRICHMENT_REFRESH_RATE_WINDOW_MS` | Optional | `60000` | Enrichment refresh window (ms) |

### Simulator

| Variable | Required | Default | Purpose |
| :--- | :--- | :--- | :--- |
| `SIMULATOR_ENABLED` | Optional | `true` | Enable automated `demo` ball generation |
| `SIMULATOR_MATCH_ID` | Optional | `demo` | Match ID driven by `BallSimulator` |
| `SIMULATOR_INTERVAL_MS` | Optional | `3000` | Delay between persisted deliveries (ms) |
| `MATCH_MAX_LEGAL_BALLS` | Optional | `120` | Legal balls per simulated innings (120 = T20) |

### Cricket Data Providers & Cache

| Variable | Required | Default | Purpose |
| :--- | :--- | :--- | :--- |
| `CRICKET_DATA_PROVIDER` | Optional | `sportscore` | `sportscore` or `sportmonks` |
| `SPORTSCORE_API_BASE_URL` | Optional | `https://sportscore.com` | SportScore base URL |
| `SPORTSCORE_API_KEY` | Optional | — | Optional SportScore key for higher rate limits |
| `CRICKET_API_BASE_URL` | Optional | `https://cricket.sportmonks.com/api/v2.0` | Sportmonks API base URL |
| `CRICKET_API_TOKEN` | Optional | — | Sportmonks API token (server-side only) |
| `CRICKET_SYNC_INTERVAL_MS` | Optional | `30000` | Provider polling interval (ms) |
| `CRICKET_SNAPSHOT_TTL_MS` | Optional | `90000` | Shared Redis live-matches snapshot TTL (ms) |
| `CRICKET_DETAIL_CACHE_TTL_MS` | Optional | `30000` | Shared Redis match-detail cache TTL (ms) |
| `CRICKET_SCORECARD_CACHE_TTL_MS` | Optional | `20000` | Shared Redis scorecard cache TTL (ms) |
| `CRICKET_COMMENTARY_CACHE_TTL_MS` | Optional | `15000` | Shared Redis commentary cache TTL (ms) |
| `CRICKET_API_TIMEOUT_MS` | Optional | `10000` | Upstream provider HTTP timeout (ms) |

### AI & Player Enrichment

| Variable | Required | Default | Purpose |
| :--- | :--- | :--- | :--- |
| `GROQ_API_KEY` | Optional | — | Groq API key for Ask the Match, commentary, and moderation |
| `GROQ_API_BASE_URL` | Optional | `https://api.groq.com/openai/v1` | Groq OpenAI-compatible base URL |
| `GROQ_MODEL` | Optional | `openai/gpt-oss-120b` | Groq chat/completion model |
| `GROQ_TIMEOUT_MS` | Optional | `10000` | Groq request timeout (ms) |
| `PLAYER_ENRICHMENT_PROVIDER` | Optional | `groq` | `groq` (`browser_search`) or `gemini` |
| `GROQ_RESEARCH_API_KEY` | Optional | — | Dedicated second Groq key for captain research |
| `GROQ_RESEARCH_MODEL` | Optional | `openai/gpt-oss-120b` | Research model |
| `GEMINI_API_KEY` | Optional | — | Optional Gemini key (server-side only) |
| `GEMINI_MODEL` | Optional | `gemini-3.5-flash-lite` | Optional Gemini model |
| `GEMINI_TIMEOUT_MS` | Optional | `20000` | Research timeout (ms) |
| `PLAYER_ENRICHMENT_CACHE_TTL_MS` | Optional | `21600000` | Persistent cache TTL (6 hours) |
| `PLAYER_ENRICHMENT_REQUEST_DELAY_MS` | Optional | `4000` | Delay between sequential research requests (ms) |
| `PLAYER_ENRICHMENT_COOLDOWN_BASE_MS` | Optional | `60000` | Base exponential backoff on HTTP 429 (ms) |

> `server/.env.example` also lists optional placeholder TTS variables (`TTS_PROVIDER`, `TTS_VOICE_EN_IN`, `TTS_VOICE_HI_IN`, `TTS_API_KEY`) reserved for future server-side neural TTS; browser `SpeechSynthesis` (`en-IN` / `hi-IN`) is active by default.

---

## API & WebSocket Documentation

### REST Endpoints

| Method | Path | Auth | Request Body / Query | Response / Status |
| :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/health` | Public | — | `200 { status: "ok" }` |
| `GET` | `/api/ready` | Public | — | `200 { status: "ready", checks }` or `503 { status: "not_ready", checks }` |
| `POST` | `/api/auth/signup` | Public | `{ name, email, password }` (`password` min 8) | `201` auth payload (`token`, `user` without `passwordHash`); `400`/`409` on invalid/duplicate |
| `POST` | `/api/auth/login` | Public | `{ email, password }` | `200` auth payload; `401` on bad credentials |
| `GET` | `/api/matches` | Public | — | `200 { matches }` |
| `GET` | `/api/matches/:id/balls` | Public | `?since=0&limit=100` (`limit` 1..500) | `200 { balls }` (ascending `seq`); `404` if match missing |
| `POST` | `/api/matches/:id/simulate` | Bearer + `ADMIN` | — | `201 { status: "simulated", matchId, result }`; `409` if fencing requires active leader |
| `POST` | `/api/matches/:id/predictions` | Bearer JWT | `{ innings\|inningsNumber, over\|overNumber, bucket: "0-5"\|"6-10"\|"11+" }` | `201 { prediction }`; `400`/`409` on invalid, duplicate, or locked over |
| `GET` | `/api/matches/:id/leaderboard` | Public | — | `200 { matchId, leaderboard }` |
| `GET` | `/api/matches/:id/chat` | Bearer JWT | — | `200 { messages }` |
| `POST` | `/api/matches/:id/chat` | Bearer JWT | `{ text }` (1..400 chars) | `201 { message }`; `422` moderation block; `429` rate limit |
| `POST` | `/api/matches/:id/ask` | Public (rate-limited) | `{ question }` (3..300 chars) | `200 { answer, source, aiUsed, model }`; `429`/`503` on limit/outage |
| `GET` | `/api/cricket/status` | Public | — | `200` provider connection, sync timestamps, stale/fallback flags |
| `GET` | `/api/cricket/live-matches` | Public | — | `200` normalized live matches response (`matchSource`, `isStale`, `matches`) |
| `GET` | `/api/cricket/matches/:id` | Public | — | `200 { match }` |
| `GET` | `/api/cricket/matches/:id/scorecard` | Public | — | `200 { scorecard }` |
| `GET` | `/api/cricket/matches/:id/commentary` | Public | — | `200 { commentary }` (`available: false` when provider omits commentary) |
| `POST` | `/api/cricket/matches/:id/ask` | Public (rate-limited) | `{ question }` (3..300 chars) | `200 { answer, source, aiUsed, model }` |
| `GET` | `/api/cricket/matches/:id/player-enrichment` | Public | — | `200` cached or newly researched captain metadata |
| `POST` | `/api/cricket/matches/:id/player-enrichment/refresh` | `x-admin-token` / Bearer admin token | — | `200` forced refresh; `401`/`429`/`503` |

Additional reference: [docs/api.md](docs/api.md).

### Raw WebSocket Protocol (`/ws`)

Connect using any RFC-6455 WebSocket client:

```text
ws://<host>:5000/ws?matchId=demo&since=0
```

- **Query validation:** Malformed `matchId` (must match `/^[a-zA-Z0-9._:-]{1,128}$/`) or non-integer/negative `since` closes the connection with code **`1008`** and a JSON error message.
- **Replay guarantee:** Authoritative PostgreSQL replay (`getBallsSince`) runs before live delivery. Live events arriving mid-replay are buffered per socket (bounded to 500 events), merged, deduplicated by `(matchId, type, seq)`, and flushed in strictly ascending `seq` order. If the buffer overflows, `{ type: "replay:overflow" }` instructs the client to resync via `GET /api/matches/:id/balls`.
- **Event envelope:**
  ```json
  {
    "seq": 42,
    "type": "ball",
    "matchSource": "DEMO_SIMULATOR",
    "matchId": "demo",
    "timestamp": "2026-12-27T04:00:00.000Z",
    "payload": { "ball": { "seq": 42, "inningsNumber": 1, "overNumber": 6, "ballInOver": 5, "totalRuns": 4 } }
  }
  ```
- **Client control messages (JSON text frames):**
  - `{ "type": "subscribe", "matchId": "demo", "since": 42 }`
  - `{ "type": "unsubscribe", "matchId": "demo" }`
  - `{ "type": "replay", "matchId": "demo", "since": 42 }`
  - `{ "type": "ping" }` -> `{ "type": "pong", "timestamp": "..." }`
- **Safeguards:** Max 20 room subscriptions per socket; `maxPayload` 64 KB; state cleared on `close`/`error`.

### Socket.IO Protocol (`/socket.io`)

Existing frontend clients (`useLiveSocket`, `FanZonePage`) connect via Socket.IO at `/socket.io` with optional query `?matchId=<id>&since=<seq>`. Supports events `match:subscribe`, `match:unsubscribe`, `events:replay`, and receives `cricket:live_matches`, `ball`, `match:ball`, `chat:message`, `error:subscription`, and `replay:overflow`. Cross-instance delivery uses `@socket.io/redis-adapter`.

---

## Prediction & Cricket Scoring Rules

- **Prediction buckets:** `0-5`, `6-10`, `11+` (Prisma enum `PredictionBucket`).
- **Uniqueness:** One prediction per `(userId, matchId, inningsNumber, overNumber)` enforced by PostgreSQL unique constraint.
- **Locking:** Predictions cannot be submitted after an over has started.
- **Scoring:**
  - **10 points** for an exact bucket match.
  - **3 points** for an adjacent bucket match (e.g., predicted `6-10`, actual `0-5` or `11+`).
  - **0 points** otherwise.
- **Settlement & crash recovery:**
  - `overSettlement.ts` computes total runs strictly from persisted `balls` after a confirmed delivery ends an over or innings.
  - Conditional atomic updates (`settledAt: null`) prevent duplicate point awards across concurrent calls or instances.
  - `PredictionReconciliationScheduler` periodically scans PostgreSQL for genuinely completed overs (or completed innings with a final partial over) that still have unsettled predictions.
- **Legal delivery rules (`scoring.engine.ts`):**
  - Overs are derived from integer `legalBalls` (never floating-point overs).
  - **Wides (`WIDE`)** and **no-balls (`NO_BALL`)** do **not** increment `legalBalls`; extra runs are included in `totalRuns`.
  - **Byes (`BYE`)** and **leg-byes (`LEG_BYE`)** **do** increment `legalBalls`.
  - An innings ends at 10 wickets or `MATCH_MAX_LEGAL_BALLS`.

---

## Distributed Systems & Reliability

- **Redis Pub/Sub cross-instance broadcast:** `@socket.io/redis-adapter` distributes Socket.IO events across instances; channel `krikbuzz:raw-ws:events` distributes raw `/ws` events with `originId` loop suppression.
- **Shared Redis cache & request coalescing:** `CricketDataService` publishes normalized live-match snapshots (`SET_IF_NEWER_LUA` prevents older snapshots from overwriting newer ones) so newly started instances hydrate immediately. Detail/scorecard/commentary lookups use provider-namespaced Redis TTL cache keys and in-process single-flight request coalescing. Failed upstream responses are never cached as successes.
- **Leader election (`LeaderElector` + `RedisLeaderLeaseStore`):** Three independent leases prevent split-brain polling, duplicate simulation, and concurrent reconciliation sweeps. Acquire/epoch allocation, renew, and release all run as atomic Lua scripts checking owner identity.
- **Fail-closed disconnection handling:** Redis `error` or `reconnecting` events immediately revoke all active leadership leases (`revokeImmediately`) and stop scheduled work. Reconnection never restores leadership without a fresh lease acquisition.
- **PostgreSQL fencing tokens (`leader_fences`):** Each acquired lease receives a strictly increasing epoch. Before enabling leader work, `activateFence` persists the epoch transactionally. Any delayed stale writer with a lower epoch — or matching epoch with mismatched `ownerId` — is rejected with `StaleLeaderError`. If Redis loses its epoch counter behind PostgreSQL, the elector fast-forwards Redis atomically before retrying.
- **WebSocket replay ordering & deduplication:** Bounded per-socket `SocketReplayBuffer` guarantees live events arriving during async PostgreSQL replay cannot overtake replayed events.
- **Graceful shutdown & readiness:** `createGracefulShutdown` handles repeated `SIGINT`/`SIGTERM` idempotently within `SHUTDOWN_TIMEOUT_MS`, stopping HTTP acceptance, revoking/releasing leases, draining schedulers/simulator, and closing Socket.IO, raw `/ws`, Redis, and PostgreSQL. `GET /api/ready` checks PostgreSQL and required Redis without leaking connection strings.

---

## Security

- **Password hashing:** Node `crypto.scrypt` hashing; `passwordHash` is never returned in API responses.
- **JWT authentication:** HS256 JWT verified with constant-time comparison; `JWT_SECRET` is mandatory in production (min 32 chars, rejects placeholder/weak patterns).
- **Authorization:** Server-side `USER`/`ADMIN` RBAC protects `POST /api/matches/:id/simulate`. Admin enrichment refresh verifies `PLAYER_ENRICHMENT_ADMIN_TOKEN` via SHA-256 + `crypto.timingSafeEqual` (safe for unequal lengths).
- **Rate limiting & cost control:** Cheap Redis Lua pre-moderation limiter runs *before* calling Groq moderation; Ask the Match and enrichment refresh share Redis quotas across instances.
- **HTTP & error hardening:** `helmet()`, strict `CLIENT_URL` CORS allowlist, `100kb` JSON body limit, `TRUST_PROXY=false` default, credential redaction in Redis logs, and generic `Internal server error` responses in production for non-operational errors.
- **Redis fail-closed:** Production rate limiters and leadership fail closed when Redis is unavailable.
- **Known security limitation:** The frontend currently persists the bearer JWT in `localStorage`, which is readable by JavaScript in the event of an XSS vulnerability. Migrating to `HttpOnly; Secure; SameSite` cookies is planned post-launch (documented in [docs/deployment.md](docs/deployment.md)).

---

## Testing & Verification

| Suite | Command | Last Verified Result (in this workspace) |
| :--- | :--- | :--- |
| Backend unit & contract tests | `cd server; npm test` | **118/118 passed** (37 suites, 0 failed, 0 skipped) |
| Backend typecheck | `cd server; npm run typecheck` | **PASS** |
| Backend TypeScript compile | `cd server; npx tsc` | **PASS** *(note: `prisma generate` hit a Windows DLL lock if an existing Node process held it)* |
| PostgreSQL integration tests | `cd server; npm run test:integration` | **14/14 passed** (4 suites, live PostgreSQL 17) |
| Always-live demo cycling (PG) | `cd server; npx tsx --test src/tests/alwaysLiveDemo.integration.test.ts` | **1/1 passed** (live PostgreSQL 17) |
| Raw `/ws` Redis cross-instance | `cd server; npx tsx --test src/tests/rawWsRedis.integration.test.ts` | **1/1 passed** (live Upstash TLS Redis) |
| Redis scaling integration | `cd server; npm run test:redis` | **3/3 passed** (live Upstash TLS Redis) |
| Simulator leader election | `cd server; npm run test:leader` | **2/2 passed** (live Upstash TLS Redis) |
| Cricket sync leader election | `cd server; npm run test:sync-leader` | **2/2 passed** (live Upstash TLS Redis) |
| Distributed cache & snapshots | `cd server; npm run test:cache` | **2/2 passed** (live Upstash TLS Redis) |
| Distributed rate limits | `cd server; npm run test:ratelimits` | **3/3 passed** (live Upstash TLS Redis) |
| 50-client WebSocket load test | `cd server; npm run test:load` | **PASS** (50 clients, 15 reconnected, 425 samples, `p50=5ms \| p95=10ms \| p99=10ms`, 0 missing/dupes) |
| Frontend Vitest suite | `cd client; npm test` | **9/9 passed** (`phase4.test.tsx` 6/6 + `polish.test.tsx` 3/3) |
| Frontend typecheck & build | `cd client; npm run typecheck; npm run build` | **PASS** (`dist/assets/index-D6csj09h.js`, `532.27 kB`) |
| Playwright browser E2E | `cd client; npm run test:e2e` | **8/8 passed** *(prior Phase 4.1 run, Edge Chromium, desktop + mobile — not re-run after latest UI polish edits)* |

> The counts above reflect the latest verified executions in this workspace prior to rewriting `README.md`; no tests were re-run during this documentation-only change.

---

## Deployment

> **Status:** This application is **ready for deployment**, **not yet publicly deployed**.

Recommended production topology (full checklist in [docs/deployment.md](docs/deployment.md)):

- **Frontend (`client/`):** Static host (e.g., Vercel, Netlify, Cloudflare Pages) built with `npm run build` serving `dist/`, with `VITE_API_URL` pointing to the backend origin.
- **Backend (`server/`):** Container/PaaS host supporting persistent WebSocket upgrades (for both `/ws` and `/socket.io`), running `npm run build`, `npm run db:migrate:deploy`, and `npm start`.
- **Database:** Managed PostgreSQL with SSL enabled.
- **Redis:** Managed Redis with TLS (`rediss://`, e.g., Upstash).
- **Probes:** Liveness at `GET /api/health`; readiness at `GET /api/ready`.
- **CORS & Proxy:** Set `CLIENT_URL` to the exact deployed frontend origin(s), `NODE_ENV=production`, a strong `JWT_SECRET`, and `TRUST_PROXY=true` only when behind a trusted reverse proxy.

---

## Known Limitations & Roadmap

### Implemented
- Live-first SportScore integration + optional Sportmonks evaluation/enrichment
- Dual `/ws` (raw RFC-6455) and `/socket.io` streaming with replay ordering & Redis Pub/Sub
- Always-live cycling `demo` match with Redis leader election and PostgreSQL fencing
- PostgreSQL persistence, distributed rate limits, chat moderation, automatic prediction settlement & crash recovery
- Grounded Groq Ask the Match & async commentary generation
- Local browser favourite matches, match sharing, and polished Match Statistics Panel

### Partially Implemented
- **Real-provider ball-by-ball commentary:** Architecture supports verified commentary, but SportScore does not supply it through this integration.
- **Voice Ask the Match:** Browser TTS commentary exists for `en-IN`, `hi-IN`, and Hinglish; speech-to-text microphone input is not implemented.
- **Authentication storage:** Secure JWT auth works end-to-end, but token storage uses `localStorage` instead of `HttpOnly` cookies.
- **Playwright E2E after latest UI polish:** Desktop/mobile E2E tests passed before the latest UI polish pass and should be re-run before public launch.

### Not Yet Implemented / Roadmap
- Public cloud deployment and 50-client public-URL load test
- `HttpOnly; Secure; SameSite` cookie auth migration
- Verified real-provider ball-by-ball commentary feed
- AI innings highlights summary
- Web Push / VAPID wicket notifications
- Offline-capable PWA scorecard

---

## Engineering Highlights

- **Split-brain & stale-writer protection:** Combines atomic Redis Lua leases, monotonic epochs, immediate disconnect revocation, and transactional PostgreSQL `leader_fences` verification — not in-memory booleans.
- **Lossless event replay:** Authoritative database reads merged with bounded per-socket mid-replay buffers prevent out-of-order and duplicate deliveries across reconnects and multiple instances.
- **Exactly-once prediction settlement:** Conditional transactional updates (`settledAt: null`) plus periodic crash-recovery reconciliation protect leaderboard integrity.
- **AI cost & abuse controls:** Distributed pre-moderation rate limiting prevents abusive chat bursts from draining LLM quotas, and grounded prompts keep Ask the Match honest.
- **Cache consistency:** Version-guarded Redis snapshots and single-flight request coalescing prevent cache stampedes and stale overwrites.

---

## License & Contributing

No `LICENSE` file is currently present in the repository, so licensing has not yet been specified.

Contributions are welcome via standard fork-and-pull-request workflow: create a feature branch, keep changes focused, verify the relevant backend/frontend checks (`npm test`, `npm run typecheck`, `npm run build`), and open a pull request describing the change and test results.
