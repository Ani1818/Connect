<div align="center">

# CONNECT

### **One platform. Every connection.**

A unified, self-hostable social networking and real-time communication platform combining social feeds, stories, short-form reels, real-time messaging with read receipts and swipe-to-reply, communities, WebRTC voice & video calling, Creator Studio analytics, and a role-gated Admin & Governance Console.

![React 19](https://img.shields.io/badge/React-19-61DAFB?style=for-the-badge&logo=react&logoColor=171622)
![TypeScript](https://img.shields.io/badge/TypeScript-Strict-3178C6?style=for-the-badge&logo=typescript&logoColor=white)
![Tailwind CSS v4](https://img.shields.io/badge/Tailwind_CSS-v4-06B6D4?style=for-the-badge&logo=tailwindcss&logoColor=white)
![Node.js & Express](https://img.shields.io/badge/Node.js-Express-339933?style=for-the-badge&logo=nodedotjs&logoColor=white)
![Socket.IO](https://img.shields.io/badge/Realtime-Socket.IO-010101?style=for-the-badge&logo=socketdotio&logoColor=white)
![Prisma](https://img.shields.io/badge/ORM-Prisma-2D3748?style=for-the-badge&logo=prisma&logoColor=white)
![Docker Ready](https://img.shields.io/badge/Docker-PostgreSQL_16-2496ED?style=for-the-badge&logo=docker&logoColor=white)

[Features](#-highlights--features) • [Screenshots](#-visual-showcase) • [Architecture](#-architecture--tech-stack) • [Quick Start](#-quick-start-local-development) • [Production](#-production-deployment-docker--postgresql) • [Testing](#-testing--verification)

<br />

<img src="docs/screenshots/home-feed.png" alt="CONNECT Home Feed in Dark Mode" width="960" />

</div>

---

## ✨ Highlights & Features

| Area | Capabilities |
| :--- | :--- |
| **Social Feed & Stories** | Multi-tab discovery (`For You`, `Following`, `Latest`), rich media uploads, hashtag indexing, trending topics, 24-hour interactive stories, bookmarks, likes, reposts, and threaded comments. |
| **Real-Time Messaging** | 1:1 DMs & Group Chats over **Socket.IO** with **live typing indicators**, instant **double-check read receipts** (`message_read`), **database-backed unread count badges**, pointer/touch **swipe-to-reply quoting**, voice notes, file attachments, group polls, search, edit/delete, and disappearing messages. |
| **WebRTC Calls & Live** | Peer-to-peer WebRTC voice & video calling with Socket.IO signaling (`call_offer`, `call_answer`, `ice_candidate`) alongside interactive live stream rooms. |
| **Short-Form Reels & Studio** | Vertical short-form video feed with FFmpeg media support, plus a **Creator Studio** dashboard tracking impressions, engagement rates, and audience metrics. |
| **Communities & Events** | Public & private communities featuring categorized channels (`#announcements`, `#general`, voice lounges, custom channels), community posts, and scheduled events. |
| **Admin & Governance Console** | Strict **RBAC** (`USER`, `CREATOR`, `MODERATOR`, `ADMIN`), user & content moderation queue, system announcements, immutable audit logs, local disk telemetry, and one-click `.zip` backup & restore. |
| **Dual-Theme Glass & Clay UI** | Crafted with Tailwind CSS v4 claymorphism and frosted glass surfaces across both **Dark** and **Light** themes, Lucide iconography, and adaptive mobile/desktop navigation. |

---

## 📸 Visual Showcase

<table>
  <tr>
    <td width="50%" valign="top">
      <h4 align="center">💬 Real-Time Messaging, Receipts &amp; Typing</h4>
      <img src="docs/screenshots/messaging-realtime.png" alt="CONNECT Real-Time Messaging" width="100%" />
      <p align="center">
        <sub>Live Socket.IO typing indicator, sky-blue double-check read receipts, quoted swipe-to-reply bubbles, and DB-backed sidebar &amp; thread unread badges.</sub>
      </p>
    </td>
    <td width="50%" valign="top">
      <h4 align="center">☀️ Adaptive Light &amp; Dark Themes</h4>
      <img src="docs/screenshots/home-feed-light.png" alt="CONNECT Home Feed in Light Mode" width="100%" />
      <p align="center">
        <sub>Instant switching between obsidian dark mode and crisp daylight claymorphism with full accessibility contrast.</sub>
      </p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <h4 align="center">👥 Communities, Channels &amp; Events</h4>
      <img src="docs/screenshots/communities.png" alt="CONNECT Communities View" width="100%" />
      <p align="center">
        <sub>Dedicated spaces with announcement feeds, topic channels, voice lounges, invite links, and community events.</sub>
      </p>
    </td>
    <td width="50%" valign="top">
      <h4 align="center">🛡️ Admin &amp; Governance Console</h4>
      <img src="docs/screenshots/admin-dashboard.png" alt="CONNECT Admin Dashboard" width="100%" />
      <p align="center">
        <sub>Role-gated governance metrics, local storage directory breakdown, RBAC matrix, moderation tools, audit trail, and backup manager.</sub>
      </p>
    </td>
  </tr>
</table>

<details>
  <summary><strong>🔐 View Authentication &amp; Onboarding Experience</strong></summary>
  <br />
  <div align="center">
    <img src="docs/screenshots/auth-login.png" alt="CONNECT Sign In Screen" width="840" />
    <p><sub>Clean glassmorphic authentication with production-safe one-time administrator bootstrap support and zero hardcoded credentials.</sub></p>
  </div>
</details>

---

## 🧱 Architecture & Tech Stack

- **Frontend (`src/`)**: React 19, TypeScript, Tailwind CSS v4 (`@tailwindcss/vite`), Lucide React icons, Motion animations, Context-driven Auth, Theme, Socket, and WebRTC Call state.
- **Backend (`server.ts`, `server/`)**: Node.js, Express, TypeScript, Socket.IO (authenticated real-time rooms, `user_typing` / `message_read` events, presence, notifications, WebRTC signaling), `express-rate-limit`, and `bcryptjs` session/JWT security.
- **Database (`prisma/`)**: Prisma ORM with dual schema targets — `prisma/schema.prisma` (SQLite for fast local development) and `prisma/schema.postgres.prisma` (PostgreSQL 16 for production).
- **Media & Disk Ownership (`storage/`)**: Structured server-managed media storage (`profiles/`, `posts/`, `stories/`, `reels/`, `messages/`, `documents/`, `voice-notes/`) with Multer validation, FFmpeg processing, and signed private-media access control.
- **Backups (`backups/`)**: Automated `.zip` snapshots (`adm-zip` / `pg_dump` + `psql`) with automatic `pre-restore-safety-*.zip` rollback points prior to every restore.

---

## 🚀 Quick Start (Local Development)

### Prerequisites
- **Node.js 20+** (22 LTS recommended)
- **npm**
- Optional: **FFmpeg** for video/audio processing

### 1. Install & Initialize Database

```bash
npm install
DATABASE_URL="file:../database/connect.db" npx prisma db push
npx prisma generate
```

### 2. Start Development Server

```bash
npm run dev
```

Open **`http://localhost:3000`** in your browser.

---

## 🔐 Initial Administrator Setup (Production Bootstrap)

CONNECT ships with **no pre-configured shared passwords or demo accounts**. Initialize your platform administrator account using either method:

1. **Environment variables** *(recommended for automated deployments)*:
   Set `ADMIN_EMAIL`, a strong `ADMIN_PASSWORD` (10+ characters with uppercase, lowercase, number, and symbol), and `SESSION_SECRET` (32+ characters) before starting the server.
2. **One-time UI bootstrap**:
   When no active administrator exists, the sign-in screen reveals **Initial Administrator Setup** (optionally gated by `ADMIN_SETUP_TOKEN`). Once completed, `/api/auth/bootstrap-admin` permanently locks.

---

## 🐳 Production Deployment (Docker + PostgreSQL)

1. Copy `.env.example` to `.env` and set strong values for `SESSION_SECRET`, `POSTGRES_PASSWORD`, `DATABASE_URL`, `APP_URL`, and `ADMIN_EMAIL` / `ADMIN_PASSWORD`:

```bash
cp .env.example .env
```

2. Build and launch the multi-stage container stack (`postgres:16-alpine` + Node 22 runner):

```bash
docker compose up -d --build
```

3. Verify service health:

```bash
curl http://localhost:3000/api/health
```

### Switching Prisma Schema Between SQLite & PostgreSQL

- **SQLite (local preview)**:
  ```bash
  DATABASE_URL="file:../database/connect.db" npx prisma migrate deploy
  ```
- **PostgreSQL (production)**:
  ```bash
  npx prisma generate --schema=prisma/schema.postgres.prisma
  npx prisma db push --schema=prisma/schema.postgres.prisma
  ```

---

## 🧪 Testing & Verification

CONNECT includes TypeScript strict checking, Vitest unit & API/Socket.IO integration tests, and Playwright end-to-end tests:

```bash
# Type check (client + server)
npm run lint

# Unit & API / Socket.IO integration tests
npm test

# End-to-end Playwright suite
npm run test:e2e

# Production bundle build
npm run build
```

---

## 🧹 Demo Data Cleanup & Backups

### Purge Sample / Development Records
To remove development or seeded test data from a local SQLite database while preserving real user accounts and the primary administrator:

```bash
npm run db:cleanup-demo
```

### Backup & Restore
Administrators can create, download, and restore `.zip` backups directly from **`/admin` → Backups** or via `/api/admin/backups`:
- **SQLite**: Archives `database/connect.db` alongside `storage/`.
- **PostgreSQL (`DATABASE_URL=postgresql://...`)**: Streams `pg_dump` into `database.sql` + `storage/` and restores via `psql`.
- **Safety Rollback**: Every restore automatically writes a `pre-restore-safety-*.zip` snapshot before modifying live data.
