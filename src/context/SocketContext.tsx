import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { io, Socket } from 'socket.io-client';
import { useAuth } from './AuthContext';

export interface IncomingCallPayload {
  callId: string;
  conversationId: string;
  callType: 'VOICE' | 'VIDEO';
  caller: { id: string; username: string; displayName: string; avatarUrl: string };
}

export interface ActiveCallSession {
  callId?: string;
  conversationId: string;
  callType: 'VOICE' | 'VIDEO';
  peerUserId: string;
  peerName: string;
  peerAvatar: string;
  isCaller: boolean;
  status: 'RINGING' | 'CONNECTED';
}

export interface TypingParticipant {
  userId: string;
  username: string;
  displayName: string;
  updatedAt: number;
}

interface TypingUpdatePayload {
  conversationId: string;
  userId: string;
  username?: string;
  displayName?: string;
  isTyping: boolean;
}

interface ReadReceiptPayload {
  conversationId: string;
  userId: string;
  readAt: string;
}

interface SocketContextValue {
  socket: Socket | null;
  onlineMap: Record<string, boolean>;
  typingUsersByConv: Record<string, TypingParticipant[]>;
  readReceiptsByConv: Record<string, Record<string, string>>;
  incomingCall: IncomingCallPayload | null;
  activeCall: ActiveCallSession | null;
  setIncomingCall: React.Dispatch<React.SetStateAction<IncomingCallPayload | null>>;
  setActiveCall: React.Dispatch<React.SetStateAction<ActiveCallSession | null>>;
  startOutgoingCall: (session: Omit<ActiveCallSession, 'isCaller' | 'status'>) => void;
  joinConversation: (conversationId: string) => void;
  sendTypingStart: (conversationId: string) => void;
  sendTypingStop: (conversationId: string) => void;
  emitMessageRead: (conversationId: string) => void;
  getTypingIndicatorText: (conversationId: string) => string | null;
}

const TYPING_EMIT_THROTTLE_MS = 1500;
const TYPING_IDLE_STOP_MS = 2500;
const TYPING_REMOTE_EXPIRY_MS = 4500;

const SocketContext = createContext<SocketContextValue | null>(null);

export function SocketProvider({ children }: { children: React.ReactNode }) {
  const { token, user, refreshUser } = useAuth();
  const [socket, setSocket] = useState<Socket | null>(null);
  const [onlineMap, setOnlineMap] = useState<Record<string, boolean>>({});
  const [typingUsersByConv, setTypingUsersByConv] = useState<Record<string, TypingParticipant[]>>({});
  const [readReceiptsByConv, setReadReceiptsByConv] = useState<Record<string, Record<string, string>>>({});
  const [incomingCall, setIncomingCall] = useState<IncomingCallPayload | null>(null);
  const [activeCall, setActiveCall] = useState<ActiveCallSession | null>(null);

  const socketRef = useRef<Socket | null>(null);
  const remoteExpiryTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const outboundTypingRef = useRef<Map<string, { lastSentAt: number; stopTimer: ReturnType<typeof setTimeout> | null }>>(
    new Map()
  );

  const clearTypingParticipant = useCallback((conversationId: string, participantUserId: string) => {
    const timerKey = `${conversationId}:${participantUserId}`;
    const existingTimer = remoteExpiryTimersRef.current.get(timerKey);
    if (existingTimer) {
      clearTimeout(existingTimer);
      remoteExpiryTimersRef.current.delete(timerKey);
    }
    setTypingUsersByConv((prev) => {
      const current = prev[conversationId];
      if (!current || !current.some((p) => p.userId === participantUserId)) return prev;
      const nextList = current.filter((p) => p.userId !== participantUserId);
      if (nextList.length === 0) {
        const { [conversationId]: _removed, ...rest } = prev;
        return rest;
      }
      return { ...prev, [conversationId]: nextList };
    });
  }, []);

  const clearAllTypingTimers = useCallback(() => {
    for (const timer of remoteExpiryTimersRef.current.values()) {
      clearTimeout(timer);
    }
    remoteExpiryTimersRef.current.clear();

    for (const entry of outboundTypingRef.current.values()) {
      if (entry.stopTimer) clearTimeout(entry.stopTimer);
    }
    outboundTypingRef.current.clear();
  }, []);

  useEffect(() => {
    if (!token || !user) {
      clearAllTypingTimers();
      setTypingUsersByConv({});
      setReadReceiptsByConv({});
      if (socketRef.current) {
        socketRef.current.disconnect();
        socketRef.current = null;
        setSocket(null);
      }
      return;
    }

    const s = io({
      auth: { token },
      withCredentials: true,
      transports: ['websocket', 'polling'],
      reconnection: true,
    });
    socketRef.current = s;

    s.on('presence:update', (payload: { userId: string; isOnline: boolean }) => {
      setOnlineMap((prev) => ({ ...prev, [payload.userId]: payload.isOnline }));
    });

    s.on('typing:update', (payload: TypingUpdatePayload) => {
      if (!payload?.conversationId || !payload?.userId || payload.userId === user.id) return;

      if (!payload.isTyping) {
        clearTypingParticipant(payload.conversationId, payload.userId);
        return;
      }

      const timerKey = `${payload.conversationId}:${payload.userId}`;
      const existingTimer = remoteExpiryTimersRef.current.get(timerKey);
      if (existingTimer) clearTimeout(existingTimer);

      const expiryTimer = setTimeout(() => {
        clearTypingParticipant(payload.conversationId, payload.userId);
      }, TYPING_REMOTE_EXPIRY_MS);
      remoteExpiryTimersRef.current.set(timerKey, expiryTimer);

      const participant: TypingParticipant = {
        userId: payload.userId,
        username: payload.username || 'user',
        displayName: payload.displayName || payload.username || 'Someone',
        updatedAt: Date.now(),
      };

      setTypingUsersByConv((prev) => {
        const existing = prev[payload.conversationId] || [];
        const filtered = existing.filter((p) => p.userId !== participant.userId);
        return {
          ...prev,
          [payload.conversationId]: [...filtered, participant],
        };
      });
    });

    s.on('message:new', (payload: { conversationId?: string; message?: { senderId?: string } }) => {
      if (payload?.conversationId && payload?.message?.senderId) {
        clearTypingParticipant(payload.conversationId, payload.message.senderId);
      }
    });

    const onReadReceipt = (payload: ReadReceiptPayload) => {
      if (!payload?.conversationId || !payload?.userId || !payload?.readAt) return;
      const nextMs = Date.parse(payload.readAt);
      if (Number.isNaN(nextMs)) return;
      setReadReceiptsByConv((prev) => {
        const convMap = prev[payload.conversationId] || {};
        const existingIso = convMap[payload.userId];
        if (existingIso && Date.parse(existingIso) >= nextMs) {
          return prev;
        }
        return {
          ...prev,
          [payload.conversationId]: {
            ...convMap,
            [payload.userId]: payload.readAt,
          },
        };
      });
      if (payload.userId === user.id) {
        void refreshUser();
      }
    };

    s.on('message_read', onReadReceipt);
    s.on('receipt:read', onReadReceipt);

    s.on('notification:new', () => {
      void refreshUser();
    });

    s.on('call:incoming', (payload: IncomingCallPayload) => {
      setIncomingCall(payload);
    });

    s.on('call:created', (payload: { callId: string }) => {
      setActiveCall((prev) => (prev ? { ...prev, callId: payload.callId } : prev));
    });

    s.on('call:accepted', () => {
      setActiveCall((prev) => (prev ? { ...prev, status: 'CONNECTED' } : prev));
    });

    s.on('call:rejected', () => {
      setActiveCall(null);
      setIncomingCall(null);
    });

    s.on('call:ended', () => {
      setActiveCall(null);
      setIncomingCall(null);
    });

    setSocket(s);

    return () => {
      clearAllTypingTimers();
      setTypingUsersByConv({});
      setReadReceiptsByConv({});
      s.disconnect();
      if (socketRef.current === s) {
        socketRef.current = null;
      }
      setSocket(null);
    };
  }, [token, user?.id, clearTypingParticipant, clearAllTypingTimers]);

  const joinConversation = useCallback((conversationId: string) => {
    if (!conversationId || !socketRef.current) return;
    socketRef.current.emit('conversation:join', conversationId);
  }, []);

  const emitMessageRead = useCallback((conversationId: string) => {
    if (!conversationId || !socketRef.current) return;
    socketRef.current.emit('message_read', { conversationId });
  }, []);

  const sendTypingStop = useCallback((conversationId: string) => {
    if (!conversationId) return;
    const entry = outboundTypingRef.current.get(conversationId);
    if (!entry) return;
    if (entry.stopTimer) clearTimeout(entry.stopTimer);
    outboundTypingRef.current.delete(conversationId);
    socketRef.current?.emit('typing:stop', { conversationId });
  }, []);

  const sendTypingStart = useCallback(
    (conversationId: string) => {
      if (!conversationId || !socketRef.current) return;
      const now = Date.now();
      const existing = outboundTypingRef.current.get(conversationId);
      if (existing?.stopTimer) {
        clearTimeout(existing.stopTimer);
      }

      const stopTimer = setTimeout(() => {
        sendTypingStop(conversationId);
      }, TYPING_IDLE_STOP_MS);

      const shouldEmitStart = !existing || now - existing.lastSentAt >= TYPING_EMIT_THROTTLE_MS;
      outboundTypingRef.current.set(conversationId, {
        lastSentAt: shouldEmitStart ? now : existing.lastSentAt,
        stopTimer,
      });

      if (shouldEmitStart) {
        socketRef.current.emit('typing:start', { conversationId });
      }
    },
    [sendTypingStop]
  );

  const getTypingIndicatorText = useCallback(
    (conversationId: string): string | null => {
      const active = typingUsersByConv[conversationId];
      if (!active || active.length === 0) return null;
      if (active.length === 1) return `${active[0].displayName} is typing...`;
      if (active.length === 2) return `${active[0].displayName} and ${active[1].displayName} are typing...`;
      return `${active[0].displayName} and ${active.length - 1} others are typing...`;
    },
    [typingUsersByConv]
  );

  const startOutgoingCall = useCallback((session: Omit<ActiveCallSession, 'isCaller' | 'status'>) => {
    if (!socketRef.current) return;
    setActiveCall({ ...session, isCaller: true, status: 'RINGING' });
    socketRef.current.emit('call:initiate', {
      conversationId: session.conversationId,
      callType: session.callType,
    });
  }, []);

  return (
    <SocketContext.Provider
      value={{
        socket,
        onlineMap,
        typingUsersByConv,
        readReceiptsByConv,
        incomingCall,
        activeCall,
        setIncomingCall,
        setActiveCall,
        startOutgoingCall,
        joinConversation,
        sendTypingStart,
        sendTypingStop,
        emitMessageRead,
        getTypingIndicatorText,
      }}
    >
      {children}
    </SocketContext.Provider>
  );
}

export function useSocket() {
  const ctx = useContext(SocketContext);
  if (!ctx) throw new Error('useSocket must be used inside SocketProvider');
  return ctx;
}
