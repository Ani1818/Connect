import { Router, Response } from 'express';
import { prisma } from '../db.js';
import { asyncHandler, AuthedRequest, optionalAuth, PUBLIC_USER_SELECT, requireAuth } from '../middleware.js';

const router = Router();

router.get('/', optionalAuth, asyncHandler(async (req: AuthedRequest, res: Response) => {
  const q = String(req.query.q || '').trim();
  const viewerId = req.user?.id;

  let blockedIds: string[] = [];
  if (viewerId) {
    const blocks = await prisma.block.findMany({
      where: { OR: [{ blockerId: viewerId }, { blockedId: viewerId }] },
    });
    blockedIds = [...new Set(blocks.map((b) => (b.blockerId === viewerId ? b.blockedId : b.blockerId)))];
  }

  if (q && viewerId) {
    await prisma.recentSearch.create({ data: { userId: viewerId, query: q.slice(0, 80) } }).catch(() => {});
  }

  const [users, hashtags, posts, reels, communities, recentSearches] = await Promise.all([
    prisma.user.findMany({
      where: {
        isSuspended: false,
        isDeactivated: false,
        passwordHash: { not: '!BOOTSTRAP_PENDING!' },
        ...(blockedIds.length ? { id: { notIn: blockedIds } } : {}),
        ...(q
          ? {
              OR: [
                { username: { contains: q.toLowerCase() } },
                { profile: { displayName: { contains: q } } },
                { profile: { bio: { contains: q } } },
              ],
            }
          : {}),
      },
      include: {
        profile: { select: { displayName: true, avatarUrl: true, bio: true } },
        _count: { select: { followers: true, posts: true } },
      },
      take: 12,
      orderBy: { followers: { _count: 'desc' } },
    }),
    prisma.hashtag.findMany({
      where: q ? { tag: { contains: q.replace('#', '').toLowerCase() } } : {},
      orderBy: { usageCount: 'desc' },
      take: 10,
    }),
    prisma.post.findMany({
      where: {
        isDraft: false,
        isArchived: false,
        audience: 'PUBLIC',
        author: {
          isSuspended: false,
          isDeactivated: false,
          ...(blockedIds.length ? { id: { notIn: blockedIds } } : {}),
          profile: { isPrivate: false },
        },
        ...(q ? { OR: [{ caption: { contains: q } }, { location: { contains: q } }] } : {}),
      },
      include: {
        author: { select: PUBLIC_USER_SELECT },
        media: { orderBy: { orderIndex: 'asc' } },
        _count: { select: { likes: true, comments: true } },
      },
      orderBy: { viewsCount: 'desc' },
      take: 18,
    }),
    prisma.reel.findMany({
      where: {
        author: {
          isSuspended: false,
          isDeactivated: false,
          ...(blockedIds.length ? { id: { notIn: blockedIds } } : {}),
          profile: { isPrivate: false },
        },
        ...(q ? { caption: { contains: q } } : {}),
      },
      include: {
        author: { select: PUBLIC_USER_SELECT },
        _count: { select: { likes: true, comments: true } },
      },
      orderBy: { viewsCount: 'desc' },
      take: 8,
    }),
    prisma.community.findMany({
      where: {
        isPublic: true,
        ...(q ? { OR: [{ name: { contains: q } }, { description: { contains: q } }] } : {}),
      },
      include: { _count: { select: { members: true, channels: true } } },
      take: 8,
      orderBy: { members: { _count: 'desc' } },
    }),
    viewerId
      ? prisma.recentSearch.findMany({
          where: { userId: viewerId },
          orderBy: { createdAt: 'desc' },
          take: 8,
        })
      : Promise.resolve([]),
  ]);

  res.json({
    users: users.map((u) => ({
      id: u.id,
      username: u.username,
      isVerified: u.isVerified,
      displayName: u.profile?.displayName || u.username,
      avatarUrl: u.profile?.avatarUrl || '',
      bio: u.profile?.bio || '',
      followersCount: u._count.followers,
      postsCount: u._count.posts,
    })),
    hashtags,
    posts,
    reels,
    communities,
    recentSearches: [...new Set(recentSearches.map((r) => r.query))],
  });
}));

router.delete('/recent', requireAuth, asyncHandler(async (req: AuthedRequest, res: Response) => {
  await prisma.recentSearch.deleteMany({ where: { userId: req.user!.id } });
  res.json({ ok: true });
}));

export default router;
