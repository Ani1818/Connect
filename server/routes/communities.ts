import crypto from 'crypto';
import { Router, Response } from 'express';
import { prisma } from '../db.js';
import { asyncHandler, AuthedRequest, optionalAuth, PUBLIC_USER_SELECT, requireAuth } from '../middleware.js';
import { getIO } from '../realtime.js';
import { safeJsonParse } from '../security.js';

const router = Router();

router.get('/', optionalAuth, asyncHandler(async (req: AuthedRequest, res: Response) => {
  const q = String(req.query.q || '').trim();
  const viewerId = req.user?.id;
  const communities = await prisma.community.findMany({
    where: {
      OR: [
        { isPublic: true },
        ...(viewerId ? [{ members: { some: { userId: viewerId } } }] : []),
      ],
      ...(q ? { AND: [{ OR: [{ name: { contains: q } }, { description: { contains: q } }] }] } : {}),
    },
    include: {
      _count: { select: { members: true, channels: true, events: true } },
      members: viewerId ? { where: { userId: viewerId } } : false,
    },
    orderBy: { members: { _count: 'desc' } },
  });

  res.json({
    communities: communities.map((c) => ({
      ...c,
      counts: c._count,
      isMember: Array.isArray(c.members) && c.members.length > 0,
      myRole: Array.isArray(c.members) && c.members[0] ? c.members[0].role : null,
    })),
  });
}));

router.post('/', requireAuth, asyncHandler(async (req: AuthedRequest, res: Response) => {
  const { name, description = '', rules = '', isPublic = true } = req.body || {};
  if (!name || String(name).trim().length < 2) {
    res.status(400).json({ error: 'Community name must be at least 2 characters.' });
    return;
  }
  const baseSlug = String(name)
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');
  const slug = `${baseSlug || 'community'}-${crypto.randomBytes(2).toString('hex')}`;
  const inviteCode = crypto.randomBytes(4).toString('hex');

  const community = await prisma.community.create({
    data: {
      name: String(name).trim().slice(0, 60),
      slug,
      description: String(description).slice(0, 400),
      rules: String(rules).slice(0, 1000) || '1. Be respectful.\n2. Stay on topic.',
      isPublic: Boolean(isPublic),
      inviteCode,
      ownerId: req.user!.id,
      members: { create: { userId: req.user!.id, role: 'OWNER' } },
      channels: {
        create: [
          { name: 'announcements', description: 'Community updates', type: 'ANNOUNCEMENT', position: 0 },
          { name: 'general', description: 'Main conversation channel', type: 'TEXT', position: 1 },
          { name: 'voice-lounge', description: 'Drop-in voice room', type: 'VOICE', position: 2 },
        ],
      },
    },
    include: { channels: true, _count: { select: { members: true, channels: true } } },
  });

  res.status(201).json({ community });
}));

router.get('/:id', optionalAuth, asyncHandler(async (req: AuthedRequest, res: Response) => {
  const id = String(req.params.id);
  const viewerId = req.user?.id;
  const community = await prisma.community.findUnique({
    where: { id },
    include: {
      channels: { orderBy: { position: 'asc' } },
      members: {
        include: { user: { select: PUBLIC_USER_SELECT } },
        orderBy: { joinedAt: 'asc' },
      },
      events: { orderBy: { startsAt: 'asc' } },
    },
  });
  if (!community) {
    res.status(404).json({ error: 'Community not found.' });
    return;
  }
  const myMembership = viewerId ? community.members.find((m) => m.userId === viewerId) : null;
  if (!community.isPublic && !myMembership) {
    res.status(403).json({ error: 'This is a private community. Join via invite link.' });
    return;
  }
  res.json({
    community: {
      ...community,
      isMember: Boolean(myMembership),
      myRole: myMembership?.role || null,
    },
  });
}));

router.post('/join/:inviteCode', requireAuth, asyncHandler(async (req: AuthedRequest, res: Response) => {
  const community = await prisma.community.findUnique({ where: { inviteCode: String(req.params.inviteCode) } });
  if (!community) {
    res.status(404).json({ error: 'Invalid invite code.' });
    return;
  }
  await prisma.communityMember.upsert({
    where: { communityId_userId: { communityId: community.id, userId: req.user!.id } },
    update: {},
    create: { communityId: community.id, userId: req.user!.id, role: 'MEMBER' },
  });
  res.json({ communityId: community.id });
}));

router.post('/:id/join', requireAuth, asyncHandler(async (req: AuthedRequest, res: Response) => {
  const communityId = String(req.params.id);
  const community = await prisma.community.findUnique({ where: { id: communityId } });
  if (!community || !community.isPublic) {
    res.status(403).json({ error: 'Community cannot be joined directly.' });
    return;
  }
  await prisma.communityMember.upsert({
    where: { communityId_userId: { communityId, userId: req.user!.id } },
    update: {},
    create: { communityId, userId: req.user!.id, role: 'MEMBER' },
  });
  res.json({ joined: true });
}));

router.post('/:id/leave', requireAuth, asyncHandler(async (req: AuthedRequest, res: Response) => {
  const communityId = String(req.params.id);
  const community = await prisma.community.findUnique({ where: { id: communityId } });
  if (community?.ownerId === req.user!.id) {
    res.status(400).json({ error: 'Community owner cannot leave without transferring ownership.' });
    return;
  }
  await prisma.communityMember.deleteMany({ where: { communityId, userId: req.user!.id } });
  res.json({ joined: false });
}));

router.post('/:id/channels', requireAuth, asyncHandler(async (req: AuthedRequest, res: Response) => {
  const communityId = String(req.params.id);
  const member = await prisma.communityMember.findUnique({
    where: { communityId_userId: { communityId, userId: req.user!.id } },
  });
  if (!member || !['OWNER', 'MODERATOR'].includes(member.role)) {
    res.status(403).json({ error: 'Only owners or moderators can create channels.' });
    return;
  }
  const { name, description = '', type = 'TEXT' } = req.body || {};
  const cleanName = String(name || '').trim().toLowerCase().replace(/[^a-z0-9-]/g, '-');
  if (!cleanName) {
    res.status(400).json({ error: 'Channel name is required.' });
    return;
  }
  const count = await prisma.channel.count({ where: { communityId } });
  const channel = await prisma.channel.create({
    data: {
      communityId,
      name: cleanName.slice(0, 40),
      description: String(description).slice(0, 160),
      type: ['TEXT', 'ANNOUNCEMENT', 'VOICE', 'DISCUSSION'].includes(String(type)) ? String(type) : 'TEXT',
      position: count,
    },
  });
  res.status(201).json({ channel });
}));

router.get('/channels/:channelId/messages', requireAuth, asyncHandler(async (req: AuthedRequest, res: Response) => {
  const channelId = String(req.params.channelId);
  const channel = await prisma.channel.findUnique({ where: { id: channelId }, include: { community: true } });
  if (!channel) {
    res.status(404).json({ error: 'Channel not found.' });
    return;
  }
  const member = await prisma.communityMember.findUnique({
    where: { communityId_userId: { communityId: channel.communityId, userId: req.user!.id } },
  });
  if (!channel.community.isPublic && !member) {
    res.status(403).json({ error: 'Join community to view channel messages.' });
    return;
  }
  const messages = await prisma.channelMessage.findMany({
    where: { channelId },
    include: { author: { select: PUBLIC_USER_SELECT } },
    orderBy: { createdAt: 'asc' },
    take: 100,
  });
  res.json({ messages });
}));

router.post('/channels/:channelId/messages', requireAuth, asyncHandler(async (req: AuthedRequest, res: Response) => {
  const channelId = String(req.params.channelId);
  const channel = await prisma.channel.findUnique({ where: { id: channelId } });
  if (!channel) {
    res.status(404).json({ error: 'Channel not found.' });
    return;
  }
  const member = await prisma.communityMember.findUnique({
    where: { communityId_userId: { communityId: channel.communityId, userId: req.user!.id } },
  });
  if (!member) {
    res.status(403).json({ error: 'Join the community before posting.' });
    return;
  }
  if (channel.type === 'ANNOUNCEMENT' && !['OWNER', 'MODERATOR'].includes(member.role)) {
    res.status(403).json({ error: 'Only owners and moderators can post in announcement channels.' });
    return;
  }
  const { content = '', pollQuestion, pollOptions } = req.body || {};
  let pollJson: string | null = null;
  if (pollQuestion && Array.isArray(pollOptions)) {
    pollJson = JSON.stringify({
      question: String(pollQuestion).slice(0, 160),
      options: pollOptions
        .filter((o: unknown) => typeof o === 'string' && o.trim())
        .slice(0, 5)
        .map((label: string, idx: number) => ({ id: `copt${idx}`, label: label.trim(), voterIds: [] })),
    });
  }
  if (!String(content).trim() && !pollJson) {
    res.status(400).json({ error: 'Message cannot be empty.' });
    return;
  }
  const message = await prisma.channelMessage.create({
    data: {
      channelId,
      authorId: req.user!.id,
      content: String(content).slice(0, 2000),
      pollJson,
    },
    include: { author: { select: PUBLIC_USER_SELECT } },
  });
  getIO()?.to(`channel:${channelId}`).emit('channel:message', { channelId, message });
  res.status(201).json({ message });
}));

router.post('/channel-messages/:msgId/pin', requireAuth, asyncHandler(async (req: AuthedRequest, res: Response) => {
  const msg = await prisma.channelMessage.findUnique({
    where: { id: String(req.params.msgId) },
    include: { channel: true },
  });
  if (!msg) {
    res.status(404).json({ error: 'Message not found.' });
    return;
  }
  const member = await prisma.communityMember.findUnique({
    where: { communityId_userId: { communityId: msg.channel.communityId, userId: req.user!.id } },
  });
  if (!member || !['OWNER', 'MODERATOR'].includes(member.role)) {
    res.status(403).json({ error: 'Moderator permission required.' });
    return;
  }
  const updated = await prisma.channelMessage.update({ where: { id: msg.id }, data: { isPinned: !msg.isPinned } });
  res.json({ isPinned: updated.isPinned });
}));

router.post('/channel-messages/:msgId/vote', requireAuth, asyncHandler(async (req: AuthedRequest, res: Response) => {
  const msg = await prisma.channelMessage.findUnique({
    where: { id: String(req.params.msgId) },
    include: { channel: true },
  });
  if (!msg || !msg.pollJson) {
    res.status(404).json({ error: 'Poll not found.' });
    return;
  }
  const member = await prisma.communityMember.findUnique({
    where: { communityId_userId: { communityId: msg.channel.communityId, userId: req.user!.id } },
  });
  if (!member) {
    res.status(403).json({ error: 'Join the community to vote on channel polls.' });
    return;
  }
  const optionId = String(req.body?.optionId || '');
  const poll = safeJsonParse<{
    question: string;
    options: { id: string; label: string; voterIds: string[] }[];
  } | null>(msg.pollJson, null);
  if (!poll || !Array.isArray(poll.options)) {
    res.status(400).json({ error: 'Malformed poll data.' });
    return;
  }
  poll.options = poll.options.map((opt) => {
    const clean = opt.voterIds.filter((uid) => uid !== req.user!.id);
    return opt.id === optionId ? { ...opt, voterIds: [...clean, req.user!.id] } : { ...opt, voterIds: clean };
  });
  const updated = await prisma.channelMessage.update({
    where: { id: msg.id },
    data: { pollJson: JSON.stringify(poll) },
    include: { author: { select: PUBLIC_USER_SELECT } },
  });
  res.json({ message: updated });
}));

router.post('/:id/events', requireAuth, asyncHandler(async (req: AuthedRequest, res: Response) => {
  const communityId = String(req.params.id);
  const member = await prisma.communityMember.findUnique({
    where: { communityId_userId: { communityId, userId: req.user!.id } },
  });
  if (!member) {
    res.status(403).json({ error: 'Join community first.' });
    return;
  }
  const { title, description = '', startsAt, location = 'Voice Lounge' } = req.body || {};
  if (!title) {
    res.status(400).json({ error: 'Event title required.' });
    return;
  }
  const parsedDate = startsAt ? new Date(String(startsAt)) : new Date(Date.now() + 86400000);
  if (Number.isNaN(parsedDate.getTime())) {
    res.status(400).json({ error: 'Invalid event date.' });
    return;
  }
  const event = await prisma.communityEvent.create({
    data: {
      communityId,
      creatorId: req.user!.id,
      title: String(title).slice(0, 120),
      description: String(description).slice(0, 500),
      startsAt: parsedDate,
      location: String(location).slice(0, 100),
      rsvpUserIdsJson: JSON.stringify([req.user!.id]),
    },
  });
  res.status(201).json({ event });
}));

router.post('/events/:eventId/rsvp', requireAuth, asyncHandler(async (req: AuthedRequest, res: Response) => {
  const ev = await prisma.communityEvent.findUnique({ where: { id: String(req.params.eventId) } });
  if (!ev) {
    res.status(404).json({ error: 'Event not found.' });
    return;
  }
  const member = await prisma.communityMember.findUnique({
    where: { communityId_userId: { communityId: ev.communityId, userId: req.user!.id } },
  });
  if (!member) {
    res.status(403).json({ error: 'Join the community to RSVP to events.' });
    return;
  }
  const list = safeJsonParse<string[]>(ev.rsvpUserIdsJson, []);
  const next = list.includes(req.user!.id) ? list.filter((id) => id !== req.user!.id) : [...list, req.user!.id];
  const updated = await prisma.communityEvent.update({
    where: { id: ev.id },
    data: { rsvpUserIdsJson: JSON.stringify(next) },
  });
  res.json({ event: updated });
}));

router.patch('/:id/members/:targetUserId/role', requireAuth, asyncHandler(async (req: AuthedRequest, res: Response) => {
  const communityId = String(req.params.id);
  const myMembership = await prisma.communityMember.findUnique({
    where: { communityId_userId: { communityId, userId: req.user!.id } },
  });
  if (!myMembership || myMembership.role !== 'OWNER') {
    res.status(403).json({ error: 'Only community owner can change roles.' });
    return;
  }
  const nextRole = req.body?.role === 'MODERATOR' ? 'MODERATOR' : 'MEMBER';
  await prisma.communityMember.updateMany({
    where: { communityId, userId: String(req.params.targetUserId), role: { not: 'OWNER' } },
    data: { role: nextRole },
  });
  res.json({ ok: true });
}));

export default router;
