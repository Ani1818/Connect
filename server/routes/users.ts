import { Router, Response } from 'express';
import QRCode from 'qrcode';
import { prisma } from '../db.js';
import { asyncHandler, AuthedRequest, optionalAuth, PUBLIC_USER_SELECT, requireAuth } from '../middleware.js';
import { emitToUser } from '../realtime.js';
import { cleanupUploadedFiles, logAudit, sanitizeExternalUrl } from '../security.js';
import { createCategoryUploader } from '../storage.js';

const router = Router();
const uploadProfileMedia = createCategoryUploader('profiles', 10);

router.get('/suggestions', optionalAuth, asyncHandler(async (req: AuthedRequest, res: Response) => {
  const viewerId = req.user?.id;
  const excludeIds: string[] = viewerId ? [viewerId] : [];
  if (viewerId) {
    const [following, blocks] = await Promise.all([
      prisma.follow.findMany({ where: { followerId: viewerId }, select: { followingId: true } }),
      prisma.block.findMany({ where: { OR: [{ blockerId: viewerId }, { blockedId: viewerId }] } }),
    ]);
    excludeIds.push(...following.map((f) => f.followingId));
    excludeIds.push(...blocks.map((b) => (b.blockerId === viewerId ? b.blockedId : b.blockerId)));
  }

  const users = await prisma.user.findMany({
    where: {
      id: { notIn: excludeIds },
      isSuspended: false,
      isDeactivated: false,
      passwordHash: { not: '!BOOTSTRAP_PENDING!' },
    },
    include: {
      profile: true,
      _count: { select: { followers: true, posts: true } },
    },
    take: 6,
    orderBy: { createdAt: 'desc' },
  });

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
  });
}));

router.get('/me/follow-requests', requireAuth, asyncHandler(async (req: AuthedRequest, res: Response) => {
  const requests = await prisma.followRequest.findMany({
    where: { receiverId: req.user!.id, status: 'PENDING' },
    include: { sender: { select: PUBLIC_USER_SELECT } },
    orderBy: { createdAt: 'desc' },
  });
  res.json({
    requests: requests.map((r) => ({
      id: r.id,
      createdAt: r.createdAt,
      sender: {
        id: r.sender.id,
        username: r.sender.username,
        displayName: r.sender.profile?.displayName || r.sender.username,
        avatarUrl: r.sender.profile?.avatarUrl || '',
      },
    })),
  });
}));

router.post('/follow-requests/:requestId/respond', requireAuth, asyncHandler(async (req: AuthedRequest, res: Response) => {
  const { action } = req.body || {};
  if (action !== 'accept' && action !== 'reject') {
    res.status(400).json({ error: 'Action must be "accept" or "reject".' });
    return;
  }
  const requestId = String(req.params.requestId);
  const reqRecord = await prisma.followRequest.findUnique({ where: { id: requestId } });
  if (!reqRecord || reqRecord.receiverId !== req.user!.id) {
    res.status(404).json({ error: 'Follow request not found.' });
    return;
  }
  if (action === 'accept') {
    await prisma.$transaction([
      prisma.followRequest.update({ where: { id: reqRecord.id }, data: { status: 'ACCEPTED' } }),
      prisma.follow.upsert({
        where: { followerId_followingId: { followerId: reqRecord.senderId, followingId: reqRecord.receiverId } },
        update: {},
        create: { followerId: reqRecord.senderId, followingId: reqRecord.receiverId },
      }),
      prisma.notification.create({
        data: {
          recipientId: reqRecord.senderId,
          actorId: req.user!.id,
          type: 'FOLLOW',
          title: 'Follow request accepted',
          body: `@${req.user!.username} accepted your follow request`,
          linkUrl: `/profile/${req.user!.username}`,
        },
      }),
    ]);
    emitToUser(reqRecord.senderId, 'notification:new', { type: 'FOLLOW' });
  } else {
    await prisma.followRequest.update({ where: { id: reqRecord.id }, data: { status: 'REJECTED' } });
  }
  res.json({ ok: true });
}));

router.get('/me/safety-lists', requireAuth, asyncHandler(async (req: AuthedRequest, res: Response) => {
  const [blocks, mutes, restricts] = await Promise.all([
    prisma.block.findMany({ where: { blockerId: req.user!.id }, include: { blocked: { select: PUBLIC_USER_SELECT } } }),
    prisma.mute.findMany({ where: { muterId: req.user!.id }, include: { muted: { select: PUBLIC_USER_SELECT } } }),
    prisma.restrict.findMany({ where: { restricterId: req.user!.id }, include: { restricted: { select: PUBLIC_USER_SELECT } } }),
  ]);
  res.json({
    blocked: blocks.map((b) => ({ id: b.blocked.id, username: b.blocked.username, displayName: b.blocked.profile?.displayName })),
    muted: mutes.map((m) => ({ id: m.muted.id, username: m.muted.username, displayName: m.muted.profile?.displayName })),
    restricted: restricts.map((r) => ({ id: r.restricted.id, username: r.restricted.username, displayName: r.restricted.profile?.displayName })),
  });
}));

router.get('/me/settings', requireAuth, asyncHandler(async (req: AuthedRequest, res: Response) => {
  const settings = await prisma.userSettings.findUnique({ where: { userId: req.user!.id } });
  res.json({ settings });
}));

router.patch('/me/settings', requireAuth, asyncHandler(async (req: AuthedRequest, res: Response) => {
  const allowed = [
    'theme',
    'accentColor',
    'showOnlineStatus',
    'showLastSeen',
    'allowMessagesFrom',
    'allowCommentsFrom',
    'allowMentionsFrom',
    'storyAudienceDefault',
    'pushNotifications',
    'emailNotifications',
    'reducedMotion',
  ] as const;

  const data: Record<string, unknown> = {};
  for (const key of allowed) {
    if (req.body && req.body[key] !== undefined) {
      data[key] = req.body[key];
    }
  }
  const settings = await prisma.userSettings.upsert({
    where: { userId: req.user!.id },
    update: data,
    create: { userId: req.user!.id, ...data },
  });
  res.json({ settings });
}));

router.get('/me/export', requireAuth, asyncHandler(async (req: AuthedRequest, res: Response) => {
  const data = await prisma.user.findUnique({
    where: { id: req.user!.id },
    select: {
      id: true,
      username: true,
      email: true,
      phone: true,
      role: true,
      createdAt: true,
      profile: true,
      settings: true,
      posts: { include: { media: true, comments: true } },
      stories: true,
      reels: true,
      savedPosts: true,
    },
  });
  await logAudit(req.user!.id, 'DATA_EXPORTED', 'USER', req.user!.id, {}, req.ip);
  res.setHeader('Content-Disposition', `attachment; filename="connect-${req.user!.username}-export.json"`);
  res.json(data);
}));

router.post('/me/deactivate', requireAuth, asyncHandler(async (req: AuthedRequest, res: Response) => {
  await prisma.user.updateMany({
    where: { id: req.user!.id },
    data: { isDeactivated: true, deactivatedAt: new Date(), isOnline: false },
  });
  await prisma.session.deleteMany({ where: { userId: req.user!.id } });
  await logAudit(req.user!.id, 'ACCOUNT_DEACTIVATED', 'USER', req.user!.id, {}, req.ip);
  res.json({ ok: true });
}));

router.delete('/me/account', requireAuth, asyncHandler(async (req: AuthedRequest, res: Response) => {
  if (req.user!.role === 'ADMIN') {
    const otherAdmins = await prisma.user.count({
      where: { role: 'ADMIN', id: { not: req.user!.id }, isSuspended: false },
    });
    if (otherAdmins === 0) {
      res.status(400).json({ error: 'Cannot delete the sole active administrator account.' });
      return;
    }
  }
  await logAudit(req.user!.id, 'ACCOUNT_DELETED', 'USER', req.user!.id, { username: req.user!.username }, req.ip);
  await prisma.user.deleteMany({ where: { id: req.user!.id } });
  res.json({ ok: true });
}));

router.patch('/me/profile', requireAuth, asyncHandler(async (req: AuthedRequest, res: Response) => {
  const { username, displayName, bio, website, location, isPrivate } = req.body || {};

  let updatedUsername = req.user!.username;
  if (username !== undefined) {
    const clean = String(username).trim().toLowerCase();
    if (!/^[a-z0-9_]{3,24}$/.test(clean)) {
      res.status(400).json({ error: 'Username must be 3–24 lowercase letters, numbers, or underscores.' });
      return;
    }
    if (clean !== req.user!.username) {
      const taken = await prisma.user.findUnique({ where: { username: clean } });
      if (taken) {
        res.status(409).json({ error: 'Username is already taken.' });
        return;
      }
      await prisma.user.update({ where: { id: req.user!.id }, data: { username: clean } });
      updatedUsername = clean;
    }
  }

  const cleanWebsite = website !== undefined ? sanitizeExternalUrl(String(website)) : undefined;
  const profileData = {
    ...(displayName !== undefined ? { displayName: String(displayName).trim().slice(0, 60) } : {}),
    ...(bio !== undefined ? { bio: String(bio).slice(0, 300) } : {}),
    ...(cleanWebsite !== undefined ? { website: cleanWebsite } : {}),
    ...(location !== undefined ? { location: String(location).slice(0, 80) } : {}),
    ...(isPrivate !== undefined ? { isPrivate: Boolean(isPrivate) } : {}),
  };
  const profile = await prisma.profile.upsert({
    where: { userId: req.user!.id },
    update: profileData,
    create: {
      userId: req.user!.id,
      displayName: String(displayName || updatedUsername).trim().slice(0, 60),
      ...profileData,
    },
  });
  res.json({ profile, username: updatedUsername });
}));

router.post('/me/avatar', requireAuth, uploadProfileMedia.single('file'), asyncHandler(async (req: AuthedRequest, res: Response) => {
  const file = req.file;
  try {
    if (!file) {
      res.status(400).json({ error: 'No image file uploaded.' });
      return;
    }
    const url = `/api/media/profiles/${file.filename}`;
    const profile = await prisma.profile.upsert({
      where: { userId: req.user!.id },
      update: { avatarUrl: url },
      create: { userId: req.user!.id, displayName: req.user!.username, avatarUrl: url },
    });
    res.json({ avatarUrl: url, profile });
  } catch (err) {
    cleanupUploadedFiles(file);
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to update avatar.' });
  }
}));

router.post('/me/cover', requireAuth, uploadProfileMedia.single('file'), asyncHandler(async (req: AuthedRequest, res: Response) => {
  const file = req.file;
  try {
    if (!file) {
      res.status(400).json({ error: 'No image file uploaded.' });
      return;
    }
    const url = `/api/media/profiles/${file.filename}`;
    const profile = await prisma.profile.upsert({
      where: { userId: req.user!.id },
      update: { coverUrl: url },
      create: { userId: req.user!.id, displayName: req.user!.username, coverUrl: url },
    });
    res.json({ coverUrl: url, profile });
  } catch (err) {
    cleanupUploadedFiles(file);
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to update cover.' });
  }
}));

router.get('/:username', optionalAuth, asyncHandler(async (req: AuthedRequest, res: Response) => {
  const username = String(req.params.username || '').trim().toLowerCase();
  const user = await prisma.user.findUnique({
    where: { username },
    include: {
      profile: true,
      settings: true,
      highlights: true,
      _count: {
        select: {
          followers: true,
          following: true,
          posts: { where: { isDraft: false, isArchived: false } },
          reels: true,
        },
      },
    },
  });
  if (!user || user.isSuspended || user.isDeactivated || user.passwordHash.startsWith('!')) {
    res.status(404).json({ error: 'Profile not found.' });
    return;
  }

  const viewerId = req.user?.id;
  const isOwner = viewerId === user.id;

  let isBlocked = false;
  let isFollowing = false;
  let isCloseFriend = false;
  let followRequestPending = false;
  let isMuted = false;
  let isRestricted = false;

  if (viewerId && !isOwner) {
    const [blockRow, followRow, reqRow, muteRow, restrictRow] = await Promise.all([
      prisma.block.findFirst({
        where: { OR: [{ blockerId: viewerId, blockedId: user.id }, { blockerId: user.id, blockedId: viewerId }] },
      }),
      prisma.follow.findUnique({ where: { followerId_followingId: { followerId: viewerId, followingId: user.id } } }),
      prisma.followRequest.findUnique({ where: { senderId_receiverId: { senderId: viewerId, receiverId: user.id } } }),
      prisma.mute.findUnique({ where: { muterId_mutedId: { muterId: viewerId, mutedId: user.id } } }),
      prisma.restrict.findUnique({ where: { restricterId_restrictedId: { restricterId: viewerId, restrictedId: user.id } } }),
    ]);
    isBlocked = Boolean(blockRow);
    isFollowing = Boolean(followRow);
    isCloseFriend = Boolean(followRow?.isCloseFriend);
    followRequestPending = reqRow?.status === 'PENDING';
    isMuted = Boolean(muteRow);
    isRestricted = Boolean(restrictRow);
  }

  const canViewContent = !isBlocked && (!user.profile?.isPrivate || isOwner || isFollowing);

  const profileShareUrl = `${req.protocol}://${req.get('host')}/profile/${user.username}`;
  const qrDataUrl = await QRCode.toDataURL(profileShareUrl);

  const postInclude = {
    author: { select: PUBLIC_USER_SELECT },
    collaborator: { select: PUBLIC_USER_SELECT },
    media: { orderBy: { orderIndex: 'asc' as const } },
    comments: {
      where: { parentId: null },
      include: {
        author: { select: PUBLIC_USER_SELECT },
        replies: {
          include: { author: { select: PUBLIC_USER_SELECT } },
          orderBy: { createdAt: 'asc' as const },
        },
      },
      orderBy: { createdAt: 'desc' as const },
      take: 15,
    },
    _count: { select: { likes: true, comments: true, reposts: true } },
    likes: viewerId ? { where: { userId: viewerId } } : false,
    savedBy: viewerId ? { where: { userId: viewerId } } : false,
    reposts: viewerId ? { where: { userId: viewerId } } : false,
  };

  const formatPostItem = (p: any) => ({
    id: p.id,
    caption: p.caption,
    location: p.location,
    audience: p.audience,
    isPinned: p.isPinned,
    viewsCount: p.viewsCount,
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
    author: {
      id: p.author.id,
      username: p.author.username,
      isVerified: p.author.isVerified,
      displayName: p.author.profile?.displayName || p.author.username,
      avatarUrl: p.author.profile?.avatarUrl || '',
    },
    collaborator: p.collaborator
      ? {
          id: p.collaborator.id,
          username: p.collaborator.username,
          displayName: p.collaborator.profile?.displayName || p.collaborator.username,
          avatarUrl: p.collaborator.profile?.avatarUrl || '',
        }
      : null,
    media: p.media || [],
    comments: p.comments || [],
    counts: p._count || { likes: 0, comments: 0, reposts: 0 },
    likedByMe: Array.isArray(p.likes) && p.likes.length > 0,
    savedByMe: Array.isArray(p.savedBy) && p.savedBy.length > 0,
    repostedByMe: Array.isArray(p.reposts) && p.reposts.length > 0,
  });

  const [posts, reels, saved] = canViewContent
    ? await Promise.all([
        prisma.post.findMany({
          where: {
            authorId: user.id,
            isDraft: false,
            isArchived: false,
            ...(isOwner
              ? {}
              : {
                  audience: {
                    in: isCloseFriend
                      ? ['PUBLIC', 'FOLLOWERS', 'CLOSE_FRIENDS']
                      : isFollowing
                      ? ['PUBLIC', 'FOLLOWERS']
                      : ['PUBLIC'],
                  },
                }),
          },
          include: postInclude,
          orderBy: [{ isPinned: 'desc' }, { createdAt: 'desc' }],
        }),
        prisma.reel.findMany({
          where: { authorId: user.id },
          include: { _count: { select: { likes: true, comments: true } } },
          orderBy: { createdAt: 'desc' },
        }),
        isOwner
          ? prisma.savedPost.findMany({
              where: { userId: user.id },
              include: {
                post: {
                  include: postInclude,
                },
              },
              orderBy: { createdAt: 'desc' },
            })
          : Promise.resolve([]),
      ])
    : [[], [], []];

  res.json({
    profile: {
      id: user.id,
      username: user.username,
      role: user.role,
      isVerified: user.isVerified,
      isOnline: user.settings?.showOnlineStatus ? user.isOnline : false,
      lastActiveAt: user.settings?.showLastSeen ? user.lastActiveAt : null,
      displayName: user.profile?.displayName || user.username,
      bio: user.profile?.bio || '',
      website: user.profile?.website || '',
      location: user.profile?.location || '',
      avatarUrl: user.profile?.avatarUrl || '',
      coverUrl: user.profile?.coverUrl || '',
      isPrivate: user.profile?.isPrivate || false,
      counts: user._count,
      highlights: user.highlights,
      qrDataUrl,
      viewerState: {
        isOwner,
        isBlocked,
        isFollowing,
        isCloseFriend,
        followRequestPending,
        isMuted,
        isRestricted,
        canViewContent,
      },
      posts: posts.map(formatPostItem),
      reels,
      savedPosts: saved.filter((s) => Boolean(s.post)).map((s) => formatPostItem(s.post)),
    },
  });
}));

router.post('/:userId/follow', requireAuth, asyncHandler(async (req: AuthedRequest, res: Response) => {
  const targetId = String(req.params.userId);
  if (targetId === req.user!.id) {
    res.status(400).json({ error: 'Cannot follow yourself.' });
    return;
  }
  const target = await prisma.user.findUnique({ where: { id: targetId }, include: { profile: true } });
  if (!target || target.isSuspended || target.isDeactivated || target.passwordHash.startsWith('!')) {
    res.status(404).json({ error: 'User not found.' });
    return;
  }
  const blocked = await prisma.block.findFirst({
    where: { OR: [{ blockerId: req.user!.id, blockedId: targetId }, { blockerId: targetId, blockedId: req.user!.id }] },
  });
  if (blocked) {
    res.status(403).json({ error: 'Cannot follow this user due to block settings.' });
    return;
  }

  const existing = await prisma.follow.findUnique({
    where: { followerId_followingId: { followerId: req.user!.id, followingId: targetId } },
  });
  if (existing) {
    await prisma.follow.deleteMany({ where: { id: existing.id } });
    res.json({ status: 'unfollowed' });
    return;
  }

  if (target.profile?.isPrivate) {
    const existingReq = await prisma.followRequest.findUnique({
      where: { senderId_receiverId: { senderId: req.user!.id, receiverId: targetId } },
    });
    if (existingReq && existingReq.status === 'PENDING') {
      await prisma.followRequest.deleteMany({ where: { id: existingReq.id } });
      res.json({ status: 'cancelled' });
      return;
    }
    await prisma.followRequest.upsert({
      where: { senderId_receiverId: { senderId: req.user!.id, receiverId: targetId } },
      update: { status: 'PENDING' },
      create: { senderId: req.user!.id, receiverId: targetId, status: 'PENDING' },
    });
    await prisma.notification.create({
      data: {
        recipientId: targetId,
        actorId: req.user!.id,
        type: 'FOLLOW_REQUEST',
        title: 'New follow request',
        body: `@${req.user!.username} requested to follow you`,
        linkUrl: '/notifications',
      },
    });
    emitToUser(targetId, 'notification:new', { type: 'FOLLOW_REQUEST' });
    res.json({ status: 'requested' });
    return;
  }

  await prisma.follow.create({ data: { followerId: req.user!.id, followingId: targetId } });
  await prisma.notification.create({
    data: {
      recipientId: targetId,
      actorId: req.user!.id,
      type: 'FOLLOW',
      title: 'New follower',
      body: `@${req.user!.username} started following you`,
      linkUrl: `/profile/${req.user!.username}`,
    },
  });
  emitToUser(targetId, 'notification:new', { type: 'FOLLOW' });
  res.json({ status: 'following' });
}));

router.post('/:userId/close-friend', requireAuth, asyncHandler(async (req: AuthedRequest, res: Response) => {
  const targetId = String(req.params.userId);
  const existing = await prisma.follow.findUnique({
    where: { followerId_followingId: { followerId: req.user!.id, followingId: targetId } },
  });
  if (!existing) {
    res.status(400).json({ error: 'Follow this user first to add to Close Friends.' });
    return;
  }
  const updated = await prisma.follow.update({
    where: { id: existing.id },
    data: { isCloseFriend: !existing.isCloseFriend },
  });
  res.json({ isCloseFriend: updated.isCloseFriend });
}));

router.post('/:userId/block', requireAuth, asyncHandler(async (req: AuthedRequest, res: Response) => {
  const targetId = String(req.params.userId);
  if (targetId === req.user!.id) {
    res.status(400).json({ error: 'Cannot block yourself.' });
    return;
  }
  const target = await prisma.user.findUnique({ where: { id: targetId }, select: { id: true } });
  if (!target) {
    res.status(404).json({ error: 'User not found.' });
    return;
  }
  await prisma.$transaction([
    prisma.block.upsert({
      where: { blockerId_blockedId: { blockerId: req.user!.id, blockedId: targetId } },
      update: {},
      create: { blockerId: req.user!.id, blockedId: targetId },
    }),
    prisma.follow.deleteMany({
      where: { OR: [{ followerId: req.user!.id, followingId: targetId }, { followerId: targetId, followingId: req.user!.id }] },
    }),
  ]);
  res.json({ blocked: true });
}));

router.delete('/:userId/block', requireAuth, asyncHandler(async (req: AuthedRequest, res: Response) => {
  await prisma.block.deleteMany({ where: { blockerId: req.user!.id, blockedId: String(req.params.userId) } });
  res.json({ blocked: false });
}));

router.post('/:userId/mute', requireAuth, asyncHandler(async (req: AuthedRequest, res: Response) => {
  const targetId = String(req.params.userId);
  const target = await prisma.user.findUnique({ where: { id: targetId }, select: { id: true } });
  if (!target) {
    res.status(404).json({ error: 'User not found.' });
    return;
  }
  await prisma.mute.upsert({
    where: { muterId_mutedId: { muterId: req.user!.id, mutedId: targetId } },
    update: {},
    create: { muterId: req.user!.id, mutedId: targetId },
  });
  res.json({ muted: true });
}));

router.delete('/:userId/mute', requireAuth, asyncHandler(async (req: AuthedRequest, res: Response) => {
  await prisma.mute.deleteMany({ where: { muterId: req.user!.id, mutedId: String(req.params.userId) } });
  res.json({ muted: false });
}));

router.post('/:userId/restrict', requireAuth, asyncHandler(async (req: AuthedRequest, res: Response) => {
  const targetId = String(req.params.userId);
  const target = await prisma.user.findUnique({ where: { id: targetId }, select: { id: true } });
  if (!target) {
    res.status(404).json({ error: 'User not found.' });
    return;
  }
  await prisma.restrict.upsert({
    where: { restricterId_restrictedId: { restricterId: req.user!.id, restrictedId: targetId } },
    update: {},
    create: { restricterId: req.user!.id, restrictedId: targetId },
  });
  res.json({ restricted: true });
}));

router.delete('/:userId/restrict', requireAuth, asyncHandler(async (req: AuthedRequest, res: Response) => {
  await prisma.restrict.deleteMany({ where: { restricterId: req.user!.id, restrictedId: String(req.params.userId) } });
  res.json({ restricted: false });
}));

export default router;
