import AdmZip from 'adm-zip';
import { execFile } from 'child_process';
import fs from 'fs';
import path from 'path';
import { promisify } from 'util';
import { Router, Response } from 'express';
import { prisma } from '../db.js';
import { asyncHandler, AuthedRequest, PUBLIC_USER_SELECT, requireAuth, requireRole } from '../middleware.js';
import { BACKUPS_ROOT, DATABASE_ROOT, STORAGE_ROOT, logAudit, resolveSafeBackupPath } from '../security.js';
import { ensureLocalDirectories, getStorageStats } from '../storage.js';

const execFileAsync = promisify(execFile);
const router = Router();
const ALLOWED_REPORT_TARGETS = new Set(['USER', 'POST', 'COMMENT', 'REEL', 'COMMUNITY', 'MESSAGE']);

function isPostgresDatabaseUrl(): boolean {
  const url = process.env.DATABASE_URL || '';
  return url.startsWith('postgresql://') || url.startsWith('postgres://');
}

async function createZipSnapshot(targetZipPath: string): Promise<void> {
  ensureLocalDirectories();
  const zip = new AdmZip();

  if (isPostgresDatabaseUrl()) {
    const tmpSql = path.join(BACKUPS_ROOT, `.pgdump-${Date.now()}.sql`);
    try {
      await execFileAsync('pg_dump', ['--clean', '--if-exists', '--no-owner', process.env.DATABASE_URL!, '-f', tmpSql]);
      if (fs.existsSync(tmpSql)) {
        zip.addLocalFile(tmpSql, 'database', 'connect.sql');
      }
    } finally {
      if (fs.existsSync(tmpSql)) fs.unlinkSync(tmpSql);
    }
  } else {
    const dbFile = path.join(DATABASE_ROOT, 'connect.db');
    if (fs.existsSync(dbFile)) {
      zip.addLocalFile(dbFile, 'database');
    }
  }

  if (fs.existsSync(STORAGE_ROOT)) {
    zip.addLocalFolder(STORAGE_ROOT, 'storage');
  }
  zip.writeZip(targetZipPath);

  // Verify zip archive can be opened and has entries
  const verify = new AdmZip(targetZipPath);
  if (verify.getEntries().length === 0) {
    throw new Error('Generated backup archive is empty.');
  }
}

// Public active platform announcements
router.get('/announcements/active', asyncHandler(async (_req, res: Response) => {
  const announcements = await prisma.platformAnnouncement.findMany({
    where: { isActive: true },
    orderBy: { createdAt: 'desc' },
    take: 5,
  });
  res.json({ announcements });
}));

// Any authenticated user can file a moderation report
router.post('/reports', requireAuth, asyncHandler(async (req: AuthedRequest, res: Response) => {
  const { targetType, targetId, reason, details = '' } = req.body || {};
  const normalizedTarget = String(targetType || '').trim().toUpperCase();
  if (!ALLOWED_REPORT_TARGETS.has(normalizedTarget) || !targetId || !String(reason || '').trim()) {
    res.status(400).json({ error: 'Valid report targetType, targetId, and reason are required.' });
    return;
  }
  const report = await prisma.report.create({
    data: {
      reporterId: req.user!.id,
      targetType: normalizedTarget,
      targetId: String(targetId),
      reason: String(reason).trim().slice(0, 120),
      details: String(details).slice(0, 600),
    },
  });
  res.status(201).json({ report });
}));

// Strict ADMIN RBAC enforcement for all administrative management routes
router.get('/overview', requireAuth, requireRole('ADMIN'), asyncHandler(async (_req: AuthedRequest, res: Response) => {
  const since24h = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const [
    totalUsers,
    activeUsers,
    suspendedUsers,
    newRegistrations,
    totalPosts,
    totalMessages,
    totalCommunities,
    openReports,
    storage,
  ] = await Promise.all([
    prisma.user.count(),
    prisma.user.count({ where: { lastActiveAt: { gte: since24h } } }),
    prisma.user.count({ where: { isSuspended: true } }),
    prisma.user.count({ where: { createdAt: { gte: since24h } } }),
    prisma.post.count(),
    prisma.message.count(),
    prisma.community.count(),
    prisma.report.count({ where: { status: 'OPEN' } }),
    Promise.resolve(getStorageStats()),
  ]);

  let dbHealthy = true;
  try {
    await prisma.$queryRaw`SELECT 1`;
  } catch {
    dbHealthy = false;
  }

  res.json({
    metrics: {
      totalUsers,
      activeUsers,
      suspendedUsers,
      activeAccounts: totalUsers - suspendedUsers,
      newRegistrations,
      totalPosts,
      totalMessages,
      totalCommunities,
      openReports,
      dbHealthy,
      databaseEngine: isPostgresDatabaseUrl() ? 'postgresql' : 'sqlite-local',
    },
    storage,
  });
}));

router.get('/users', requireAuth, requireRole('ADMIN'), asyncHandler(async (req: AuthedRequest, res: Response) => {
  const q = String(req.query.q || '').trim().toLowerCase();
  const status = String(req.query.status || 'all').toLowerCase();
  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 50));

  const where = {
    ...(q
      ? {
          OR: [{ username: { contains: q } }, { email: { contains: q } }],
        }
      : {}),
    ...(status === 'suspended'
      ? { isSuspended: true }
      : status === 'active'
      ? { isSuspended: false, isDeactivated: false }
      : status === 'admin'
      ? { role: 'ADMIN' }
      : {}),
  };

  const [totalCount, users] = await Promise.all([
    prisma.user.count({ where }),
    prisma.user.findMany({
      where,
      include: {
        profile: true,
        _count: { select: { posts: true, followers: true, messages: true } },
      },
      orderBy: { createdAt: 'desc' },
      skip: (page - 1) * limit,
      take: limit,
    }),
  ]);

  res.json({
    page,
    limit,
    totalCount,
    hasMore: page * limit < totalCount,
    users: users.map((u) => ({
      id: u.id,
      username: u.username,
      email: u.email,
      role: u.role,
      isVerified: u.isVerified,
      isEmailVerified: u.isEmailVerified,
      isSuspended: u.isSuspended,
      isDeactivated: u.isDeactivated,
      isDevAccount: u.isDevAccount,
      isOnline: u.isOnline,
      lastActiveAt: u.lastActiveAt,
      createdAt: u.createdAt,
      displayName: u.profile?.displayName || u.username,
      bio: u.profile?.bio || '',
      avatarUrl: u.profile?.avatarUrl || '',
      counts: u._count,
    })),
  });
}));

router.get('/users/:userId', requireAuth, requireRole('ADMIN'), asyncHandler(async (req: AuthedRequest, res: Response) => {
  const user = await prisma.user.findUnique({
    where: { id: String(req.params.userId) },
    include: {
      profile: true,
      posts: { take: 5, orderBy: { createdAt: 'desc' } },
      _count: { select: { posts: true, followers: true, following: true, messages: true } },
    },
  });
  if (!user) {
    res.status(404).json({ error: 'User not found.' });
    return;
  }
  res.json({
    user: {
      id: user.id,
      username: user.username,
      email: user.email,
      role: user.role,
      isVerified: user.isVerified,
      isEmailVerified: user.isEmailVerified,
      isSuspended: user.isSuspended,
      isDeactivated: user.isDeactivated,
      isOnline: user.isOnline,
      lastActiveAt: user.lastActiveAt,
      createdAt: user.createdAt,
      profile: user.profile,
      posts: user.posts,
      counts: user._count,
    },
  });
}));

router.patch('/users/:userId', requireAuth, requireRole('ADMIN'), asyncHandler(async (req: AuthedRequest, res: Response) => {
  const targetId = String(req.params.userId);
  const { isSuspended, isVerified, role } = req.body || {};
  const targetUser = await prisma.user.findUnique({ where: { id: targetId } });
  if (!targetUser) {
    res.status(404).json({ error: 'User not found.' });
    return;
  }

  const data: Record<string, unknown> = {};
  if (isSuspended !== undefined) data.isSuspended = Boolean(isSuspended);
  if (isVerified !== undefined) data.isVerified = Boolean(isVerified);
  if (role !== undefined) {
    if (['USER', 'CREATOR', 'MODERATOR', 'ADMIN'].includes(String(role))) {
      data.role = String(role);
    }
  }

  // Protect the last active administrator from self-lockout or demotion
  const demotingAdmin = targetUser.role === 'ADMIN' && data.role && data.role !== 'ADMIN';
  const suspendingAdmin = targetUser.role === 'ADMIN' && data.isSuspended === true;
  if (demotingAdmin || suspendingAdmin) {
    const otherActiveAdmins = await prisma.user.count({
      where: { role: 'ADMIN', isSuspended: false, id: { not: targetId } },
    });
    if (otherActiveAdmins === 0) {
      res.status(400).json({ error: 'Cannot suspend or demote the sole active administrator.' });
      return;
    }
  }

  const updated = await prisma.user.update({
    where: { id: targetId },
    data,
    select: {
      id: true,
      username: true,
      email: true,
      role: true,
      isVerified: true,
      isEmailVerified: true,
      isSuspended: true,
      isDeactivated: true,
      isOnline: true,
      lastActiveAt: true,
      createdAt: true,
    },
  });
  if (data.isSuspended === true) {
    await prisma.session.deleteMany({ where: { userId: targetId } });
  }
  await logAudit(req.user!.id, 'ADMIN_USER_UPDATED', 'USER', targetId, data, req.ip);
  res.json({ user: updated });
}));

router.get('/posts', requireAuth, requireRole('ADMIN'), asyncHandler(async (req: AuthedRequest, res: Response) => {
  const q = String(req.query.q || '').trim();
  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 40));
  const where = q ? { caption: { contains: q } } : {};

  const [totalCount, posts] = await Promise.all([
    prisma.post.count({ where }),
    prisma.post.findMany({
      where,
      include: {
        author: { select: { id: true, username: true, isSuspended: true } },
        _count: { select: { likes: true, comments: true } },
      },
      orderBy: { createdAt: 'desc' },
      skip: (page - 1) * limit,
      take: limit,
    }),
  ]);
  res.json({ page, limit, totalCount, hasMore: page * limit < totalCount, posts });
}));

router.delete('/posts/:postId', requireAuth, requireRole('ADMIN'), asyncHandler(async (req: AuthedRequest, res: Response) => {
  const postId = String(req.params.postId);
  await prisma.post.deleteMany({ where: { id: postId } });
  await logAudit(req.user!.id, 'ADMIN_POST_DELETED', 'POST', postId, {}, req.ip);
  res.json({ ok: true });
}));

router.get('/communities', requireAuth, requireRole('ADMIN'), asyncHandler(async (_req: AuthedRequest, res: Response) => {
  const communities = await prisma.community.findMany({
    include: {
      owner: { select: { id: true, username: true } },
      _count: { select: { members: true, channels: true } },
    },
    orderBy: { createdAt: 'desc' },
  });
  res.json({ communities });
}));

router.patch('/communities/:id', requireAuth, requireRole('ADMIN'), asyncHandler(async (req: AuthedRequest, res: Response) => {
  const id = String(req.params.id);
  const existing = await prisma.community.findUnique({ where: { id } });
  if (!existing) {
    res.status(404).json({ error: 'Community not found.' });
    return;
  }
  const updated = await prisma.community.update({
    where: { id },
    data: {
      ...(req.body?.isPublic !== undefined ? { isPublic: Boolean(req.body.isPublic) } : {}),
    },
  });
  await logAudit(req.user!.id, 'ADMIN_COMMUNITY_UPDATED', 'COMMUNITY', id, { isPublic: updated.isPublic }, req.ip);
  res.json({ community: updated });
}));

router.delete('/communities/:id', requireAuth, requireRole('ADMIN'), asyncHandler(async (req: AuthedRequest, res: Response) => {
  const id = String(req.params.id);
  await prisma.community.deleteMany({ where: { id } });
  await logAudit(req.user!.id, 'ADMIN_COMMUNITY_DELETED', 'COMMUNITY', id, {}, req.ip);
  res.json({ ok: true });
}));

router.get('/reports', requireAuth, requireRole('ADMIN'), asyncHandler(async (req: AuthedRequest, res: Response) => {
  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 50));
  const [totalCount, reports] = await Promise.all([
    prisma.report.count(),
    prisma.report.findMany({
      include: {
        reporter: { select: PUBLIC_USER_SELECT },
        resolvedBy: { select: PUBLIC_USER_SELECT },
      },
      orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
      skip: (page - 1) * limit,
      take: limit,
    }),
  ]);
  res.json({ page, limit, totalCount, hasMore: page * limit < totalCount, reports });
}));

router.patch('/reports/:reportId', requireAuth, requireRole('ADMIN'), asyncHandler(async (req: AuthedRequest, res: Response) => {
  const reportId = String(req.params.reportId);
  const { status, resolutionNote = '', removeTargetContent = false } = req.body || {};
  const report = await prisma.report.findUnique({ where: { id: reportId } });
  if (!report) {
    res.status(404).json({ error: 'Report not found.' });
    return;
  }
  if (removeTargetContent) {
    if (report.targetType === 'POST') {
      await prisma.post.deleteMany({ where: { id: report.targetId } });
    } else if (report.targetType === 'COMMENT') {
      await prisma.comment.deleteMany({ where: { id: report.targetId } });
    } else if (report.targetType === 'REEL') {
      await prisma.reel.deleteMany({ where: { id: report.targetId } });
    } else if (report.targetType === 'USER') {
      const targetUser = await prisma.user.findUnique({ where: { id: report.targetId } });
      if (targetUser?.role !== 'ADMIN') {
        await prisma.user.updateMany({ where: { id: report.targetId }, data: { isSuspended: true } });
        await prisma.session.deleteMany({ where: { userId: report.targetId } });
      }
    }
  }
  const updated = await prisma.report.update({
    where: { id: reportId },
    data: {
      status: ['OPEN', 'REVIEWED', 'RESOLVED', 'DISMISSED'].includes(String(status)) ? String(status) : 'RESOLVED',
      resolutionNote: String(resolutionNote).slice(0, 400),
      resolvedById: req.user!.id,
    },
  });
  await logAudit(req.user!.id, 'REPORT_RESOLVED', report.targetType, report.targetId, { status: updated.status, removeTargetContent }, req.ip);
  res.json({ report: updated });
}));

router.get('/announcements', requireAuth, requireRole('ADMIN'), asyncHandler(async (_req: AuthedRequest, res: Response) => {
  const announcements = await prisma.platformAnnouncement.findMany({
    include: { author: { select: { username: true } } },
    orderBy: { createdAt: 'desc' },
  });
  res.json({ announcements });
}));

router.post('/announcements', requireAuth, requireRole('ADMIN'), asyncHandler(async (req: AuthedRequest, res: Response) => {
  const { title, body, severity = 'INFO' } = req.body || {};
  if (!title || !body) {
    res.status(400).json({ error: 'Title and message are required.' });
    return;
  }
  const ann = await prisma.platformAnnouncement.create({
    data: {
      authorId: req.user!.id,
      title: String(title).slice(0, 120),
      body: String(body).slice(0, 500),
      severity: ['INFO', 'WARNING', 'MAINTENANCE'].includes(String(severity)) ? String(severity) : 'INFO',
    },
  });
  await logAudit(req.user!.id, 'ANNOUNCEMENT_CREATED', 'ANNOUNCEMENT', ann.id, { title: ann.title }, req.ip);
  res.status(201).json({ announcement: ann });
}));

router.patch('/announcements/:id', requireAuth, requireRole('ADMIN'), asyncHandler(async (req: AuthedRequest, res: Response) => {
  const existing = await prisma.platformAnnouncement.findUnique({ where: { id: String(req.params.id) } });
  if (!existing) {
    res.status(404).json({ error: 'Announcement not found.' });
    return;
  }
  const ann = await prisma.platformAnnouncement.update({
    where: { id: existing.id },
    data: { isActive: Boolean(req.body?.isActive) },
  });
  res.json({ announcement: ann });
}));

router.get('/audit-logs', requireAuth, requireRole('ADMIN'), asyncHandler(async (req: AuthedRequest, res: Response) => {
  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 50));
  const [totalCount, logs] = await Promise.all([
    prisma.auditLog.count(),
    prisma.auditLog.findMany({
      include: { actor: { select: { username: true, role: true } } },
      orderBy: { createdAt: 'desc' },
      skip: (page - 1) * limit,
      take: limit,
    }),
  ]);
  res.json({ page, limit, totalCount, hasMore: page * limit < totalCount, logs });
}));

router.get('/backups', requireAuth, requireRole('ADMIN'), asyncHandler(async (_req: AuthedRequest, res: Response) => {
  ensureLocalDirectories();
  const files = fs
    .readdirSync(BACKUPS_ROOT)
    .filter((f) => f.endsWith('.zip'))
    .map((f) => {
      const stat = fs.statSync(path.join(BACKUPS_ROOT, f));
      return { filename: f, sizeBytes: stat.size, createdAt: stat.mtime };
    })
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  res.json({ backups: files });
}));

router.post('/backups', requireAuth, requireRole('ADMIN'), asyncHandler(async (req: AuthedRequest, res: Response) => {
  try {
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const filename = `connect-backup-${timestamp}.zip`;
    const targetPath = resolveSafeBackupPath(filename);
    if (!targetPath) {
      res.status(400).json({ error: 'Invalid backup filename.' });
      return;
    }

    await createZipSnapshot(targetPath);

    await logAudit(req.user!.id, 'BACKUP_CREATED', 'BACKUP', filename, {}, req.ip);
    const stat = fs.statSync(targetPath);
    res.status(201).json({ backup: { filename, sizeBytes: stat.size, createdAt: stat.mtime } });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Backup creation failed.' });
  }
}));

router.get('/backups/:filename/download', requireAuth, requireRole('ADMIN'), asyncHandler(async (req: AuthedRequest, res: Response) => {
  const filename = String(req.params.filename);
  const safeZipPath = resolveSafeBackupPath(filename);
  if (!safeZipPath || !fs.existsSync(safeZipPath)) {
    res.status(404).json({ error: 'Backup archive not found.' });
    return;
  }
  res.setHeader('Content-Disposition', `attachment; filename="${path.basename(safeZipPath)}"`);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.sendFile(safeZipPath);
}));

router.post('/backups/:filename/restore', requireAuth, requireRole('ADMIN'), asyncHandler(async (req: AuthedRequest, res: Response) => {
  const filename = String(req.params.filename);
  const safeZipPath = resolveSafeBackupPath(filename);
  if (!safeZipPath || !fs.existsSync(safeZipPath)) {
    res.status(404).json({ error: 'Backup archive not found.' });
    return;
  }

  let safetySnapshotPath: string | null = null;
  let sqliteDisconnected = false;
  try {
    const zip = new AdmZip(safeZipPath);
    const entries = zip.getEntries();
    if (entries.length === 0) {
      res.status(400).json({ error: 'Backup archive is empty.' });
      return;
    }

    // Validate archive entries strictly to prevent zip-slip path traversal
    for (const entry of entries) {
      const normalized = path.posix.normalize(entry.entryName.replace(/\\/g, '/'));
      if (normalized.startsWith('..') || path.posix.isAbsolute(normalized)) {
        res.status(400).json({ error: 'Unsafe archive path detected.' });
        return;
      }
    }

    // Create an automatic pre-restore safety snapshot before overwriting live data
    const safetyFilename = `pre-restore-safety-${new Date().toISOString().replace(/[:.]/g, '-')}.zip`;
    safetySnapshotPath = resolveSafeBackupPath(safetyFilename);
    if (safetySnapshotPath) {
      await createZipSnapshot(safetySnapshotPath);
    }

    for (const entry of entries) {
      if (entry.isDirectory) continue;
      const entryName = entry.entryName.replace(/\\/g, '/');
      if (entryName.startsWith('storage/')) {
        const rel = entryName.slice('storage/'.length);
        const dest = path.resolve(STORAGE_ROOT, rel);
        if (dest.startsWith(STORAGE_ROOT + path.sep)) {
          fs.mkdirSync(path.dirname(dest), { recursive: true });
          fs.writeFileSync(dest, entry.getData());
        }
      } else if (entryName === 'database/connect.db' && !isPostgresDatabaseUrl()) {
        await prisma.$disconnect();
        sqliteDisconnected = true;
        const destDb = path.resolve(DATABASE_ROOT, 'connect.db');
        const tmpDb = `${destDb}.restoring`;
        fs.writeFileSync(tmpDb, entry.getData());
        fs.renameSync(tmpDb, destDb);
        await prisma.$connect();
        sqliteDisconnected = false;
      } else if (entryName === 'database/connect.sql' && isPostgresDatabaseUrl()) {
        const tmpSql = path.join(BACKUPS_ROOT, `.pgrestore-${Date.now()}.sql`);
        try {
          fs.writeFileSync(tmpSql, entry.getData());
          await execFileAsync('psql', [process.env.DATABASE_URL!, '-f', tmpSql]);
        } finally {
          if (fs.existsSync(tmpSql)) fs.unlinkSync(tmpSql);
        }
      }
    }

    await logAudit(req.user!.id, 'BACKUP_RESTORED', 'BACKUP', filename, { safetySnapshot: safetyFilename }, req.ip);
    res.json({ ok: true, restoredFrom: filename, safetySnapshot: safetyFilename });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Restore failed.',
      safetySnapshot: safetySnapshotPath ? path.basename(safetySnapshotPath) : undefined,
    });
  } finally {
    if (sqliteDisconnected) {
      await prisma.$connect().catch(() => {});
    }
  }
}));

export default router;
