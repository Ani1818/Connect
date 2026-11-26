import React, { useEffect, useState } from 'react';
import { Eye, MessageSquare, Radio, Send, Square, Tag, Video } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useSocket } from '../../context/SocketContext';
import { apiFetch } from '../../lib/api';
import { Avatar, GlassModal } from '../ui/Primitives';

export function LiveStreamsView({ onToast }: { onToast: (msg: string) => void }) {
  const { user } = useAuth();
  const { socket } = useSocket();
  const [streams, setStreams] = useState<any[]>([]);
  const [activeStream, setActiveStream] = useState<any | null>(null);
  const [commentText, setCommentText] = useState('');
  const [startOpen, setStartOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState('Creative');

  const loadStreams = async () => {
    try {
      const res = await apiFetch<{ streams: any[] }>('/api/live');
      setStreams(res.streams);
      if (!activeStream && res.streams[0]) setActiveStream(res.streams[0]);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to load live streams.');
    }
  };

  useEffect(() => {
    loadStreams();
  }, []);

  useEffect(() => {
    if (!socket || !activeStream) return;
    socket.emit('live:join', activeStream.id);

    const onComment = ({ streamId, comment }: { streamId: string; comment: any }) => {
      if (streamId === activeStream.id) {
        setActiveStream((prev: any) =>
          prev ? { ...prev, comments: [comment, ...(prev.comments || [])] } : prev
        );
      }
    };
    const onEnded = ({ streamId }: { streamId: string }) => {
      if (streamId === activeStream.id) {
        setActiveStream(null);
        loadStreams();
      }
    };
    socket.on('live:comment', onComment);
    socket.on('live:ended', onEnded);
    return () => {
      socket.off('live:comment', onComment);
      socket.off('live:ended', onEnded);
    };
  }, [socket, activeStream?.id]);

  const startLive = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiFetch<{ stream: any }>('/api/live', {
        method: 'POST',
        body: JSON.stringify({ title, category }),
      });
      setStartOpen(false);
      setTitle('');
      setStreams((prev) => [res.stream, ...prev]);
      setActiveStream(res.stream);
      onToast('You are live!');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to start stream.');
    }
  };

  const sendComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeStream || !commentText.trim()) return;
    try {
      await apiFetch(`/api/live/${activeStream.id}/comments`, {
        method: 'POST',
        body: JSON.stringify({ content: commentText }),
      });
      setCommentText('');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to send comment.');
    }
  };

  const endStream = async () => {
    if (!activeStream) return;
    try {
      await apiFetch(`/api/live/${activeStream.id}/end`, { method: 'POST' });
      setActiveStream(null);
      loadStreams();
      onToast('Live stream ended.');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to end live stream.');
    }
  };

  return (
    <div className="max-w-5xl mx-auto px-4 py-6 space-y-6">
      <div className="flex items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight flex items-center gap-2">
            <Radio className="w-6 h-6 text-[#F3B8D8]" /> CONNECT Live
          </h1>
          <p className="text-sm text-[var(--text-secondary)]">Broadcast live sessions with real-time viewer comments.</p>
        </div>
        <button type="button" onClick={() => setStartOpen(true)} className="px-4 py-2 rounded-xl clay-button text-xs font-semibold flex items-center gap-1.5">
          <Video className="w-4 h-4" /> Go Live
        </button>
      </div>

      {activeStream ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-8 clay-surface p-5 space-y-4">
            <div className="aspect-video rounded-2xl bg-gradient-to-br from-[#28214A] via-[#171622] to-[#1D2D44] border border-[var(--border-hairline)] flex flex-col items-center justify-center p-6 text-center space-y-3">
              <Radio className="w-10 h-10 text-[#F3B8D8]" />
              <p className="font-display text-xl font-bold">{activeStream.title}</p>
              <p className="text-xs text-[var(--text-secondary)]">
                Hosted by @{activeStream.host.username} · {activeStream.category}
              </p>
            </div>
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3">
                <Avatar src={activeStream.host.profile?.avatarUrl} name={activeStream.host.username} size="sm" />
                <div>
                  <p className="text-sm font-semibold">{activeStream.host.profile?.displayName || activeStream.host.username}</p>
                  <p className="font-mono text-xs text-[#8CCBFF] inline-flex items-center gap-1">
                    <Eye className="w-3.5 h-3.5" /> {activeStream.viewerCount} watching
                  </p>
                </div>
              </div>
              {user?.id === activeStream.hostId && (
                <button type="button" onClick={endStream} className="px-4 py-2 rounded-xl bg-rose-600 text-white text-xs font-semibold flex items-center gap-1.5">
                  <Square className="w-3.5 h-3.5" /> End Stream
                </button>
              )}
            </div>
          </div>

          <div className="lg:col-span-4 clay-surface p-4 flex flex-col justify-between h-[420px]">
            <h2 className="font-display text-sm font-bold pb-2 border-b border-[var(--border-hairline)] flex items-center gap-1.5">
              <MessageSquare className="w-4 h-4 text-[#B9A6FF]" />
              <span>Live Chat</span>
            </h2>
            <div className="flex-1 overflow-y-auto py-3 space-y-2.5">
              {(activeStream.comments || []).map((c: any) => (
                <div key={c.id} className="text-xs">
                  <span className="font-semibold text-[#B9A6FF]">@{c.author.username}: </span>
                  <span>{c.content}</span>
                </div>
              ))}
            </div>
            <form onSubmit={sendComment} className="flex gap-2 pt-2 border-t border-[var(--border-hairline)]">
              <input
                type="text"
                value={commentText}
                onChange={(e) => setCommentText(e.target.value)}
                placeholder="Say something..."
                className="flex-1 px-3 py-2 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-hairline)] text-xs"
              />
              <button type="submit" aria-label="Send live comment" className="px-3 py-2 rounded-xl clay-button">
                <Send className="w-4 h-4" />
              </button>
            </form>
          </div>
        </div>
      ) : (
        <div className="clay-surface p-10 text-center space-y-3">
          <Radio className="w-10 h-10 text-[#F3B8D8] mx-auto" />
          <p className="font-display text-lg font-bold">No active streams right now</p>
          <p className="text-sm text-[var(--text-secondary)]">Start a live broadcast to connect with followers in real time.</p>
          <button type="button" onClick={() => setStartOpen(true)} className="px-5 py-2.5 rounded-xl clay-button text-xs font-semibold inline-flex items-center gap-1.5">
            <Video className="w-4 h-4" /> Start Broadcast
          </button>
        </div>
      )}

      {streams.length > 1 && (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          {streams.map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => setActiveStream(s)}
              className="clay-surface p-4 text-left space-y-1"
            >
              <p className="font-semibold text-sm truncate flex items-center gap-1.5">
                <Radio className="w-3.5 h-3.5 text-[#F3B8D8] shrink-0" />
                <span className="truncate">{s.title}</span>
              </p>
              <p className="text-xs text-[var(--text-secondary)]">@{s.host.username} · {s.category}</p>
            </button>
          ))}
        </div>
      )}

      <GlassModal
        open={startOpen}
        onClose={() => setStartOpen(false)}
        title="Start Live Stream"
        titleIcon={<Radio className="w-4 h-4 text-[#F3B8D8]" />}
      >
        <form onSubmit={startLive} className="space-y-4">
          <div>
            <label className="flex items-center gap-1.5 text-xs font-semibold mb-1">
              <Video className="w-3.5 h-3.5 text-[#B9A6FF]" /> Stream Title
            </label>
            <input
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Q&A + Live Design Session"
              className="w-full px-3.5 py-2 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-hairline)] text-sm"
            />
          </div>
          <div>
            <label className="flex items-center gap-1.5 text-xs font-semibold mb-1">
              <Tag className="w-3.5 h-3.5 text-[#8CCBFF]" /> Category
            </label>
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="w-full px-3.5 py-2 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-hairline)] text-sm"
            >
              <option>Creative</option>
              <option>Music & Audio</option>
              <option>Engineering</option>
              <option>Community Hangout</option>
            </select>
          </div>
          <button type="submit" className="w-full py-2.5 rounded-xl clay-button text-xs font-semibold flex items-center justify-center gap-1.5">
            <Radio className="w-4 h-4" /> Go Live Now
          </button>
        </form>
      </GlassModal>
    </div>
  );
}
