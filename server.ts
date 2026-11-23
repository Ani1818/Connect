import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import { createServer } from 'http';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import { prisma } from './server/db.js';
import { apiRateLimiter, AuthedRequest, optionalAuth } from './server/middleware.js';
import { setupRealtime } from './server/realtime.js';
import adminRouter from './server/routes/admin.js';
import authRouter from './server/routes/auth.js';
import communitiesRouter from './server/routes/communities.js';
import creatorRouter from './server/routes/creator.js';
import devTestingRouter from './server/routes/devTesting.js';
import exploreRouter from './server/routes/explore.js';
import liveRouter from './server/routes/live.js';
import messagesRouter from './server/routes/messages.js';
import notificationsRouter from './server/routes/notifications.js';
import postsRouter from './server/routes/posts.js';
import reelsRouter from './server/routes/reels.js';
import storiesRouter from './server/routes/stories.js';
import usersRouter from './server/routes/users.js';
import { resolveSafeStoragePath } from './server/security.js';
import { seedDatabaseIfEmpty } from './server/seed.js';
import { ensureLocalDirectories } from './server/storage.js';

async function bootstrap() {
  ensureLocalDirectories();
  await seedDatabaseIfEmpty();

  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '10mb' }));
  app.use(express.urlencoded({ extended: true }));

  const httpServer = createServer(app);
  setupRealtime(httpServer);

  // Path-confined local media streaming endpoint with access control
  app.get('/api/media/:category/:filename', optionalAuth, async (req: AuthedRequest, res) => {
    const category = String(req.params.category);
    const filename = String(req.params.filename);
    const safePath = resolveSafeStoragePath(category, filename);
    if (!safePath || !fs.existsSync(safePath)) {
      res.status(404).json({ error: 'Media file not found.' });
      return;
    }

    // Enforce access checks for private message attachments and documents
    if (['messages', 'documents', 'voice-notes'].includes(category)) {
      if (!req.user) {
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
                include: { members: { where: { userId: req.user.id } } },
              },
            },
          },
        },
      });
      if (attachment && attachment.message.conversation.members.length === 0 && req.user.role !== 'ADMIN') {
        res.status(403).json({ error: 'Forbidden.' });
        return;
      }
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
  if (process.env.NODE_ENV !== 'production') {
    app.use('/api/dev/testing', devTestingRouter);
  }

  app.get('/api/health', async (_req, res) => {
    try {
      await prisma.$queryRaw`SELECT 1`;
      res.json({ status: 'ok', database: 'sqlite-local', timestamp: new Date().toISOString() });
    } catch (err) {
      res.status(500).json({ status: 'error', error: String(err) });
    }
  });

  app.use(
    '/api',
    (
      err: Error & { status?: number; statusCode?: number; code?: string },
      _req: express.Request,
      res: express.Response,
      _next: express.NextFunction
    ) => {
      const isMulter = err?.name === 'MulterError' || typeof err?.code === 'string' && err.code.startsWith('LIMIT_');
      const status = err?.statusCode || err?.status || (isMulter ? 400 : 500);
      res.status(status).json({ error: err?.message || 'Unexpected server error.' });
    }
  );

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const PORT = Number(process.env.PORT || 3000);
  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`CONNECT server listening on http://0.0.0.0:${PORT}`);
  });
}

bootstrap().catch((err) => {
  console.error('Failed to start CONNECT server:', err);
  process.exit(1);
});
