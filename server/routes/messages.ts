import crypto from 'crypto';
import { Router, Response } from 'express';
import { prisma } from '../db.js';
import { AuthedRequest, requireAuth } from '../middleware.js';
import { emitToUser, getIO } from '../realtime.js';
import { createCategoryUploader } from '../storage.js';

const router = Router();
const uploadMessageFile = createCategoryUploader('messages', 30);
const uploadVoiceNote = createCategoryUploader('voice-notes', 15);
const uploadDocFile = createCategoryUploader('documents', 25);

router.get('/conversations', requireAuth, async (req: AuthedRequest, res: Response) => {
  const userId = req.user!.id;
  const filter = String(req.query.filter || 'all'); // all | unread | requests | archived
  const q = String(req.query.q || '').trim().toLowerCase();

  const memberships = await prisma.conversationMember.findMany({
    where: { userId },
    include: {
      conversation: {
        include: {
          members: {
            include: {
              user: { include: { profile: true, settings: true } },
            },
          },
          messages: {
            where: {
              OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
            },
            orderBy: { createdAt: 'desc' },
            take: 1,
            include: { sender: { include: { profile: true } }, attachments: true },
          },
        },
      },
    },
    orderBy: [{ isPinned: 'desc' }, { conversation: { updatedAt: 'desc' } }],
  });

  const enriched = await Promise.all(
    memberships.map(async (m) => {
      const conv = m.conversation;
      const unreadCount = await prisma.message.count({
        where: {
          conversationId: conv.id,
          senderId: { not: userId },
          createdAt: { gt: m.lastReadAt },
          isDeleted: false,
        },
      });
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
        unreadCount,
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
    })
  );

  const filtered = enriched.filter((c) => {
    if (q && !c.title.toLowerCase().includes(q) && !c.lastMessage?.content.toLowerCase().includes(q)) {
      return false;
    }
    if (filter === 'archived') return c.isArchived;
    if (filter === 'requests') return c.isRequest && !c.isArchived;
    if (filter === 'unread') return !c.isArchived && !c.isRequest && c.unreadCount > 0;
    return !c.isArchived && !c.isRequest;
  });

  res.json({ conversations: filtered });
});

router.post('/conversations', requireAuth, async (req: AuthedRequest, res: Response) => {
  const { targetUserId, isGroup = false, title = '', description = '', memberIds = [] } = req.body || {};
  const userId = req.user!.id;

  if (!isGroup) {
    if (!targetUserId || targetUserId === userId) {
      res.status(400).json({ error: 'Valid recipient user is required.' });
      return;
    }
    // Check blocks & privacy settings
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

    // Reuse existing 1:1 conversation if present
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
            { userId, role: 'MEMBER', isRequest: false },
            { userId: targetUserId, role: 'MEMBER', isRequest: !peerFollowsMe && !isFollower },
          ],
        },
      },
    });
    res.status(201).json({ conversationId: conv.id });
    return;
  }

  // Group chat
  const uniqueMembers = [...new Set([userId, ...(Array.isArray(memberIds) ? memberIds : [])])];
  const conv = await prisma.conversation.create({
    data: {
      isGroup: true,
      title: String(title || 'New Group').trim().slice(0, 80),
      description: String(description || '').slice(0, 240),
      inviteCode: crypto.randomBytes(5).toString('hex'),
      createdById: userId,
      members: {
        create: uniqueMembers.map((uid) => ({
          userId: uid,
          role: uid === userId ? 'OWNER' : 'MEMBER',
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

  res.status(201).json({ conversationId: conv.id });
});

router.post('/join/:inviteCode', requireAuth, async (req: AuthedRequest, res: Response) => {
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
  res.json({ conversationId: conv.id });
});

router.get('/conversations/:id/messages', requireAuth, async (req: AuthedRequest, res: Response) => {
  const conversationId = String(req.params.id);
  const member = await prisma.conversationMember.findUnique({
    where: { conversationId_userId: { conversationId, userId: req.user!.id } },
  });
  if (!member) {
    res.status(403).json({ error: 'Not a member of this conversation.' });
    return;
  }
  const q = String(req.query.q || '').trim();
  const messages = await prisma.message.findMany({
    where: {
      conversationId,
      OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
      ...(q ? { content: { contains: q } } : {}),
    },
    include: {
      sender: { include: { profile: true } },
      replyTo: { include: { sender: { include: { profile: true } } } },
      attachments: true,
      reactions: { include: { user: { select: { id: true, username: true } } } },
    },
    orderBy: { createdAt: 'asc' },
    take: 150,
  });

  res.json({ messages });
});

router.post('/conversations/:id/read', requireAuth, async (req: AuthedRequest, res: Response) => {
  const conversationId = String(req.params.id);
  await prisma.conversationMember.updateMany({
    where: { conversationId, userId: req.user!.id },
    data: { lastReadAt: new Date(), isRequest: false },
  });
  getIO()?.to(`conv:${conversationId}`).emit('receipt:read', {
    conversationId,
    userId: req.user!.id,
    readAt: new Date().toISOString(),
  });
  res.json({ ok: true });
});

router.post('/conversations/:id/messages', requireAuth, async (req: AuthedRequest, res: Response) => {
  const conversationId = String(req.params.id);
  const member = await prisma.conversationMember.findUnique({
    where: { conversationId_userId: { conversationId, userId: req.user!.id } },
    include: { conversation: true },
  });
  if (!member) {
    res.status(403).json({ error: 'Access denied to this conversation.' });
    return;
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
      msgType: String(msgType),
      pollDataJson,
      expiresAt,
    },
    include: {
      sender: { include: { profile: true } },
      replyTo: { include: { sender: { include: { profile: true } } } },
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
});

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
  async (req: AuthedRequest, res: Response) => {
    const conversationId = String(req.params.id);
    const member = await prisma.conversationMember.findUnique({
      where: { conversationId_userId: { conversationId, userId: req.user!.id } },
      include: { conversation: true },
    });
    if (!member) {
      res.status(403).json({ error: 'Not a conversation member.' });
      return;
    }
    const file = req.file;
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
            durationSec: Number(req.body?.durationSec) || 0,
          },
        },
      },
      include: {
        sender: { include: { profile: true } },
        attachments: true,
        reactions: true,
      },
    });

    await prisma.conversation.updateMany({ where: { id: conversationId }, data: { updatedAt: new Date() } });
    getIO()?.to(`conv:${conversationId}`).emit('message:new', { conversationId, message });
    res.status(201).json({ message });
  }
);

router.patch('/messages/:messageId', requireAuth, async (req: AuthedRequest, res: Response) => {
  const msg = await prisma.message.findUnique({ where: { id: String(req.params.messageId) } });
  if (!msg || msg.senderId !== req.user!.id) {
    res.status(404).json({ error: 'Message not found or forbidden.' });
    return;
  }
  const updated = await prisma.message.update({
    where: { id: msg.id },
    data: { content: String(req.body?.content || '').slice(0, 4000), isEdited: true },
    include: { sender: { include: { profile: true } }, attachments: true, reactions: true },
  });
  getIO()?.to(`conv:${msg.conversationId}`).emit('message:updated', { conversationId: msg.conversationId, message: updated });
  res.json({ message: updated });
});

router.delete('/messages/:messageId', requireAuth, async (req: AuthedRequest, res: Response) => {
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
});

router.post('/messages/:messageId/pin', requireAuth, async (req: AuthedRequest, res: Response) => {
  const msg = await prisma.message.findUnique({ where: { id: String(req.params.messageId) } });
  if (!msg) {
    res.status(404).json({ error: 'Message not found.' });
    return;
  }
  const updated = await prisma.message.update({
    where: { id: msg.id },
    data: { isPinned: !msg.isPinned },
  });
  getIO()?.to(`conv:${msg.conversationId}`).emit('message:updated', { conversationId: msg.conversationId, message: updated });
  res.json({ isPinned: updated.isPinned });
});

router.post('/messages/:messageId/react', requireAuth, async (req: AuthedRequest, res: Response) => {
  const messageId = String(req.params.messageId);
  const emoji = String(req.body?.emoji || '👍').slice(0, 8);
  const msg = await prisma.message.findUnique({ where: { id: messageId } });
  if (!msg) {
    res.status(404).json({ error: 'Message not found.' });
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
});

router.post('/messages/:messageId/poll-vote', requireAuth, async (req: AuthedRequest, res: Response) => {
  const msg = await prisma.message.findUnique({ where: { id: String(req.params.messageId) } });
  if (!msg || !msg.pollDataJson) {
    res.status(404).json({ error: 'Poll not found.' });
    return;
  }
  const optionId = String(req.body?.optionId || '');
  const poll = JSON.parse(msg.pollDataJson) as {
    question: string;
    options: { id: string; label: string; voterIds: string[] }[];
  };
  poll.options = poll.options.map((opt) => {
    const filtered = opt.voterIds.filter((uid) => uid !== req.user!.id);
    return opt.id === optionId ? { ...opt, voterIds: [...filtered, req.user!.id] } : { ...opt, voterIds: filtered };
  });
  const updated = await prisma.message.update({
    where: { id: msg.id },
    data: { pollDataJson: JSON.stringify(poll) },
    include: { sender: { include: { profile: true } }, attachments: true, reactions: true },
  });
  getIO()?.to(`conv:${msg.conversationId}`).emit('message:updated', { conversationId: msg.conversationId, message: updated });
  res.json({ message: updated });
});

router.patch('/conversations/:id/preferences', requireAuth, async (req: AuthedRequest, res: Response) => {
  const conversationId = String(req.params.id);
  const { isPinned, isMuted, isArchived, themeColor, disappearingTtlSec, title } = req.body || {};

  const member = await prisma.conversationMember.findUnique({
    where: { conversationId_userId: { conversationId, userId: req.user!.id } },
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
    await prisma.conversation.updateMany({
      where: { id: conversationId },
      data: {
        ...(themeColor ? { themeColor: String(themeColor) } : {}),
        ...(disappearingTtlSec !== undefined ? { disappearingTtlSec: disappearingTtlSec ? Number(disappearingTtlSec) : null } : {}),
        ...(title ? { title: String(title).slice(0, 80) } : {}),
      },
    });
  }
  res.json({ ok: true });
});

router.post('/conversations/:id/members', requireAuth, async (req: AuthedRequest, res: Response) => {
  const conversationId = String(req.params.id);
  const { userId: targetId, role } = req.body || {};
  const myMembership = await prisma.conversationMember.findUnique({
    where: { conversationId_userId: { conversationId, userId: req.user!.id } },
  });
  if (!myMembership || !['OWNER', 'ADMIN'].includes(myMembership.role)) {
    res.status(403).json({ error: 'Only group admins can manage members.' });
    return;
  }
  await prisma.conversationMember.upsert({
    where: { conversationId_userId: { conversationId, userId: String(targetId) } },
    update: { role: role && ['ADMIN', 'MEMBER'].includes(role) ? role : 'MEMBER' },
    create: { conversationId, userId: String(targetId), role: 'MEMBER' },
  });
  res.json({ ok: true });
});

router.delete('/conversations/:id/members/:targetId', requireAuth, async (req: AuthedRequest, res: Response) => {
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
});

router.get('/calls/history', requireAuth, async (req: AuthedRequest, res: Response) => {
  const calls = await prisma.callRecord.findMany({
    where: { conversation: { members: { some: { userId: req.user!.id } } } },
    include: {
      caller: { include: { profile: true } },
      conversation: { select: { id: true, title: true, isGroup: true } },
    },
    orderBy: { startedAt: 'desc' },
    take: 30,
  });
  res.json({ calls });
});

export default router;
