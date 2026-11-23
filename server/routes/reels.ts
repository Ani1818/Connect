import { Router, Response } from 'express';
import path from 'path';
import { prisma } from '../db.js';
import { AuthedRequest, optionalAuth, requireAuth } from '../middleware.js';
import { emitToUser } from '../realtime.js';
import { createCategoryUploader, generateVideoThumbnail, trimVideoFile } from '../storage.js';

const router = Router();
const uploadReelMedia = createCategoryUploader('reels', 60);

router.get('/', optionalAuth, async (req: AuthedRequest, res: Response) => {
  const viewerId = req.user?.id;
  const reels = await prisma.reel.findMany({
    where: { author: { isSuspended: false, isDeactivated: false } },
    include: {
      author: { include: { profile: true } },
      comments: {
        include: { author: { include: { profile: true } } },
        orderBy: { createdAt: 'desc' },
        take: 20,
      },
      _count: { select: { likes: true, comments: true, saves: true } },
      likes: viewerId ? { where: { userId: viewerId } } : false,
      saves: viewerId ? { where: { userId: viewerId } } : false,
    },
    orderBy: { createdAt: 'desc' },
    take: 30,
  });

  res.json({
    reels: reels.map((r) => ({
      id: r.id,
      videoUrl: r.videoUrl,
      coverUrl: r.coverUrl,
      caption: r.caption,
      audioTitle: r.audioTitle,
      hashtags: JSON.parse(r.hashtagsJson || '[]'),
      durationSec: r.durationSec,
      viewsCount: r.viewsCount,
      sharesCount: r.sharesCount,
      createdAt: r.createdAt,
      author: {
        id: r.author.id,
        username: r.author.username,
        isVerified: r.author.isVerified,
        displayName: r.author.profile?.displayName || r.author.username,
        avatarUrl: r.author.profile?.avatarUrl || '',
      },
      comments: r.comments,
      counts: r._count,
      likedByMe: Array.isArray(r.likes) && r.likes.length > 0,
      savedByMe: Array.isArray(r.saves) && r.saves.length > 0,
    })),
  });
});

router.post('/', requireAuth, uploadReelMedia.single('video'), async (req: AuthedRequest, res: Response) => {
  try {
    const file = req.file;
    if (!file) {
      res.status(400).json({ error: 'Video file is required.' });
      return;
    }
    const { caption = '', audioTitle = 'Original Audio', trimStartSec = 0, trimEndSec = 15 } = req.body || {};
    let finalFilename = file.filename;
    const start = Math.max(0, Number(trimStartSec) || 0);
    const end = Math.max(start + 2, Number(trimEndSec) || 15);
    const dur = Math.min(90, end - start);

    // Trim video if custom trim requested
    if (start > 0 || dur < 60) {
      const trimmedName = `trimmed_${file.filename}`;
      const trimmedPath = path.join(path.dirname(file.path), trimmedName);
      const trimmedOk = await trimVideoFile(file.path, trimmedPath, start, dur);
      if (trimmedOk) {
        finalFilename = trimmedName;
      }
    }

    const finalPath = path.join(path.dirname(file.path), finalFilename);
    const thumbName = `${path.parse(finalFilename).name}_cover.jpg`;
    const thumbPath = path.join(path.dirname(file.path), thumbName);
    const thumbOk = await generateVideoThumbnail(finalPath, thumbPath);

    const hashtags = (String(caption).match(/#[a-zA-Z0-9_]{2,40}/g) || []).map((t) => t.slice(1).toLowerCase());

    const reel = await prisma.reel.create({
      data: {
        authorId: req.user!.id,
        videoUrl: `/api/media/reels/${finalFilename}`,
        coverUrl: thumbOk ? `/api/media/reels/${thumbName}` : '',
        caption: String(caption).slice(0, 500),
        audioTitle: String(audioTitle).slice(0, 120),
        hashtagsJson: JSON.stringify(hashtags),
        durationSec: Math.round(dur),
        trimStartSec: Math.round(start),
        trimEndSec: Math.round(end),
      },
      include: {
        author: { include: { profile: true } },
        _count: { select: { likes: true, comments: true, saves: true } },
      },
    });

    res.status(201).json({
      reel: {
        ...reel,
        hashtags,
        comments: [],
        counts: reel._count,
        likedByMe: false,
        savedByMe: false,
        author: {
          id: reel.author.id,
          username: reel.author.username,
          isVerified: reel.author.isVerified,
          displayName: reel.author.profile?.displayName || reel.author.username,
          avatarUrl: reel.author.profile?.avatarUrl || '',
        },
      },
    });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to publish reel.' });
  }
});

router.post('/:reelId/like', requireAuth, async (req: AuthedRequest, res: Response) => {
  const reelId = String(req.params.reelId);
  const existing = await prisma.reelLike.findUnique({ where: { reelId_userId: { reelId, userId: req.user!.id } } });
  if (existing) {
    await prisma.reelLike.deleteMany({ where: { id: existing.id } });
  } else {
    await prisma.reelLike.create({ data: { reelId, userId: req.user!.id } });
  }
  const likesCount = await prisma.reelLike.count({ where: { reelId } });
  res.json({ liked: !existing, likesCount });
});

router.post('/:reelId/save', requireAuth, async (req: AuthedRequest, res: Response) => {
  const reelId = String(req.params.reelId);
  const existing = await prisma.reelSave.findUnique({ where: { reelId_userId: { reelId, userId: req.user!.id } } });
  if (existing) {
    await prisma.reelSave.deleteMany({ where: { id: existing.id } });
    res.json({ saved: false });
  } else {
    await prisma.reelSave.create({ data: { reelId, userId: req.user!.id } });
    res.json({ saved: true });
  }
});

router.post('/:reelId/comments', requireAuth, async (req: AuthedRequest, res: Response) => {
  const reelId = String(req.params.reelId);
  const content = String(req.body?.content || '').trim();
  if (!content) {
    res.status(400).json({ error: 'Comment cannot be empty.' });
    return;
  }
  const reel = await prisma.reel.findUnique({ where: { id: reelId } });
  if (!reel) {
    res.status(404).json({ error: 'Reel not found.' });
    return;
  }
  const comment = await prisma.reelComment.create({
    data: { reelId, authorId: req.user!.id, content: content.slice(0, 500) },
    include: { author: { include: { profile: true } } },
  });
  if (reel.authorId !== req.user!.id) {
    await prisma.notification.create({
      data: {
        recipientId: reel.authorId,
        actorId: req.user!.id,
        type: 'COMMENT',
        title: 'Reel comment',
        body: `@${req.user!.username}: "${comment.content.slice(0, 60)}"`,
        linkUrl: '/reels',
      },
    });
    emitToUser(reel.authorId, 'notification:new', { type: 'COMMENT' });
  }
  res.status(201).json({ comment });
});

router.post('/:reelId/view', async (req, res: Response) => {
  await prisma.reel.updateMany({ where: { id: String(req.params.reelId) }, data: { viewsCount: { increment: 1 } } }).catch(() => {});
  res.json({ ok: true });
});

router.post('/:reelId/share', async (req, res: Response) => {
  await prisma.reel.updateMany({ where: { id: String(req.params.reelId) }, data: { sharesCount: { increment: 1 } } }).catch(() => {});
  res.json({ ok: true });
});

export default router;
