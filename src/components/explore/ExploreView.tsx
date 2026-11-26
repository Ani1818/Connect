import React, { useEffect, useState } from 'react';
import {
  Compass,
  Film,
  Flame,
  FileText,
  Hash,
  History,
  LayoutGrid,
  RefreshCw,
  Search,
  Trash2,
  TrendingUp,
  Users,
  Users2,
} from 'lucide-react';
import { useRouter } from '../../context/RouterContext';
import { apiFetch, mediaUrl } from '../../lib/api';
import { Avatar, MediaImage, VerifiedBadge } from '../ui/Primitives';

interface ExplorePayload {
  users: {
    id: string;
    username: string;
    displayName: string;
    avatarUrl: string;
    bio: string;
    isVerified: boolean;
    followersCount: number;
    postsCount: number;
  }[];
  hashtags: { id: string; tag: string; usageCount: number }[];
  posts: {
    id: string;
    caption: string;
    viewsCount: number;
    author: { username: string; profile?: { displayName: string; avatarUrl: string } | null };
    media: { url: string; mediaType: string }[];
    _count: { likes: number; comments: number };
  }[];
  reels: {
    id: string;
    caption: string;
    coverUrl: string;
    videoUrl: string;
    viewsCount: number;
    author: { username: string };
  }[];
  communities: {
    id: string;
    name: string;
    description: string;
    iconUrl: string;
    _count: { members: number; channels: number };
  }[];
  recentSearches: string[];
}

export function ExploreView({ onToast }: { onToast?: (msg: string) => void } = {}) {
  const { searchParams, navigate } = useRouter();
  const initialQ = searchParams.get('q') || '';
  const [query, setQuery] = useState(initialQ);
  const [tab, setTab] = useState<'all' | 'people' | 'posts' | 'reels' | 'communities'>('all');
  const [data, setData] = useState<ExplorePayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const runSearch = async (term: string) => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<ExplorePayload>(`/api/explore${term ? `?q=${encodeURIComponent(term)}` : ''}`);
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load Explore right now.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    setQuery(initialQ);
    runSearch(initialQ);
  }, [initialQ]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    runSearch(query);
  };

  const clearHistory = async () => {
    try {
      await apiFetch('/api/explore/recent', { method: 'DELETE' });
      setData((prev) => (prev ? { ...prev, recentSearches: [] } : prev));
      onToast?.('Search history cleared.');
    } catch (err) {
      onToast?.(err instanceof Error ? err.message : 'Failed to clear search history.');
    }
  };

  const filterTabs: { id: 'all' | 'people' | 'posts' | 'reels' | 'communities'; label: string; icon: React.ReactNode }[] = [
    { id: 'all', label: 'All', icon: <LayoutGrid className="w-3.5 h-3.5" /> },
    { id: 'people', label: 'People', icon: <Users className="w-3.5 h-3.5" /> },
    { id: 'posts', label: 'Posts', icon: <FileText className="w-3.5 h-3.5" /> },
    { id: 'reels', label: 'Reels', icon: <Film className="w-3.5 h-3.5" /> },
    { id: 'communities', label: 'Communities', icon: <Users2 className="w-3.5 h-3.5" /> },
  ];

  return (
    <div className="max-w-4xl mx-auto px-4 py-6 space-y-6">
      <div className="space-y-1.5">
        <h1 className="font-display text-2xl font-bold tracking-tight flex items-center gap-2.5">
          <Compass className="w-6 h-6 text-[#B9A6FF]" />
          <span>Explore & Discovery</span>
        </h1>
        <p className="text-sm text-[var(--text-secondary)]">Search people, hashtags, posts, reels, and communities across CONNECT.</p>
      </div>

      <form onSubmit={handleSubmit} className="flex gap-2">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-[var(--text-secondary)] absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search @username, #hashtag, locations, or communities..."
            className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-sm focus:outline-none focus:ring-2 focus:ring-[#6C4CE3]"
          />
        </div>
        <button type="submit" className="px-5 py-2.5 rounded-xl clay-button text-sm font-semibold flex items-center gap-1.5">
          <Search className="w-4 h-4" />
          <span>Search</span>
        </button>
      </form>

      {/* Recent Searches */}
      {data && data.recentSearches.length > 0 && (
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-2 flex-wrap text-xs">
            <span className="text-[var(--text-secondary)] flex items-center gap-1">
              <History className="w-3.5 h-3.5" /> Recent:
            </span>
            {data.recentSearches.map((item) => (
              <button
                key={item}
                type="button"
                onClick={() => {
                  setQuery(item);
                  runSearch(item);
                }}
                className="px-2.5 py-1 rounded-lg clay-secondary hover:text-[#B9A6FF]"
              >
                {item}
              </button>
            ))}
          </div>
          <button type="button" onClick={clearHistory} className="text-xs text-[var(--text-secondary)] hover:text-rose-400 flex items-center gap-1">
            <Trash2 className="w-3.5 h-3.5" /> Clear history
          </button>
        </div>
      )}

      {/* Filter Tabs */}
      <div className="flex items-center gap-1 p-1 rounded-2xl clay-secondary w-fit overflow-x-auto max-w-full">
        {filterTabs.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap flex items-center gap-1.5 ${
              tab === t.id ? 'clay-button' : 'text-[var(--text-secondary)]'
            }`}
          >
            {t.icon}
            <span>{t.label}</span>
          </button>
        ))}
      </div>

      {loading ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {[1, 2, 3, 4].map((n) => (
            <div key={n} className="clay-surface h-28 animate-pulse" />
          ))}
        </div>
      ) : error || !data ? (
        <div className="clay-surface p-8 text-center space-y-3">
          <Compass className="w-9 h-9 text-[var(--text-secondary)] mx-auto" />
          <p className="font-display text-lg font-bold">Unable to load Explore</p>
          <p className="text-sm text-[var(--text-secondary)]">{error || 'Please try again.'}</p>
          <button type="button" onClick={() => runSearch(query)} className="px-4 py-2 rounded-xl clay-button text-xs font-semibold inline-flex items-center gap-1.5">
            <RefreshCw className="w-3.5 h-3.5" /> Retry
          </button>
        </div>
      ) : (
        <div className="space-y-8">
          {/* Hashtags */}
          {tab === 'all' && data.hashtags.length > 0 && (
            <section className="space-y-3">
              <h2 className="font-display text-sm font-bold text-[var(--text-secondary)] flex items-center gap-1.5">
                <TrendingUp className="w-4 h-4 text-[#B9A6FF]" />
                <span>Trending Hashtags</span>
              </h2>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                {data.hashtags.map((h) => (
                  <button
                    key={h.id}
                    type="button"
                    onClick={() => {
                      setQuery(`#${h.tag}`);
                      runSearch(h.tag);
                    }}
                    className="clay-surface p-3.5 text-left hover:border-[#6C4CE3]/50 transition-colors"
                  >
                    <div className="flex items-center gap-1.5 font-semibold text-sm">
                      <Hash className="w-4 h-4 text-[#B9A6FF]" />
                      <span className="truncate">{h.tag}</span>
                    </div>
                    <p className="font-mono text-xs text-[var(--text-secondary)] mt-1">{h.usageCount} posts</p>
                  </button>
                ))}
              </div>
            </section>
          )}

          {/* People */}
          {(tab === 'all' || tab === 'people') && (
            <section className="space-y-3">
              <h2 className="font-display text-sm font-bold text-[var(--text-secondary)] flex items-center gap-1.5">
                <Users className="w-4 h-4 text-[#8CCBFF]" />
                <span>People</span>
              </h2>
              {data.users.length === 0 ? (
                <p className="text-sm text-[var(--text-secondary)]">No matching users.</p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {data.users.map((u) => (
                    <button
                      key={u.id}
                      type="button"
                      onClick={() => navigate(`/profile/${u.username}`)}
                      className="clay-surface p-4 flex items-center gap-3.5 text-left hover:border-[#6C4CE3]/50 transition-colors"
                    >
                      <Avatar src={u.avatarUrl} name={u.displayName} size="md" />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="font-semibold text-sm truncate">{u.displayName}</span>
                          {u.isVerified && <VerifiedBadge />}
                        </div>
                        <p className="text-xs text-[var(--text-secondary)] truncate">
                          @{u.username} · {u.followersCount} followers
                        </p>
                        {u.bio && <p className="text-xs text-[var(--text-secondary)] truncate mt-1">{u.bio}</p>}
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </section>
          )}

          {/* Communities */}
          {(tab === 'all' || tab === 'communities') && data.communities.length > 0 && (
            <section className="space-y-3">
              <h2 className="font-display text-sm font-bold text-[var(--text-secondary)] flex items-center gap-1.5">
                <Users2 className="w-4 h-4 text-[#B9A6FF]" />
                <span>Communities</span>
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {data.communities.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => navigate(`/communities/${c.id}`)}
                    className="clay-surface p-4 flex items-center gap-3.5 text-left hover:border-[#6C4CE3]/50 transition-colors"
                  >
                    <Avatar src={c.iconUrl} name={c.name} size="md" />
                    <div className="min-w-0 flex-1">
                      <p className="font-semibold text-sm truncate">{c.name}</p>
                      <p className="text-xs text-[var(--text-secondary)] line-clamp-1">{c.description}</p>
                      <p className="font-mono text-[11px] text-[#8CCBFF] mt-1 flex items-center gap-1.5">
                        <Users className="w-3 h-3" /> {c._count.members} members · {c._count.channels} channels
                      </p>
                    </div>
                  </button>
                ))}
              </div>
            </section>
          )}

          {/* Posts */}
          {(tab === 'all' || tab === 'posts') && (
            <section className="space-y-3">
              <h2 className="font-display text-sm font-bold text-[var(--text-secondary)] flex items-center gap-1.5">
                <Flame className="w-4 h-4 text-[#F3B8D8]" />
                <span>Trending Posts</span>
              </h2>
              {data.posts.length === 0 ? (
                <p className="text-sm text-[var(--text-secondary)]">No matching public posts.</p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  {data.posts.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => navigate(`/profile/${p.author.username}`)}
                      className="clay-surface overflow-hidden text-left flex flex-col"
                    >
                      {p.media[0] ? (
                        <MediaImage
                          src={mediaUrl(p.media[0].url)}
                          alt={p.caption.slice(0, 40)}
                          className="w-full h-40 object-cover"
                          fallbackClassName="w-full h-40"
                        />
                      ) : (
                        <div className="h-40 p-4 flex items-center bg-gradient-to-br from-[#6C4CE3]/20 to-[#8CCBFF]/10">
                          <p className="text-xs line-clamp-4">{p.caption}</p>
                        </div>
                      )}
                      <div className="p-3 space-y-1">
                        <p className="text-xs font-semibold truncate">@{p.author.username}</p>
                        <p className="text-xs text-[var(--text-secondary)] line-clamp-2">{p.caption}</p>
                        <p className="font-mono text-[11px] text-[var(--text-secondary)] pt-1">
                          {p._count.likes} likes · {p._count.comments} comments
                        </p>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </section>
          )}

          {/* Reels */}
          {(tab === 'all' || tab === 'reels') && data.reels.length > 0 && (
            <section className="space-y-3">
              <h2 className="font-display text-sm font-bold text-[var(--text-secondary)] flex items-center gap-1.5">
                <Film className="w-4 h-4 text-[#8CCBFF]" />
                <span>Reels</span>
              </h2>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                {data.reels.map((r) => (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => navigate('/reels')}
                    className="clay-surface overflow-hidden text-left relative aspect-[9/14] group"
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
                    <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-transparent p-3 flex flex-col justify-end text-white">
                      <p className="text-xs font-semibold truncate">@{r.author.username}</p>
                      <p className="font-mono text-[11px] text-white/80">{r.viewsCount} views</p>
                    </div>
                  </button>
                ))}
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  );
}

