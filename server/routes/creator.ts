import { Router, Response } from 'express';
import { prisma } from '../db.js';
import { asyncHandler, AuthedRequest, PUBLIC_USER_SELECT, requireAuth } from '../middleware.js';

const router = Router();

router.get('/analytics', requireAuth, asyncHandler(async (req: AuthedRequest, res: Response) => {
  const userId = req.user!.id;

  const [posts, reels, stories, followersCount, recentComments] = await Promise.all([
    prisma.post.findMany({
      where: { authorId: userId },
      include: {
        media: { orderBy: { orderIndex: 'asc' } },
        _count: { select: { likes: true, comments: true, reposts: true, savedBy: true } },
      },
      orderBy: { createdAt: 'desc' },
    }),
    prisma.reel.findMany({
      where: { authorId: userId },
      include: { _count: { select: { likes: true, comments: true, saves: true } } },
      orderBy: { createdAt: 'desc' },
    }),
    prisma.story.findMany({
      where: { authorId: userId },
      include: { _count: { select: { views: true } } },
      orderBy: { createdAt: 'desc' },
    }),
    prisma.follow.count({ where: { followingId: userId } }),
    prisma.comment.findMany({
      where: { post: { authorId: userId }, authorId: { not: userId } },
      include: {
        author: { select: PUBLIC_USER_SELECT },
        post: { select: { id: true, caption: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 20,
    }),
  ]);

  const publishedPosts = posts.filter((p) => !p.isDraft && (!p.scheduledFor || p.scheduledFor <= new Date()));
  const drafts = posts.filter((p) => p.isDraft);
  const scheduled = posts.filter((p) => !p.isDraft && p.scheduledFor && p.scheduledFor > new Date());

  const postViews = publishedPosts.reduce((sum, p) => sum + p.viewsCount, 0);
  const reelViews = reels.reduce((sum, r) => sum + r.viewsCount, 0);
  const storyViews = stories.reduce((sum, s) => sum + s._count.views, 0);
  const totalImpressions = postViews + reelViews + storyViews;

  const totalInteractions =
    publishedPosts.reduce((s, p) => s + p._count.likes + p._count.comments + p._count.reposts + p._count.savedBy, 0) +
    reels.reduce((s, r) => s + r._count.likes + r._count.comments + r._count.saves + r.sharesCount, 0);

  const engagementRate = totalImpressions > 0 ? Number(((totalInteractions / totalImpressions) * 100).toFixed(2)) : 0;

  const topPosts = [...publishedPosts]
    .sort((a, b) => b.viewsCount + b._count.likes * 10 - (a.viewsCount + a._count.likes * 10))
    .slice(0, 5);

  const topReels = [...reels].sort((a, b) => b.viewsCount - a.viewsCount).slice(0, 5);

  // Follower growth last 7 days from actual Follow timestamps
  const days = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(Date.now() - (6 - i) * 86400000);
    return {
      date: d.toISOString().slice(0, 10),
      label: d.toLocaleDateString('en-US', { weekday: 'short' }),
      count: 0,
    };
  });
  const recentFollows = await prisma.follow.findMany({
    where: { followingId: userId, createdAt: { gte: new Date(Date.now() - 7 * 86400000) } },
  });
  for (const f of recentFollows) {
    const dayStr = f.createdAt.toISOString().slice(0, 10);
    const bucket = days.find((d) => d.date === dayStr);
    if (bucket) bucket.count += 1;
  }

  res.json({
    summary: {
      followersCount,
      totalImpressions,
      postViews,
      reelViews,
      storyViews,
      totalInteractions,
      engagementRate,
      publishedCount: publishedPosts.length,
      reelsCount: reels.length,
    },
    followerGrowth: days,
    topPosts,
    topReels,
    drafts,
    scheduled,
    recentComments,
  });
}));

router.delete('/comments/:commentId', requireAuth, asyncHandler(async (req: AuthedRequest, res: Response) => {
  const comment = await prisma.comment.findUnique({
    where: { id: String(req.params.commentId) },
    include: { post: true },
  });
  if (!comment || (comment.post.authorId !== req.user!.id && comment.authorId !== req.user!.id)) {
    res.status(403).json({ error: 'Cannot delete this comment.' });
    return;
  }
  await prisma.comment.deleteMany({ where: { id: comment.id } });
  res.json({ ok: true });
}));

export default router;
