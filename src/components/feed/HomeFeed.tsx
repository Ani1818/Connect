import React, { useCallback, useEffect, useState } from 'react';
import { ChevronDown, Clock, Hash, MessageSquarePlus, PlusSquare, RefreshCw, Sparkles, Users, X } from 'lucide-react';
import { apiFetch } from '../../lib/api';
import { PostItem, StoryGroup } from '../../types';
import { PostCard } from './PostCard';
import { StoriesBar } from './StoriesBar';

export function HomeFeed({
  onOpenComposer,
  onReport,
  onToast,
  refreshSignal,
}: {
  onOpenComposer: () => void;
  onReport: (target: { type: 'POST'; id: string; label: string }) => void;
  onToast: (msg: string) => void;
  refreshSignal: number;
}) {
  const [tab, setTab] = useState<'for-you' | 'following' | 'latest'>('for-you');
  const [activeTag, setActiveTag] = useState<string | null>(null);
  const [posts, setPosts] = useState<PostItem[]>([]);
  const [storyGroups, setStoryGroups] = useState<StoryGroup[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);

  const loadFeed = useCallback(async () => {
    setLoading(true);
    try {
      const [feedData, storiesData] = await Promise.all([
        apiFetch<{ posts: PostItem[]; hasMore?: boolean }>(
          `/api/posts?tab=${tab}&page=1&limit=10${activeTag ? `&tag=${encodeURIComponent(activeTag)}` : ''}`
        ),
        apiFetch<{ storyGroups: StoryGroup[] }>('/api/stories'),
      ]);
      setPosts(feedData.posts);
      setHasMore(Boolean(feedData.hasMore));
      setPage(1);
      setStoryGroups(storiesData.storyGroups);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to load feed.');
    } finally {
      setLoading(false);
    }
  }, [tab, activeTag, refreshSignal, onToast]);

  useEffect(() => {
    loadFeed();
  }, [loadFeed]);

  const loadMore = async () => {
    if (loadingMore || !hasMore) return;
    setLoadingMore(true);
    try {
      const nextPage = page + 1;
      const feedData = await apiFetch<{ posts: PostItem[]; hasMore?: boolean }>(
        `/api/posts?tab=${tab}&page=${nextPage}&limit=10${activeTag ? `&tag=${encodeURIComponent(activeTag)}` : ''}`
      );
      setPosts((prev) => {
        const existingIds = new Set(prev.map((p) => p.id));
        return [...prev, ...feedData.posts.filter((p) => !existingIds.has(p.id))];
      });
      setHasMore(Boolean(feedData.hasMore));
      setPage(nextPage);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to load more posts.');
    } finally {
      setLoadingMore(false);
    }
  };

  return (
    <div className="max-w-2xl mx-auto px-4 py-6 space-y-6">
      <StoriesBar storyGroups={storyGroups} onReload={loadFeed} onToast={onToast} />

      {/* Feed Ranking Tabs, Refresh & Active Tag */}
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-1 p-1 rounded-2xl clay-secondary">
          {(
            [
              { id: 'for-you', label: 'For You', icon: Sparkles },
              { id: 'following', label: 'Following', icon: Users },
              { id: 'latest', label: 'Latest', icon: Clock },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold transition-all whitespace-nowrap inline-flex items-center gap-1.5 ${
                  tab === item.id ? 'clay-button' : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2">
          {activeTag && (
            <button
              type="button"
              onClick={() => setActiveTag(null)}
              className="px-3 py-1.5 rounded-xl clay-secondary text-xs font-medium flex items-center gap-1.5 text-[#B9A6FF]"
            >
              <Hash className="w-3.5 h-3.5" />
              <span>{activeTag}</span>
              <X className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={loadFeed}
            aria-label="Refresh feed"
            className="px-3 py-1.5 rounded-xl clay-secondary text-xs font-semibold flex items-center gap-1.5 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} /> Refresh
          </button>
        </div>
      </div>

      {/* Posts List */}
      {loading ? (
        <div className="space-y-4">
          {[1, 2].map((n) => (
            <div key={n} className="clay-surface p-5 space-y-3 animate-pulse">
              <div className="flex items-center gap-3">
                <div className="w-11 h-11 rounded-full bg-white/10" />
                <div className="space-y-2 flex-1">
                  <div className="h-3.5 w-32 rounded bg-white/10" />
                  <div className="h-3 w-20 rounded bg-white/5" />
                </div>
              </div>
              <div className="h-44 rounded-2xl bg-white/5" />
            </div>
          ))}
        </div>
      ) : posts.length === 0 ? (
        <div className="clay-surface p-10 text-center space-y-3">
          <MessageSquarePlus className="w-8 h-8 mx-auto text-[#B9A6FF]" />
          <p className="font-display font-bold text-lg">Your feed is quiet right now</p>
          <p className="text-sm text-[var(--text-secondary)]">
            {tab === 'following'
              ? 'Follow a few creators or switch to For You to discover posts.'
              : 'Be the first to share a photo, video, or update.'}
          </p>
          <button
            type="button"
            onClick={onOpenComposer}
            className="px-5 py-2.5 rounded-xl clay-button text-sm font-semibold inline-flex items-center gap-2"
          >
            <PlusSquare className="w-4 h-4" /> Create First Post
          </button>
        </div>
      ) : (
        <div className="space-y-5">
          {posts.map((post) => (
            <PostCard
              key={post.id}
              post={post}
              onUpdated={(updated) => setPosts((prev) => prev.map((p) => (p.id === updated.id ? updated : p)))}
              onDeleted={(id) => setPosts((prev) => prev.filter((p) => p.id !== id))}
              onReport={onReport}
              onTagClick={(tag) => setActiveTag(tag)}
              onToast={onToast}
            />
          ))}
          {hasMore && (
            <div className="flex justify-center pt-2">
              <button
                type="button"
                disabled={loadingMore}
                onClick={loadMore}
                className="px-5 py-2.5 rounded-xl clay-secondary text-xs font-semibold hover:text-[#B9A6FF] inline-flex items-center gap-1.5"
              >
                <ChevronDown className="w-4 h-4" />
                {loadingMore ? 'Loading more...' : 'Load More Posts'}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
