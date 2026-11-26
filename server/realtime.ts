import { Server as HttpServer } from 'http';
import { Server as SocketIOServer, Socket } from 'socket.io';
import { prisma } from './db.js';
import { SESSION_COOKIE_NAME, hashToken, parseCookieHeader } from './security.js';

interface SocketUser {
  id: string;
  username: string;
  displayName: string;
  avatarUrl: string;
}

const onlineUsers = new Map<string, Set<string>>(); // userId -> Set<socketId>

let ioInstance: SocketIOServer | null = null;

export function getIO(): SocketIOServer | null {
  return ioInstance;
}

export function isUserOnline(userId: string): boolean {
  const sockets = onlineUsers.get(userId);
  return Boolean(sockets && sockets.size > 0);
}

export function emitToUser(userId: string, event: string, payload: unknown): void {
  ioInstance?.to(`user:${userId}`).emit(event, payload);
}

export function joinUsersToConversation(userIds: string[], conversationId: string): void {
  if (!ioInstance || !conversationId || userIds.length === 0) return;
  const userRooms = userIds.map((id) => `user:${id}`);
  ioInstance.in(userRooms).socketsJoin(`conv:${conversationId}`);
}

export function getAllowedOrigins(): string[] {
  const list = new Set<string>();
  const raw = [process.env.APP_URL, process.env.CORS_ORIGIN].filter(Boolean).join(',');
  for (const part of raw.split(',')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    try {
      list.add(new URL(trimmed).origin);
    } catch {
      // Ignore malformed origin entries
    }
  }
  return Array.from(list);
}

export function setupRealtime(httpServer: HttpServer): SocketIOServer {
  const allowedOrigins = getAllowedOrigins();
  const isProd = process.env.NODE_ENV === 'production';

  const io = new SocketIOServer(httpServer, {
    allowRequest: (req, callback) => {
      const origin = req.headers.origin;
      if (!origin) return callback(null, true);
      const host = (req.headers['x-forwarded-host'] as string) || req.headers.host || '';
      let isSameHost = false;
      try {
        isSameHost = new URL(origin).host === host;
      } catch {
        isSameHost = false;
      }
      const isAllowed =
        isSameHost ||
        allowedOrigins.includes(origin) ||
        (!isProd && (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin) || allowedOrigins.length === 0));
      if (isAllowed) {
        return callback(null, true);
      }
      return callback('Origin not allowed by WebSocket policy', false);
    },
    cors: {
      origin: true,
      credentials: true,
    },
    transports: ['websocket', 'polling'],
  });

  ioInstance = io;

  io.use(async (socket, next) => {
    try {
      const cookies = parseCookieHeader(socket.handshake.headers.cookie || '');
      const token =
        (typeof socket.handshake.auth?.token === 'string' && socket.handshake.auth.token) ||
        cookies[SESSION_COOKIE_NAME] ||
        '';
      if (!token) {
        return next(new Error('Unauthorized'));
      }
      const tokenHash = hashToken(token);
      const session = await prisma.session.findUnique({
        where: { tokenHash },
        include: { user: { include: { profile: true, settings: true } } },
      });
      if (
        !session ||
        session.expiresAt < new Date() ||
        session.user.isSuspended ||
        session.user.isDeactivated ||
        session.user.passwordHash.startsWith('!') ||
        (isProd && session.user.isDevAccount)
      ) {
        return next(new Error('Invalid session'));
      }
      (socket as Socket & { userData?: SocketUser }).userData = {
        id: session.user.id,
        username: session.user.username,
        displayName: session.user.profile?.displayName || session.user.username,
        avatarUrl: session.user.profile?.avatarUrl || '',
      };
      next();
    } catch {
      next(new Error('Authentication error'));
    }
  });

  async function canSignalPeer(callId: string, senderId: string, targetUserId: string): Promise<boolean> {
    if (!callId || !targetUserId || targetUserId === senderId) return false;
    const call = await prisma.callRecord.findUnique({
      where: { id: callId },
      select: { conversationId: true, status: true },
    });
    if (!call || ['ENDED', 'MISSED', 'REJECTED'].includes(call.status)) return false;
    const members = await prisma.conversationMember.findMany({
      where: {
        conversationId: call.conversationId,
        userId: { in: [senderId, targetUserId] },
      },
      select: { userId: true },
    });
    return members.length === 2;
  }

  io.on('connection', async (rawSocket) => {
    const socket = rawSocket as Socket & { userData: SocketUser };
    const user = socket.userData;
    if (!user) {
      socket.disconnect();
      return;
    }

    socket.join(`user:${user.id}`);

    // Track presence
    const set = onlineUsers.get(user.id) ?? new Set<string>();
    const wasOffline = set.size === 0;
    set.add(socket.id);
    onlineUsers.set(user.id, set);

    if (wasOffline) {
      const settings = await prisma.userSettings.findUnique({ where: { userId: user.id } });
      if (settings?.showOnlineStatus !== false) {
        await prisma.user
          .updateMany({ where: { id: user.id }, data: { isOnline: true, lastActiveAt: new Date() } })
          .catch(() => {});
        io.emit('presence:update', { userId: user.id, isOnline: true, lastActiveAt: new Date().toISOString() });
      }
    }

    // Join user's existing conversations automatically
    const memberships = await prisma.conversationMember.findMany({
      where: { userId: user.id },
      select: { conversationId: true },
    });
    for (const m of memberships) {
      socket.join(`conv:${m.conversationId}`);
    }

    const activeTypingConvs = new Set<string>();

    const ensureConversationRoom = async (conversationId: string): Promise<boolean> => {
      if (!conversationId) return false;
      const room = `conv:${conversationId}`;
      if (socket.rooms.has(room)) return true;
      const member = await prisma.conversationMember.findUnique({
        where: { conversationId_userId: { conversationId, userId: user.id } },
        select: { id: true },
      });
      if (!member) return false;
      await socket.join(room);
      return true;
    };

    socket.on('conversation:join', async (conversationId: string) => {
      if (typeof conversationId !== 'string' || !conversationId) return;
      await ensureConversationRoom(conversationId);
    });

    socket.on('typing:start', async (payload: { conversationId?: string } | undefined) => {
      const conversationId = typeof payload?.conversationId === 'string' ? payload.conversationId : '';
      if (!(await ensureConversationRoom(conversationId))) return;
      activeTypingConvs.add(conversationId);
      socket.to(`conv:${conversationId}`).emit('typing:update', {
        conversationId,
        userId: user.id,
        username: user.username,
        displayName: user.displayName,
        isTyping: true,
      });
    });

    socket.on('typing:stop', async (payload: { conversationId?: string } | undefined) => {
      const conversationId = typeof payload?.conversationId === 'string' ? payload.conversationId : '';
      if (!conversationId) return;
      const wasActive = activeTypingConvs.delete(conversationId);
      if (!wasActive && !socket.rooms.has(`conv:${conversationId}`)) return;
      socket.to(`conv:${conversationId}`).emit('typing:update', {
        conversationId,
        userId: user.id,
        username: user.username,
        displayName: user.displayName,
        isTyping: false,
      });
    });

    socket.on('message_read', async (payload: { conversationId?: string } | undefined) => {
      const conversationId = typeof payload?.conversationId === 'string' ? payload.conversationId : '';
      if (!(await ensureConversationRoom(conversationId))) return;
      const readAt = new Date();
      await prisma.conversationMember
        .updateMany({
          where: { conversationId, userId: user.id },
          data: { lastReadAt: readAt, isRequest: false },
        })
        .catch(() => {});
      const receiptPayload = {
        conversationId,
        userId: user.id,
        readAt: readAt.toISOString(),
      };
      io.to(`conv:${conversationId}`).emit('message_read', receiptPayload);
      io.to(`conv:${conversationId}`).emit('receipt:read', receiptPayload);
    });

    socket.on('channel:join', async (channelId: string) => {
      if (!channelId) return;
      const chan = await prisma.channel.findUnique({ where: { id: channelId } });
      if (!chan) return;
      const member = await prisma.communityMember.findUnique({
        where: { communityId_userId: { communityId: chan.communityId, userId: user.id } },
      });
      if (member) {
        socket.join(`channel:${channelId}`);
      }
    });

    socket.on('live:join', async (streamId: string) => {
      if (!streamId) return;
      const stream = await prisma.liveStream.findFirst({ where: { id: streamId, isActive: true } });
      if (stream) {
        socket.join(`live:${streamId}`);
      }
    });

    // WebRTC Calling Signaling
    socket.on(
      'call:initiate',
      async ({ conversationId, callType }: { conversationId: string; callType: 'VOICE' | 'VIDEO' }) => {
        if (!conversationId) return;
        const member = await prisma.conversationMember.findUnique({
          where: { conversationId_userId: { conversationId, userId: user.id } },
        });
        if (!member) return;

        const callRecord = await prisma.callRecord.create({
          data: {
            conversationId,
            callerId: user.id,
            callType: callType === 'VIDEO' ? 'VIDEO' : 'VOICE',
            status: 'RINGING',
          },
        });

        const members = await prisma.conversationMember.findMany({
          where: { conversationId, userId: { not: user.id } },
        });

        for (const m of members) {
          emitToUser(m.userId, 'call:incoming', {
            callId: callRecord.id,
            conversationId,
            callType: callRecord.callType,
            caller: user,
          });
          await prisma.notification.create({
            data: {
              recipientId: m.userId,
              actorId: user.id,
              type: 'CALL',
              title: `Incoming ${callRecord.callType.toLowerCase()} call`,
              body: `${user.displayName} is calling you`,
              linkUrl: '/messages',
            },
          });
        }
        socket.emit('call:created', { callId: callRecord.id, conversationId, callType: callRecord.callType });
      }
    );

    socket.on('call:accept', async ({ callId, conversationId }: { callId: string; conversationId: string }) => {
      if (!callId || !conversationId) return;
      const member = await prisma.conversationMember.findUnique({
        where: { conversationId_userId: { conversationId, userId: user.id } },
      });
      if (!member) return;
      await prisma.callRecord
        .updateMany({ where: { id: callId, conversationId }, data: { status: 'ACTIVE' } })
        .catch(() => {});
      socket.to(`conv:${conversationId}`).emit('call:accepted', { callId, conversationId, userId: user.id, user });
    });

    socket.on('call:reject', async ({ callId, conversationId }: { callId: string; conversationId: string }) => {
      if (!callId || !conversationId) return;
      const member = await prisma.conversationMember.findUnique({
        where: { conversationId_userId: { conversationId, userId: user.id } },
      });
      if (!member) return;
      await prisma.callRecord
        .updateMany({ where: { id: callId, conversationId }, data: { status: 'REJECTED', endedAt: new Date() } })
        .catch(() => {});
      socket.to(`conv:${conversationId}`).emit('call:rejected', { callId, conversationId, userId: user.id });
    });

    socket.on(
      'call:end',
      async ({ callId, conversationId, durationSec }: { callId: string; conversationId: string; durationSec?: number }) => {
        if (!callId || !conversationId) return;
        const member = await prisma.conversationMember.findUnique({
          where: { conversationId_userId: { conversationId, userId: user.id } },
        });
        if (!member) return;
        const existing = await prisma.callRecord.findFirst({ where: { id: callId, conversationId } });
        if (!existing) return;
        const cleanDuration = Math.max(0, Number(durationSec) || 0);
        const nextStatus = existing.status === 'RINGING' && cleanDuration === 0 ? 'MISSED' : 'ENDED';
        await prisma.callRecord
          .updateMany({
            where: { id: callId, conversationId },
            data: { status: nextStatus, endedAt: new Date(), durationSec: cleanDuration },
          })
          .catch(() => {});
        io.to(`conv:${conversationId}`).emit('call:ended', {
          callId,
          conversationId,
          endedBy: user.id,
          status: nextStatus,
        });
      }
    );

    socket.on('webrtc:offer', async ({ targetUserId, callId, offer }: { targetUserId: string; callId: string; offer: unknown }) => {
      if (await canSignalPeer(callId, user.id, targetUserId)) {
        emitToUser(targetUserId, 'webrtc:offer', { fromUserId: user.id, callId, offer });
      }
    });

    socket.on('webrtc:answer', async ({ targetUserId, callId, answer }: { targetUserId: string; callId: string; answer: unknown }) => {
      if (await canSignalPeer(callId, user.id, targetUserId)) {
        emitToUser(targetUserId, 'webrtc:answer', { fromUserId: user.id, callId, answer });
      }
    });

    socket.on(
      'webrtc:ice-candidate',
      async ({ targetUserId, callId, candidate }: { targetUserId: string; callId: string; candidate: unknown }) => {
        if (await canSignalPeer(callId, user.id, targetUserId)) {
          emitToUser(targetUserId, 'webrtc:ice-candidate', { fromUserId: user.id, callId, candidate });
        }
      }
    );

    socket.on('disconnect', async () => {
      if (activeTypingConvs.size > 0) {
        for (const conversationId of activeTypingConvs) {
          socket.to(`conv:${conversationId}`).emit('typing:update', {
            conversationId,
            userId: user.id,
            username: user.username,
            displayName: user.displayName,
            isTyping: false,
          });
        }
        activeTypingConvs.clear();
      }

      const userSockets = onlineUsers.get(user.id);
      if (userSockets) {
        userSockets.delete(socket.id);
        if (userSockets.size === 0) {
          onlineUsers.delete(user.id);
          await prisma.user
            .updateMany({ where: { id: user.id }, data: { isOnline: false, lastActiveAt: new Date() } })
            .catch(() => {});
          io.emit('presence:update', { userId: user.id, isOnline: false, lastActiveAt: new Date().toISOString() });
        }
      }
    });
  });

  return io;
}
