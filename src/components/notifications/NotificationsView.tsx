import React, { useEffect, useState } from 'react';
import {
  Bell,
  Check,
  CheckCheck,
  Heart,
  LayoutGrid,
  MessageCircle,
  MessageSquare,
  Phone,
  Trash2,
  UserCheck,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useRouter } from '../../context/RouterContext';
import { apiFetch, formatRelativeTime } from '../../lib/api';
import { Avatar } from '../ui/Primitives';

interface NotificationItem {
  id: string;
  type: string;
  title: string;
  body: string;
  linkUrl: string;
  isRead: boolean;
  createdAt: string;
  actor?: { username: string; profile?: { displayName: string; avatarUrl: string } | null } | null;
}

interface FollowRequestItem {
  id: string;
  createdAt: string;
  sender: { id: string; username: string; displayName: string; avatarUrl: string };
}

export function NotificationsView({ onToast }: { onToast: (msg: string) => void }) {
  const { refreshUser } = useAuth();
  const { navigate } = useRouter();
  const [category, setCategory] = useState('ALL');
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [requests, setRequests] = useState<FollowRequestItem[]>([]);
  const [loading, setLoading] = useState(true);

  const loadData = async () => {
    setLoading(true);
    try {
      const [nRes, rRes] = await Promise.all([
        apiFetch<{ notifications: NotificationItem[] }>(`/api/notifications?category=${category}`),
        apiFetch<{ requests: FollowRequestItem[] }>('/api/users/me/follow-requests'),
      ]);
      setNotifications(nRes.notifications);
      setRequests(rRes.requests);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to load notifications.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, [category]);

  const markRead = async (id: string) => {
    try {
      await apiFetch(`/api/notifications/${id}/read`, { method: 'POST' });
      setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, isRead: true } : n)));
      refreshUser();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to mark notification as read.');
    }
  };

  const markAllRead = async () => {
    try {
      await apiFetch('/api/notifications/read-all', { method: 'POST' });
      setNotifications((prev) => prev.map((n) => ({ ...n, isRead: true })));
      refreshUser();
      onToast('All notifications marked as read.');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to mark all notifications as read.');
    }
  };

  const deleteNotification = async (id: string) => {
    try {
      await apiFetch(`/api/notifications/${id}`, { method: 'DELETE' });
      setNotifications((prev) => prev.filter((n) => n.id !== id));
      refreshUser();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to delete notification.');
    }
  };

  const respondRequest = async (id: string, action: 'accept' | 'reject') => {
    try {
      await apiFetch(`/api/users/follow-requests/${id}/respond`, {
        method: 'POST',
        body: JSON.stringify({ action }),
      });
      setRequests((prev) => prev.filter((r) => r.id !== id));
      onToast(action === 'accept' ? 'Follow request accepted.' : 'Follow request declined.');
      refreshUser();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to respond to follow request.');
    }
  };

  const categories: { id: string; label: string; icon: React.ReactNode }[] = [
    { id: 'ALL', label: 'All', icon: <LayoutGrid className="w-3.5 h-3.5" /> },
    { id: 'LIKE', label: 'Like', icon: <Heart className="w-3.5 h-3.5" /> },
    { id: 'COMMENT', label: 'Comment', icon: <MessageCircle className="w-3.5 h-3.5" /> },
    { id: 'FOLLOW', label: 'Follow', icon: <UserPlus className="w-3.5 h-3.5" /> },
    { id: 'MESSAGE', label: 'Message', icon: <MessageSquare className="w-3.5 h-3.5" /> },
    { id: 'CALL', label: 'Call', icon: <Phone className="w-3.5 h-3.5" /> },
    { id: 'COMMUNITY', label: 'Community', icon: <Users className="w-3.5 h-3.5" /> },
  ];

  return (
    <div className="max-w-3xl mx-auto px-4 py-6 space-y-6">
      <div className="flex items-center justify-between gap-4 flex-wrap">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight flex items-center gap-2.5">
            <Bell className="w-6 h-6 text-[#B9A6FF]" />
            <span>Notifications</span>
          </h1>
          <p className="text-xs text-[var(--text-secondary)]">Activity across your posts, messages, calls, and communities.</p>
        </div>
        <button type="button" onClick={markAllRead} className="px-4 py-2 rounded-xl clay-secondary text-xs font-semibold flex items-center gap-1.5">
          <CheckCheck className="w-4 h-4 text-[#8CCBFF]" /> Mark all read
        </button>
      </div>

      {/* Pending Follow Requests */}
      {requests.length > 0 && (
        <section className="clay-surface p-4 space-y-3">
          <h2 className="font-display text-sm font-bold flex items-center gap-2">
            <UserCheck className="w-4 h-4 text-[#B9A6FF]" /> Pending Follow Requests ({requests.length})
          </h2>
          <div className="space-y-2.5">
            {requests.map((r) => (
              <div key={r.id} className="flex items-center justify-between gap-3 py-2 border-t border-[var(--border-hairline)]">
                <button type="button" onClick={() => navigate(`/profile/${r.sender.username}`)} className="flex items-center gap-3 text-left">
                  <Avatar src={r.sender.avatarUrl} name={r.sender.displayName} size="sm" />
                  <div>
                    <p className="text-sm font-semibold">{r.sender.displayName}</p>
                    <p className="text-xs text-[var(--text-secondary)]">@{r.sender.username}</p>
                  </div>
                </button>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => respondRequest(r.id, 'accept')}
                    className="px-3 py-1.5 rounded-xl clay-button text-xs font-semibold flex items-center gap-1"
                  >
                    <Check className="w-3.5 h-3.5" /> Accept
                  </button>
                  <button
                    type="button"
                    onClick={() => respondRequest(r.id, 'reject')}
                    className="px-3 py-1.5 rounded-xl clay-secondary text-xs font-semibold flex items-center gap-1"
                  >
                    <X className="w-3.5 h-3.5" /> Decline
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Category Filter */}
      <div className="flex items-center gap-1 p-1 rounded-2xl clay-secondary overflow-x-auto max-w-full">
        {categories.map((c) => (
          <button
            key={c.id}
            type="button"
            onClick={() => setCategory(c.id)}
            className={`px-3 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap flex items-center gap-1.5 ${
              category === c.id ? 'clay-button' : 'text-[var(--text-secondary)]'
            }`}
          >
            {c.icon}
            <span>{c.label}</span>
          </button>
        ))}
      </div>

      {/* Notifications List */}
      <div className="clay-surface divide-y divide-[var(--border-hairline)]">
        {loading ? (
          <div className="p-8 text-center text-sm text-[var(--text-secondary)]">Loading notifications...</div>
        ) : notifications.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <Bell className="w-7 h-7 mx-auto text-[var(--text-secondary)]" />
            <p className="text-sm text-[var(--text-secondary)]">No notifications in this category.</p>
          </div>
        ) : (
          notifications.map((n) => (
            <div
              key={n.id}
              className={`p-4 flex items-center justify-between gap-3 ${n.isRead ? 'opacity-75' : 'bg-[#6C4CE3]/5'}`}
            >
              <button
                type="button"
                onClick={() => {
                  markRead(n.id);
                  if (n.linkUrl) navigate(n.linkUrl);
                }}
                className="flex items-center gap-3 min-w-0 flex-1 text-left"
              >
                <Avatar
                  src={n.actor?.profile?.avatarUrl}
                  name={n.actor?.profile?.displayName || n.title}
                  size="sm"
                />
                <div className="min-w-0">
                  <p className="text-sm font-semibold truncate">{n.title}</p>
                  <p className="text-xs text-[var(--text-secondary)] truncate">{n.body}</p>
                  <p className="font-mono text-[11px] text-[var(--text-secondary)] mt-0.5">
                    {n.type.toLowerCase()} · {formatRelativeTime(n.createdAt)}
                  </p>
                </div>
              </button>
              <div className="flex items-center gap-1.5 shrink-0">
                {!n.isRead && (
                  <button
                    type="button"
                    onClick={() => markRead(n.id)}
                    title="Mark as read"
                    className="p-2 rounded-xl hover:bg-black/5 dark:hover:bg-white/10 text-[#8CCBFF]"
                  >
                    <Check className="w-4 h-4" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => deleteNotification(n.id)}
                  title="Delete notification"
                  className="p-2 rounded-xl hover:bg-rose-500/10 text-[var(--text-secondary)] hover:text-rose-400"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
