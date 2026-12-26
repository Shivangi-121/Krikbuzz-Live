# Krikbuzz Live — Production Deployment Guide

> **Notice:** This document contains **no secret values**. Supply all credentials exclusively through your hosting platform's encrypted secret manager.

---

## 1. Recommended Architecture

```mermaid
flowchart LR
    Users["Fans (Browser / Mobile)"]
    CDN["Frontend Static Host\n(Vercel / Netlify / Cloudflare Pages)"]
    LB["WebSocket-Capable Load Balancer\n(TLS Termination)"]
    API1["Backend Pod 1\n(Node 20+ / Express / Socket.IO)"]
    API2["Backend Pod 2\n(Node 20+ / Express / Socket.IO)"]
    PG["Managed PostgreSQL 16/17\n(+ PgBouncer Pooler)"]
    Redis["Managed TLS Redis\n(Upstash / Redis Cloud)"]
    Providers["External APIs\n(SportScore / Sportmonks / Groq)"]

    Users --> CDN
    Users <-->|HTTPS + WSS| LB
    LB <--> API1
    LB <--> API2
    API1 <--> PG
    API2 <--> PG
    API1 <--> Redis
    API2 <--> Redis
    API1 -->|"Elected Leader Only"| Providers
```

---

## 2. Build & Start Commands

### Backend (`server/`)
- **Install:** `npm ci`
- **Build:** `npm run build` (`prisma generate && tsc`)
- **Pre-deploy migration (run ONCE before rolling pods):** `npm run db:migrate:deploy`
- **Start:** `npm start` (`node dist/server.js`)
- **Liveness probe:** `GET /api/health` → `200 { "status": "ok" }`
- **Readiness probe:** `GET /api/ready` → `200 { "status": "ready" }` / `503` if PostgreSQL or required Redis is unavailable

### Frontend (`client/`)
- **Install:** `npm ci`
- **Build:** `npm run build` (`tsc -b && vite build`)
- **Output directory:** `dist/`
- **SPA rewrite rule:** Route all unknown paths (`/*`) to `/index.html` (`200`)
- **Build-time env:** `VITE_API_URL=https://api.yourdomain.com`

---

## 3. Environment Variable Checklist (Names Only)

### Required Backend Variables
| Variable | Notes |
|---|---|
| `NODE_ENV` | Set to `production` |
| `PORT` | Assigned by host (default `5000`) |
| `CLIENT_URL` | Exact comma-separated frontend origins (e.g. `https://app.yourdomain.com`) |
| `DATABASE_URL` | Managed PostgreSQL connection string (`?sslmode=require`) |
| `REDIS_URL` | Managed TLS Redis connection string (`rediss://...`) |
| `REDIS_REQUIRED` | `true` |
| `JWT_SECRET` | CSPRNG secret, minimum 32 chars, no placeholders (startup fails otherwise) |
| `TRUST_PROXY` | Set `true` **only** behind a trusted reverse proxy / load balancer |
| `SHUTDOWN_TIMEOUT_MS` | Default `15000` (must be less than platform SIGKILL timeout) |

### Optional / Feature Backend Variables
| Variable | Purpose |
|---|---|
| `CRICKET_DATA_PROVIDER` | `sportscore` (default) or `sportmonks` |
| `SPORTSCORE_API_BASE_URL`, `SPORTSCORE_API_KEY` | Primary live cricket scores |
| `CRICKET_API_BASE_URL`, `CRICKET_API_TOKEN` | Optional Sportmonks enrichment |
| `GROQ_API_KEY`, `GROQ_MODEL` | Ask the Match, AI commentary, fan chat moderation |
| `PLAYER_ENRICHMENT_PROVIDER`, `GROQ_RESEARCH_API_KEY`, `GEMINI_API_KEY` | Captain research providers |
| `PLAYER_ENRICHMENT_ADMIN_TOKEN` | Constant-time verified admin refresh endpoint |
| `SIMULATOR_LEASE_KEY`, `SIMULATOR_LEASE_TTL_MS` | Leader election for demo simulator |
| `CRICKET_SYNC_LEASE_KEY`, `CRICKET_SYNC_LEASE_TTL_MS` | Leader election for provider sync |
| `PREDICTION_RECONCILE_LEASE_KEY`, `PREDICTION_RECONCILE_LEASE_TTL_MS`, `PREDICTION_RECONCILE_INTERVAL_MS` | Leader election & interval for settlement recovery |
| `CRICKET_SNAPSHOT_TTL_MS`, `CRICKET_DETAIL_CACHE_TTL_MS`, `CRICKET_SCORECARD_CACHE_TTL_MS`, `CRICKET_COMMENTARY_CACHE_TTL_MS` | Shared Redis cache TTLs |
| `CHAT_PREMOD_RATE_MAX`, `CHAT_PREMOD_RATE_WINDOW_MS`, `AI_ASK_RATE_MAX`, `AI_ASK_RATE_WINDOW_MS`, `ENRICHMENT_REFRESH_RATE_MAX`, `ENRICHMENT_REFRESH_RATE_WINDOW_MS` | Distributed Redis rate limits |

### Frontend Variables
| Variable | Notes |
|---|---|
| `VITE_API_URL` | Public backend HTTPS origin (no trailing slash, never include secrets) |

---

## 4. Security Review & HttpOnly Cookie Migration Path

- **Current auth design:** Stateless HS256 JWT stored in `localStorage` (`krikbuzz_auth_session`) and sent via `Authorization: Bearer <token>`.
- **XSS risk:** Any successful XSS payload can read `localStorage`. Mitigated partially by React auto-escaping, Helmet headers, strict CORS allowlist, and zero `dangerouslySetInnerHTML`.
- **Recommended hardening for cookie migration (future):**
  1. Have `/api/auth/login` and `/api/auth/signup` set `Set-Cookie: kb_session=<jwt>; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=86400`.
  2. Add `/api/auth/logout` to clear the cookie and `/api/auth/me` to hydrate user info.
  3. Add CSRF protection (double-submit token or strict `Origin` header check on state-changing requests).
  4. Update Axios `withCredentials: true` and remove `localStorage` token persistence.
- **Additional headers:** Configure a Content-Security-Policy (`default-src 'self'; connect-src 'self' https://api.yourdomain.com wss://api.yourdomain.com`) at the CDN / reverse proxy.
- **Body & room limits:** `express.json({ limit: '100kb' })`, Socket.IO `maxHttpBufferSize: 64KB`, `MAX_ROOMS_PER_SOCKET: 20`.

---

## 5. Post-Deployment Smoke-Test Checklist

```bash
# 1. Liveness & readiness
curl -sf https://api.yourdomain.com/api/health
curl -sf https://api.yourdomain.com/api/ready

# 2. Live matches (must return LIVE_PROVIDER when matches are live, or DEMO_SIMULATOR fallback)
curl -sf https://api.yourdomain.com/api/cricket/live-matches

# 3. Persisted matches listing
curl -sf https://api.yourdomain.com/api/matches

# 4. Verify unauthenticated protected route rejects with 401
curl -s -o /dev/null -w "%{http_code}\n" -X POST https://api.yourdomain.com/api/matches/demo/simulate
```

### Repeatable Manual / CI Journeys
1. Signup → refresh persists session → logout clears session.
2. Invalid login → `401`; duplicate signup → `409`.
3. Open real live match → verify provider update timestamp, scorecard, and honest commentary state.
4. Submit prediction (`0-5`/`6-10`/`11+`) → duplicate rejected (`409`) → verify leaderboard reflects persisted DB row.
5. Multi-context Fan Zone chat → live Socket.IO delivery across contexts → abusive text rejected (`422`) → burst > 5/10s returns `429`.
6. Ask the Match → verify `source: "verified_match_data"` and clear AI/verified separation.
7. Disconnect network briefly → verify Socket.IO reconnect and missed-ball replay order.
8. Simulate Redis/PostgreSQL outage → verify `/api/ready` returns `503`.
