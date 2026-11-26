import crypto from 'crypto';
import { Router, Response } from 'express';
import { prisma } from '../db.js';
import { asyncHandler, AuthedRequest, PUBLIC_USER_SELECT, requireAuth } from '../middleware.js';
import { emitToUser, getIO, joinUsersToConversation } from '../realtime.js';
import { cleanupUploadedFiles, safeJsonParse } from '../security.js';
import { createCategoryUploader } from '../storage.js';

const router = Router();
const uploadMessageFile = createCategoryUploader('messages', 30);
const uploadVoiceNote = createCategoryUploader('voice-notes', 15);
const uploadDocFile = createCategoryUploader('documents', 25);

export async function getUserUnreadMessageSummary(userId: string) {
  const memberships = await prisma.conversationMember.findMany({
    where: { userId },
    select: {
      conversationId: true,
      lastReadAt: true,
      isArchived: true,
      isRequest: true,
    },
  });

  const unreadCounts = new Map<string, number>();
  let totalUnread = 0;

  if (memberships.length > 0) {
    const oldestReadAt = memberships.reduce(
      (min, m) => (m.lastReadAt < min ? m.lastReadAt : min),
      memberships[0].lastReadAt
    );
    const convIds = memberships.map((m) => m.conversationId);
    const memberMap = new Map(memberships.map((m) => [m.conversationId, m]));

    const candidateMessages = await prisma.message.findMany({
      where: {
        conversationId: { in: convIds },
        senderId: { not: userId },
        createdAt: { gt: oldestReadAt },
        isDeleted: false,
        OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
      },
      select: { conversationId: true, createdAt: true },
    });

    for (const msg of candidateMessages) {
      const m = memberMap.get(msg.conversationId);
      if (m && msg.createdAt > m.lastReadAt) {
        unreadCounts.set(msg.conversationId, (unreadCounts.get(msg.conversationId) || 0) + 1);
        if (!m.isArchived && !m.isRequest) {
          totalUnread += 1;
        }
      }
    }
  }

  return { unreadCounts, totalUnread };
}

router.get('/conversations', requireAuth, asyncHandler(async (req: AuthedRequest, res: Response) => {
  const userId = req.user!.id;
  const filter = String(req.query.filter || 'all'); // all | unread | requests | archived
  const q = String(req.query.q || '').trim().toLowerCase();

  const [memberships, unreadSummary] = await Promise.all([
    prisma.conversationMember.findMany({
      where: { userId },
      include: {
        conversation: {
          include: {
            members: {
              include: {
                user: {
                  select: {
                    ...PUBLIC_USER_SELECT,
                    settings: { select: { showOnlineStatus: true, showLastSeen: true } },
                  },
                },
              },
            },
            messages: {
              where: {
                OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
              },
              orderBy: { createdAt: 'desc' },
              take: 1,
              include: { sender: { select: PUBLIC_USER_SELECT }, attachments: true },
            },
          },
        },
      },
      orderBy: [{ isPinned: 'desc' }, { conversation: { updatedAt: 'desc' } }],
    }),
    getUserUnreadMessageSummary(userId),
  ]);

  const { unreadCounts, totalUnread } = unreadSummary;

  const enriched = memberships.map((m) => {
    const conv = m.conversation;
    const otherMembers = conv.members.filter((cm) => cm.userId !== userId);
    const primaryPeer = !conv.isGroup ? otherMembers[0]?.user : null;
    const displayTitle = conv.isGroup
      ? conv.title || 'Group Chat'
      : primaryPeer?.profile?.displayName || primaryPeer?.username || 'Conversation';

    return {
      id: conv.id,
      isGroup: conv.isGroup,
      title: displayTitle,
      description: conv.description,
      avatarUrl: conv.isGroup ? conv.avatarUrl : primaryPeer?.profile?.avatarUrl || '',
      themeColor: conv.themeColor,
      disappearingTtlSec: conv.disappearingTtlSec,
      inviteCode: conv.inviteCode,
      myRole: m.role,
      isMuted: m.isMuted,
      isPinned: m.isPinned,
      isArchived: m.isArchived,
      isRequest: m.isRequest,
      lastReadAt: m.lastReadAt,
      unreadCount: unreadCounts.get(conv.id) || 0,
      lastMessage: conv.messages[0] || null,
      members: conv.members.map((cm) => ({
        userId: cm.userId,
        role: cm.role,
        username: cm.user.username,
        displayName: cm.user.profile?.displayName || cm.user.username,
        avatarUrl: cm.user.profile?.avatarUrl || '',
        isOnline: cm.user.settings?.showOnlineStatus ? cm.user.isOnline : false,
        lastActiveAt: cm.user.settings?.showLastSeen ? cm.user.lastActiveAt : null,
        lastReadAt: cm.lastReadAt,
      })),
      updatedAt: conv.updatedAt,
    };
  });

  const filtered = enriched.filter((c) => {
    if (q && !c.title.toLowerCase().includes(q) && !c.lastMessage?.content.toLowerCase().includes(q)) {
      return false;
    }
    if (filter === 'archived') return c.isArchived;
    if (filter === 'requests') return c.isRequest && !c.isArchived;
    if (filter === 'unread') return !c.isArchived && !c.isRequest && c.unreadCount > 0;
    return !c.isArchived && !c.isRequest;
  });

  res.json({ conversations: filtered, totalUnread });
}));

router.post('/conversations', requireAuth, asyncHandler(async (req: AuthedRequest, res: Response) => {
  const { targetUserId, isGroup = false, title = '', description = '', memberIds = [] } = req.body || {};
  const userId = req.user!.id;

  if (!isGroup) {
    if (!targetUserId || typeof targetUserId !== 'string' || targetUserId === userId) {
      res.status(400).json({ error: 'Valid recipient user is required.' });
      return;
    }
    const targetUser = await prisma.user.findUnique({
      where: { id: targetUserId },
      select: { id: true, isSuspended: true, isDeactivated: true },
    });
    if (!targetUser || targetUser.isSuspended || targetUser.isDeactivated) {
      res.status(404).json({ error: 'Recipient account not found.' });
      return;
    }

    const blocked = await prisma.block.findFirst({
      where: { OR: [{ blockerId: userId, blockedId: targetUserId }, { blockerId: targetUserId, blockedId: userId }] },
    });
    if (blocked) {
      res.status(403).json({ error: 'Cannot message this user due to block settings.' });
      return;
    }
    const targetSettings = await prisma.userSettings.findUnique({ where: { userId: targetUserId } });
    if (targetSettings?.allowMessagesFrom === 'nobody') {
      res.status(403).json({ error: 'This user does not accept new messages.' });
      return;
    }
    const isFollower = await prisma.follow.findUnique({
      where: { followerId_followingId: { followerId: userId, followingId: targetUserId } },
    });
    if (targetSettings?.allowMessagesFrom === 'followers' && !isFollower) {
      res.status(403).json({ error: 'This user only accepts messages from followers.' });
      return;
    }

    const existing = await prisma.conversation.findFirst({
      where: {
        isGroup: false,
        AND: [{ members: { some: { userId } } }, { members: { some: { userId: targetUserId } } }],
      },
    });
    if (existing) {
      res.json({ conversationId: existing.id });
      return;
    }

    const peerFollowsMe = await prisma.follow.findUnique({
      where: { followerId_followingId: { followerId: targetUserId, followingId: userId } },
    });

    const conv = await prisma.conversation.create({
      data: {
        isGroup: false,
        createdById: userId,
        members: {
          create: [
            { userId, role: 'MEMBER', isRequest: false, lastReadAt: new Date() },
            { userId: targetUserId, role: 'MEMBER', isRequest: !peerFollowsMe && !isFollower, lastReadAt: new Date(0) },
          ],
        },
      },
    });
    joinUsersToConversation([userId, targetUserId], conv.id);
    res.status(201).json({ conversationId: conv.id });
    return;
  }

  // Group chat: validate candidate memberIds exist and are not suspended/blocked
  const candidateIds = Array.isArray(memberIds)
    ? [...new Set(memberIds.filter((id): id is string => typeof id === 'string' && id !== userId))].slice(0, 50)
    : [];

  let validMemberIds: string[] = [];
  if (candidateIds.length > 0) {
    const [validUsers, blocks] = await Promise.all([
      prisma.user.findMany({
        where: { id: { in: candidateIds }, isSuspended: false, isDeactivated: false },
        select: { id: true },
      }),
      prisma.block.findMany({
        where: {
          OR: [
            { blockerId: userId, blockedId: { in: candidateIds } },
            { blockerId: { in: candidateIds }, blockedId: userId },
          ],
        },
      }),
    ]);
    const blockedSet = new Set(blocks.map((b) => (b.blockerId === userId ? b.blockedId : b.blockerId)));
    validMemberIds = validUsers.map((u) => u.id).filter((id) => !blockedSet.has(id));
  }

  const uniqueMembers = [userId, ...validMemberIds];
  const conv = await prisma.conversation.create({
    data: {
      isGroup: true,
      title: String(title || 'New Group').trim().slice(0, 80) || 'New Group',
      description: String(description || '').slice(0, 240),
      inviteCode: crypto.randomBytes(5).toString('hex'),
      createdById: userId,
      members: {
        create: uniqueMembers.map((uid) => ({
          userId: uid,
          role: uid === userId ? 'OWNER' : 'MEMBER',
          lastReadAt: uid === userId ? new Date() : new Date(0),
        })),
      },
    },
  });

  await prisma.message.create({
    data: {
      conversationId: conv.id,
      senderId: userId,
      msgType: 'SYSTEM',
      content: `${req.user!.username} created group "${conv.title}"`,
    },
  });

  joinUsersToConversation(uniqueMembers, conv.id);
  res.status(201).json({ conversationId: conv.id });
}));

router.post('/join/:inviteCode', requireAuth, asyncHandler(async (req: AuthedRequest, res: Response) => {
  const conv = await prisma.conversation.findUnique({ where: { inviteCode: String(req.params.inviteCode) } });
  if (!conv || !conv.isGroup) {
    res.status(404).json({ error: 'Invalid group invite link.' });
    return;
  }
  await prisma.conversationMember.upsert({
    where: { conversationId_userId: { conversationId: conv.id, userId: req.user!.id } },
    update: {},
    create: { conversationId: conv.id, userId: req.user!.id, role: 'MEMBER' },
  });
  joinUsersToConversation([req.user!.id], conv.id);
  res.json({ conversationId: conv.id });
}));

router.get('/conversations/:id/messages', requireAuth, asyncHandler(async (req: AuthedRequest, res: Response) => {
  const conversationId = String(req.params.id);
  const member = await prisma.conversationMember.findUnique({
    where: { conversationId_userId: { conversationId, userId: req.user!.id } },
  });
  if (!member) {
    res.status(403).json({ error: 'Not a member of this conversation.' });
    return;
  }
  const q = String(req.query.q || '').trim();
  const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 100));
  const before = req.query.before ? new Date(String(req.query.before)) : null;

  const rows = await prisma.message.findMany({
    where: {
      conversationId,
      OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
      ...(q ? { content: { contains: q } } : {}),
      ...(before && !Number.isNaN(before.getTime()) ? { createdAt: { lt: before } } : {}),
    },
    include: {
      sender: { select: PUBLIC_USER_SELECT },
      replyTo: { include: { sender: { select: PUBLIC_USER_SELECT } } },
      attachments: true,
      reactions: { include: { user: { select: { id: true, username: true } } } },
    },
    orderBy: { createdAt: 'desc' },
    take: limit + 1,
  });

  const hasMore = rows.length > limit;
  const pageItems = (hasMore ? rows.slice(0, limit) : rows).reverse();

  res.json({ messages: pageItems, hasMore });
}));

router.post('/conversations/:id/read', requireAuth, asyncHandler(async (req: AuthedRequest, res: Response) => {
  const conversationId = String(req.params.id);
  const member = await prisma.conversationMember.findUnique({
    where: { conversationId_userId: { conversationId, userId: req.user!.id } },
  });
  if (!member) {
    res.status(403).json({ error: 'Not a member of this conversation.' });
    return;
  }
  const readAt = new Date();
  await prisma.conversationMember.updateMany({
    where: { conversationId, userId: req.user!.id },
    data: { lastReadAt: readAt, isRequest: false },
  });
  const receiptPayload = {
    conversationId,
    userId: req.user!.id,
    readAt: readAt.toISOString(),
  };
  getIO()?.to(`conv:${conversationId}`).emit('message_read', receiptPayload);
  getIO()?.to(`conv:${conversationId}`).emit('receipt:read', receiptPayload);
  res.json({ ok: true });
}));

router.post('/conversations/:id/messages', requireAuth, asyncHandler(async (req: AuthedRequest, res: Response) => {
  const conversationId = String(req.params.id);
  const member = await prisma.conversationMember.findUnique({
    where: { conversationId_userId: { conversationId, userId: req.user!.id } },
    include: { conversation: { include: { members: { select: { userId: true } } } } },
  });
  if (!member) {
    res.status(403).json({ error: 'Access denied to this conversation.' });
    return;
  }
  if (!member.conversation.isGroup) {
    const peer = member.conversation.members.find((m) => m.userId !== req.user!.id);
    if (peer) {
      const blocked = await prisma.block.findFirst({
        where: { OR: [{ blockerId: req.user!.id, blockedId: peer.userId }, { blockerId: peer.userId, blockedId: req.user!.id }] },
      });
      if (blocked) {
        res.status(403).json({ error: 'Cannot message this user due to block settings.' });
        return;
      }
    }
  }

  const { content = '', msgType = 'TEXT', replyToId, forwardedFromId, pollQuestion, pollOptions } = req.body || {};
  let pollDataJson: string | null = null;
  if (msgType === 'POLL' && pollQuestion && Array.isArray(pollOptions)) {
    pollDataJson = JSON.stringify({
      question: String(pollQuestion).slice(0, 180),
      options: pollOptions
        .filter((o: unknown) => typeof o === 'string' && o.trim())
        .slice(0, 6)
        .map((label: string, idx: number) => ({ id: `opt${idx}`, label: label.trim(), voterIds: [] })),
    });
  }

  if (!String(content).trim() && !pollDataJson) {
    res.status(400).json({ error: 'Message content cannot be empty.' });
    return;
  }

  const allowedTypes = new Set(['TEXT', 'POLL', 'SYSTEM']);
  const safeMsgType = allowedTypes.has(String(msgType)) ? String(msgType) : 'TEXT';

  const expiresAt = member.conversation.disappearingTtlSec
    ? new Date(Date.now() + member.conversation.disappearingTtlSec * 1000)
    : null;

  const message = await prisma.message.create({
    data: {
      conversationId,
      senderId: req.user!.id,
      replyToId: replyToId ? String(replyToId) : null,
      forwardedFromId: forwardedFromId ? String(forwardedFromId) : null,
      content: String(content).slice(0, 4000),
      msgType: safeMsgType,
      pollDataJson,
      expiresAt,
    },
    include: {
      sender: { select: PUBLIC_USER_SELECT },
      replyTo: { include: { sender: { select: PUBLIC_USER_SELECT } } },
      attachments: true,
      reactions: true,
    },
  });

  await prisma.conversation.updateMany({ where: { id: conversationId }, data: { updatedAt: new Date() } });
  await prisma.conversationMember.updateMany({
    where: { id: member.id },
    data: { lastReadAt: new Date(), isRequest: false },
  });

  getIO()?.to(`conv:${conversationId}`).emit('message:new', { conversationId, message });

  const otherMembers = await prisma.conversationMember.findMany({
    where: { conversationId, userId: { not: req.user!.id }, isMuted: false },
  });
  for (const m of otherMembers) {
    emitToUser(m.userId, 'notification:new', { type: 'MESSAGE', conversationId });
  }

  res.status(201).json({ message });
}));

router.post(
  '/conversations/:id/attachments',
  requireAuth,
  (req, res, next) => {
    const kind = String(req.query.kind || 'media');
    const uploader =
      kind === 'voice'
        ? uploadVoiceNote.single('file')
        : kind === 'document'
        ? uploadDocFile.single('file')
        : uploadMessageFile.single('file');
    uploader(req, res, next);
  },
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    const file = req.file;
    try {
      const conversationId = String(req.params.id);
      const member = await prisma.conversationMember.findUnique({
        where: { conversationId_userId: { conversationId, userId: req.user!.id } },
        include: { conversation: { include: { members: { select: { userId: true } } } } },
      });
      if (!member) {
        cleanupUploadedFiles(file);
        res.status(403).json({ error: 'Not a conversation member.' });
        return;
      }
      if (!member.conversation.isGroup) {
        const peer = member.conversation.members.find((m) => m.userId !== req.user!.id);
        if (peer) {
          const blocked = await prisma.block.findFirst({
            where: { OR: [{ blockerId: req.user!.id, blockedId: peer.userId }, { blockerId: peer.userId, blockedId: req.user!.id }] },
          });
          if (blocked) {
            cleanupUploadedFiles(file);
            res.status(403).json({ error: 'Cannot message this user due to block settings.' });
            return;
          }
        }
      }
      if (!file) {
        res.status(400).json({ error: 'File upload required.' });
        return;
      }

      const kind = String(req.query.kind || 'media');
      const category = kind === 'voice' ? 'voice-notes' : kind === 'document' ? 'documents' : 'messages';
      const msgType =
        kind === 'voice'
          ? 'VOICE'
          : file.mimetype.startsWith('image/')
          ? 'IMAGE'
          : file.mimetype.startsWith('video/')
          ? 'VIDEO'
          : 'DOCUMENT';

      const message = await prisma.message.create({
        data: {
          conversationId,
          senderId: req.user!.id,
          content: String(req.body?.caption || '').slice(0, 500),
          msgType,
          expiresAt: member.conversation.disappearingTtlSec
            ? new Date(Date.now() + member.conversation.disappearingTtlSec * 1000)
            : null,
          attachments: {
            create: {
              fileName: file.originalname.slice(0, 120),
              mimeType: file.mimetype,
              fileSize: file.size,
              url: `/api/media/${category}/${file.filename}`,
              durationSec: Math.max(0, Number(req.body?.durationSec) || 0),
            },
          },
        },
        include: {
          sender: { select: PUBLIC_USER_SELECT },
          attachments: true,
          reactions: true,
        },
      });

      await prisma.conversation.updateMany({ where: { id: conversationId }, data: { updatedAt: new Date() } });
      await prisma.conversationMember.updateMany({
        where: { id: member.id },
        data: { lastReadAt: new Date(), isRequest: false },
      });
      getIO()?.to(`conv:${conversationId}`).emit('message:new', { conversationId, message });

      const otherMembers = await prisma.conversationMember.findMany({
        where: { conversationId, userId: { not: req.user!.id }, isMuted: false },
      });
      for (const m of otherMembers) {
        emitToUser(m.userId, 'notification:new', { type: 'MESSAGE', conversationId });
      }

      res.status(201).json({ message });
    } catch (err) {
      cleanupUploadedFiles(file);
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to upload attachment.' });
    }
  })
);

router.patch('/messages/:messageId', requireAuth, asyncHandler(async (req: AuthedRequest, res: Response) => {
  const msg = await prisma.message.findUnique({ where: { id: String(req.params.messageId) } });
  if (!msg || msg.senderId !== req.user!.id) {
    res.status(404).json({ error: 'Message not found or forbidden.' });
    return;
  }
  const updated = await prisma.message.update({
    where: { id: msg.id },
    data: { content: String(req.body?.content || '').slice(0, 4000), isEdited: true },
    include: { sender: { select: PUBLIC_USER_SELECT }, attachments: true, reactions: true },
  });
  getIO()?.to(`conv:${msg.conversationId}`).emit('message:updated', { conversationId: msg.conversationId, message: updated });
  res.json({ message: updated });
}));

router.delete('/messages/:messageId', requireAuth, asyncHandler(async (req: AuthedRequest, res: Response) => {
  const msg = await prisma.message.findUnique({ where: { id: String(req.params.messageId) } });
  if (!msg || msg.senderId !== req.user!.id) {
    res.status(404).json({ error: 'Message not found or forbidden.' });
    return;
  }
  const updated = await prisma.message.update({
    where: { id: msg.id },
    data: { isDeleted: true, content: 'Message deleted' },
  });
  getIO()?.to(`conv:${msg.conversationId}`).emit('message:deleted', { conversationId: msg.conversationId, messageId: msg.id });
  res.json({ message: updated });
}));

router.post('/messages/:messageId/pin', requireAuth, asyncHandler(async (req: AuthedRequest, res: Response) => {
  const msg = await prisma.message.findUnique({ where: { id: String(req.params.messageId) } });
  if (!msg) {
    res.status(404).json({ error: 'Message not found.' });
    return;
  }
  const member = await prisma.conversationMember.findUnique({
    where: { conversationId_userId: { conversationId: msg.conversationId, userId: req.user!.id } },
  });
  if (!member) {
    res.status(403).json({ error: 'Not a member of this conversation.' });
    return;
  }
  const updated = await prisma.message.update({
    where: { id: msg.id },
    data: { isPinned: !msg.isPinned },
  });
  getIO()?.to(`conv:${msg.conversationId}`).emit('message:updated', { conversationId: msg.conversationId, message: updated });
  res.json({ isPinned: updated.isPinned });
}));

router.post('/messages/:messageId/react', requireAuth, asyncHandler(async (req: AuthedRequest, res: Response) => {
  const messageId = String(req.params.messageId);
  const emoji = String(req.body?.emoji || 'like').slice(0, 12);
  const msg = await prisma.message.findUnique({ where: { id: messageId } });
  if (!msg) {
    res.status(404).json({ error: 'Message not found.' });
    return;
  }
  const member = await prisma.conversationMember.findUnique({
    where: { conversationId_userId: { conversationId: msg.conversationId, userId: req.user!.id } },
  });
  if (!member) {
    res.status(403).json({ error: 'Not a member of this conversation.' });
    return;
  }
  const existing = await prisma.messageReaction.findUnique({
    where: { messageId_userId_emoji: { messageId, userId: req.user!.id, emoji } },
  });
  if (existing) {
    await prisma.messageReaction.deleteMany({ where: { id: existing.id } });
  } else {
    await prisma.messageReaction.create({ data: { messageId, userId: req.user!.id, emoji } });
  }
  const reactions = await prisma.messageReaction.findMany({
    where: { messageId },
    include: { user: { select: { id: true, username: true } } },
  });
  getIO()?.to(`conv:${msg.conversationId}`).emit('message:reaction', {
    conversationId: msg.conversationId,
    messageId,
    reactions,
  });
  res.json({ reactions });
}));

router.post('/messages/:messageId/poll-vote', requireAuth, asyncHandler(async (req: AuthedRequest, res: Response) => {
  const msg = await prisma.message.findUnique({ where: { id: String(req.params.messageId) } });
  if (!msg || !msg.pollDataJson) {
    res.status(404).json({ error: 'Poll not found.' });
    return;
  }
  const member = await prisma.conversationMember.findUnique({
    where: { conversationId_userId: { conversationId: msg.conversationId, userId: req.user!.id } },
  });
  if (!member) {
    res.status(403).json({ error: 'Not a member of this conversation.' });
    return;
  }
  const optionId = String(req.body?.optionId || '');
  const poll = safeJsonParse<{
    question: string;
    options: { id: string; label: string; voterIds: string[] }[];
  } | null>(msg.pollDataJson, null);
  if (!poll || !Array.isArray(poll.options)) {
    res.status(400).json({ error: 'Malformed poll data.' });
    return;
  }
  poll.options = poll.options.map((opt) => {
    const filtered = opt.voterIds.filter((uid) => uid !== req.user!.id);
    return opt.id === optionId ? { ...opt, voterIds: [...filtered, req.user!.id] } : { ...opt, voterIds: filtered };
  });
  const updated = await prisma.message.update({
    where: { id: msg.id },
    data: { pollDataJson: JSON.stringify(poll) },
    include: { sender: { select: PUBLIC_USER_SELECT }, attachments: true, reactions: true },
  });
  getIO()?.to(`conv:${msg.conversationId}`).emit('message:updated', { conversationId: msg.conversationId, message: updated });
  res.json({ message: updated });
}));

router.patch('/conversations/:id/preferences', requireAuth, asyncHandler(async (req: AuthedRequest, res: Response) => {
  const conversationId = String(req.params.id);
  const { isPinned, isMuted, isArchived, themeColor, disappearingTtlSec, title } = req.body || {};

  const member = await prisma.conversationMember.findUnique({
    where: { conversationId_userId: { conversationId, userId: req.user!.id } },
    include: { conversation: true },
  });
  if (!member) {
    res.status(404).json({ error: 'Conversation not found.' });
    return;
  }

  await prisma.conversationMember.updateMany({
    where: { conversationId, userId: req.user!.id },
    data: {
      ...(isPinned !== undefined ? { isPinned: Boolean(isPinned) } : {}),
      ...(isMuted !== undefined ? { isMuted: Boolean(isMuted) } : {}),
      ...(isArchived !== undefined ? { isArchived: Boolean(isArchived) } : {}),
    },
  });

  if (themeColor !== undefined || disappearingTtlSec !== undefined || title !== undefined) {
    if (member.conversation.isGroup && !['OWNER', 'ADMIN'].includes(member.role)) {
      res.status(403).json({ error: 'Only group admins can update group settings.' });
      return;
    }
    const safeColor =
      themeColor && /^#[0-9a-fA-F]{6}$/.test(String(themeColor)) ? String(themeColor) : undefined;
    await prisma.conversation.updateMany({
      where: { id: conversationId },
      data: {
        ...(safeColor ? { themeColor: safeColor } : {}),
        ...(disappearingTtlSec !== undefined
          ? { disappearingTtlSec: disappearingTtlSec ? Math.max(60, Number(disappearingTtlSec)) : null }
          : {}),
        ...(title && member.conversation.isGroup ? { title: String(title).trim().slice(0, 80) } : {}),
      },
    });
  }
  res.json({ ok: true });
}));

router.post('/conversations/:id/members', requireAuth, asyncHandler(async (req: AuthedRequest, res: Response) => {
  const conversationId = String(req.params.id);
  const { userId: targetId, role } = req.body || {};
  const myMembership = await prisma.conversationMember.findUnique({
    where: { conversationId_userId: { conversationId, userId: req.user!.id } },
  });
  if (!myMembership || !['OWNER', 'ADMIN'].includes(myMembership.role)) {
    res.status(403).json({ error: 'Only group admins can manage members.' });
    return;
  }
  const targetUser = await prisma.user.findUnique({
    where: { id: String(targetId || '') },
    select: { id: true, isSuspended: true },
  });
  if (!targetUser || targetUser.isSuspended) {
    res.status(404).json({ error: 'Target user not found.' });
    return;
  }
  await prisma.conversationMember.upsert({
    where: { conversationId_userId: { conversationId, userId: targetUser.id } },
    update: { role: role && ['ADMIN', 'MEMBER'].includes(role) ? role : 'MEMBER' },
    create: { conversationId, userId: targetUser.id, role: 'MEMBER' },
  });
  res.json({ ok: true });
}));

router.delete('/conversations/:id/members/:targetId', requireAuth, asyncHandler(async (req: AuthedRequest, res: Response) => {
  const conversationId = String(req.params.id);
  const targetId = String(req.params.targetId);
  const myMembership = await prisma.conversationMember.findUnique({
    where: { conversationId_userId: { conversationId, userId: req.user!.id } },
  });
  if (targetId !== req.user!.id && (!myMembership || !['OWNER', 'ADMIN'].includes(myMembership.role))) {
    res.status(403).json({ error: 'Insufficient group permissions.' });
    return;
  }
  await prisma.conversationMember.deleteMany({ where: { conversationId, userId: targetId } });
  res.json({ ok: true });
}));

router.get('/calls/history', requireAuth, asyncHandler(async (req: AuthedRequest, res: Response) => {
  const calls = await prisma.callRecord.findMany({
    where: { conversation: { members: { some: { userId: req.user!.id } } } },
    include: {
      caller: { select: PUBLIC_USER_SELECT },
      conversation: { select: { id: true, title: true, isGroup: true } },
    },
    orderBy: { startedAt: 'desc' },
    take: 30,
  });
  res.json({ calls });
}));

export default router;
