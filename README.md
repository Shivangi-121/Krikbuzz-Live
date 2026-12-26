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

**Backend (`server/.env`)**
```env
PORT=5000
NODE_ENV=development
CLIENT_URL=http://localhost:5173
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
