import 'dotenv/config';
import { execFileSync } from 'child_process';
import express from 'express';
import fs from 'fs';
import { createServer } from 'http';
import path from 'path';
import { ensureBootstrapAdmin } from './server/bootstrap-admin.js';
import { prisma } from './server/db.js';
import { apiRateLimiter, AuthedRequest, optionalAuth } from './server/middleware.js';
import { getAllowedOrigins, setupRealtime } from './server/realtime.js';
import adminRouter from './server/routes/admin.js';
import authRouter from './server/routes/auth.js';
import communitiesRouter from './server/routes/communities.js';
import creatorRouter from './server/routes/creator.js';
import exploreRouter from './server/routes/explore.js';
import liveRouter from './server/routes/live.js';
import messagesRouter from './server/routes/messages.js';
import notificationsRouter from './server/routes/notifications.js';
import postsRouter from './server/routes/posts.js';
import reelsRouter from './server/routes/reels.js';
import storiesRouter from './server/routes/stories.js';
import usersRouter from './server/routes/users.js';
import {
  assertProductionSecrets,
  resolveSafeStoragePath,
  STORAGE_ROOT,
  verifyMediaAccessToken,
  verifyUserMediaSessionToken,
} from './server/security.js';
import { ensureLocalDirectories } from './server/storage.js';

function getDatabaseEngineLabel(): string {
  const url = process.env.DATABASE_URL || '';
  return url.startsWith('postgres://') || url.startsWith('postgresql://') ? 'postgresql' : 'sqlite-local';
}

async function cleanupExpiredAuthTokens(): Promise<void> {
  const now = new Date();
  await Promise.all([
    prisma.session.deleteMany({ where: { expiresAt: { lt: now } } }).catch(() => {}),
    prisma.verificationToken.deleteMany({ where: { expiresAt: { lt: now } } }).catch(() => {}),
  ]);
}

async function ensureLocalSqliteSchema(isProd: boolean): Promise<void> {
  if (isProd) return;
  const dbUrl = process.env.DATABASE_URL || '';
  if (!dbUrl.startsWith('file:')) return;
  try {
    await prisma.systemConfig.count();
  } catch (err: unknown) {
    const code = err && typeof err === 'object' && 'code' in err ? String((err as { code?: unknown }).code) : '';
    if (code === 'P2021') {
      console.log(JSON.stringify({ level: 'info', event: 'PRISMA_MIGRATE_DEPLOY_LOCAL' }));
      execFileSync('npx', ['prisma', 'migrate', 'deploy', '--schema=prisma/schema.prisma'], {
        env: process.env,
        stdio: 'inherit',
      });
    } else {
      throw err;
    }
  }
}

async function bootstrap() {
  const isProd = process.env.NODE_ENV === 'production';
  assertProductionSecrets();
  ensureLocalDirectories();
  await ensureLocalSqliteSchema(isProd);
  await ensureBootstrapAdmin();
  await cleanupExpiredAuthTokens();

  const cleanupInterval = setInterval(() => {
    void cleanupExpiredAuthTokens();
  }, 60 * 60 * 1000);
  cleanupInterval.unref();

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  // Production HTTPS enforcement (behind TLS-terminating reverse proxy)
  if (isProd) {
    app.use((req, res, next) => {
      const proto = req.headers['x-forwarded-proto'];
      const host = (req.headers['x-forwarded-host'] as string) || req.headers.host || '';
      const isLocalHost = /^(localhost|127\.0\.0\.1)(:\d+)?$/i.test(host);
      if (proto === 'http' && !isLocalHost && req.path !== '/api/health' && req.path !== '/api/ready') {
        res.redirect(301, `https://${host}${req.originalUrl}`);
        return;
      }
      next();
    });
  }

  // Baseline security headers
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(self), microphone=(self), geolocation=()');
    if (isProd) {
      res.setHeader('X-Frame-Options', 'SAMEORIGIN');
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
      res.setHeader(
        'Content-Security-Policy',
        [
          "default-src 'self'",
          "img-src 'self' data: blob: https:",
          "media-src 'self' data: blob:",
          "style-src 'self' 'unsafe-inline'",
          "script-src 'self'",
          "connect-src 'self' ws: wss:",
          "font-src 'self' data:",
          "object-src 'none'",
          "base-uri 'self'",
          "frame-ancestors 'self'",
        ].join('; ')
      );
    }
    next();
  });

  // Strict CORS origin validation for API requests
  const allowedOrigins = getAllowedOrigins();
  app.use('/api', (req, res, next) => {
    const origin = req.headers.origin;
    if (origin) {
      const host = (req.headers['x-forwarded-host'] as string) || req.headers.host || '';
      let isSameHost = false;
      try {
        isSameHost = new URL(origin).host === host;
      } catch {
        isSameHost = false;
      }
      const isAllowed =
        isSameHost ||
        allowedOrigins.includes(origin) ||
        (!isProd && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin));

      if (!isAllowed) {
        res.status(403).json({ error: 'Origin not allowed.' });
        return;
      }
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Requested-With');
      res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PATCH,PUT,DELETE,OPTIONS');
      if (req.method === 'OPTIONS') {
        res.status(204).end();
        return;
      }
    }
    next();
  });

  app.use(express.json({ limit: '10mb' }));
  app.use(express.urlencoded({ extended: true }));

  // Lightweight structured request logging for API endpoints
  app.use('/api', (req, res, next) => {
    const started = Date.now();
    res.on('finish', () => {
      if (req.path === '/health' || req.path === '/ready') return;
      if (res.statusCode >= 400 || isProd) {
        console.log(
          JSON.stringify({
            level: res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info',
            method: req.method,
            path: req.path,
            status: res.statusCode,
            durationMs: Date.now() - started,
          })
        );
      }
    });
    next();
  });

  const httpServer = createServer(app);
  const io = setupRealtime(httpServer);

  // Path-confined local media streaming endpoint with access control
  app.get('/api/media/:category/:filename', optionalAuth, async (req: AuthedRequest, res) => {
    const category = String(req.params.category);
    const filename = String(req.params.filename);
    const safePath = resolveSafeStoragePath(category, filename);
    if (!safePath || !fs.existsSync(safePath)) {
      res.status(404).json({ error: 'Media file not found.' });
      return;
    }

    if (['messages', 'documents', 'voice-notes'].includes(category)) {
      const mt = typeof req.query.mt === 'string' ? req.query.mt : '';
      const mediaUserId =
        req.user?.id ||
        verifyUserMediaSessionToken(mt) ||
        verifyMediaAccessToken(mt, category, filename)?.userId ||
        null;

      if (!mediaUserId) {
        res.status(401).json({ error: 'Authentication required to access private media.' });
        return;
      }

      const mediaUrl = `/api/media/${category}/${filename}`;
      const attachment = await prisma.messageAttachment.findFirst({
        where: { url: mediaUrl },
        include: {
          message: {
            include: {
              conversation: {
                include: { members: { where: { userId: mediaUserId } } },
              },
            },
          },
        },
      });

      if (!attachment || attachment.message.conversation.members.length === 0) {
        const actor = req.user || (await prisma.user.findUnique({ where: { id: mediaUserId }, select: { role: true } }));
        if (!actor || actor.role !== 'ADMIN') {
          res.status(403).json({ error: 'Forbidden.' });
          return;
        }
      }
    }

    if (category === 'documents') {
      const downloadName = path.basename(safePath).replace(/[^A-Za-z0-9._-]/g, '_');
      res.setHeader('Content-Disposition', `attachment; filename="${downloadName}"`);
      res.setHeader('X-Content-Type-Options', 'nosniff');
    }

    res.sendFile(safePath);
  });

  app.use('/api', apiRateLimiter);
  app.use('/api/auth', authRouter);
  app.use('/api/users', usersRouter);
  app.use('/api/posts', postsRouter);
  app.use('/api/stories', storiesRouter);
  app.use('/api/reels', reelsRouter);
  app.use('/api/explore', exploreRouter);
  app.use('/api/messages', messagesRouter);
  app.use('/api/communities', communitiesRouter);
  app.use('/api/notifications', notificationsRouter);
  app.use('/api/creator', creatorRouter);
  app.use('/api/live', liveRouter);
  app.use('/api/admin', adminRouter);

  const healthHandler = async (_req: express.Request, res: express.Response) => {
    try {
      await prisma.$queryRaw`SELECT 1`;
      await fs.promises.access(STORAGE_ROOT, fs.constants.W_OK);
      res.json({
        status: 'ok',
        database: getDatabaseEngineLabel(),
        storage: 'writable',
        timestamp: new Date().toISOString(),
      });
    } catch (err) {
      res.status(503).json({
        status: 'error',
        error: isProd ? 'Service dependency check failed' : String(err),
      });
    }
  };

  app.get('/api/health', healthHandler);
  app.get('/api/ready', healthHandler);

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API route not found.' });
  });

  app.use(
    '/api',
    (
      err: Error & { status?: number; statusCode?: number; code?: string },
      _req: express.Request,
      res: express.Response,
      _next: express.NextFunction
    ) => {
      const isMulter = err?.name === 'MulterError' || (typeof err?.code === 'string' && err.code.startsWith('LIMIT_'));
      const isUniqueConflict = err?.code === 'P2002';
      const isNotFound = err?.code === 'P2025';
      const status =
        err?.statusCode ||
        err?.status ||
        (isMulter ? 400 : isUniqueConflict ? 409 : isNotFound ? 404 : 500);
      if (status >= 500) {
        console.error(
          JSON.stringify({
            level: 'error',
            event: 'UNHANDLED_API_ERROR',
            status,
            message: err?.message || 'Unexpected error',
          })
        );
      }
      const message = isUniqueConflict
        ? 'A conflicting record already exists.'
        : isNotFound
          ? 'Requested record was not found.'
          : isProd && status >= 500
            ? 'Internal server error.'
            : err?.message || 'Unexpected server error.';
      res.status(status).json({ error: message });
    }
  );

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(
      express.static(distDir, {
        index: 'index.html',
        maxAge: '1d',
        setHeaders: (res, filePath) => {
          if (filePath.endsWith('index.html')) {
            res.setHeader('Cache-Control', 'no-cache');
          }
        },
      })
    );
    app.get('*', (req, res) => {
      if (req.path.startsWith('/api/')) {
        res.status(404).json({ error: 'API route not found.' });
        return;
      }
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const PORT = Number(process.env.PORT || 3000);
  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(JSON.stringify({ level: 'info', event: 'SERVER_STARTED', port: PORT, env: process.env.NODE_ENV || 'development' }));
  });

  const shutdown = async (signal: string) => {
    console.log(JSON.stringify({ level: 'info', event: 'SERVER_SHUTDOWN', signal }));
    clearInterval(cleanupInterval);
    io.close();
    httpServer.close(async () => {
      await prisma.$disconnect();
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10000).unref();
  };

  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

bootstrap().catch((err) => {
  console.error('Failed to start CONNECT server:', err);
  process.exit(1);
});
