import React, { useEffect, useState } from 'react';
import {
  Bookmark,
  ChevronLeft,
  ChevronRight,
  Eye,
  Globe,
  Palette,
  Plus,
  Send,
  Sticker,
  Type,
  Upload,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { apiFetch, formatRelativeTime, mediaUrl } from '../../lib/api';
import { StoryGroup } from '../../types';
import { Avatar, GlassModal, MediaImage, ReactionIcon, getReactionLabel } from '../ui/Primitives';

const GRADIENTS = [
  'linear-gradient(135deg, #6C4CE3 0%, #8CCBFF 100%)',
  'linear-gradient(135deg, #2D225A 0%, #6C4CE3 55%, #F3B8D8 100%)',
  'linear-gradient(135deg, #171622 0%, #4C35A8 100%)',
];

const STORY_REACTIONS = ['fire', 'heart', 'clap', 'wow'] as const;

export function StoriesBar({
  storyGroups,
  onReload,
  onToast,
}: {
  storyGroups: StoryGroup[];
  onReload: () => void;
  onToast: (msg: string) => void;
}) {
  const { user } = useAuth();
  const [activeGroupIdx, setActiveGroupIdx] = useState<number | null>(null);
  const [activeItemIdx, setActiveItemIdx] = useState(0);
  const [createOpen, setCreateOpen] = useState(false);

  // Story creation state
  const [storyText, setStoryText] = useState('');
  const [storyFile, setStoryFile] = useState<File | null>(null);
  const [bgGradient, setBgGradient] = useState(GRADIENTS[0]);
  const [audience, setAudience] = useState('PUBLIC');
  const [stickerType, setStickerType] = useState<'NONE' | 'POLL' | 'QUESTION' | 'SLIDER'>('NONE');
  const [pollQuestion, setPollQuestion] = useState('');
  const [pollOpt1, setPollOpt1] = useState('Yes');
  const [pollOpt2, setPollOpt2] = useState('No');
  const [sliderLabel, setSliderLabel] = useState('Rate this vibe');
  const [busy, setBusy] = useState(false);

  // Story viewer interaction state
  const [questionReply, setQuestionReply] = useState('');
  const [storyReply, setStoryReply] = useState('');
  const [sliderVal, setSliderVal] = useState(75);
  const [highlightTitle, setHighlightTitle] = useState('');
  const [showViewers, setShowViewers] = useState(false);

  const activeGroup = activeGroupIdx !== null ? storyGroups[activeGroupIdx] : null;
  const activeItem = activeGroup ? activeGroup.items[activeItemIdx] : null;

  useEffect(() => {
    if (!activeItem) return;
    apiFetch(`/api/stories/${activeItem.id}/view`, { method: 'POST', body: JSON.stringify({}) }).catch(() => {});
  }, [activeItem?.id]);

  const handleCreateStory = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const form = new FormData();
      if (storyFile) {
        form.append('media', storyFile);
      } else {
        form.append('mediaType', 'TEXT');
      }
      form.append('textContent', storyText);
      form.append('bgGradient', bgGradient);
      form.append('audience', audience);
      if (stickerType !== 'NONE') {
        form.append('stickerType', stickerType);
        const data =
          stickerType === 'POLL'
            ? { question: pollQuestion || 'Quick poll', options: [{ label: pollOpt1, votes: 0 }, { label: pollOpt2, votes: 0 }] }
            : stickerType === 'QUESTION'
            ? { prompt: pollQuestion || 'Ask me anything' }
            : { label: sliderLabel, avg: 80 };
        form.append('stickerDataJson', JSON.stringify(data));
      }

      await apiFetch('/api/stories', { method: 'POST', body: form });
      setCreateOpen(false);
      setStoryText('');
      setStoryFile(null);
      setStickerType('NONE');
      setPollQuestion('');
      onReload();
      onToast('Story published for 24 hours.');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to upload story.');
    } finally {
      setBusy(false);
    }
  };

  const handleStickerVote = async (payload: Record<string, unknown>) => {
    if (!activeItem) return;
    try {
      await apiFetch(`/api/stories/${activeItem.id}/interact`, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      onReload();
      onToast('Response recorded!');
      setQuestionReply('');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Unable to submit response.');
    }
  };

  const sendReaction = async (reactionKey: string) => {
    if (!activeItem) return;
    try {
      await apiFetch(`/api/stories/${activeItem.id}/view`, {
        method: 'POST',
        body: JSON.stringify({ reaction: reactionKey }),
      });
      onToast(`Sent ${getReactionLabel(reactionKey)} reaction.`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Unable to send reaction.');
    }
  };

  const sendStoryReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeGroup || !storyReply.trim()) return;
    try {
      const conv = await apiFetch<{ conversationId: string }>('/api/messages/conversations', {
        method: 'POST',
        body: JSON.stringify({ targetUserId: activeGroup.author.id }),
      });
      await apiFetch(`/api/messages/conversations/${conv.conversationId}/messages`, {
        method: 'POST',
        body: JSON.stringify({ content: `Story reply: ${storyReply.trim()}` }),
      });
      setStoryReply('');
      onToast(`Replied to @${activeGroup.author.username}'s story.`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not send story reply.');
    }
  };

  const saveHighlight = async () => {
    if (!activeItem || !highlightTitle.trim()) return;
    try {
      await apiFetch('/api/stories/highlights', {
        method: 'POST',
        body: JSON.stringify({
          title: highlightTitle.trim(),
          coverUrl: activeItem.mediaUrl || '',
          storyIds: [activeItem.id],
        }),
      });
      setHighlightTitle('');
      onToast('Saved to Profile Highlights!');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to save highlight.');
    }
  };

  const nextSlide = () => {
    if (!activeGroup || activeGroupIdx === null) return;
    if (activeItemIdx < activeGroup.items.length - 1) {
      setActiveItemIdx((i) => i + 1);
    } else if (activeGroupIdx < storyGroups.length - 1) {
      setActiveGroupIdx((g) => (g !== null ? g + 1 : null));
      setActiveItemIdx(0);
    } else {
      setActiveGroupIdx(null);
    }
  };

  const prevSlide = () => {
    if (!activeGroup || activeGroupIdx === null) return;
    if (activeItemIdx > 0) {
      setActiveItemIdx((i) => i - 1);
    } else if (activeGroupIdx > 0) {
      const prevIdx = activeGroupIdx - 1;
      setActiveGroupIdx(prevIdx);
      setActiveItemIdx(storyGroups[prevIdx].items.length - 1);
    }
  };

  return (
    <>
      <div className="clay-surface p-4 flex items-center gap-4 overflow-x-auto">
        <button
          type="button"
          onClick={() => setCreateOpen(true)}
          className="flex flex-col items-center gap-1.5 shrink-0 group"
        >
          <div className="w-14 h-14 rounded-full clay-secondary flex items-center justify-center border-2 border-dashed border-[#6C4CE3]/60 group-hover:border-[#6C4CE3]">
            <Plus className="w-6 h-6 text-[#6C4CE3] dark:text-[#B9A6FF]" />
          </div>
          <span className="text-[11px] font-medium text-[var(--text-secondary)]">Your Story</span>
        </button>

        {storyGroups.map((group, idx) => (
          <button
            key={group.author.id}
            type="button"
            onClick={() => {
              setActiveGroupIdx(idx);
              setActiveItemIdx(0);
              setShowViewers(false);
            }}
            className="flex flex-col items-center gap-1.5 shrink-0"
          >
            <Avatar
              src={group.author.avatarUrl}
              name={group.author.displayName}
              size="lg"
              hasStoryRing={group.hasUnviewed}
            />
            <span className="text-[11px] font-medium max-w-[68px] truncate">{group.author.username}</span>
          </button>
        ))}
      </div>

      {/* Story Viewer Modal */}
      {activeGroup && activeItem && (
        <div className="fixed inset-0 z-50 bg-black/90 backdrop-blur-md flex items-center justify-center p-4">
          <div className="relative w-full max-w-md h-[82vh] max-h-[760px] rounded-3xl overflow-hidden bg-[#171622] border border-white/10 flex flex-col justify-between">
            {/* Background Media or Gradient */}
            {activeItem.mediaType === 'IMAGE' && activeItem.mediaUrl && (
              <MediaImage
                src={activeItem.mediaUrl}
                alt="Story"
                className="absolute inset-0 w-full h-full object-cover"
                fallbackClassName="absolute inset-0 w-full h-full"
              />
            )}
            {activeItem.mediaType === 'VIDEO' && activeItem.mediaUrl && (
              <video
                src={mediaUrl(activeItem.mediaUrl)}
                autoPlay
                loop
                playsInline
                className="absolute inset-0 w-full h-full object-cover"
              />
            )}
            {activeItem.mediaType === 'TEXT' && (
              <div className="absolute inset-0" style={{ background: activeItem.bgGradient }} />
            )}
            <div className="absolute inset-0 bg-gradient-to-b from-black/60 via-transparent to-black/75 pointer-events-none" />

            {/* Top Progress & Author */}
            <div className="relative z-10 p-4 space-y-3">
              <div className="flex gap-1">
                {activeGroup.items.map((it, idx) => (
                  <div key={it.id} className="h-1 flex-1 rounded-full bg-white/30 overflow-hidden">
                    <div className={`h-full bg-white ${idx <= activeItemIdx ? 'w-full' : 'w-0'}`} />
                  </div>
                ))}
              </div>
              <div className="flex items-center justify-between text-white">
                <div className="flex items-center gap-2.5">
                  <Avatar src={activeGroup.author.avatarUrl} name={activeGroup.author.displayName} size="sm" />
                  <div>
                    <p className="text-xs font-bold">{activeGroup.author.displayName}</p>
                    <p className="text-[11px] text-white/70 font-mono">
                      {formatRelativeTime(activeItem.createdAt)} · {activeItem.audience.toLowerCase()}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveGroupIdx(null)}
                  aria-label="Close story viewer"
                  className="w-9 h-9 rounded-full bg-black/40 flex items-center justify-center"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Center Text + Stickers */}
            <div className="relative z-10 px-6 flex flex-col items-center justify-center gap-5 text-white text-center">
              {activeItem.textContent && (
                <p className="font-display text-xl font-bold leading-snug drop-shadow">{activeItem.textContent}</p>
              )}

              {activeItem.stickerType === 'POLL' && activeItem.stickerData?.options && (
                <div className="w-full glass-panel rounded-2xl p-4 space-y-2.5 text-left">
                  <p className="text-sm font-bold">{activeItem.stickerData.question}</p>
                  {activeItem.stickerData.options.map((opt: { label: string; votes: number }, i: number) => (
                    <button
                      key={i}
                      type="button"
                      onClick={() => handleStickerVote({ optionIndex: i })}
                      className="w-full px-3 py-2 rounded-xl bg-white/10 hover:bg-white/20 flex items-center justify-between text-xs font-semibold"
                    >
                      <span>{opt.label}</span>
                      <span className="font-mono">{opt.votes} votes</span>
                    </button>
                  ))}
                </div>
              )}

              {activeItem.stickerType === 'QUESTION' && (
                <div className="w-full glass-panel rounded-2xl p-4 space-y-2.5 text-left">
                  <p className="text-sm font-bold">{activeItem.stickerData.prompt}</p>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={questionReply}
                      onChange={(e) => setQuestionReply(e.target.value)}
                      placeholder="Type your answer..."
                      className="flex-1 px-3 py-2 rounded-xl bg-black/30 text-xs text-white border border-white/15"
                    />
                    <button
                      type="button"
                      onClick={() => handleStickerVote({ answer: questionReply })}
                      className="px-3 py-2 rounded-xl clay-button text-xs font-semibold inline-flex items-center gap-1"
                    >
                      <Send className="w-3.5 h-3.5" /> Send
                    </button>
                  </div>
                </div>
              )}

              {activeItem.stickerType === 'SLIDER' && (
                <div className="w-full glass-panel rounded-2xl p-4 space-y-2 text-left">
                  <div className="flex justify-between text-xs font-semibold">
                    <span>{activeItem.stickerData.label}</span>
                    <span className="font-mono">Avg {activeItem.stickerData.avg || 80}%</span>
                  </div>
                  <div className="flex items-center gap-3">
                    <input
                      type="range"
                      min={0}
                      max={100}
                      value={sliderVal}
                      onChange={(e) => setSliderVal(Number(e.target.value))}
                      className="flex-1 accent-[#F3B8D8]"
                    />
                    <button
                      type="button"
                      onClick={() => handleStickerVote({ sliderValue: sliderVal })}
                      className="px-3 py-1.5 rounded-xl clay-button text-xs font-semibold"
                    >
                      Vote
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Bottom Controls */}
            <div className="relative z-10 p-4 space-y-3 text-white">
              {user?.id === activeGroup.author.id ? (
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => setShowViewers((v) => !v)}
                      className="px-3 py-1.5 rounded-xl bg-white/15 text-xs font-semibold flex items-center gap-1.5"
                    >
                      <Eye className="w-3.5 h-3.5" /> {activeItem.viewCount} viewers
                    </button>
                    <div className="flex items-center gap-1.5">
                      <input
                        type="text"
                        value={highlightTitle}
                        onChange={(e) => setHighlightTitle(e.target.value)}
                        placeholder="Highlight name..."
                        className="w-32 px-2.5 py-1.5 rounded-xl bg-black/40 border border-white/20 text-xs"
                      />
                      <button
                        type="button"
                        onClick={saveHighlight}
                        className="px-2.5 py-1.5 rounded-xl clay-button text-xs font-semibold flex items-center gap-1"
                      >
                        <Bookmark className="w-3.5 h-3.5" /> Save
                      </button>
                    </div>
                  </div>
                  {showViewers && (
                    <div className="glass-panel rounded-xl p-2.5 max-h-32 overflow-y-auto space-y-1.5">
                      {activeItem.viewers.length === 0 ? (
                        <p className="text-xs text-white/70">No viewers yet.</p>
                      ) : (
                        activeItem.viewers.map((v) => (
                          <div key={v.id} className="flex items-center justify-between text-xs">
                            <span>{v.displayName} (@{v.username})</span>
                            {v.reaction ? <ReactionIcon reaction={v.reaction} /> : null}
                          </div>
                        ))
                      )}
                    </div>
                  )}
                </div>
              ) : (
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      {STORY_REACTIONS.map((key) => (
                        <button
                          key={key}
                          type="button"
                          aria-label={`React with ${getReactionLabel(key)}`}
                          onClick={() => sendReaction(key)}
                          className="w-9 h-9 rounded-full bg-white/15 hover:bg-white/25 flex items-center justify-center"
                        >
                          <ReactionIcon reaction={key} className="w-4 h-4" />
                        </button>
                      ))}
                    </div>
                    <button type="button" onClick={nextSlide} className="px-3 py-2 rounded-xl bg-white/15 text-xs font-semibold flex items-center gap-1">
                      Next <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <form onSubmit={sendStoryReply} className="flex items-center gap-2">
                    <input
                      type="text"
                      value={storyReply}
                      onChange={(e) => setStoryReply(e.target.value)}
                      placeholder={`Reply to @${activeGroup.author.username}...`}
                      className="flex-1 px-3.5 py-2 rounded-xl bg-black/45 border border-white/20 text-xs text-white placeholder:text-white/60"
                    />
                    <button
                      type="submit"
                      disabled={!storyReply.trim()}
                      aria-label="Send story reply"
                      className="px-3 py-2 rounded-xl clay-button text-xs font-semibold flex items-center gap-1"
                    >
                      <Send className="w-3.5 h-3.5" />
                    </button>
                  </form>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={prevSlide}
              aria-label="Previous story"
              className="absolute left-2 top-1/2 -translate-y-1/2 z-10 w-9 h-9 rounded-full bg-black/35 text-white flex items-center justify-center"
            >
              <ChevronLeft className="w-5 h-5" />
            </button>
            <button
              type="button"
              onClick={nextSlide}
              aria-label="Next story"
              className="absolute right-2 top-1/2 -translate-y-1/2 z-10 w-9 h-9 rounded-full bg-black/35 text-white flex items-center justify-center"
            >
              <ChevronRight className="w-5 h-5" />
            </button>
          </div>
        </div>
      )}

      {/* Create Story Modal */}
      <GlassModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Create 24-Hour Story"
        titleIcon={<Plus className="w-4 h-4 text-[#B9A6FF]" />}
      >
        <form onSubmit={handleCreateStory} className="space-y-4">
          <div>
            <label className="text-xs font-semibold mb-1.5 flex items-center gap-1.5">
              <Upload className="w-3.5 h-3.5 text-[#B9A6FF]" /> Story Image or Video (optional)
            </label>
            <input
              type="file"
              accept="image/*,video/*"
              onChange={(e) => setStoryFile(e.target.files?.[0] || null)}
              className="w-full text-xs"
            />
          </div>
          <div>
            <label className="text-xs font-semibold mb-1.5 flex items-center gap-1.5">
              <Type className="w-3.5 h-3.5 text-[#8CCBFF]" /> Story Text / Overlay
            </label>
            <textarea
              rows={2}
              value={storyText}
              onChange={(e) => setStoryText(e.target.value)}
              placeholder="Write a story update..."
              className="w-full px-3.5 py-2.5 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-hairline)] text-sm"
            />
          </div>
          {!storyFile && (
            <div>
              <label className="text-xs font-semibold mb-1.5 flex items-center gap-1.5">
                <Palette className="w-3.5 h-3.5 text-[#F3B8D8]" /> Background Style
              </label>
              <div className="flex gap-2">
                {GRADIENTS.map((g, i) => (
                  <button
                    key={i}
                    type="button"
                    aria-label={`Background gradient ${i + 1}`}
                    onClick={() => setBgGradient(g)}
                    style={{ background: g }}
                    className={`w-10 h-10 rounded-xl border-2 ${bgGradient === g ? 'border-white' : 'border-transparent'}`}
                  />
                ))}
              </div>
            </div>
          )}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-semibold mb-1 flex items-center gap-1.5">
                <Globe className="w-3.5 h-3.5" /> Audience
              </label>
              <select
                value={audience}
                onChange={(e) => setAudience(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-hairline)] text-xs"
              >
                <option value="PUBLIC">Public</option>
                <option value="FOLLOWERS">Followers</option>
                <option value="CLOSE_FRIENDS">Close Friends</option>
              </select>
            </div>
            <div>
              <label className="text-xs font-semibold mb-1 flex items-center gap-1.5">
                <Sticker className="w-3.5 h-3.5" /> Interactive Sticker
              </label>
              <select
                value={stickerType}
                onChange={(e) => setStickerType(e.target.value as any)}
                className="w-full px-3 py-2 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-hairline)] text-xs"
              >
                <option value="NONE">None</option>
                <option value="POLL">Poll Sticker</option>
                <option value="QUESTION">Question Sticker</option>
                <option value="SLIDER">Reaction Slider</option>
              </select>
            </div>
          </div>
          {stickerType === 'POLL' && (
            <div className="space-y-2">
              <input
                type="text"
                value={pollQuestion}
                onChange={(e) => setPollQuestion(e.target.value)}
                placeholder="Poll question..."
                className="w-full px-3 py-2 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-hairline)] text-xs"
              />
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  value={pollOpt1}
                  onChange={(e) => setPollOpt1(e.target.value)}
                  className="px-3 py-2 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-hairline)] text-xs"
                />
                <input
                  type="text"
                  value={pollOpt2}
                  onChange={(e) => setPollOpt2(e.target.value)}
                  className="px-3 py-2 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-hairline)] text-xs"
                />
              </div>
            </div>
          )}
          {stickerType === 'QUESTION' && (
            <input
              type="text"
              value={pollQuestion}
              onChange={(e) => setPollQuestion(e.target.value)}
              placeholder="Question sticker prompt..."
              className="w-full px-3 py-2 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-hairline)] text-xs"
            />
          )}
          {stickerType === 'SLIDER' && (
            <input
              type="text"
              value={sliderLabel}
              onChange={(e) => setSliderLabel(e.target.value)}
              placeholder="Slider label..."
              className="w-full px-3 py-2 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-hairline)] text-xs"
            />
          )}
          <div className="flex justify-end gap-3 pt-2">
            <button type="button" onClick={() => setCreateOpen(false)} className="px-4 py-2 rounded-xl text-sm clay-secondary inline-flex items-center gap-1.5">
              <X className="w-4 h-4" /> Cancel
            </button>
            <button type="submit" disabled={busy} className="px-4 py-2 rounded-xl text-sm font-semibold clay-button inline-flex items-center gap-1.5">
              <Send className="w-4 h-4" />
              {busy ? 'Sharing...' : 'Share Story'}
            </button>
          </div>
        </form>
      </GlassModal>
    </>
  );
}
