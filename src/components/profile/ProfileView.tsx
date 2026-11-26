import React, { useEffect, useState } from 'react';
import {
  Ban,
  Bookmark,
  Camera,
  Check,
  Copy,
  Edit3,
  ExternalLink,
  FileText,
  Film,
  Flag,
  Globe,
  Lock,
  MapPin,
  MessageSquare,
  QrCode,
  ShieldAlert,
  Star,
  UserCheck,
  UserPlus,
  UserX,
  VolumeX,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useRouter } from '../../context/RouterContext';
import { apiFetch, copyToClipboard, formatRelativeTime, mediaUrl } from '../../lib/api';
import { PostItem } from '../../types';
import { PostCard } from '../feed/PostCard';
import { Avatar, GlassModal, MediaImage, VerifiedBadge } from '../ui/Primitives';

interface ProfileData {
  id: string;
  username: string;
  role: string;
  isVerified: boolean;
  isOnline: boolean;
  lastActiveAt: string | null;
  displayName: string;
  bio: string;
  website: string;
  location: string;
  avatarUrl: string;
  coverUrl: string;
  isPrivate: boolean;
  counts: { followers: number; following: number; posts: number; reels: number };
  highlights: { id: string; title: string; coverUrl: string }[];
  qrDataUrl: string;
  viewerState: {
    isOwner: boolean;
    isBlocked: boolean;
    isFollowing: boolean;
    isCloseFriend: boolean;
    followRequestPending: boolean;
    isMuted: boolean;
    isRestricted: boolean;
    canViewContent: boolean;
  };
  posts: PostItem[];
  reels: { id: string; videoUrl: string; coverUrl: string; caption: string; viewsCount: number }[];
  savedPosts: PostItem[];
}

export function ProfileView({
  username,
  onReport,
  onToast,
}: {
  username: string;
  onReport: (target: { type: 'USER' | 'POST'; id: string; label: string }) => void;
  onToast: (msg: string) => void;
}) {
  const { refreshUser } = useAuth();
  const { navigate } = useRouter();
  const [profile, setProfile] = useState<ProfileData | null>(null);
  const [tab, setTab] = useState<'posts' | 'reels' | 'saved'>('posts');
  const [loading, setLoading] = useState(true);
  const [editOpen, setEditOpen] = useState(false);
  const [qrOpen, setQrOpen] = useState(false);

  const [editUsername, setEditUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [bio, setBio] = useState('');
  const [website, setWebsite] = useState('');
  const [location, setLocation] = useState('');
  const [isPrivate, setIsPrivate] = useState(false);

  const loadProfile = async () => {
    setLoading(true);
    try {
      const data = await apiFetch<{ profile: ProfileData }>(`/api/users/${encodeURIComponent(username)}`);
      setProfile(data.profile);
      setEditUsername(data.profile.username);
      setDisplayName(data.profile.displayName);
      setBio(data.profile.bio);
      setWebsite(data.profile.website);
      setLocation(data.profile.location);
      setIsPrivate(data.profile.isPrivate);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Profile not found.');
      setProfile(null);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (username) loadProfile();
  }, [username]);

  const handleFollow = async () => {
    if (!profile) return;
    try {
      const res = await apiFetch<{ status: string }>(`/api/users/${profile.id}/follow`, { method: 'POST' });
      onToast(
        res.status === 'following'
          ? `Following @${profile.username}`
          : res.status === 'requested'
          ? 'Follow request sent.'
          : 'Unfollowed.'
      );
      loadProfile();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Action failed.');
    }
  };

  const toggleCloseFriend = async () => {
    if (!profile) return;
    try {
      const res = await apiFetch<{ isCloseFriend: boolean }>(`/api/users/${profile.id}/close-friend`, { method: 'POST' });
      onToast(res.isCloseFriend ? 'Added to Close Friends.' : 'Removed from Close Friends.');
      loadProfile();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Follow user first.');
    }
  };

  const handleSafetyAction = async (action: 'block' | 'mute' | 'restrict', active: boolean) => {
    if (!profile) return;
    try {
      await apiFetch(`/api/users/${profile.id}/${action}`, { method: active ? 'DELETE' : 'POST' });
      onToast(`${action} ${active ? 'removed' : 'applied'}.`);
      loadProfile();
    } catch (err) {
      onToast(err instanceof Error ? err.message : `Failed to ${action} user.`);
    }
  };

  const startMessage = async () => {
    if (!profile) return;
    try {
      const res = await apiFetch<{ conversationId: string }>('/api/messages/conversations', {
        method: 'POST',
        body: JSON.stringify({ targetUserId: profile.id }),
      });
      navigate(`/messages?conv=${res.conversationId}`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Cannot message this user.');
    }
  };

  const saveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiFetch<{ username?: string }>('/api/users/me/profile', {
        method: 'PATCH',
        body: JSON.stringify({ username: editUsername, displayName, bio, website, location, isPrivate }),
      });
      await refreshUser();
      setEditOpen(false);
      onToast('Profile updated.');
      if (res.username && res.username !== username) {
        navigate(`/profile/${res.username}`);
      } else {
        loadProfile();
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Update failed.');
    }
  };

  const uploadMedia = async (kind: 'avatar' | 'cover', file?: File | null) => {
    if (!file) return;
    const form = new FormData();
    form.append('file', file);
    try {
      await apiFetch(`/api/users/me/${kind}`, { method: 'POST', body: form });
      await refreshUser();
      loadProfile();
      onToast(`${kind === 'avatar' ? 'Profile photo' : 'Cover image'} updated.`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Upload failed.');
    }
  };

  if (loading) {
    return (
      <div className="max-w-3xl mx-auto px-4 py-6">
        <div className="clay-surface h-64 animate-pulse" />
      </div>
    );
  }

  if (!profile) {
    return (
      <div className="max-w-3xl mx-auto px-4 py-12 text-center clay-surface mt-6 space-y-2">
        <UserX className="w-9 h-9 text-[var(--text-secondary)] mx-auto" />
        <p className="font-display text-lg font-bold">User not found</p>
      </div>
    );
  }

  return (
    <div className="max-w-3xl mx-auto px-4 py-6 space-y-6">
      {/* Profile Hero Card */}
      <section className="clay-surface overflow-hidden">
        {/* Cover */}
        <div className="relative h-44 sm:h-52 bg-gradient-to-r from-[#2E2363] via-[#6C4CE3]/50 to-[#8CCBFF]/30">
          {profile.coverUrl && (
            <MediaImage
              src={mediaUrl(profile.coverUrl)}
              alt="Cover"
              className="w-full h-full object-cover"
              fallbackClassName="w-full h-full"
            />
          )}
          {profile.viewerState.isOwner && (
            <label className="absolute bottom-3 right-3 px-3 py-1.5 rounded-xl glass-panel text-xs font-semibold text-white cursor-pointer flex items-center gap-1.5">
              <Camera className="w-3.5 h-3.5" /> Change Cover
              <input type="file" accept="image/*" className="hidden" onChange={(e) => uploadMedia('cover', e.target.files?.[0])} />
            </label>
          )}
        </div>

        <div className="p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 -mt-14 sm:-mt-16">
            <div className="relative w-fit">
              <Avatar src={profile.avatarUrl} name={profile.displayName} size="xl" isOnline={profile.isOnline} />
              {profile.viewerState.isOwner && (
                <label
                  title="Change avatar"
                  className="absolute bottom-0 right-0 w-8 h-8 rounded-full clay-button flex items-center justify-center cursor-pointer"
                >
                  <Camera className="w-4 h-4" />
                  <input type="file" accept="image/*" className="hidden" onChange={(e) => uploadMedia('avatar', e.target.files?.[0])} />
                </label>
              )}
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              {profile.viewerState.isOwner ? (
                <button type="button" onClick={() => setEditOpen(true)} className="px-4 py-2 rounded-xl clay-button text-xs font-semibold flex items-center gap-1.5">
                  <Edit3 className="w-3.5 h-3.5" /> Edit Profile
                </button>
              ) : (
                <>
                  <button type="button" onClick={handleFollow} className="px-4 py-2 rounded-xl clay-button text-xs font-semibold flex items-center gap-1.5">
                    {profile.viewerState.isFollowing ? <UserCheck className="w-4 h-4" /> : <UserPlus className="w-4 h-4" />}
                    {profile.viewerState.isFollowing
                      ? 'Following'
                      : profile.viewerState.followRequestPending
                      ? 'Requested'
                      : 'Follow'}
                  </button>
                  <button type="button" onClick={startMessage} className="px-4 py-2 rounded-xl clay-secondary text-xs font-semibold flex items-center gap-1.5">
                    <MessageSquare className="w-4 h-4" /> Message
                  </button>
                  {profile.viewerState.isFollowing && (
                    <button
                      type="button"
                      onClick={toggleCloseFriend}
                      title="Toggle Close Friend"
                      className={`p-2 rounded-xl clay-secondary ${profile.viewerState.isCloseFriend ? 'text-emerald-400' : ''}`}
                    >
                      <Star className="w-4 h-4" />
                    </button>
                  )}
                </>
              )}
              <button type="button" onClick={() => setQrOpen(true)} aria-label="Share Profile QR" className="p-2 rounded-xl clay-secondary">
                <QrCode className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="font-display text-2xl font-bold">{profile.displayName}</h1>
              {profile.isVerified && <VerifiedBadge />}
              <span className="text-xs text-[var(--text-secondary)] inline-flex items-center gap-1">
                {profile.isPrivate ? <Lock className="w-3.5 h-3.5" /> : <Globe className="w-3.5 h-3.5" />}
                {profile.isPrivate ? 'Private' : 'Public'}
              </span>
            </div>
            <div className="flex items-center gap-2 text-xs text-[var(--text-secondary)]">
              <span>@{profile.username}</span>
              {profile.isOnline ? (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-emerald-400">Online now</span>
                </>
              ) : profile.lastActiveAt ? (
                <>
                  <span aria-hidden="true">·</span>
                  <span>Active {formatRelativeTime(profile.lastActiveAt)} ago</span>
                </>
              ) : null}
            </div>
            {profile.bio && <p className="text-sm leading-relaxed pt-1">{profile.bio}</p>}
            <div className="flex items-center gap-4 text-xs text-[var(--text-secondary)] pt-1 flex-wrap">
              {profile.location && (
                <span className="inline-flex items-center gap-1">
                  <MapPin className="w-3.5 h-3.5" /> {profile.location}
                </span>
              )}
              {profile.website && (
                <a
                  href={profile.website}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-[#8CCBFF] hover:underline"
                >
                  <ExternalLink className="w-3.5 h-3.5" /> {profile.website.replace(/^https?:\/\//, '')}
                </a>
              )}
            </div>
          </div>

          {/* Counts & Safety Controls */}
          <div className="flex items-center justify-between pt-3 border-t border-[var(--border-hairline)] flex-wrap gap-3">
            <div className="flex items-center gap-5 text-sm">
              <span>
                <strong className="font-mono">{profile.counts.posts}</strong>{' '}
                <span className="text-xs text-[var(--text-secondary)]">posts</span>
              </span>
              <span>
                <strong className="font-mono">{profile.counts.followers}</strong>{' '}
                <span className="text-xs text-[var(--text-secondary)]">followers</span>
              </span>
              <span>
                <strong className="font-mono">{profile.counts.following}</strong>{' '}
                <span className="text-xs text-[var(--text-secondary)]">following</span>
              </span>
            </div>

            {!profile.viewerState.isOwner && (
              <div className="flex items-center gap-2 text-xs">
                <button
                  type="button"
                  onClick={() => handleSafetyAction('mute', profile.viewerState.isMuted)}
                  className="px-2.5 py-1 rounded-lg clay-secondary flex items-center gap-1"
                >
                  <VolumeX className="w-3.5 h-3.5" /> {profile.viewerState.isMuted ? 'Unmute' : 'Mute'}
                </button>
                <button
                  type="button"
                  onClick={() => handleSafetyAction('restrict', profile.viewerState.isRestricted)}
                  className="px-2.5 py-1 rounded-lg clay-secondary flex items-center gap-1"
                >
                  <ShieldAlert className="w-3.5 h-3.5" /> {profile.viewerState.isRestricted ? 'Unrestrict' : 'Restrict'}
                </button>
                <button
                  type="button"
                  onClick={() => handleSafetyAction('block', profile.viewerState.isBlocked)}
                  className="px-2.5 py-1 rounded-lg clay-secondary text-rose-400 flex items-center gap-1"
                >
                  <Ban className="w-3.5 h-3.5" /> {profile.viewerState.isBlocked ? 'Unblock' : 'Block'}
                </button>
                <button
                  type="button"
                  onClick={() => onReport({ type: 'USER', id: profile.id, label: `@${profile.username}` })}
                  className="px-2.5 py-1 rounded-lg clay-secondary text-amber-400 flex items-center gap-1"
                >
                  <Flag className="w-3.5 h-3.5" /> Report
                </button>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Story Highlights */}
      {profile.highlights.length > 0 && (
        <div className="clay-surface p-4 flex items-center gap-4 overflow-x-auto">
          {profile.highlights.map((h) => (
            <div key={h.id} className="flex flex-col items-center gap-1.5 shrink-0">
              <Avatar src={h.coverUrl} name={h.title} size="lg" hasStoryRing />
              <span className="text-xs font-medium">{h.title}</span>
            </div>
          ))}
        </div>
      )}

      {/* Content Gate for Private Accounts */}
      {!profile.viewerState.canViewContent ? (
        <div className="clay-surface p-10 text-center space-y-2">
          <Lock className="w-8 h-8 mx-auto text-[#B9A6FF]" />
          <p className="font-display font-bold text-lg">This Account is Private</p>
          <p className="text-sm text-[var(--text-secondary)]">Follow @{profile.username} to view their posts and reels.</p>
        </div>
      ) : (
        <>
          <div className="flex items-center gap-1 p-1 rounded-2xl clay-secondary w-fit">
            {([
              { id: 'posts', label: 'Posts', icon: <FileText className="w-3.5 h-3.5" /> },
              { id: 'reels', label: 'Reels', icon: <Film className="w-3.5 h-3.5" /> },
              ...(profile.viewerState.isOwner ? [{ id: 'saved', label: 'Saved', icon: <Bookmark className="w-3.5 h-3.5" /> }] : []),
            ] as const).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id as 'posts' | 'reels' | 'saved')}
                className={`px-4 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 ${
                  tab === t.id ? 'clay-button' : 'text-[var(--text-secondary)]'
                }`}
              >
                {t.icon}
                <span>{t.label}</span>
              </button>
            ))}
          </div>

          {tab === 'posts' && (
            <div className="space-y-5">
              {profile.posts.length === 0 ? (
                <div className="clay-surface p-8 text-center text-sm text-[var(--text-secondary)]">No posts yet.</div>
              ) : (
                profile.posts.map((post) => (
                  <PostCard
                    key={post.id}
                    post={post}
                    onUpdated={(u) => setProfile((p) => (p ? { ...p, posts: p.posts.map((x) => (x.id === u.id ? u : x)) } : p))}
                    onDeleted={(id) => setProfile((p) => (p ? { ...p, posts: p.posts.filter((x) => x.id !== id) } : p))}
                    onReport={(target) => onReport(target)}
                    onToast={onToast}
                  />
                ))
              )}
            </div>
          )}

          {tab === 'reels' && (
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
              {profile.reels.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => navigate('/reels')}
                  className="clay-surface overflow-hidden aspect-[9/14] relative text-left"
                >
                  {r.coverUrl ? (
                    <MediaImage
                      src={mediaUrl(r.coverUrl)}
                      alt={r.caption}
                      className="w-full h-full object-cover"
                      fallbackClassName="w-full h-full"
                    />
                  ) : (
                    <video src={mediaUrl(r.videoUrl)} className="w-full h-full object-cover" muted />
                  )}
                  <div className="absolute inset-x-0 bottom-0 p-3 bg-gradient-to-t from-black/80 text-white text-xs">
                    <span className="font-mono">{r.viewsCount} views</span>
                  </div>
                </button>
              ))}
            </div>
          )}

          {tab === 'saved' && (
            <div className="space-y-5">
              {profile.savedPosts.length === 0 ? (
                <div className="clay-surface p-8 text-center text-sm text-[var(--text-secondary)]">No bookmarked posts yet.</div>
              ) : (
                profile.savedPosts.map((post) => (
                  <PostCard
                    key={post.id}
                    post={post}
                    onUpdated={() => loadProfile()}
                    onDeleted={() => loadProfile()}
                    onReport={(target) => onReport(target)}
                    onToast={onToast}
                  />
                ))
              )}
            </div>
          )}
        </>
      )}

      {/* Edit Profile Modal */}
      <GlassModal
        open={editOpen}
        onClose={() => setEditOpen(false)}
        title="Edit Profile"
        titleIcon={<Edit3 className="w-4 h-4 text-[#B9A6FF]" />}
      >
        <form onSubmit={saveProfile} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold mb-1">Username</label>
              <input
                type="text"
                required
                value={editUsername}
                onChange={(e) => setEditUsername(e.target.value.toLowerCase())}
                className="w-full px-3.5 py-2 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-hairline)] text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Display Name</label>
              <input
                type="text"
                required
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                className="w-full px-3.5 py-2 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-hairline)] text-sm"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">Bio</label>
            <textarea
              rows={3}
              value={bio}
              onChange={(e) => setBio(e.target.value)}
              className="w-full px-3.5 py-2 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-hairline)] text-sm"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold mb-1">Location</label>
              <input
                type="text"
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                className="w-full px-3.5 py-2 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-hairline)] text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Website</label>
              <input
                type="text"
                value={website}
                onChange={(e) => setWebsite(e.target.value)}
                placeholder="https://..."
                className="w-full px-3.5 py-2 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-hairline)] text-sm"
              />
            </div>
          </div>
          <label className="flex items-center gap-2.5 text-sm cursor-pointer">
            <input type="checkbox" checked={isPrivate} onChange={(e) => setIsPrivate(e.target.checked)} className="accent-[#6C4CE3]" />
            <span>Private account (approve followers manually)</span>
          </label>
          <div className="flex justify-end gap-3 pt-2">
            <button type="button" onClick={() => setEditOpen(false)} className="px-4 py-2 rounded-xl text-sm clay-secondary flex items-center gap-1.5">
              <X className="w-3.5 h-3.5" /> Cancel
            </button>
            <button type="submit" className="px-4 py-2 rounded-xl text-sm font-semibold clay-button flex items-center gap-1.5">
              <Check className="w-3.5 h-3.5" /> Save Profile
            </button>
          </div>
        </form>
      </GlassModal>

      {/* QR Code Share Modal */}
      <GlassModal
        open={qrOpen}
        onClose={() => setQrOpen(false)}
        title={`Share @${profile.username}`}
        titleIcon={<QrCode className="w-4 h-4 text-[#B9A6FF]" />}
      >
        <div className="flex flex-col items-center space-y-4 py-2">
          <img src={profile.qrDataUrl} alt="Profile QR Code" className="w-48 h-48 rounded-2xl bg-white p-2" />
          <p className="text-xs text-[var(--text-secondary)]">Scan to open @{profile.username}'s profile on CONNECT.</p>
          <button
            type="button"
            onClick={async () => {
              const ok = await copyToClipboard(`${window.location.origin}/profile/${profile.username}`);
              onToast(ok ? 'Profile link copied!' : 'Unable to copy link.');
              setQrOpen(false);
            }}
            className="px-5 py-2 rounded-xl clay-button text-xs font-semibold flex items-center gap-1.5"
          >
            <Copy className="w-3.5 h-3.5" /> Copy Profile Link
          </button>
        </div>
      </GlassModal>
    </div>
  );
}
