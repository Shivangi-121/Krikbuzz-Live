# Database Architecture

PostgreSQL, accessed through Prisma ORM. Schema: [`server/prisma/schema.prisma`](../server/prisma/schema.prisma).

## Entity relationships

```mermaid
erDiagram
    User ||--o{ Prediction : makes
    User ||--o{ ChatMessage : posts
    Match ||--o{ Innings : has
    Match ||--o{ Ball : records
    Match ||--o{ Prediction : receives
    Match ||--o{ ChatMessage : hosts
    Innings ||--o{ Ball : contains
```

All child relations use `ON DELETE CASCADE`.

## Tables

| Model | Table | Key constraints | Indexes |
|---|---|---|---|
| User | `users` | `email` unique | — |
| Match | `matches` | `id` (seeded as `demo`) | `status`, `createdAt` |
| Innings | `innings` | unique `(matchId, inningsNumber)` | `matchId` |
| Ball | `balls` | unique `(matchId, seq)` | `(inningsId, seq)`, `(matchId, createdAt)` |
| Prediction | `predictions` | unique `(userId, matchId, inningsNumber, overNumber)` | `(matchId, inningsNumber, overNumber)`, `(userId, createdAt)` |
| ChatMessage | `chat_messages` | — | `(matchId, createdAt)`, `userId` |

## Enums

| Enum | Values |
|---|---|
| `Role` | `USER`, `ADMIN` |
| `MatchStatus` | `UPCOMING`, `LIVE`, `COMPLETED` |
| `ExtraType` | `WIDE`, `NO_BALL`, `BYE`, `LEG_BYE` |
| `WicketType` | `BOWLED`, `CAUGHT`, `LBW`, `RUN_OUT`, `STUMPED`, `HIT_WICKET`, `RETIRED_OUT`, `OBSTRUCTING_THE_FIELD` |
| `PredictionBucket` | `RUNS_0_5` → `0-5`, `RUNS_6_10` → `6-10`, `RUNS_11_PLUS` → `11+` (stored DB values) |
| `ModerationStatus` | `PENDING`, `APPROVED`, `REJECTED` |

## Design notes

- **Ball ordering:** `seq` is unique per match, so two events can't share a position. The *strictly increasing* rule (each new ball gets `max(seq) + 1`) is applied by the writer in the simulator milestone, inside a transaction. The unique constraint rejects any duplicate that slips through.
- **Overs:** `Innings.legalBalls` stores legal deliveries; overs are derived (`legalBalls / 6`, remainder = balls in the current over) rather than stored separately.
- **IDs:** `cuid()` strings. The demo match uses the fixed id `demo` so clients can address it.
- **Passwords:** hashed with Node's built-in `scrypt` (`src/utils/password.ts`), no native dependency.

## Seed

`npm run db:seed` runs `prisma/seed.ts`. Every write is an upsert keyed on a unique column (`Match.id`, `Innings(matchId, inningsNumber)`, `User.email`), so running it again is safe:

- Re-seeding refreshes the match's title/teams/venue but doesn't reset its status or innings.
- The admin password is hashed only when the user is first created; re-seeding doesn't change it.
- The admin password comes from `SEED_ADMIN_PASSWORD` and is never hardcoded.
- The seed refuses to run when `NODE_ENV=production`.
