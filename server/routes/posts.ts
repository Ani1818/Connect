import { Router, Response } from 'express';
import { prisma } from '../db.js';
import { AuthedRequest, optionalAuth, requireAuth } from '../middleware.js';
import { emitToUser } from '../realtime.js';
import { createCategoryUploader, generateVideoThumbnail } from '../storage.js';
import path from 'path';

const router = Router();
const uploadPostMedia = createCategoryUploader('posts', 35);

function extractHashtags(text: string): string[] {
  const matches = text.match(/#[a-zA-Z0-9_]{2,40}/g) || [];
  return [...new Set(matches.map((m) => m.slice(1).toLowerCase()))];
}

function extractMentions(text: string): string[] {
  const matches = text.match(/@[a-zA-Z0-9_]{3,24}/g) || [];
  return [...new Set(matches.map((m) => m.slice(1).toLowerCase()))];
}

router.get('/', optionalAuth, async (req: AuthedRequest, res: Response) => {
  const viewerId = req.user?.id;
  const tab = String(req.query.tab || 'for-you'); // for-you | following | latest
  const tag = req.query.tag ? String(req.query.tag).toLowerCase() : null;

  let blockedIds: string[] = [];
  let mutedIds: string[] = [];
  let followingIds: string[] = [];
  let closeFriendOwnerIds: string[] = [];

  if (viewerId) {
    const [blocks, mutes, follows, closeFollows] = await Promise.all([
      prisma.block.findMany({ where: { OR: [{ blockerId: viewerId }, { blockedId: viewerId }] } }),
      prisma.mute.findMany({ where: { muterId: viewerId } }),
      prisma.follow.findMany({ where: { followerId: viewerId }, select: { followingId: true } }),
      prisma.follow.findMany({ where: { followingId: viewerId, isCloseFriend: true }, select: { followerId: true } }),
    ]);
    blockedIds = blocks.map((b) => (b.blockerId === viewerId ? b.blockedId : b.blockerId));
    mutedIds = mutes.map((m) => m.mutedId);
    followingIds = follows.map((f) => f.followingId);
    closeFriendOwnerIds = closeFollows.map((f) => f.followerId);
  }

  const now = new Date();
  const excludedAuthors = [...new Set([...blockedIds, ...mutedIds])];

  const posts = await prisma.post.findMany({
    where: {
      isDraft: false,
      isArchived: false,
      OR: [{ scheduledFor: null }, { scheduledFor: { lte: now } }],
      author: {
        isSuspended: false,
        isDeactivated: false,
        ...(excludedAuthors.length ? { id: { notIn: excludedAuthors } } : {}),
      },
      ...(tab === 'following' && viewerId ? { authorId: { in: [...followingIds, viewerId] } } : {}),
      ...(tag ? { hashtags: { some: { hashtag: { tag } } } } : {}),
    },
    include: {
      author: { include: { profile: true } },
      collaborator: { include: { profile: true } },
      media: { orderBy: { orderIndex: 'asc' } },
      comments: {
        where: { parentId: null },
        include: {
          author: { include: { profile: true } },
          replies: {
            include: { author: { include: { profile: true } } },
            orderBy: { createdAt: 'asc' },
          },
        },
        orderBy: { createdAt: 'desc' },
        take: 15,
      },
      _count: { select: { likes: true, comments: true, reposts: true } },
      likes: viewerId ? { where: { userId: viewerId } } : false,
      savedBy: viewerId ? { where: { userId: viewerId } } : false,
      reposts: viewerId ? { where: { userId: viewerId } } : false,
    },
    orderBy: { createdAt: 'desc' },
    take: 50,
  });

  // Enforce audience & private profile visibility
  const visible = posts.filter((p) => {
    if (viewerId && p.authorId === viewerId) return true;
    if (p.author.profile?.isPrivate && (!viewerId || !followingIds.includes(p.authorId))) return false;
    if (p.audience === 'PRIVATE') return false;
    if (p.audience === 'FOLLOWERS') return Boolean(viewerId && followingIds.includes(p.authorId));
    if (p.audience === 'CLOSE_FRIENDS') return Boolean(viewerId && closeFriendOwnerIds.includes(p.authorId));
    return true;
  });

  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.min(30, Math.max(1, Number(req.query.limit) || 10));

  // Multi-signal ranking for 'for-you' (recency + engagement + relationship affinity + media richness)
  const ranked =
    tab === 'for-you'
      ? [...visible].sort((a, b) => {
          const score = (p: typeof a) => {
            const ageHours = Math.max(0.5, (Date.now() - new Date(p.createdAt).getTime()) / 36e5);
            const recency = 48 / (ageHours + 2);
            const engagement = p._count.likes * 1.8 + p._count.comments * 2.5 + p._count.reposts * 3 + Math.log10(p.viewsCount + 10);
            const affinity = followingIds.includes(p.authorId) ? 6 : 0;
            const richness = p.media.length > 0 ? 3 : 0;
            return recency + engagement + affinity + richness;
          };
          return score(b) - score(a);
        })
      : visible;

  const totalCount = ranked.length;
  const start = (page - 1) * limit;
  const paginated = ranked.slice(start, start + limit);
  const hasMore = start + paginated.length < totalCount;

  res.json({
    page,
    limit,
    totalCount,
    hasMore,
    nextPage: hasMore ? page + 1 : null,
    posts: paginated.map((p) => ({
      id: p.id,
      caption: p.caption,
      location: p.location,
      audience: p.audience,
      isPinned: p.isPinned,
      viewsCount: p.viewsCount,
      sharesCount: p.sharesCount,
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
      media: p.media,
      comments: p.comments,
      counts: p._count,
      likedByMe: Array.isArray(p.likes) && p.likes.length > 0,
      savedByMe: Array.isArray(p.savedBy) && p.savedBy.length > 0,
      repostedByMe: Array.isArray(p.reposts) && p.reposts.length > 0,
    })),
  });
});

router.post('/', requireAuth, uploadPostMedia.array('media', 8), async (req: AuthedRequest, res: Response) => {
  try {
    const { caption = '', location = '', audience = 'PUBLIC', isDraft = 'false', scheduledFor, collaboratorUsername } = req.body || {};
    const files = (req.files as Express.Multer.File[]) || [];

    if (!String(caption).trim() && files.length === 0) {
      res.status(400).json({ error: 'Provide a caption or at least one media file.' });
      return;
    }

    let collaboratorId: string | null = null;
    if (collaboratorUsername) {
      const collab = await prisma.user.findUnique({ where: { username: String(collaboratorUsername).trim().toLowerCase() } });
      if (collab && collab.id !== req.user!.id) {
        collaboratorId = collab.id;
      }
    }

    const mediaRecords: { mediaType: string; url: string; thumbnailUrl: string; orderIndex: number }[] = [];
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      const isVideo = f.mimetype.startsWith('video/');
      const url = `/api/media/posts/${f.filename}`;
      let thumbnailUrl = '';
      if (isVideo) {
        const thumbName = `${path.parse(f.filename).name}_thumb.jpg`;
        const thumbPath = path.join(path.dirname(f.path), thumbName);
        const ok = await generateVideoThumbnail(f.path, thumbPath);
        if (ok) thumbnailUrl = `/api/media/posts/${thumbName}`;
      }
      mediaRecords.push({
        mediaType: isVideo ? 'VIDEO' : 'IMAGE',
        url,
        thumbnailUrl,
        orderIndex: i,
      });
    }

    const tags = extractHashtags(String(caption));
    const post = await prisma.post.create({
      data: {
        authorId: req.user!.id,
        collaboratorId,
        caption: String(caption).slice(0, 2200),
        location: String(location).slice(0, 100),
        audience: ['PUBLIC', 'FOLLOWERS', 'CLOSE_FRIENDS', 'PRIVATE'].includes(String(audience))
          ? String(audience)
          : 'PUBLIC',
        isDraft: String(isDraft) === 'true',
        scheduledFor: scheduledFor ? new Date(String(scheduledFor)) : null,
        media: { create: mediaRecords },
      },
      include: {
        author: { include: { profile: true } },
        collaborator: { include: { profile: true } },
        media: { orderBy: { orderIndex: 'asc' } },
        _count: { select: { likes: true, comments: true, reposts: true } },
      },
    });

    for (const tag of tags) {
      const h = await prisma.hashtag.upsert({
        where: { tag },
        update: { usageCount: { increment: 1 } },
        create: { tag, usageCount: 1 },
      });
      await prisma.postHashtag.create({ data: { postId: post.id, hashtagId: h.id } }).catch(() => {});
    }

    // Mention notifications
    const mentions = extractMentions(String(caption));
    for (const uname of mentions) {
      const mentioned = await prisma.user.findUnique({ where: { username: uname } });
      if (mentioned && mentioned.id !== req.user!.id) {
        await prisma.notification.create({
          data: {
            recipientId: mentioned.id,
            actorId: req.user!.id,
            type: 'MENTION',
            title: 'You were mentioned',
            body: `@${req.user!.username} mentioned you in a post`,
            linkUrl: '/',
          },
        });
        emitToUser(mentioned.id, 'notification:new', { type: 'MENTION' });
      }
    }

    res.status(201).json({
      post: {
        ...post,
        author: {
          id: post.author.id,
          username: post.author.username,
          isVerified: post.author.isVerified,
          displayName: post.author.profile?.displayName || post.author.username,
          avatarUrl: post.author.profile?.avatarUrl || '',
        },
        comments: [],
        counts: post._count,
        likedByMe: false,
        savedByMe: false,
        repostedByMe: false,
      },
    });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to create post.' });
  }
});

router.patch('/:postId', requireAuth, async (req: AuthedRequest, res: Response) => {
  const postId = String(req.params.postId);
  const post = await prisma.post.findUnique({ where: { id: postId } });
  if (!post || post.authorId !== req.user!.id) {
    res.status(404).json({ error: 'Post not found or forbidden.' });
    return;
  }
  const { caption, location, audience, isPinned, isDraft } = req.body || {};
  const updated = await prisma.post.update({
    where: { id: postId },
    data: {
      ...(caption !== undefined ? { caption: String(caption).slice(0, 2200) } : {}),
      ...(location !== undefined ? { location: String(location).slice(0, 100) } : {}),
      ...(audience !== undefined ? { audience: String(audience) } : {}),
      ...(isPinned !== undefined ? { isPinned: Boolean(isPinned) } : {}),
      ...(isDraft !== undefined ? { isDraft: Boolean(isDraft) } : {}),
    },
  });
  res.json({ post: updated });
});

router.delete('/:postId', requireAuth, async (req: AuthedRequest, res: Response) => {
  const postId = String(req.params.postId);
  const post = await prisma.post.findUnique({ where: { id: postId } });
  if (!post || (post.authorId !== req.user!.id && !['ADMIN', 'MODERATOR'].includes(req.user!.role))) {
    res.status(404).json({ error: 'Post not found or forbidden.' });
    return;
  }
  await prisma.post.deleteMany({ where: { id: postId } });
  res.json({ ok: true });
});

router.post('/:postId/like', requireAuth, async (req: AuthedRequest, res: Response) => {
  const postId = String(req.params.postId);
  const post = await prisma.post.findUnique({ where: { id: postId } });
  if (!post) {
    res.status(404).json({ error: 'Post not found.' });
    return;
  }
  const existing = await prisma.like.findUnique({
    where: { userId_postId: { userId: req.user!.id, postId } },
  });
  if (existing) {
    await prisma.like.deleteMany({ where: { id: existing.id } });
  } else {
    await prisma.like.create({ data: { userId: req.user!.id, postId } });
    if (post.authorId !== req.user!.id) {
      await prisma.notification.create({
        data: {
          recipientId: post.authorId,
          actorId: req.user!.id,
          type: 'LIKE',
          title: 'Post liked',
          body: `@${req.user!.username} liked your post`,
          linkUrl: '/',
        },
      });
      emitToUser(post.authorId, 'notification:new', { type: 'LIKE' });
    }
  }
  const likesCount = await prisma.like.count({ where: { postId } });
  res.json({ liked: !existing, likesCount });
});

router.post('/:postId/save', requireAuth, async (req: AuthedRequest, res: Response) => {
  const postId = String(req.params.postId);
  const existing = await prisma.savedPost.findUnique({
    where: { userId_postId: { userId: req.user!.id, postId } },
  });
  if (existing) {
    await prisma.savedPost.deleteMany({ where: { id: existing.id } });
    res.json({ saved: false });
  } else {
    await prisma.savedPost.create({ data: { userId: req.user!.id, postId } });
    res.json({ saved: true });
  }
});

router.post('/:postId/repost', requireAuth, async (req: AuthedRequest, res: Response) => {
  const postId = String(req.params.postId);
  const existing = await prisma.repost.findUnique({
    where: { userId_postId: { userId: req.user!.id, postId } },
  });
  if (existing) {
    await prisma.repost.deleteMany({ where: { id: existing.id } });
  } else {
    await prisma.repost.create({ data: { userId: req.user!.id, postId } });
  }
  const repostsCount = await prisma.repost.count({ where: { postId } });
  res.json({ reposted: !existing, repostsCount });
});

router.post('/:postId/comments', requireAuth, async (req: AuthedRequest, res: Response) => {
  const postId = String(req.params.postId);
  const { content, parentId } = req.body || {};
  if (!content || !String(content).trim()) {
    res.status(400).json({ error: 'Comment cannot be empty.' });
    return;
  }
  const post = await prisma.post.findUnique({ where: { id: postId } });
  if (!post) {
    res.status(404).json({ error: 'Post not found.' });
    return;
  }

  const comment = await prisma.comment.create({
    data: {
      postId,
      authorId: req.user!.id,
      parentId: parentId ? String(parentId) : null,
      content: String(content).trim().slice(0, 1000),
    },
    include: {
      author: { include: { profile: true } },
      replies: { include: { author: { include: { profile: true } } } },
    },
  });

  if (post.authorId !== req.user!.id) {
    await prisma.notification.create({
      data: {
        recipientId: post.authorId,
        actorId: req.user!.id,
        type: 'COMMENT',
        title: 'New comment',
        body: `@${req.user!.username}: "${comment.content.slice(0, 60)}"`,
        linkUrl: '/',
      },
    });
    emitToUser(post.authorId, 'notification:new', { type: 'COMMENT' });
  }

  res.status(201).json({ comment });
});

router.post('/comments/:commentId/react', requireAuth, async (req: AuthedRequest, res: Response) => {
  const commentId = String(req.params.commentId);
  const emoji = String(req.body?.emoji || '❤️').slice(0, 8);
  const comment = await prisma.comment.findUnique({ where: { id: commentId } });
  if (!comment) {
    res.status(404).json({ error: 'Comment not found.' });
    return;
  }
  const reactions: Record<string, string[]> = JSON.parse(comment.reactionsJson || '{}');
  const list = reactions[emoji] || [];
  if (list.includes(req.user!.id)) {
    reactions[emoji] = list.filter((id) => id !== req.user!.id);
  } else {
    reactions[emoji] = [...list, req.user!.id];
  }
  const updated = await prisma.comment.update({
    where: { id: commentId },
    data: { reactionsJson: JSON.stringify(reactions) },
  });
  res.json({ reactionsJson: updated.reactionsJson });
});

router.post('/:postId/view', async (req, res: Response) => {
  const postId = String(req.params.postId);
  await prisma.post.updateMany({ where: { id: postId }, data: { viewsCount: { increment: 1 } } }).catch(() => {});
  res.json({ ok: true });
});

router.post('/:postId/share', async (req, res: Response) => {
  const postId = String(req.params.postId);
  await prisma.post.updateMany({ where: { id: postId }, data: { sharesCount: { increment: 1 } } }).catch(() => {});
  const updated = await prisma.post.findUnique({ where: { id: postId }, select: { sharesCount: true } });
  res.json({ sharesCount: updated?.sharesCount ?? 0 });
});

export default router;
