# CONNECT

**One platform. Every connection.**

CONNECT is a unified, self-hostable social networking and real-time communication web platform combining social feeds, stories, short-form reels, real-time 1:1 and group messaging, Discord-style communities, WebRTC voice/video calls, Creator Studio analytics, and a role-gated Admin Dashboard.

## Architecture & Local Data Ownership

- **Frontend**: React 19, TypeScript, Tailwind CSS v4 (claymorphism + glassmorphism, dark/light theme), Framer Motion, Lucide Icons.
- **Backend**: Node.js, Express, TypeScript, Socket.IO (real-time messaging, presence, typing, notifications, WebRTC signaling).
- **Database**: Prisma ORM (`database/connect.db` SQLite for local preview; PostgreSQL-ready for VPS via `docker-compose.yml`).
- **Media Storage**: Structured local server disk directories (`storage/profiles`, `storage/posts`, `storage/stories`, `storage/reels`, `storage/messages`, `storage/documents`, `storage/voice-notes`) with FFmpeg media processing and path-confined authenticated streaming.
- **Backups**: Full archive export and restore into `backups/`.

## Quick Start (Local Development)

```bash
npm install
DATABASE_URL="file:../database/connect.db" npx prisma db push
npx prisma generate
npm run dev
```

Open `http://localhost:3000`.

## Production & Docker Deployment

1. Copy `.env.example` to `.env` and configure `SESSION_SECRET`, `DATABASE_URL`, and `APP_URL`.
2. Start with Docker Compose:

```bash
docker compose up -d --build
```

## Backup & Restore

Administrators can trigger full `.zip` snapshots (database + `storage/`) directly from `/admin` or via `/api/admin/backups`, stored under `backups/` and restorable with atomic rollback safety.
