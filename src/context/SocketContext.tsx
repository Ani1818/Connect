import React, { createContext, useContext, useEffect, useState } from 'react';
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

interface SocketContextValue {
  socket: Socket | null;
  onlineMap: Record<string, boolean>;
  incomingCall: IncomingCallPayload | null;
  activeCall: ActiveCallSession | null;
  setIncomingCall: React.Dispatch<React.SetStateAction<IncomingCallPayload | null>>;
  setActiveCall: React.Dispatch<React.SetStateAction<ActiveCallSession | null>>;
  startOutgoingCall: (session: Omit<ActiveCallSession, 'isCaller' | 'status'>) => void;
}

const SocketContext = createContext<SocketContextValue | null>(null);

export function SocketProvider({ children }: { children: React.ReactNode }) {
  const { token, user, refreshUser } = useAuth();
  const [socket, setSocket] = useState<Socket | null>(null);
  const [onlineMap, setOnlineMap] = useState<Record<string, boolean>>({});
  const [incomingCall, setIncomingCall] = useState<IncomingCallPayload | null>(null);
  const [activeCall, setActiveCall] = useState<ActiveCallSession | null>(null);

  useEffect(() => {
    if (!token || !user) {
      if (socket) {
        socket.disconnect();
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

    s.on('presence:update', (payload: { userId: string; isOnline: boolean }) => {
      setOnlineMap((prev) => ({ ...prev, [payload.userId]: payload.isOnline }));
    });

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
      s.disconnect();
      setSocket(null);
    };
  }, [token, user?.id]);

  const startOutgoingCall = (session: Omit<ActiveCallSession, 'isCaller' | 'status'>) => {
    if (!socket) return;
    setActiveCall({ ...session, isCaller: true, status: 'RINGING' });
    socket.emit('call:initiate', {
      conversationId: session.conversationId,
      callType: session.callType,
    });
  };

  return (
    <SocketContext.Provider
      value={{
        socket,
        onlineMap,
        incomingCall,
        activeCall,
        setIncomingCall,
        setActiveCall,
        startOutgoingCall,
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
