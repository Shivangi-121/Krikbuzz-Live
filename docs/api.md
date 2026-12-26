# Krikbuzz Live — REST API Contract

| Endpoint | Auth | Description | Key Status Codes |
|---|---|---|---|
| `GET /api/health` | Public | Server liveness check (`{ "status": "ok" }`) | `200` |
| `POST /api/auth/signup` | Public | Register fan account (`USER` role), returns JWT | `201`, `400`, `409` |
| `POST /api/auth/login` | Public | Authenticate user, returns JWT | `200`, `400`, `401` |
| `GET /api/matches` | Public | Persisted DB matches with scores, wickets, overs | `200` |
| `GET /api/matches/:id/balls?since=<seq>&limit=<n>` | Public | Balls with `seq > since` in ascending order | `200`, `400`, `404` |
| `POST /api/matches/:id/predictions` | Bearer JWT | Submit prediction (`0-5`, `6-10`, `11+`), locked when over begins | `201`, `400`, `401`, `409` |
| `GET /api/matches/:id/leaderboard` | Public | Match prediction leaderboard (10pt exact, 3pt adjacent) | `200` |
| `GET /api/matches/:id/chat` | Public | Approved match chat messages | `200` |
| `POST /api/matches/:id/chat` | Bearer JWT | Post message (max 5 / 10s / user; moderated) | `201`, `400`, `401`, `422`, `429` |
| `POST /api/matches/:id/ask` | Public (15/min) | Grounded Ask the Match Q&A | `200`, `400`, `429`, `502` |
| `POST /api/matches/:id/simulate` | Admin JWT | Trigger single simulated ball | `201`, `401`, `403` |
| `GET /api/cricket/status` | Public | Provider status, freshness, `demoFallbackActive` | `200` |
| `GET /api/cricket/live-matches` | Public | Real SportScore live matches with `matchSource` | `200` |
| `GET /api/cricket/matches/:id` | Public | Match details + optional verified captains | `200`, `404`, `502` |
| `GET /api/cricket/matches/:id/scorecard` | Public | Normalized batting & bowling scorecard | `200`, `404`, `502` |
| `GET /api/cricket/matches/:id/commentary` | Public | Provider commentary (honest unavailable state) | `200`, `404`, `502` |
| `POST /api/cricket/matches/:id/ask` | Public (15/min) | Grounded Ask the Match Q&A | `200`, `400`, `429`, `502` |
| `GET /api/cricket/matches/:id/player-enrichment` | Public | Cached/sequentially enriched captain metadata | `200`, `404` |
| `POST /api/cricket/matches/:id/player-enrichment/refresh` | Admin token | Forced cache refresh (rate-limited) | `200`, `401`, `429`, `503` |
