import React, { useEffect, useState } from 'react';
import {
  BarChart3,
  Calendar,
  Eye,
  FileEdit,
  Flame,
  Heart,
  MessageCircle,
  MessageSquare,
  PlayCircle,
  RefreshCw,
  Send,
  Trash2,
  TrendingUp,
  Users,
} from 'lucide-react';
import { apiFetch, formatRelativeTime } from '../../lib/api';

interface CreatorPayload {
  summary: {
    followersCount: number;
    totalImpressions: number;
    postViews: number;
    reelViews: number;
    storyViews: number;
    totalInteractions: number;
    engagementRate: number;
    publishedCount: number;
    reelsCount: number;
  };
  followerGrowth: { date: string; label: string; count: number }[];
  topPosts: any[];
  topReels: any[];
  drafts: any[];
  scheduled: any[];
  recentComments: any[];
}

export function CreatorStudioView({ onToast }: { onToast: (msg: string) => void }) {
  const [data, setData] = useState<CreatorPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadAnalytics = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<CreatorPayload>('/api/creator/analytics');
      setData(res);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load creator analytics.';
      setError(msg);
      onToast(msg);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAnalytics();
  }, []);

  const publishDraft = async (postId: string) => {
    try {
      await apiFetch(`/api/posts/${postId}`, {
        method: 'PATCH',
        body: JSON.stringify({ isDraft: false }),
      });
      onToast('Draft published!');
      loadAnalytics();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to publish draft.');
    }
  };

  const deleteComment = async (commentId: string) => {
    try {
      await apiFetch(`/api/creator/comments/${commentId}`, { method: 'DELETE' });
      onToast('Comment removed.');
      loadAnalytics();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to remove comment.');
    }
  };

  if (loading) {
    return (
      <div className="max-w-5xl mx-auto px-4 py-6">
        <div className="clay-surface h-64 animate-pulse" />
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="max-w-5xl mx-auto px-4 py-6">
        <div className="clay-surface p-8 text-center space-y-3">
          <BarChart3 className="w-9 h-9 text-[#B9A6FF] mx-auto" />
          <p className="font-display text-lg font-bold">Unable to load Creator Studio</p>
          <p className="text-sm text-[var(--text-secondary)]">{error || 'Please try again.'}</p>
          <button type="button" onClick={loadAnalytics} className="px-4 py-2 rounded-xl clay-button text-xs font-semibold inline-flex items-center gap-1.5">
            <RefreshCw className="w-3.5 h-3.5" /> Retry
          </button>
        </div>
      </div>
    );
  }

  const maxGrowth = Math.max(1, ...data.followerGrowth.map((d) => d.count));

  return (
    <div className="max-w-5xl mx-auto px-4 py-6 space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold tracking-tight flex items-center gap-2">
          <BarChart3 className="w-6 h-6 text-[#B9A6FF]" /> Creator Studio
        </h1>
        <p className="text-sm text-[var(--text-secondary)]">Audience reach, engagement metrics, drafts, scheduled queue, and comment moderation.</p>
      </div>

      {/* KPI Grid */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {[
          { label: 'Followers', value: data.summary.followersCount.toLocaleString(), sub: 'Total audience', icon: <Users className="w-4 h-4 text-[#B9A6FF]" /> },
          { label: 'Total Impressions', value: data.summary.totalImpressions.toLocaleString(), sub: `${data.summary.postViews} posts · ${data.summary.reelViews} reels`, icon: <Eye className="w-4 h-4 text-[#8CCBFF]" /> },
          { label: 'Engagement Rate', value: `${data.summary.engagementRate}%`, sub: `${data.summary.totalInteractions} interactions`, icon: <TrendingUp className="w-4 h-4 text-[#F3B8D8]" /> },
          { label: 'Story Views', value: data.summary.storyViews.toLocaleString(), sub: `${data.summary.publishedCount} posts published`, icon: <PlayCircle className="w-4 h-4 text-emerald-400" /> },
        ].map((kpi) => (
          <div key={kpi.label} className="clay-surface p-4 space-y-1">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs text-[var(--text-secondary)] font-medium">{kpi.label}</p>
              {kpi.icon}
            </div>
            <p className="font-mono tabular-nums text-2xl font-bold">{kpi.value}</p>
            <p className="text-[11px] text-[var(--text-secondary)]">{kpi.sub}</p>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* 7-Day Follower Growth */}
        <section className="lg:col-span-5 clay-surface p-5 space-y-4">
          <h2 className="font-display text-base font-bold flex items-center gap-2">
            <TrendingUp className="w-4 h-4 text-[#8CCBFF]" /> 7-Day Follower Growth
          </h2>
          <div className="h-44 flex items-end justify-between gap-2 pt-4">
            {data.followerGrowth.map((day) => (
              <div key={day.date} className="flex-1 flex flex-col items-center gap-1.5 h-full justify-end">
                <span className="font-mono text-[10px] text-[var(--text-secondary)]">{day.count}</span>
                <div
                  style={{ height: `${Math.max(10, Math.round((day.count / maxGrowth) * 100))}%` }}
                  className="w-full max-w-[32px] rounded-t-xl bg-gradient-to-t from-[#6C4CE3] to-[#8CCBFF]"
                />
                <span className="text-[11px] font-medium text-[var(--text-secondary)]">{day.label}</span>
              </div>
            ))}
          </div>
        </section>

        {/* Top Performing Content */}
        <section className="lg:col-span-7 clay-surface p-5 space-y-4">
          <h2 className="font-display text-base font-bold flex items-center gap-2">
            <Flame className="w-4 h-4 text-[#F3B8D8]" /> Top Performing Posts
          </h2>
          {data.topPosts.length === 0 ? (
            <p className="text-xs text-[var(--text-secondary)]">Publish posts to view performance insights.</p>
          ) : (
            <div className="divide-y divide-[var(--border-hairline)]">
              {data.topPosts.map((p) => (
                <div key={p.id} className="py-3 flex items-center justify-between gap-4">
                  <p className="text-xs font-medium line-clamp-1 flex-1">{p.caption || 'Media post'}</p>
                  <div className="flex items-center gap-3 font-mono text-xs text-[var(--text-secondary)] shrink-0">
                    <span className="inline-flex items-center gap-1"><Eye className="w-3.5 h-3.5" /> {p.viewsCount}</span>
                    <span className="inline-flex items-center gap-1"><Heart className="w-3.5 h-3.5" /> {p._count.likes}</span>
                    <span className="inline-flex items-center gap-1"><MessageCircle className="w-3.5 h-3.5" /> {p._count.comments}</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* Drafts & Scheduled Posts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="clay-surface p-5 space-y-3">
          <h2 className="font-display text-base font-bold flex items-center gap-2">
            <FileEdit className="w-4 h-4 text-[#8CCBFF]" /> Drafts ({data.drafts.length})
          </h2>
          {data.drafts.length === 0 ? (
            <p className="text-xs text-[var(--text-secondary)]">No saved drafts.</p>
          ) : (
            <div className="space-y-2.5">
              {data.drafts.map((d) => (
                <div key={d.id} className="p-3 rounded-xl clay-secondary flex items-center justify-between gap-3">
                  <p className="text-xs line-clamp-1">{d.caption || 'Untitled draft'}</p>
                  <button
                    type="button"
                    onClick={() => publishDraft(d.id)}
                    className="px-3 py-1.5 rounded-xl clay-button text-xs font-semibold flex items-center gap-1 shrink-0"
                  >
                    <Send className="w-3.5 h-3.5" /> Publish
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="clay-surface p-5 space-y-3">
          <h2 className="font-display text-base font-bold flex items-center gap-2">
            <Calendar className="w-4 h-4 text-[#F3B8D8]" /> Scheduled Queue ({data.scheduled.length})
          </h2>
          {data.scheduled.length === 0 ? (
            <p className="text-xs text-[var(--text-secondary)]">No scheduled posts.</p>
          ) : (
            <div className="space-y-2.5">
              {data.scheduled.map((s) => (
                <div key={s.id} className="p-3 rounded-xl clay-secondary flex items-center justify-between gap-3 text-xs">
                  <p className="line-clamp-1">{s.caption}</p>
                  <span className="font-mono text-[#8CCBFF] shrink-0">
                    {new Date(s.scheduledFor).toLocaleString()}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* Comment Management */}
      <section className="clay-surface p-5 space-y-3">
        <h2 className="font-display text-base font-bold flex items-center gap-2">
          <MessageSquare className="w-4 h-4 text-[#B9A6FF]" /> Recent Comments on Your Posts
        </h2>
        {data.recentComments.length === 0 ? (
          <p className="text-xs text-[var(--text-secondary)]">No recent comments to moderate.</p>
        ) : (
          <div className="divide-y divide-[var(--border-hairline)]">
            {data.recentComments.map((c) => (
              <div key={c.id} className="py-3 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xs font-semibold">
                    @{c.author.username} <span className="font-mono text-[var(--text-secondary)]">· {formatRelativeTime(c.createdAt)}</span>
                  </p>
                  <p className="text-sm truncate">{c.content}</p>
                </div>
                <button
                  type="button"
                  onClick={() => deleteComment(c.id)}
                  className="p-2 rounded-xl hover:bg-rose-500/10 text-rose-400 shrink-0"
                  title="Remove comment"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
