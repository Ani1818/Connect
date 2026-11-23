import { Server as HttpServer } from 'http';
import { Server as SocketIOServer, Socket } from 'socket.io';
import { prisma } from './db.js';
import { hashToken } from './security.js';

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

export function setupRealtime(httpServer: HttpServer): SocketIOServer {
  const io = new SocketIOServer(httpServer, {
    cors: {
      origin: true,
      credentials: true,
    },
    transports: ['websocket', 'polling'],
  });

  ioInstance = io;

  io.use(async (socket, next) => {
    try {
      const token =
        (typeof socket.handshake.auth?.token === 'string' && socket.handshake.auth.token) ||
        (typeof socket.handshake.query?.token === 'string' && socket.handshake.query.token) ||
        '';
      if (!token) {
        return next(new Error('Unauthorized'));
      }
      const tokenHash = hashToken(token);
      const session = await prisma.session.findUnique({
        where: { tokenHash },
        include: { user: { include: { profile: true, settings: true } } },
      });
      if (!session || session.expiresAt < new Date() || session.user.isSuspended || session.user.isDeactivated) {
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
        await prisma.user.updateMany({ where: { id: user.id }, data: { isOnline: true, lastActiveAt: new Date() } }).catch(() => {});
        io.emit('presence:update', { userId: user.id, isOnline: true, lastActiveAt: new Date().toISOString() });
      }
    }

    // Join user's existing conversations & communities automatically
    const memberships = await prisma.conversationMember.findMany({
      where: { userId: user.id },
      select: { conversationId: true },
    });
    for (const m of memberships) {
      socket.join(`conv:${m.conversationId}`);
    }

    socket.on('conversation:join', async (conversationId: string) => {
      if (!conversationId) return;
      const member = await prisma.conversationMember.findUnique({
        where: { conversationId_userId: { conversationId, userId: user.id } },
      });
      if (member) {
        socket.join(`conv:${conversationId}`);
      }
    });

    socket.on('typing:start', ({ conversationId }: { conversationId: string }) => {
      if (!conversationId) return;
      socket.to(`conv:${conversationId}`).emit('typing:update', {
        conversationId,
        userId: user.id,
        username: user.username,
        displayName: user.displayName,
        isTyping: true,
      });
    });

    socket.on('typing:stop', ({ conversationId }: { conversationId: string }) => {
      if (!conversationId) return;
      socket.to(`conv:${conversationId}`).emit('typing:update', {
        conversationId,
        userId: user.id,
        username: user.username,
        displayName: user.displayName,
        isTyping: false,
      });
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

    socket.on('live:join', (streamId: string) => {
      if (!streamId) return;
      socket.join(`live:${streamId}`);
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
      if (!callId) return;
      await prisma.callRecord.updateMany({ where: { id: callId }, data: { status: 'ACTIVE' } }).catch(() => {});
      socket.to(`conv:${conversationId}`).emit('call:accepted', { callId, conversationId, userId: user.id, user });
    });

    socket.on('call:reject', async ({ callId, conversationId }: { callId: string; conversationId: string }) => {
      if (!callId) return;
      await prisma.callRecord
        .updateMany({ where: { id: callId }, data: { status: 'REJECTED', endedAt: new Date() } })
        .catch(() => {});
      socket.to(`conv:${conversationId}`).emit('call:rejected', { callId, conversationId, userId: user.id });
    });

    socket.on('call:end', async ({ callId, conversationId, durationSec }: { callId: string; conversationId: string; durationSec?: number }) => {
      if (!callId) return;
      const existing = await prisma.callRecord.findUnique({ where: { id: callId } });
      const cleanDuration = Math.max(0, Number(durationSec) || 0);
      const nextStatus = existing?.status === 'RINGING' && cleanDuration === 0 ? 'MISSED' : 'ENDED';
      await prisma.callRecord
        .updateMany({
          where: { id: callId },
          data: { status: nextStatus, endedAt: new Date(), durationSec: cleanDuration },
        })
        .catch(() => {});
      io.to(`conv:${conversationId}`).emit('call:ended', { callId, conversationId, endedBy: user.id, status: nextStatus });
    });

    socket.on('webrtc:offer', ({ targetUserId, callId, offer }: { targetUserId: string; callId: string; offer: unknown }) => {
      emitToUser(targetUserId, 'webrtc:offer', { fromUserId: user.id, callId, offer });
    });

    socket.on('webrtc:answer', ({ targetUserId, callId, answer }: { targetUserId: string; callId: string; answer: unknown }) => {
      emitToUser(targetUserId, 'webrtc:answer', { fromUserId: user.id, callId, answer });
    });

    socket.on('webrtc:ice-candidate', ({ targetUserId, callId, candidate }: { targetUserId: string; callId: string; candidate: unknown }) => {
      emitToUser(targetUserId, 'webrtc:ice-candidate', { fromUserId: user.id, callId, candidate });
    });

    socket.on('disconnect', async () => {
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
