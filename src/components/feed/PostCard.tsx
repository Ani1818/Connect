import React, { useState } from 'react';
import {
  Bookmark,
  Check,
  ChevronLeft,
  ChevronRight,
  Edit3,
  Eye,
  Flag,
  Globe,
  Heart,
  Lock,
  MapPin,
  MessageCircle,
  MoreHorizontal,
  Pin,
  Repeat2,
  Send,
  Share2,
  Star,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useRouter } from '../../context/RouterContext';
import { apiFetch, copyToClipboard, formatRelativeTime, mediaUrl, safeJsonParse } from '../../lib/api';
import { CommentItem, PostItem } from '../../types';
import { Avatar, GlassModal, MediaImage, ReactionIcon, VerifiedBadge, getReactionLabel } from '../ui/Primitives';

const COMMENT_REACTIONS = [
  { key: 'heart', legacy: '❤️' },
  { key: 'fire', legacy: '🔥' },
  { key: 'clap', legacy: '👏' },
] as const;

export function PostCard({
  post,
  onUpdated,
  onDeleted,
  onReport,
  onTagClick,
  onToast,
}: {
  post: PostItem;
  onUpdated: (p: PostItem) => void;
  onDeleted: (id: string) => void;
  onReport: (target: { type: 'POST'; id: string; label: string }) => void;
  onTagClick?: (tag: string) => void;
  onToast: (msg: string) => void;
}) {
  const { user } = useAuth();
  const { navigate } = useRouter();

  const [slideIdx, setSlideIdx] = useState(0);
  const [showComments, setShowComments] = useState(false);
  const [commentText, setCommentText] = useState('');
  const [replyTo, setReplyTo] = useState<{ id: string; username: string } | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [editCaption, setEditCaption] = useState(post.caption);
  const [busyComment, setBusyComment] = useState(false);

  const isAuthor = user?.id === post.author.id;

  const toggleLike = async () => {
    const prevLiked = post.likedByMe;
    const prevCount = post.counts.likes;
    onUpdated({
      ...post,
      likedByMe: !prevLiked,
      counts: { ...post.counts, likes: prevCount + (prevLiked ? -1 : 1) },
    });
    try {
      const res = await apiFetch<{ liked: boolean; likesCount: number }>(`/api/posts/${post.id}/like`, { method: 'POST' });
      onUpdated({ ...post, likedByMe: res.liked, counts: { ...post.counts, likes: res.likesCount } });
    } catch (err) {
      onUpdated({ ...post, likedByMe: prevLiked, counts: { ...post.counts, likes: prevCount } });
      onToast(err instanceof Error ? err.message : 'Failed to update like.');
    }
  };

  const toggleSave = async () => {
    try {
      const res = await apiFetch<{ saved: boolean }>(`/api/posts/${post.id}/save`, { method: 'POST' });
      onUpdated({ ...post, savedByMe: res.saved });
      onToast(res.saved ? 'Saved to your bookmarks.' : 'Removed from bookmarks.');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to update bookmark.');
    }
  };

  const toggleRepost = async () => {
    try {
      const res = await apiFetch<{ reposted: boolean; repostsCount: number }>(`/api/posts/${post.id}/repost`, { method: 'POST' });
      onUpdated({ ...post, repostedByMe: res.reposted, counts: { ...post.counts, reposts: res.repostsCount } });
      onToast(res.reposted ? 'Reposted to your followers.' : 'Repost removed.');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Repost failed.');
    }
  };

  const handleShare = async () => {
    try {
      const res = await apiFetch<{ sharesCount: number }>(`/api/posts/${post.id}/share`, { method: 'POST' });
      onUpdated({ ...post, sharesCount: res.sharesCount });
      const copied = await copyToClipboard(`${window.location.origin}/profile/${post.author.username}`);
      onToast(copied ? 'Post link copied and share recorded.' : 'Share recorded.');
    } catch {
      onToast('Could not share post.');
    }
  };

  const submitComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!commentText.trim()) return;
    setBusyComment(true);
    try {
      const res = await apiFetch<{ comment: CommentItem }>(`/api/posts/${post.id}/comments`, {
        method: 'POST',
        body: JSON.stringify({ content: commentText, parentId: replyTo?.id }),
      });
      const nextComments = replyTo
        ? post.comments.map((c) =>
            c.id === replyTo.id ? { ...c, replies: [...(c.replies || []), res.comment] } : c
          )
        : [res.comment, ...post.comments];

      onUpdated({
        ...post,
        comments: nextComments,
        counts: { ...post.counts, comments: post.counts.comments + 1 },
      });
      setCommentText('');
      setReplyTo(null);
      setShowComments(true);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Comment failed.');
    } finally {
      setBusyComment(false);
    }
  };

  const reactToComment = async (commentId: string, reactionKey: string) => {
    try {
      const res = await apiFetch<{ reactionsJson: string }>(`/api/posts/comments/${commentId}/react`, {
        method: 'POST',
        body: JSON.stringify({ emoji: reactionKey }),
      });
      const updateList = (list: CommentItem[]): CommentItem[] =>
        list.map((c) => ({
          ...c,
          reactionsJson: c.id === commentId ? res.reactionsJson : c.reactionsJson,
          replies: c.replies ? updateList(c.replies) : [],
        }));
      onUpdated({ ...post, comments: updateList(post.comments) });
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to react to comment.');
    }
  };

  const handlePin = async () => {
    setMenuOpen(false);
    try {
      await apiFetch(`/api/posts/${post.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isPinned: !post.isPinned }),
      });
      onUpdated({ ...post, isPinned: !post.isPinned });
      onToast(post.isPinned ? 'Unpinned from profile.' : 'Pinned to profile.');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to pin post.');
    }
  };

  const handleEditSave = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch(`/api/posts/${post.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ caption: editCaption }),
      });
      onUpdated({ ...post, caption: editCaption });
      setEditOpen(false);
      onToast('Post updated.');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Update failed.');
    }
  };

  const handleDelete = async () => {
    setMenuOpen(false);
    try {
      await apiFetch(`/api/posts/${post.id}`, { method: 'DELETE' });
      onDeleted(post.id);
      onToast('Post deleted.');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Delete failed.');
    }
  };

  const renderCaption = (text: string) => {
    return text.split(/(\s+)/).map((token, idx) => {
      if (token.startsWith('#') && token.length > 2) {
        const cleanTag = token.slice(1).replace(/[^a-zA-Z0-9_]/g, '').toLowerCase();
        return (
          <button
            key={idx}
            type="button"
            onClick={() => (onTagClick ? onTagClick(cleanTag) : navigate(`/explore?q=${encodeURIComponent('#' + cleanTag)}`))}
            className="text-[#6C4CE3] dark:text-[#B9A6FF] font-medium hover:underline"
          >
            {token}
          </button>
        );
      }
      if (token.startsWith('@') && token.length > 2) {
        const uname = token.slice(1).replace(/[^a-zA-Z0-9_]/g, '').toLowerCase();
        return (
          <button
            key={idx}
            type="button"
            onClick={() => navigate(`/profile/${uname}`)}
            className="text-[#8CCBFF] font-medium hover:underline"
          >
            {token}
          </button>
        );
      }
      return <span key={idx}>{token}</span>;
    });
  };

  const audienceBadge = () => {
    if (post.audience === 'FOLLOWERS') return { icon: Users, label: 'followers' };
    if (post.audience === 'CLOSE_FRIENDS') return { icon: Star, label: 'close friends' };
    if (post.audience === 'PRIVATE') return { icon: Lock, label: 'private' };
    return { icon: Globe, label: 'public' };
  };

  const activeMedia = post.media[slideIdx];
  const aud = audienceBadge();
  const AudienceIcon = aud.icon;

  return (
    <article className="clay-surface p-5 space-y-4">
      {/* Header */}
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <button type="button" onClick={() => navigate(`/profile/${post.author.username}`)} className="shrink-0">
            <Avatar src={post.author.avatarUrl} name={post.author.displayName} size="md" />
          </button>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 flex-wrap">
              <button
                type="button"
                onClick={() => navigate(`/profile/${post.author.username}`)}
                className="font-display font-bold text-sm hover:underline truncate"
              >
                {post.author.displayName}
              </button>
              {post.author.isVerified && <VerifiedBadge />}
              {post.collaborator && (
                <>
                  <span className="text-xs text-[var(--text-secondary)]">with</span>
                  <button
                    type="button"
                    onClick={() => navigate(`/profile/${post.collaborator!.username}`)}
                    className="text-xs font-semibold text-[#B9A6FF] hover:underline"
                  >
                    @{post.collaborator.username}
                  </button>
                </>
              )}
            </div>
            <div className="flex items-center gap-1.5 text-xs text-[var(--text-secondary)] flex-wrap">
              <span>@{post.author.username}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono">{formatRelativeTime(post.createdAt)}</span>
              {post.audience !== 'PUBLIC' && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="inline-flex items-center gap-1">
                    <AudienceIcon className="w-3 h-3" /> {aud.label}
                  </span>
                </>
              )}
              {post.isPinned && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-[#8CCBFF] inline-flex items-center gap-1">
                    <Pin className="w-3 h-3" /> Pinned
                  </span>
                </>
              )}
              {post.location && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="inline-flex items-center gap-1">
                    <MapPin className="w-3 h-3" /> {post.location}
                  </span>
                </>
              )}
            </div>
          </div>
        </div>

        <div className="relative">
          <button
            type="button"
            onClick={() => setMenuOpen((v) => !v)}
            aria-label="Post options"
            className="min-w-[40px] min-h-[40px] rounded-xl hover:bg-black/5 dark:hover:bg-white/10 flex items-center justify-center"
          >
            <MoreHorizontal className="w-5 h-5 text-[var(--text-secondary)]" />
          </button>
          {menuOpen && (
            <div className="absolute right-0 mt-1 w-44 clay-surface p-1.5 z-20 space-y-0.5">
              {isAuthor && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setEditCaption(post.caption);
                      setEditOpen(true);
                      setMenuOpen(false);
                    }}
                    className="w-full px-3 py-2 rounded-xl text-left text-xs font-medium hover:bg-black/5 dark:hover:bg-white/10 flex items-center gap-2"
                  >
                    <Edit3 className="w-3.5 h-3.5" /> Edit post
                  </button>
                  <button
                    type="button"
                    onClick={handlePin}
                    className="w-full px-3 py-2 rounded-xl text-left text-xs font-medium hover:bg-black/5 dark:hover:bg-white/10 flex items-center gap-2"
                  >
                    <Pin className="w-3.5 h-3.5" /> {post.isPinned ? 'Unpin' : 'Pin to profile'}
                  </button>
                  <button
                    type="button"
                    onClick={handleDelete}
                    className="w-full px-3 py-2 rounded-xl text-left text-xs font-medium text-rose-400 hover:bg-rose-500/10 flex items-center gap-2"
                  >
                    <Trash2 className="w-3.5 h-3.5" /> Delete post
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  onReport({ type: 'POST', id: post.id, label: `@${post.author.username}'s post` });
                }}
                className="w-full px-3 py-2 rounded-xl text-left text-xs font-medium text-amber-400 hover:bg-amber-500/10 flex items-center gap-2"
              >
                <Flag className="w-3.5 h-3.5" /> Report post
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Caption */}
      {post.caption && (
        <p className="text-[15px] leading-relaxed whitespace-pre-wrap break-words">{renderCaption(post.caption)}</p>
      )}

      {/* Media Carousel */}
      {post.media.length > 0 && activeMedia && (
        <div className="relative rounded-2xl overflow-hidden bg-black/20 border border-[var(--border-hairline)]">
          {activeMedia.mediaType === 'VIDEO' ? (
            <video
              src={mediaUrl(activeMedia.url)}
              poster={activeMedia.thumbnailUrl ? mediaUrl(activeMedia.thumbnailUrl) : undefined}
              controls
              className="w-full max-h-[480px] object-cover bg-black"
            />
          ) : (
            <MediaImage
              src={activeMedia.url}
              alt={post.caption.slice(0, 60) || 'Post media'}
              className="w-full max-h-[520px] object-cover"
              fallbackClassName="w-full h-56"
            />
          )}

          {post.media.length > 1 && (
            <>
              <button
                type="button"
                onClick={() => setSlideIdx((i) => (i - 1 + post.media.length) % post.media.length)}
                aria-label="Previous slide"
                className="absolute left-3 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full glass-panel flex items-center justify-center text-white"
              >
                <ChevronLeft className="w-5 h-5" />
              </button>
              <button
                type="button"
                onClick={() => setSlideIdx((i) => (i + 1) % post.media.length)}
                aria-label="Next slide"
                className="absolute right-3 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full glass-panel flex items-center justify-center text-white"
              >
                <ChevronRight className="w-5 h-5" />
              </button>
              <div className="absolute bottom-3 left-1/2 -translate-x-1/2 flex items-center gap-1.5 px-2.5 py-1 rounded-full glass-panel">
                {post.media.map((m, idx) => (
                  <button
                    key={m.id}
                    type="button"
                    aria-label={`Slide ${idx + 1}`}
                    onClick={() => setSlideIdx(idx)}
                    className={`w-2 h-2 rounded-full transition-all ${idx === slideIdx ? 'bg-white w-4' : 'bg-white/40'}`}
                  />
                ))}
              </div>
            </>
          )}
        </div>
      )}

      {/* Action Bar */}
      <div className="flex items-center justify-between pt-2 border-t border-[var(--border-hairline)]">
        <div className="flex items-center gap-1 sm:gap-3">
          <button
            type="button"
            onClick={toggleLike}
            className={`min-h-[40px] px-2.5 rounded-xl flex items-center gap-1.5 text-xs font-medium transition-colors ${
              post.likedByMe ? 'text-[#F3B8D8]' : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <Heart className={`w-4 h-4 ${post.likedByMe ? 'fill-[#F3B8D8]' : ''}`} />
            <span className="font-mono">{post.counts.likes}</span>
          </button>

          <button
            type="button"
            onClick={() => setShowComments((v) => !v)}
            className="min-h-[40px] px-2.5 rounded-xl flex items-center gap-1.5 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors"
          >
            <MessageCircle className="w-4 h-4" />
            <span className="font-mono">{post.counts.comments}</span>
          </button>

          <button
            type="button"
            onClick={toggleRepost}
            className={`min-h-[40px] px-2.5 rounded-xl flex items-center gap-1.5 text-xs font-medium transition-colors ${
              post.repostedByMe ? 'text-[#8CCBFF]' : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <Repeat2 className="w-4 h-4" />
            <span className="font-mono">{post.counts.reposts}</span>
          </button>

          <button
            type="button"
            onClick={handleShare}
            aria-label="Share post"
            className="min-h-[40px] px-2.5 rounded-xl flex items-center gap-1.5 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors"
          >
            <Share2 className="w-4 h-4" />
            <span className="font-mono">{post.sharesCount || 0}</span>
          </button>
        </div>

        <div className="flex items-center gap-3">
          <span className="text-xs font-mono text-[var(--text-secondary)] inline-flex items-center gap-1">
            <Eye className="w-3.5 h-3.5" /> {post.viewsCount}
          </span>
          <button
            type="button"
            onClick={toggleSave}
            aria-label="Bookmark post"
            className={`min-w-[40px] min-h-[40px] rounded-xl flex items-center justify-center transition-colors ${
              post.savedByMe ? 'text-[#B9A6FF]' : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <Bookmark className={`w-4 h-4 ${post.savedByMe ? 'fill-[#B9A6FF]' : ''}`} />
          </button>
        </div>
      </div>

      {/* Threaded Comments Section */}
      {showComments && (
        <div className="pt-3 border-t border-[var(--border-hairline)] space-y-3">
          <form onSubmit={submitComment} className="flex items-center gap-2">
            <div className="relative flex-1">
              <MessageCircle className="w-3.5 h-3.5 text-[var(--text-secondary)] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={commentText}
                onChange={(e) => setCommentText(e.target.value)}
                placeholder={replyTo ? `Replying to @${replyTo.username}...` : 'Write a comment...'}
                className="w-full pl-8 pr-3.5 py-2 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-hairline)] text-sm"
              />
            </div>
            {replyTo && (
              <button
                type="button"
                onClick={() => setReplyTo(null)}
                className="text-xs text-[var(--text-secondary)] px-2 inline-flex items-center gap-1 hover:text-[var(--text-primary)]"
              >
                <X className="w-3.5 h-3.5" /> Cancel
              </button>
            )}
            <button
              type="submit"
              disabled={busyComment || !commentText.trim()}
              aria-label="Post comment"
              className="min-w-[40px] min-h-[40px] px-3 rounded-xl clay-button flex items-center justify-center"
            >
              <Send className="w-4 h-4" />
            </button>
          </form>

          {post.comments.length === 0 ? (
            <p className="text-xs text-[var(--text-secondary)] py-1">No comments yet. Start the conversation.</p>
          ) : (
            <div className="space-y-3">
              {post.comments.map((c) => {
                const reactions = safeJsonParse<Record<string, string[]>>(c.reactionsJson, {});
                return (
                  <div key={c.id} className="space-y-2">
                    <div className="flex items-start gap-2.5">
                      <Avatar src={c.author.profile?.avatarUrl} name={c.author.profile?.displayName || c.author.username} size="xs" />
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-1.5 text-xs">
                          <span className="font-semibold">{c.author.profile?.displayName || c.author.username}</span>
                          <span className="text-[var(--text-secondary)]">@{c.author.username}</span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono text-[var(--text-secondary)]">{formatRelativeTime(c.createdAt)}</span>
                        </div>
                        <p className="text-sm mt-0.5 break-words">{c.content}</p>
                        <div className="flex items-center gap-3 mt-1 text-[11px] text-[var(--text-secondary)]">
                          <button
                            type="button"
                            onClick={() => setReplyTo({ id: c.id, username: c.author.username })}
                            className="hover:text-[var(--text-primary)] font-medium"
                          >
                            Reply
                          </button>
                          {COMMENT_REACTIONS.map(({ key, legacy }) => {
                            const count = (reactions[key]?.length || 0) + (reactions[legacy]?.length || 0);
                            return (
                              <button
                                key={key}
                                type="button"
                                aria-label={`React with ${getReactionLabel(key)}`}
                                onClick={() => reactToComment(c.id, key)}
                                className="hover:text-[var(--text-primary)] inline-flex items-center gap-1"
                              >
                                <ReactionIcon reaction={key} />
                                {count > 0 ? <span className="font-mono">{count}</span> : null}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    </div>

                    {c.replies && c.replies.length > 0 && (
                      <div className="pl-9 space-y-2">
                        {c.replies.map((r) => (
                          <div key={r.id} className="flex items-start gap-2">
                            <Avatar src={r.author.profile?.avatarUrl} name={r.author.profile?.displayName || r.author.username} size="xs" />
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5 text-xs">
                                <span className="font-semibold">{r.author.profile?.displayName || r.author.username}</span>
                                <span className="font-mono text-[var(--text-secondary)]">{formatRelativeTime(r.createdAt)}</span>
                              </div>
                              <p className="text-xs mt-0.5">{r.content}</p>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Edit Post Modal */}
      <GlassModal
        open={editOpen}
        onClose={() => setEditOpen(false)}
        title="Edit Post"
        titleIcon={<Edit3 className="w-4 h-4 text-[#B9A6FF]" />}
      >
        <form onSubmit={handleEditSave} className="space-y-4">
          <textarea
            rows={4}
            value={editCaption}
            onChange={(e) => setEditCaption(e.target.value)}
            className="w-full px-3.5 py-2.5 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-hairline)] text-sm"
          />
          <div className="flex justify-end gap-3">
            <button type="button" onClick={() => setEditOpen(false)} className="px-4 py-2 rounded-xl text-sm clay-secondary inline-flex items-center gap-1.5">
              <X className="w-4 h-4" /> Cancel
            </button>
            <button type="submit" className="px-4 py-2 rounded-xl text-sm font-semibold clay-button inline-flex items-center gap-1.5">
              <Check className="w-4 h-4" /> Save Changes
            </button>
          </div>
        </form>
      </GlassModal>
    </article>
  );
}
