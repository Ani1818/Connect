import React, { useEffect, useRef, useState } from 'react';
import {
  Bookmark,
  ChevronDown,
  ChevronUp,
  Film,
  Flag,
  Hash,
  Heart,
  MessageCircle,
  Music2,
  Play,
  Plus,
  Scissors,
  Send,
  Share2,
  Upload,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useRouter } from '../../context/RouterContext';
import { apiFetch, copyToClipboard, formatRelativeTime, mediaUrl } from '../../lib/api';
import { ReelItem } from '../../types';
import { Avatar, GlassModal, VerifiedBadge } from '../ui/Primitives';

export function ReelsView({
  onReport,
  onToast,
}: {
  onReport: (target: { type: 'REEL'; id: string; label: string }) => void;
  onToast: (msg: string) => void;
}) {
  const { navigate } = useRouter();
  const [reels, setReels] = useState<ReelItem[]>([]);
  const [activeIdx, setActiveIdx] = useState(0);
  const [muted, setMuted] = useState(true);
  const [isPaused, setIsPaused] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [commentText, setCommentText] = useState('');
  const [uploadOpen, setUploadOpen] = useState(false);

  // Upload state
  const [videoFile, setVideoFile] = useState<File | null>(null);
  const [caption, setCaption] = useState('');
  const [audioTitle, setAudioTitle] = useState('Original Audio');
  const [trimStart, setTrimStart] = useState(0);
  const [trimEnd, setTrimEnd] = useState(15);
  const [busyUpload, setBusyUpload] = useState(false);

  const videoRef = useRef<HTMLVideoElement | null>(null);

  const resetUploadForm = () => {
    setVideoFile(null);
    setCaption('');
    setAudioTitle('Original Audio');
    setTrimStart(0);
    setTrimEnd(15);
  };

  const loadReels = async () => {
    try {
      const data = await apiFetch<{ reels: ReelItem[] }>('/api/reels');
      setReels(data.reels);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Unable to load reels.');
    }
  };

  useEffect(() => {
    loadReels();
  }, []);

  const current = reels[activeIdx];

  useEffect(() => {
    setIsPaused(false);
    if (!current) return;
    apiFetch(`/api/reels/${current.id}/view`, { method: 'POST' }).catch(() => {});
  }, [current?.id]);

  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.playbackRate = playbackRate;
    }
  }, [playbackRate, activeIdx]);

  const togglePlayPause = () => {
    const vid = videoRef.current;
    if (!vid) return;
    if (vid.paused) {
      vid.play().catch(() => {});
      setIsPaused(false);
    } else {
      vid.pause();
      setIsPaused(true);
    }
  };

  const toggleLike = async () => {
    if (!current) return;
    try {
      const res = await apiFetch<{ liked: boolean; likesCount: number }>(`/api/reels/${current.id}/like`, { method: 'POST' });
      setReels((prev) =>
        prev.map((r) =>
          r.id === current.id ? { ...r, likedByMe: res.liked, counts: { ...r.counts, likes: res.likesCount } } : r
        )
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to update like.');
    }
  };

  const toggleSave = async () => {
    if (!current) return;
    try {
      const res = await apiFetch<{ saved: boolean }>(`/api/reels/${current.id}/save`, { method: 'POST' });
      setReels((prev) => prev.map((r) => (r.id === current.id ? { ...r, savedByMe: res.saved } : r)));
      onToast(res.saved ? 'Reel saved.' : 'Removed from saved reels.');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to update bookmark.');
    }
  };

  const shareReel = async () => {
    if (!current) return;
    try {
      await apiFetch(`/api/reels/${current.id}/share`, { method: 'POST' });
      setReels((prev) => prev.map((r) => (r.id === current.id ? { ...r, sharesCount: r.sharesCount + 1 } : r)));
      const copied = await copyToClipboard(`${window.location.origin}/reels?id=${current.id}`);
      onToast(copied ? 'Reel link copied!' : 'Reel share recorded.');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to share reel.');
    }
  };

  const postComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!current || !commentText.trim()) return;
    try {
      const res = await apiFetch<{ comment: ReelItem['comments'][0] }>(`/api/reels/${current.id}/comments`, {
        method: 'POST',
        body: JSON.stringify({ content: commentText }),
      });
      setReels((prev) =>
        prev.map((r) =>
          r.id === current.id
            ? { ...r, comments: [res.comment, ...r.comments], counts: { ...r.counts, comments: r.counts.comments + 1 } }
            : r
        )
      );
      setCommentText('');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Comment failed.');
    }
  };

  const handleUploadReel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!videoFile) return;
    setBusyUpload(true);
    try {
      const form = new FormData();
      form.append('video', videoFile);
      form.append('caption', caption);
      form.append('audioTitle', audioTitle);
      form.append('trimStartSec', String(trimStart));
      form.append('trimEndSec', String(trimEnd));
      const res = await apiFetch<{ reel: ReelItem }>('/api/reels', { method: 'POST', body: form });
      setReels((prev) => [res.reel, ...prev]);
      setActiveIdx(0);
      setUploadOpen(false);
      resetUploadForm();
      onToast('Reel processed & published!');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to upload reel.');
    } finally {
      setBusyUpload(false);
    }
  };

  return (
    <div className="max-w-4xl mx-auto px-4 py-6 space-y-5">
      <div className="flex items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight flex items-center gap-2.5">
            <Film className="w-6 h-6 text-[#B9A6FF]" />
            <span>Reels</span>
          </h1>
          <p className="text-xs text-[var(--text-secondary)]">Short vertical videos stored and trimmed locally with FFmpeg.</p>
        </div>
        <button
          type="button"
          onClick={() => setUploadOpen(true)}
          className="px-4 py-2 rounded-xl clay-button text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
        >
          <Plus className="w-4 h-4" /> Upload Reel
        </button>
      </div>

      {!current ? (
        <div className="clay-surface p-12 text-center space-y-3">
          <Film className="w-10 h-10 text-[#B9A6FF] mx-auto" />
          <p className="font-display font-bold text-lg">No reels published yet</p>
          <button
            type="button"
            onClick={() => setUploadOpen(true)}
            className="px-5 py-2.5 rounded-xl clay-button text-sm font-semibold inline-flex items-center gap-2"
          >
            <Upload className="w-4 h-4" /> Upload First Reel
          </button>
        </div>
      ) : (
        <div className="flex flex-col lg:flex-row items-center justify-center gap-6">
          {/* Vertical Reel Player */}
          <div className="relative w-full max-w-[380px] aspect-[9/16] rounded-3xl overflow-hidden bg-black clay-surface border border-[var(--border-hairline)]">
            <video
              ref={videoRef}
              key={current.id}
              src={mediaUrl(current.videoUrl)}
              poster={current.coverUrl ? mediaUrl(current.coverUrl) : undefined}
              autoPlay
              loop
              muted={muted}
              playsInline
              onPlay={() => setIsPaused(false)}
              onPause={() => setIsPaused(true)}
              onClick={togglePlayPause}
              className="w-full h-full object-cover cursor-pointer"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-transparent to-black/30 pointer-events-none" />

            {isPaused && (
              <button
                type="button"
                onClick={togglePlayPause}
                aria-label="Play reel"
                className="absolute inset-0 m-auto w-14 h-14 rounded-full glass-panel text-white flex items-center justify-center"
              >
                <Play className="w-6 h-6 ml-0.5 fill-white" />
              </button>
            )}

            {/* Top Player Controls */}
            <div className="absolute top-3 left-3 right-3 flex items-center justify-between">
              <button
                type="button"
                onClick={() => setPlaybackRate((r) => (r === 1 ? 1.25 : r === 1.25 ? 1.5 : r === 1.5 ? 2 : 1))}
                className="px-2.5 py-1 rounded-lg glass-panel text-xs font-mono font-semibold text-white"
              >
                {playbackRate}x
              </button>
              <button
                type="button"
                onClick={() => setMuted((m) => !m)}
                aria-label="Toggle audio"
                className="w-9 h-9 rounded-full glass-panel text-white flex items-center justify-center"
              >
                {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
              </button>
            </div>

            {/* Bottom Author & Caption */}
            <div className="absolute bottom-4 left-4 right-16 text-white space-y-2">
              <button
                type="button"
                onClick={() => navigate(`/profile/${current.author.username}`)}
                className="flex items-center gap-2 text-left"
              >
                <Avatar src={current.author.avatarUrl} name={current.author.displayName} size="sm" />
                <span className="font-semibold text-sm">@{current.author.username}</span>
                {current.author.isVerified && <VerifiedBadge />}
              </button>
              <p className="text-xs leading-relaxed line-clamp-3">{current.caption}</p>
              <div className="flex items-center gap-2 text-[11px] text-white/80">
                <Music2 className="w-3.5 h-3.5" />
                <span className="truncate">{current.audioTitle}</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono">{current.viewsCount} views</span>
              </div>
            </div>

            {/* Right Action Rail */}
            <div className="absolute bottom-4 right-3 flex flex-col items-center gap-3 text-white">
              <button type="button" onClick={toggleLike} className="flex flex-col items-center gap-0.5">
                <span className="w-10 h-10 rounded-full glass-panel flex items-center justify-center">
                  <Heart className={`w-5 h-5 ${current.likedByMe ? 'fill-[#F3B8D8] text-[#F3B8D8]' : ''}`} />
                </span>
                <span className="font-mono text-[11px]">{current.counts.likes}</span>
              </button>
              <button type="button" onClick={() => setCommentsOpen((v) => !v)} className="flex flex-col items-center gap-0.5">
                <span className="w-10 h-10 rounded-full glass-panel flex items-center justify-center">
                  <MessageCircle className="w-5 h-5" />
                </span>
                <span className="font-mono text-[11px]">{current.counts.comments}</span>
              </button>
              <button type="button" onClick={toggleSave} className="flex flex-col items-center gap-0.5">
                <span className="w-10 h-10 rounded-full glass-panel flex items-center justify-center">
                  <Bookmark className={`w-5 h-5 ${current.savedByMe ? 'fill-[#B9A6FF] text-[#B9A6FF]' : ''}`} />
                </span>
              </button>
              <button type="button" onClick={shareReel} className="flex flex-col items-center gap-0.5">
                <span className="w-10 h-10 rounded-full glass-panel flex items-center justify-center">
                  <Share2 className="w-5 h-5" />
                </span>
                <span className="font-mono text-[11px]">{current.sharesCount}</span>
              </button>
              <button
                type="button"
                onClick={() => onReport({ type: 'REEL', id: current.id, label: `@${current.author.username}'s reel` })}
                aria-label="Report reel"
                className="w-10 h-10 rounded-full glass-panel flex items-center justify-center"
              >
                <Flag className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Reel Navigation & Comments Panel */}
          <div className="w-full max-w-sm space-y-4">
            <div className="flex items-center justify-between clay-surface p-3">
              <button
                type="button"
                disabled={activeIdx === 0}
                onClick={() => setActiveIdx((i) => Math.max(0, i - 1))}
                className="px-3 py-2 rounded-xl clay-secondary text-xs font-semibold flex items-center gap-1 disabled:opacity-40"
              >
                <ChevronUp className="w-4 h-4" /> Previous
              </button>
              <span className="font-mono text-xs text-[var(--text-secondary)]">
                {activeIdx + 1} / {reels.length}
              </span>
              <button
                type="button"
                disabled={activeIdx >= reels.length - 1}
                onClick={() => setActiveIdx((i) => Math.min(reels.length - 1, i + 1))}
                className="px-3 py-2 rounded-xl clay-secondary text-xs font-semibold flex items-center gap-1 disabled:opacity-40"
              >
                Next <ChevronDown className="w-4 h-4" />
              </button>
            </div>

            <div className={`clay-surface p-4 space-y-3 ${commentsOpen ? 'block' : 'hidden lg:block'}`}>
              <h2 className="font-display text-sm font-bold flex items-center gap-1.5">
                <MessageCircle className="w-4 h-4 text-[#B9A6FF]" />
                <span>Comments ({current.counts.comments})</span>
              </h2>
              <form onSubmit={postComment} className="flex gap-2">
                <input
                  type="text"
                  value={commentText}
                  onChange={(e) => setCommentText(e.target.value)}
                  placeholder="Add a comment..."
                  className="flex-1 px-3 py-2 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-hairline)] text-xs"
                />
                <button type="submit" aria-label="Post comment" className="px-3 py-2 rounded-xl clay-button">
                  <Send className="w-4 h-4" />
                </button>
              </form>
              <div className="space-y-2.5 max-h-72 overflow-y-auto">
                {current.comments.length === 0 ? (
                  <p className="text-xs text-[var(--text-secondary)]">No comments yet.</p>
                ) : (
                  current.comments.map((c) => (
                    <div key={c.id} className="flex items-start gap-2 text-xs">
                      <Avatar src={c.author.profile?.avatarUrl} name={c.author.profile?.displayName || c.author.username} size="xs" />
                      <div>
                        <span className="font-semibold">@{c.author.username}</span>{' '}
                        <span className="text-[var(--text-secondary)] font-mono">{formatRelativeTime(c.createdAt)}</span>
                        <p className="mt-0.5">{c.content}</p>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Upload Reel Modal */}
      <GlassModal
        open={uploadOpen}
        onClose={() => {
          setUploadOpen(false);
          resetUploadForm();
        }}
        title="Upload & Trim Reel"
        titleIcon={<Upload className="w-4 h-4 text-[#B9A6FF]" />}
      >
        <form onSubmit={handleUploadReel} className="space-y-4">
          <div>
            <label className="flex items-center gap-1.5 text-xs font-semibold mb-1.5">
              <Film className="w-3.5 h-3.5 text-[#8CCBFF]" /> Video File (MP4 / WebM / MOV)
            </label>
            <input
              type="file"
              required
              accept="video/*"
              onChange={(e) => setVideoFile(e.target.files?.[0] || null)}
              className="w-full text-xs"
            />
          </div>
          <div>
            <label className="flex items-center gap-1.5 text-xs font-semibold mb-1">
              <Hash className="w-3.5 h-3.5 text-[#B9A6FF]" /> Caption & Hashtags
            </label>
            <textarea
              rows={2}
              value={caption}
              onChange={(e) => setCaption(e.target.value)}
              placeholder="Behind the scenes #studio #design"
              className="w-full px-3.5 py-2 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-hairline)] text-sm"
            />
          </div>
          <div>
            <label className="flex items-center gap-1.5 text-xs font-semibold mb-1">
              <Music2 className="w-3.5 h-3.5 text-[#F3B8D8]" /> Audio Credit
            </label>
            <input
              type="text"
              value={audioTitle}
              onChange={(e) => setAudioTitle(e.target.value)}
              className="w-full px-3.5 py-2 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-hairline)] text-xs"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="flex items-center gap-1.5 text-xs font-semibold mb-1">
                <Scissors className="w-3.5 h-3.5 text-[#8CCBFF]" /> Trim Start (sec)
              </label>
              <input
                type="number"
                min={0}
                value={trimStart}
                onChange={(e) => setTrimStart(Number(e.target.value))}
                className="w-full px-3 py-2 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-hairline)] font-mono text-xs"
              />
            </div>
            <div>
              <label className="flex items-center gap-1.5 text-xs font-semibold mb-1">
                <Scissors className="w-3.5 h-3.5 text-[#8CCBFF]" /> Trim End (sec)
              </label>
              <input
                type="number"
                min={2}
                max={90}
                value={trimEnd}
                onChange={(e) => setTrimEnd(Number(e.target.value))}
                className="w-full px-3 py-2 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-hairline)] font-mono text-xs"
              />
            </div>
          </div>
          <div className="flex justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={() => {
                setUploadOpen(false);
                resetUploadForm();
              }}
              className="px-4 py-2 rounded-xl text-sm clay-secondary flex items-center gap-1.5"
            >
              <X className="w-3.5 h-3.5" /> Cancel
            </button>
            <button
              type="submit"
              disabled={busyUpload || !videoFile}
              className="px-4 py-2 rounded-xl text-sm font-semibold clay-button flex items-center gap-1.5"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>{busyUpload ? 'Processing Video...' : 'Publish Reel'}</span>
            </button>
          </div>
        </form>
      </GlassModal>
    </div>
  );
}

