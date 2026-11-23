import { Router, Response } from 'express';
import { prisma } from '../db.js';
import { AuthedRequest, optionalAuth, requireAuth } from '../middleware.js';
import { emitToUser } from '../realtime.js';
import { createCategoryUploader } from '../storage.js';

const router = Router();
const uploadStoryMedia = createCategoryUploader('stories', 30);

router.get('/', optionalAuth, async (req: AuthedRequest, res: Response) => {
  const viewerId = req.user?.id;
  const now = new Date();

  let followingIds: string[] = [];
  let closeFriendOwnerIds: string[] = [];
  if (viewerId) {
    const [follows, closeFollows] = await Promise.all([
      prisma.follow.findMany({ where: { followerId: viewerId }, select: { followingId: true } }),
      prisma.follow.findMany({ where: { followingId: viewerId, isCloseFriend: true }, select: { followerId: true } }),
    ]);
    followingIds = follows.map((f) => f.followingId);
    closeFriendOwnerIds = closeFollows.map((f) => f.followerId);
  }

  const stories = await prisma.story.findMany({
    where: {
      expiresAt: { gt: now },
      isArchived: false,
      author: { isSuspended: false, isDeactivated: false },
    },
    include: {
      author: { include: { profile: true } },
      views: {
        include: { viewer: { include: { profile: true } } },
        orderBy: { viewedAt: 'desc' },
      },
    },
    orderBy: { createdAt: 'asc' },
  });

  const visible = stories.filter((s) => {
    if (viewerId && s.authorId === viewerId) return true;
    if (s.audience === 'FOLLOWERS') return Boolean(viewerId && followingIds.includes(s.authorId));
    if (s.audience === 'CLOSE_FRIENDS') return Boolean(viewerId && closeFriendOwnerIds.includes(s.authorId));
    return true;
  });

  // Group by author
  const grouped = new Map<
    string,
    {
      author: { id: string; username: string; displayName: string; avatarUrl: string; isVerified: boolean };
      items: unknown[];
      hasUnviewed: boolean;
    }
  >();

  for (const s of visible) {
    const viewedByMe = viewerId ? s.views.some((v) => v.viewerId === viewerId) : false;
    const item = {
      id: s.id,
      mediaType: s.mediaType,
      mediaUrl: s.mediaUrl,
      textContent: s.textContent,
      bgGradient: s.bgGradient,
      stickerType: s.stickerType,
      stickerData: JSON.parse(s.stickerDataJson || '{}'),
      audience: s.audience,
      expiresAt: s.expiresAt,
      createdAt: s.createdAt,
      viewedByMe,
      viewCount: s.views.length,
      viewers:
        viewerId === s.authorId
          ? s.views.map((v) => ({
              id: v.viewer.id,
              username: v.viewer.username,
              displayName: v.viewer.profile?.displayName || v.viewer.username,
              avatarUrl: v.viewer.profile?.avatarUrl || '',
              reaction: v.reaction,
              viewedAt: v.viewedAt,
            }))
          : [],
    };
    const existing = grouped.get(s.authorId);
    if (existing) {
      existing.items.push(item);
      if (!viewedByMe) existing.hasUnviewed = true;
    } else {
      grouped.set(s.authorId, {
        author: {
          id: s.author.id,
          username: s.author.username,
          displayName: s.author.profile?.displayName || s.author.username,
          avatarUrl: s.author.profile?.avatarUrl || '',
          isVerified: s.author.isVerified,
        },
        items: [item],
        hasUnviewed: !viewedByMe,
      });
    }
  }

  res.json({ storyGroups: Array.from(grouped.values()) });
});

router.get('/archive', requireAuth, async (req: AuthedRequest, res: Response) => {
  const stories = await prisma.story.findMany({
    where: { authorId: req.user!.id },
    orderBy: { createdAt: 'desc' },
  });
  res.json({ stories });
});

router.post('/', requireAuth, uploadStoryMedia.single('media'), async (req: AuthedRequest, res: Response) => {
  const {
    mediaType = 'TEXT',
    textContent = '',
    bgGradient = 'linear-gradient(135deg, #6C4CE3 0%, #8CCBFF 100%)',
    stickerType,
    stickerDataJson = '{}',
    audience = 'PUBLIC',
  } = req.body || {};

  const file = req.file;
  const resolvedType = file ? (file.mimetype.startsWith('video/') ? 'VIDEO' : 'IMAGE') : String(mediaType);
  const mediaUrl = file ? `/api/media/stories/${file.filename}` : '';

  if (resolvedType === 'TEXT' && !String(textContent).trim()) {
    res.status(400).json({ error: 'Provide text or upload an image/video for your story.' });
    return;
  }

  const story = await prisma.story.create({
    data: {
      authorId: req.user!.id,
      mediaType: resolvedType,
      mediaUrl,
      textContent: String(textContent).slice(0, 400),
      bgGradient: String(bgGradient),
      stickerType: stickerType ? String(stickerType) : null,
      stickerDataJson: typeof stickerDataJson === 'string' ? stickerDataJson : JSON.stringify(stickerDataJson),
      audience: ['PUBLIC', 'FOLLOWERS', 'CLOSE_FRIENDS'].includes(String(audience)) ? String(audience) : 'PUBLIC',
      expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
    },
  });

  res.status(201).json({ story });
});

router.post('/:storyId/view', requireAuth, async (req: AuthedRequest, res: Response) => {
  const storyId = String(req.params.storyId);
  const reaction = req.body?.reaction ? String(req.body.reaction).slice(0, 8) : undefined;
  await prisma.storyView.upsert({
    where: { storyId_viewerId: { storyId, viewerId: req.user!.id } },
    update: reaction ? { reaction } : {},
    create: { storyId, viewerId: req.user!.id, reaction: reaction ?? null },
  });

  if (reaction) {
    const story = await prisma.story.findUnique({ where: { id: storyId } });
    if (story && story.authorId !== req.user!.id) {
      await prisma.notification.create({
        data: {
          recipientId: story.authorId,
          actorId: req.user!.id,
          type: 'STORY',
          title: 'Story reaction',
          body: `@${req.user!.username} reacted ${reaction} to your story`,
          linkUrl: '/',
        },
      });
      emitToUser(story.authorId, 'notification:new', { type: 'STORY' });
    }
  }
  res.json({ ok: true });
});

router.post('/:storyId/interact', requireAuth, async (req: AuthedRequest, res: Response) => {
  const storyId = String(req.params.storyId);
  const { optionIndex, sliderValue, answer } = req.body || {};
  const story = await prisma.story.findUnique({ where: { id: storyId } });
  if (!story) {
    res.status(404).json({ error: 'Story not found.' });
    return;
  }
  const data = JSON.parse(story.stickerDataJson || '{}');
  if (story.stickerType === 'POLL' && Array.isArray(data.options) && typeof optionIndex === 'number') {
    if (data.options[optionIndex]) {
      data.options[optionIndex].votes = (data.options[optionIndex].votes || 0) + 1;
    }
  } else if (story.stickerType === 'SLIDER' && typeof sliderValue === 'number') {
    const count = data.count || 1;
    const prevAvg = data.avg || 50;
    data.avg = Math.round((prevAvg * count + Math.min(100, Math.max(0, sliderValue))) / (count + 1));
    data.count = count + 1;
  } else if (story.stickerType === 'QUESTION' && answer) {
    data.responses = [...(data.responses || []), { user: req.user!.username, text: String(answer).slice(0, 200) }];
  }
  await prisma.story.update({
    where: { id: storyId },
    data: { stickerDataJson: JSON.stringify(data) },
  });
  res.json({ stickerData: data });
});

router.post('/highlights', requireAuth, async (req: AuthedRequest, res: Response) => {
  const { title, coverUrl = '', storyIds = [] } = req.body || {};
  if (!title || !String(title).trim()) {
    res.status(400).json({ error: 'Highlight title is required.' });
    return;
  }
  const highlight = await prisma.highlight.create({
    data: {
      userId: req.user!.id,
      title: String(title).trim().slice(0, 50),
      coverUrl: String(coverUrl),
      storyIdsJson: JSON.stringify(Array.isArray(storyIds) ? storyIds : []),
    },
  });
  res.status(201).json({ highlight });
});

router.delete('/highlights/:highlightId', requireAuth, async (req: AuthedRequest, res: Response) => {
  await prisma.highlight.deleteMany({
    where: { id: String(req.params.highlightId), userId: req.user!.id },
  });
  res.json({ ok: true });
});

export default router;
