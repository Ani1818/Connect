# CONNECT

**One platform. Every connection.**

CONNECT is a unified, self-hostable social networking and real-time communication platform combining social feeds, stories, short-form reels, 1:1 and group messaging, communities with channels and events, WebRTC voice/video calling, Creator Studio analytics, and a role-gated Admin Dashboard.

## Architecture

- **Frontend**: React 19, TypeScript, Tailwind CSS v4 (claymorphism & glassmorphism, dark/light themes), Lucide Icons.
- **Backend**: Node.js, Express, TypeScript, Socket.IO (real-time messaging, presence, typing indicators, notifications, WebRTC signaling).
- **Database**: Prisma ORM (`prisma/schema.prisma` for SQLite local preview; `prisma/schema.postgres.prisma` for production PostgreSQL).
- **Media Storage**: Structured server disk storage (`storage/profiles`, `storage/posts`, `storage/stories`, `storage/reels`, `storage/messages`, `storage/documents`, `storage/voice-notes`) with Multer validation, FFmpeg processing, and authenticated private-media access control.
- **Backups**: Encrypted/zipped snapshots in `backups/` with automatic pre-restore safety rollback points.

## Local Preview Setup

```bash
npm install
DATABASE_URL="file:../database/connect.db" npx prisma db push
npx prisma generate
npm run dev
```

Open `http://localhost:3000`.

## Initial Administrator Setup (Production Bootstrap)

CONNECT ships with **no pre-configured shared passwords or demo accounts**. You can initialize the single administrator account in one of two ways:

1. **Environment variables** (recommended for automated deployments):
   Set `ADMIN_EMAIL` and a strong `ADMIN_PASSWORD` (10+ characters with uppercase, lowercase, number, and symbol) along with `SESSION_SECRET` (32+ characters) before booting the server.
2. **One-time UI bootstrap**:
   If no active administrator password is set, the login page displays **Initial Administrator Setup** (optionally gated by `ADMIN_SETUP_TOKEN`). Once completed, `/api/auth/bootstrap-admin` locks permanently.

## Production Deployment (Docker + PostgreSQL)

1. Copy `.env.example` to `.env` and populate `SESSION_SECRET`, `POSTGRES_PASSWORD`, `DATABASE_URL`, `APP_URL`, and `ADMIN_EMAIL` / `ADMIN_PASSWORD`.
2. Build and launch:

```bash
docker compose up -d --build
```

3. Verify readiness:

```bash
curl http://localhost:3000/api/health
```

### Switching Prisma Schema Between SQLite & PostgreSQL

- **SQLite (local preview)**:
  `DATABASE_URL="file:../database/connect.db" npx prisma migrate deploy`
- **PostgreSQL (production)**:
  `npx prisma generate --schema=prisma/schema.postgres.prisma`
  `npx prisma db push --schema=prisma/schema.postgres.prisma`

## Demo Data Cleanup

To purge development/test accounts and seeded sample records from an existing SQLite database while preserving genuine user records and the single administrator role:

```bash
npm run db:cleanup-demo
```

## Backup & Restore

Administrators can create, download, and restore `.zip` backups from `/admin` (`Backups` tab) or via `/api/admin/backups`.
- For SQLite, backups archive `database/connect.db` + `storage/`.
- For PostgreSQL (`DATABASE_URL=postgresql://...`), backups run `pg_dump` into `database.sql` + `storage/` and restores run `psql`.
- Every restore automatically creates a `pre-restore-safety-*.zip` snapshot before modifying live state.
