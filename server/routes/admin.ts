import AdmZip from 'adm-zip';
import fs from 'fs';
import path from 'path';
import { Router, Response } from 'express';
import { prisma } from '../db.js';
import { AuthedRequest, requireAuth, requireRole } from '../middleware.js';
import { BACKUPS_ROOT, DATABASE_ROOT, STORAGE_ROOT, logAudit, resolveSafeBackupPath } from '../security.js';
import { ensureLocalDirectories, getStorageStats } from '../storage.js';

const router = Router();

// Public active platform announcements
router.get('/announcements/active', async (_req, res: Response) => {
  const announcements = await prisma.platformAnnouncement.findMany({
    where: { isActive: true },
    orderBy: { createdAt: 'desc' },
    take: 5,
  });
  res.json({ announcements });
});

// Any authenticated user can file a moderation report
router.post('/reports', requireAuth, async (req: AuthedRequest, res: Response) => {
  const { targetType, targetId, reason, details = '' } = req.body || {};
  if (!targetType || !targetId || !reason) {
    res.status(400).json({ error: 'Report target and reason are required.' });
    return;
  }
  const report = await prisma.report.create({
    data: {
      reporterId: req.user!.id,
      targetType: String(targetType).toUpperCase(),
      targetId: String(targetId),
      reason: String(reason).slice(0, 120),
      details: String(details).slice(0, 600),
    },
  });
  res.status(201).json({ report });
});

// Strict ADMIN RBAC enforcement for all administrative management routes
router.get('/overview', requireAuth, requireRole('ADMIN'), async (_req: AuthedRequest, res: Response) => {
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
    },
    storage,
  });
});

router.get('/users', requireAuth, requireRole('ADMIN'), async (req: AuthedRequest, res: Response) => {
  const q = String(req.query.q || '').trim().toLowerCase();
  const status = String(req.query.status || 'all').toLowerCase();
  const users = await prisma.user.findMany({
    where: {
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
    },
    include: {
      profile: true,
      _count: { select: { posts: true, followers: true, messages: true } },
    },
    orderBy: { createdAt: 'desc' },
    take: 100,
  });
  res.json({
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
});

router.get('/users/:userId', requireAuth, requireRole('ADMIN'), async (req: AuthedRequest, res: Response) => {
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
});

router.patch('/users/:userId', requireAuth, requireRole('ADMIN'), async (req: AuthedRequest, res: Response) => {
  const targetId = String(req.params.userId);
  const { isSuspended, isVerified, role } = req.body || {};
  const data: Record<string, unknown> = {};
  if (isSuspended !== undefined) data.isSuspended = Boolean(isSuspended);
  if (isVerified !== undefined) data.isVerified = Boolean(isVerified);
  if (role !== undefined) {
    if (req.user!.role !== 'ADMIN') {
      res.status(403).json({ error: 'Only administrators can change user roles.' });
      return;
    }
    if (['USER', 'CREATOR', 'MODERATOR', 'ADMIN'].includes(String(role))) {
      data.role = String(role);
    }
  }
  const targetUser = await prisma.user.findUnique({ where: { id: targetId } });
  if (!targetUser) {
    res.status(404).json({ error: 'User not found.' });
    return;
  }
  const updated = await prisma.user.update({ where: { id: targetId }, data });
  if (data.isSuspended === true) {
    await prisma.session.deleteMany({ where: { userId: targetId } });
  }
  await logAudit(req.user!.id, 'ADMIN_USER_UPDATED', 'USER', targetId, data, req.ip);
  res.json({ user: updated });
});

router.get('/posts', requireAuth, requireRole('ADMIN'), async (req: AuthedRequest, res: Response) => {
  const q = String(req.query.q || '').trim();
  const posts = await prisma.post.findMany({
    where: q ? { caption: { contains: q } } : {},
    include: {
      author: { select: { id: true, username: true, isSuspended: true } },
      _count: { select: { likes: true, comments: true } },
    },
    orderBy: { createdAt: 'desc' },
    take: 60,
  });
  res.json({ posts });
});

router.delete('/posts/:postId', requireAuth, requireRole('ADMIN'), async (req: AuthedRequest, res: Response) => {
  const postId = String(req.params.postId);
  await prisma.post.deleteMany({ where: { id: postId } });
  await logAudit(req.user!.id, 'ADMIN_POST_DELETED', 'POST', postId, {}, req.ip);
  res.json({ ok: true });
});

router.get('/communities', requireAuth, requireRole('ADMIN'), async (_req: AuthedRequest, res: Response) => {
  const communities = await prisma.community.findMany({
    include: {
      owner: { select: { id: true, username: true } },
      _count: { select: { members: true, channels: true } },
    },
    orderBy: { createdAt: 'desc' },
  });
  res.json({ communities });
});

router.patch('/communities/:id', requireAuth, requireRole('ADMIN'), async (req: AuthedRequest, res: Response) => {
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
});

router.delete('/communities/:id', requireAuth, requireRole('ADMIN'), async (req: AuthedRequest, res: Response) => {
  const id = String(req.params.id);
  await prisma.community.deleteMany({ where: { id } });
  await logAudit(req.user!.id, 'ADMIN_COMMUNITY_DELETED', 'COMMUNITY', id, {}, req.ip);
  res.json({ ok: true });
});

router.get('/reports', requireAuth, requireRole('ADMIN'), async (_req: AuthedRequest, res: Response) => {
  const reports = await prisma.report.findMany({
    include: {
      reporter: { include: { profile: true } },
      resolvedBy: { include: { profile: true } },
    },
    orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
    take: 100,
  });
  res.json({ reports });
});

router.patch('/reports/:reportId', requireAuth, requireRole('ADMIN'), async (req: AuthedRequest, res: Response) => {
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
      await prisma.user.updateMany({ where: { id: report.targetId }, data: { isSuspended: true } });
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
});

router.get('/announcements', requireAuth, requireRole('ADMIN'), async (_req, res: Response) => {
  const announcements = await prisma.platformAnnouncement.findMany({
    include: { author: { select: { username: true } } },
    orderBy: { createdAt: 'desc' },
  });
  res.json({ announcements });
});

router.post('/announcements', requireAuth, requireRole('ADMIN'), async (req: AuthedRequest, res: Response) => {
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
});

router.patch('/announcements/:id', requireAuth, requireRole('ADMIN'), async (req: AuthedRequest, res: Response) => {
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
});

router.get('/audit-logs', requireAuth, requireRole('ADMIN'), async (_req: AuthedRequest, res: Response) => {
  const logs = await prisma.auditLog.findMany({
    include: { actor: { select: { username: true, role: true } } },
    orderBy: { createdAt: 'desc' },
    take: 100,
  });
  res.json({ logs });
});

router.get('/backups', requireAuth, requireRole('ADMIN'), async (_req: AuthedRequest, res: Response) => {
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
});

router.post('/backups', requireAuth, requireRole('ADMIN'), async (req: AuthedRequest, res: Response) => {
  ensureLocalDirectories();
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const filename = `connect-backup-${timestamp}.zip`;
  const targetPath = resolveSafeBackupPath(filename);
  if (!targetPath) {
    res.status(400).json({ error: 'Invalid backup filename.' });
    return;
  }

  const zip = new AdmZip();
  const dbFile = path.join(DATABASE_ROOT, 'connect.db');
  if (fs.existsSync(dbFile)) {
    zip.addLocalFile(dbFile, 'database');
  }
  if (fs.existsSync(STORAGE_ROOT)) {
    zip.addLocalFolder(STORAGE_ROOT, 'storage');
  }
  zip.writeZip(targetPath);

  await logAudit(req.user!.id, 'BACKUP_CREATED', 'BACKUP', filename, {}, req.ip);
  const stat = fs.statSync(targetPath);
  res.status(201).json({ backup: { filename, sizeBytes: stat.size, createdAt: stat.mtime } });
});

router.post('/backups/:filename/restore', requireAuth, requireRole('ADMIN'), async (req: AuthedRequest, res: Response) => {
  const filename = String(req.params.filename);
  const safeZipPath = resolveSafeBackupPath(filename);
  if (!safeZipPath || !fs.existsSync(safeZipPath)) {
    res.status(404).json({ error: 'Backup archive not found.' });
    return;
  }

  const zip = new AdmZip(safeZipPath);
  const entries = zip.getEntries();
  // Validate archive entries strictly to prevent zip-slip path traversal
  for (const entry of entries) {
    const normalized = path.normalize(entry.entryName);
    if (normalized.startsWith('..') || path.isAbsolute(normalized)) {
      res.status(400).json({ error: 'Unsafe archive path detected.' });
      return;
    }
  }

  // Extract storage entries into STORAGE_ROOT and database into DATABASE_ROOT
  for (const entry of entries) {
    if (entry.isDirectory) continue;
    if (entry.entryName.startsWith('storage/')) {
      const rel = entry.entryName.slice('storage/'.length);
      const dest = path.resolve(STORAGE_ROOT, rel);
      if (dest.startsWith(STORAGE_ROOT + path.sep)) {
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.writeFileSync(dest, entry.getData());
      }
    } else if (entry.entryName === 'database/connect.db') {
      const destDb = path.resolve(DATABASE_ROOT, 'connect.db');
      fs.writeFileSync(destDb, entry.getData());
    }
  }

  await logAudit(req.user!.id, 'BACKUP_RESTORED', 'BACKUP', filename, {}, req.ip);
  res.json({ ok: true, restoredFrom: filename });
});

export default router;
