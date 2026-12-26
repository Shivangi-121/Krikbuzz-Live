# Krikbuzz Live — Real-Time Cricket Match Centre

A production-quality, real-time cricket match centre with AI-powered features.

> **Current Milestone:** Foundation & Initial Frontend–Backend Integration.  
> Database migrations, authentication, match simulation, WebSocket broadcasting, predictions, chat, and Gemini AI integration are scoped for subsequent phases.

---

## Tech Stack

**Frontend (`client/`)**
- React 19 + Vite + TypeScript (strict)
- Tailwind CSS v4
- React Router
- Zustand
- Axios
- Socket.IO Client (dependency installed for upcoming phases)
- Lucide React

**Backend (`server/`)**
- Node.js + Express.js + TypeScript (strict)
- Helmet, CORS, dotenv, Zod
- Socket.IO & Prisma ORM (dependencies installed for upcoming phases)

---

## Project Structure

```text
krikbuzz-live/
├── client/
│   ├── public/
│   └── src/
│       ├── assets/
│       ├── components/
│       │   ├── layout/
│       │   ├── scoreboard/
│       │   └── ui/
│       ├── data/
│       ├── hooks/
│       ├── pages/
│       ├── services/
│       ├── store/
│       ├── types/
│       ├── App.tsx
│       ├── index.css
│       └── main.tsx
├── server/
│   ├── prisma/
│   └── src/
│       ├── config/
│       ├── middleware/
│       ├── modules/
│       │   ├── ai/
│       │   ├── auth/
│       │   ├── balls/
│       │   ├── chat/
│       │   ├── leaderboard/
│       │   ├── matches/
│       │   └── predictions/
│       ├── simulator/
│       ├── utils/
│       ├── websocket/
│       ├── workers/
│       ├── app.ts
│       └── server.ts
├── docs/
├── .gitignore
└── README.md
```

---

## Setup & Installation

### 1. Environment Variables

Copy the example environment files if `.env` does not already exist:

**Backend (`server/.env`)** — copy from `server/.env.example`:
```env
PORT=5000
NODE_ENV=development
CLIENT_URL=http://localhost:5173,http://localhost:5174
DATABASE_URL=postgresql://USER:PASSWORD@localhost:5432/krikbuzz_live?schema=public
JWT_SECRET=replace-with-a-long-random-secret-at-least-32-chars
SEED_ADMIN_EMAIL=admin@krikbuzz.dev
SEED_ADMIN_PASSWORD=change-me-dev-only
```

**Frontend (`client/.env`)**
```env
VITE_API_URL=http://localhost:5000
```

### 2. Install Dependencies

Run in two separate commands (or in each directory):

```bash
cd server
npm install
```

```bash
cd client
npm install
```

### 3. Database (PostgreSQL + Prisma)

Requires a running PostgreSQL 14+ server and a database named in `DATABASE_URL`
(e.g. `createdb krikbuzz_live`). See [docs/database.md](docs/database.md) for the schema.

```bash
cd server
npm run prisma:generate   # generate Prisma Client
npm run db:migrate        # apply migrations (dev)
npm run db:seed           # idempotent demo data: match `demo`, innings 1, admin user
```

Other scripts: `prisma:validate`, `prisma:studio`, `db:migrate:deploy` (production),
`db:migrate:status`, `db:reset` (drops all data).

> In development the server still starts if the database is unreachable (it logs a warning);
> in production a failed connection exits the process.

---

## Running the Applications

Run the backend and frontend independently in separate terminals:

### Terminal 1 — Backend
```bash
cd server
npm run dev
```
- Starts on `http://localhost:5000`
- Health endpoint: `GET http://localhost:5000/api/health` → `200 OK` `{ "status": "ok" }`

### Terminal 2 — Frontend
```bash
cd client
npm run dev
```
- Starts on `http://localhost:5173`
- Calls `GET /api/health` on startup and displays **Connected**, **Connecting**, or **Disconnected** in the navbar.

---

## Build & Typecheck

**Backend**
```bash
cd server
npm run typecheck
npm run build
```

**Frontend**
```bash
cd client
npm run typecheck
npm run build
```
