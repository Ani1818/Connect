import React, { useEffect, useRef, useState } from 'react';
import { Mic, MicOff, MonitorUp, Phone, PhoneOff, Video, VideoOff } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useSocket } from '../../context/SocketContext';
import { Avatar } from '../ui/Primitives';

const ICE_CONFIG: RTCConfiguration = {
  iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
};

export function CallOverlay() {
  const { user } = useAuth();
  const { socket, incomingCall, setIncomingCall, activeCall, setActiveCall } = useSocket();

  const [muted, setMuted] = useState(false);
  const [camOff, setCamOff] = useState(false);
  const [screenSharing, setScreenSharing] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [mediaNotice, setMediaNotice] = useState('');

  const pcRef = useRef<RTCPeerConnection | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);

  const cleanupMedia = () => {
    localStreamRef.current?.getTracks().forEach((t) => t.stop());
    localStreamRef.current = null;
    pcRef.current?.close();
    pcRef.current = null;
    setScreenSharing(false);
    setElapsedSec(0);
    setMediaNotice('');
  };

  useEffect(() => {
    if (!activeCall || activeCall.status !== 'CONNECTED') return;
    const timer = setInterval(() => setElapsedSec((s) => s + 1), 1000);
    return () => clearInterval(timer);
  }, [activeCall?.status]);

  useEffect(() => {
    if (!activeCall || !socket) {
      cleanupMedia();
      return;
    }

    let cancelled = false;

    const initPeer = async () => {
      const pc = new RTCPeerConnection(ICE_CONFIG);
      pcRef.current = pc;

      pc.onicecandidate = (ev) => {
        if (ev.candidate && activeCall.callId) {
          socket.emit('webrtc:ice-candidate', {
            targetUserId: activeCall.peerUserId,
            callId: activeCall.callId,
            candidate: ev.candidate,
          });
        }
      };

      pc.ontrack = (ev) => {
        if (remoteVideoRef.current && ev.streams[0]) {
          remoteVideoRef.current.srcObject = ev.streams[0];
        }
      };

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: true,
          video: activeCall.callType === 'VIDEO',
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        localStreamRef.current = stream;
        if (localVideoRef.current) localVideoRef.current.srcObject = stream;
        stream.getTracks().forEach((track) => pc.addTrack(track, stream));
      } catch {
        setMediaNotice('Microphone/camera hardware unavailable in browser — connected in signaling mode.');
      }

      if (activeCall.isCaller && activeCall.status === 'CONNECTED' && activeCall.callId) {
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        socket.emit('webrtc:offer', {
          targetUserId: activeCall.peerUserId,
          callId: activeCall.callId,
          offer,
        });
      }
    };

    initPeer();

    const onOffer = async ({ fromUserId, callId, offer }: { fromUserId: string; callId: string; offer: RTCSessionDescriptionInit }) => {
      if (!pcRef.current) return;
      await pcRef.current.setRemoteDescription(new RTCSessionDescription(offer));
      const answer = await pcRef.current.createAnswer();
      await pcRef.current.setLocalDescription(answer);
      socket.emit('webrtc:answer', { targetUserId: fromUserId, callId, answer });
    };

    const onAnswer = async ({ answer }: { answer: RTCSessionDescriptionInit }) => {
      if (!pcRef.current) return;
      await pcRef.current.setRemoteDescription(new RTCSessionDescription(answer));
    };

    const onIce = async ({ candidate }: { candidate: RTCIceCandidateInit }) => {
      if (!pcRef.current || !candidate) return;
      await pcRef.current.addIceCandidate(new RTCIceCandidate(candidate)).catch(() => {});
    };

    socket.on('webrtc:offer', onOffer);
    socket.on('webrtc:answer', onAnswer);
    socket.on('webrtc:ice-candidate', onIce);

    return () => {
      cancelled = true;
      socket.off('webrtc:offer', onOffer);
      socket.off('webrtc:answer', onAnswer);
      socket.off('webrtc:ice-candidate', onIce);
    };
  }, [activeCall?.callId, activeCall?.status, socket]);

  const acceptIncoming = () => {
    if (!incomingCall || !socket) return;
    socket.emit('call:accept', { callId: incomingCall.callId, conversationId: incomingCall.conversationId });
    setActiveCall({
      callId: incomingCall.callId,
      conversationId: incomingCall.conversationId,
      callType: incomingCall.callType,
      peerUserId: incomingCall.caller.id,
      peerName: incomingCall.caller.displayName,
      peerAvatar: incomingCall.caller.avatarUrl,
      isCaller: false,
      status: 'CONNECTED',
    });
    setIncomingCall(null);
  };

  const rejectIncoming = () => {
    if (!incomingCall || !socket) return;
    socket.emit('call:reject', { callId: incomingCall.callId, conversationId: incomingCall.conversationId });
    setIncomingCall(null);
  };

  const endCall = () => {
    if (activeCall && socket && activeCall.callId) {
      socket.emit('call:end', {
        callId: activeCall.callId,
        conversationId: activeCall.conversationId,
        durationSec: elapsedSec,
      });
    }
    cleanupMedia();
    setActiveCall(null);
  };

  const toggleMic = () => {
    localStreamRef.current?.getAudioTracks().forEach((t) => (t.enabled = muted));
    setMuted((m) => !m);
  };

  const toggleCamera = () => {
    localStreamRef.current?.getVideoTracks().forEach((t) => (t.enabled = camOff));
    setCamOff((c) => !c);
  };

  const toggleScreenShare = async () => {
    if (!pcRef.current) return;
    try {
      const display = await navigator.mediaDevices.getDisplayMedia({ video: true });
      const screenTrack = display.getVideoTracks()[0];
      const sender = pcRef.current.getSenders().find((s) => s.track?.kind === 'video');
      if (sender) {
        await sender.replaceTrack(screenTrack);
      }
      if (localVideoRef.current) localVideoRef.current.srcObject = display;
      setScreenSharing(true);
      screenTrack.onended = () => setScreenSharing(false);
    } catch {
      setMediaNotice('Screen sharing cancelled or unavailable.');
    }
  };

  const formatDuration = (sec: number) => {
    const m = Math.floor(sec / 60).toString().padStart(2, '0');
    const s = (sec % 60).toString().padStart(2, '0');
    return `${m}:${s}`;
  };

  if (incomingCall && !activeCall) {
    return (
      <div className="fixed bottom-20 lg:bottom-6 right-6 z-50 w-80 clay-surface p-5 space-y-4">
        <div className="flex items-center gap-3">
          <Avatar src={incomingCall.caller.avatarUrl} name={incomingCall.caller.displayName} size="md" isOnline />
          <div className="min-w-0">
            <p className="font-display font-bold text-sm truncate">{incomingCall.caller.displayName}</p>
            <p className="text-xs text-[#8CCBFF]">Incoming {incomingCall.callType.toLowerCase()} call</p>
          </div>
        </div>
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={rejectIncoming}
            className="flex-1 py-2.5 rounded-xl bg-rose-500/20 text-rose-400 font-semibold text-xs flex items-center justify-center gap-1.5"
          >
            <PhoneOff className="w-4 h-4" /> Decline
          </button>
          <button
            type="button"
            onClick={acceptIncoming}
            className="flex-1 py-2.5 rounded-xl bg-emerald-500 text-white font-semibold text-xs flex items-center justify-center gap-1.5"
          >
            <Phone className="w-4 h-4" /> Accept
          </button>
        </div>
      </div>
    );
  }

  if (!activeCall || !user) return null;

  return (
    <div className="fixed inset-0 z-50 bg-black/85 backdrop-blur-md flex items-center justify-center p-4">
      <div className="w-full max-w-2xl clay-surface p-6 space-y-5 text-center">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold text-[#8CCBFF]">
            {activeCall.callType === 'VIDEO' ? 'Video Call' : 'Voice Call'}
          </span>
          <span className="font-mono text-xs text-[var(--text-secondary)]">
            {activeCall.status === 'CONNECTED' ? formatDuration(elapsedSec) : 'Ringing...'}
          </span>
        </div>

        <div className="relative rounded-2xl overflow-hidden bg-[#171622] border border-[var(--border-hairline)] min-h-[280px] flex flex-col items-center justify-center gap-3 p-6">
          {activeCall.callType === 'VIDEO' ? (
            <>
              <video ref={remoteVideoRef} autoPlay playsInline className="w-full max-h-[360px] object-cover rounded-xl" />
              <video
                ref={localVideoRef}
                autoPlay
                muted
                playsInline
                className="absolute bottom-3 right-3 w-32 h-24 object-cover rounded-xl border border-white/20 bg-black"
              />
            </>
          ) : (
            <div className="space-y-3">
              <Avatar src={activeCall.peerAvatar} name={activeCall.peerName} size="xl" isOnline />
              <p className="font-display text-xl font-bold">{activeCall.peerName}</p>
            </div>
          )}
          {mediaNotice && <p className="text-xs text-amber-300 mt-2">{mediaNotice}</p>}
        </div>

        <div className="flex items-center justify-center gap-3">
          <button
            type="button"
            onClick={toggleMic}
            aria-label={muted ? 'Unmute microphone' : 'Mute microphone'}
            className={`w-12 h-12 rounded-2xl flex items-center justify-center ${muted ? 'bg-rose-500/20 text-rose-400' : 'clay-secondary'}`}
          >
            {muted ? <MicOff className="w-5 h-5" /> : <Mic className="w-5 h-5" />}
          </button>

          {activeCall.callType === 'VIDEO' && (
            <>
              <button
                type="button"
                onClick={toggleCamera}
                aria-label={camOff ? 'Turn camera on' : 'Turn camera off'}
                className={`w-12 h-12 rounded-2xl flex items-center justify-center ${camOff ? 'bg-rose-500/20 text-rose-400' : 'clay-secondary'}`}
              >
                {camOff ? <VideoOff className="w-5 h-5" /> : <Video className="w-5 h-5" />}
              </button>
              <button
                type="button"
                onClick={toggleScreenShare}
                aria-label="Share screen"
                className={`w-12 h-12 rounded-2xl flex items-center justify-center ${screenSharing ? 'clay-button' : 'clay-secondary'}`}
              >
                <MonitorUp className="w-5 h-5" />
              </button>
            </>
          )}

          <button
            type="button"
            onClick={endCall}
            aria-label="End call"
            className="px-6 h-12 rounded-2xl bg-rose-600 hover:bg-rose-500 text-white font-semibold text-sm flex items-center gap-2"
          >
            <PhoneOff className="w-5 h-5" /> End Call
          </button>
        </div>
      </div>
    </div>
  );
}
