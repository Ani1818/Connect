import React, { useCallback, useEffect, useState } from 'react';
import { PlusSquare, X } from 'lucide-react';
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

  const loadFeed = useCallback(async () => {
    setLoading(true);
    try {
      const [feedData, storiesData] = await Promise.all([
        apiFetch<{ posts: PostItem[] }>(`/api/posts?tab=${tab}${activeTag ? `&tag=${encodeURIComponent(activeTag)}` : ''}`),
        apiFetch<{ storyGroups: StoryGroup[] }>('/api/stories'),
      ]);
      setPosts(feedData.posts);
      setStoryGroups(storiesData.storyGroups);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to load feed.');
    } finally {
      setLoading(false);
    }
  }, [tab, activeTag, refreshSignal]);

  useEffect(() => {
    loadFeed();
  }, [loadFeed]);

  return (
    <div className="max-w-2xl mx-auto px-4 py-6 space-y-6">
      <StoriesBar storyGroups={storyGroups} onReload={loadFeed} onToast={onToast} />

      {/* Feed Ranking Tabs & Active Tag */}
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-1 p-1 rounded-2xl clay-secondary">
          {(
            [
              { id: 'for-you', label: 'For You' },
              { id: 'following', label: 'Following' },
              { id: 'latest', label: 'Latest' },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`px-4 py-1.5 rounded-xl text-xs font-semibold transition-all whitespace-nowrap ${
                tab === item.id ? 'clay-button' : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        {activeTag && (
          <button
            type="button"
            onClick={() => setActiveTag(null)}
            className="px-3 py-1.5 rounded-xl clay-secondary text-xs font-medium flex items-center gap-1.5 text-[#B9A6FF]"
          >
            <span>#{activeTag}</span>
            <X className="w-3.5 h-3.5" />
          </button>
        )}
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
        </div>
      )}
    </div>
  );
}
