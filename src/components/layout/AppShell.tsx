import React, { useEffect, useState } from 'react';
import {
  BarChart3,
  Bell,
  Compass,
  Film,
  Flame,
  Hash,
  Home,
  LogOut,
  Menu,
  MessageSquare,
  Moon,
  PlusSquare,
  Radio,
  Settings,
  Shield,
  Sparkles,
  Sun,
  User,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useRouter } from '../../context/RouterContext';
import { useTheme } from '../../context/ThemeContext';
import { apiFetch } from '../../lib/api';
import { Avatar, BrandMark, VerifiedBadge } from '../ui/Primitives';

interface SuggestedUser {
  id: string;
  username: string;
  displayName: string;
  avatarUrl: string;
  isVerified: boolean;
  followersCount: number;
}

interface TrendingTag {
  id: string;
  tag: string;
  usageCount: number;
}

interface Announcement {
  id: string;
  title: string;
  body: string;
  severity: string;
}

export function AppShell({
  children,
  onOpenComposer,
  hideRightRail = false,
}: {
  children: React.ReactNode;
  onOpenComposer: () => void;
  hideRightRail?: boolean;
}) {
  const { user, logout } = useAuth();
  const { pathname, navigate } = useRouter();
  const { resolvedTheme, toggleTheme } = useTheme();

  const [suggestions, setSuggestions] = useState<SuggestedUser[]>([]);
  const [trendingTags, setTrendingTags] = useState<TrendingTag[]>([]);
  const [announcements, setAnnouncements] = useState<Announcement[]>([]);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [railError, setRailError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    Promise.allSettled([
      apiFetch<{ users: SuggestedUser[] }>('/api/users/suggestions'),
      apiFetch<{ hashtags: TrendingTag[] }>('/api/explore'),
      apiFetch<{ announcements: Announcement[] }>('/api/admin/announcements/active'),
    ]).then(([sRes, eRes, aRes]) => {
      if (!active) return;
      if (sRes.status === 'fulfilled') setSuggestions(sRes.value.users.slice(0, 4));
      if (eRes.status === 'fulfilled') setTrendingTags(eRes.value.hashtags.slice(0, 6));
      if (aRes.status === 'fulfilled') setAnnouncements(aRes.value.announcements);
      if (sRes.status === 'rejected' && eRes.status === 'rejected') {
        setRailError('Discovery feeds temporarily unavailable.');
      } else {
        setRailError(null);
      }
    });
    return () => {
      active = false;
    };
  }, [pathname]);

  const navItems = [
    { label: 'Home', path: '/', icon: Home },
    { label: 'Explore', path: '/explore', icon: Compass },
    { label: 'Reels', path: '/reels', icon: Film },
    { label: 'Messages', path: '/messages', icon: MessageSquare, badge: user?.unreadMessages || 0 },
    { label: 'Communities', path: '/communities', icon: Users },
    { label: 'Live', path: '/live', icon: Radio },
    { label: 'Notifications', path: '/notifications', icon: Bell, badge: user?.unreadNotifications || 0 },
    { label: 'Creator Studio', path: '/creator', icon: BarChart3 },
    { label: 'Profile', path: `/profile/${user?.username || ''}`, icon: User },
    { label: 'Settings', path: '/settings', icon: Settings },
    ...(user && user.role === 'ADMIN'
      ? [{ label: 'Admin', path: '/admin', icon: Shield }]
      : []),
  ];

  const isActive = (path: string) => {
    if (path === '/') return pathname === '/';
    return pathname === path || pathname.startsWith(`${path}/`);
  };

  const handleFollowQuick = async (userId: string) => {
    try {
      await apiFetch(`/api/users/${userId}/follow`, { method: 'POST' });
      setSuggestions((prev) => prev.filter((u) => u.id !== userId));
      setRailError(null);
    } catch (err) {
      setRailError(err instanceof Error ? err.message : 'Unable to follow user.');
    }
  };

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)] pb-16 lg:pb-0">
      {/* Mobile Compact Sticky Top Bar (< 52px height) */}
      <header className="lg:hidden sticky top-0 z-30 h-[52px] px-4 glass-panel flex items-center justify-between gap-4">
        <button type="button" onClick={() => navigate('/')} className="font-display text-lg font-extrabold tracking-tight flex items-center gap-2 whitespace-nowrap shrink-0">
          <BrandMark size="sm" />
          <span>CONNECT</span>
        </button>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => navigate('/notifications')}
            aria-label="Notifications"
            className="relative min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl"
          >
            <Bell className="w-5 h-5" />
            {(user?.unreadNotifications || 0) > 0 && (
              <span className="absolute top-2 right-2 w-2 h-2 rounded-full bg-[#F3B8D8]" />
            )}
          </button>
          <button
            type="button"
            onClick={() => setMobileMenuOpen(true)}
            aria-label="Open navigation menu"
            className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl"
          >
            <Menu className="w-5 h-5" />
          </button>
        </div>
      </header>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden bg-black/60 backdrop-blur-sm flex justify-end" onClick={() => setMobileMenuOpen(false)}>
          <div className="w-72 h-full clay-surface rounded-l-3xl rounded-r-none p-5 flex flex-col justify-between overflow-y-auto" onClick={(e) => e.stopPropagation()}>
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <span className="font-display font-bold text-lg">Menu</span>
                <button type="button" onClick={() => setMobileMenuOpen(false)} className="min-w-[44px] min-h-[44px] flex items-center justify-center">
                  <X className="w-5 h-5" />
                </button>
              </div>
              <nav className="space-y-1">
                {navItems.map((item) => {
                  const Icon = item.icon;
                  const active = isActive(item.path);
                  return (
                    <button
                      key={item.path}
                      type="button"
                      onClick={() => {
                        navigate(item.path);
                        setMobileMenuOpen(false);
                      }}
                      className={`w-full px-3.5 py-2.5 rounded-xl flex items-center justify-between text-sm font-medium transition-colors ${
                        active ? 'clay-button' : 'hover:bg-black/5 dark:hover:bg-white/5'
                      }`}
                    >
                      <span className="flex items-center gap-3">
                        <Icon className="w-4 h-4" />
                        {item.label}
                      </span>
                      {item.badge ? <span className="font-mono text-xs">{item.badge}</span> : null}
                    </button>
                  );
                })}
              </nav>
            </div>
            <div className="pt-4 border-t border-[var(--border-hairline)] space-y-2">
              <button type="button" onClick={toggleTheme} className="w-full px-3.5 py-2.5 rounded-xl clay-secondary text-sm font-medium flex items-center gap-2.5">
                {resolvedTheme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
                {resolvedTheme === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
              </button>
              <button type="button" onClick={logout} className="w-full px-3.5 py-2.5 rounded-xl text-rose-400 hover:bg-rose-500/10 text-sm font-medium flex items-center gap-2.5">
                <LogOut className="w-4 h-4" />
                Sign Out
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Desktop Three-Column Layout */}
      <div className="max-w-[1440px] mx-auto flex min-h-screen">
        {/* Left Navigation Rail */}
        <aside className="hidden lg:flex flex-col justify-between w-[256px] shrink-0 sticky top-0 h-screen p-4 border-r border-[var(--border-hairline)] glass-panel">
          <div className="space-y-5 overflow-y-auto pr-1">
            <div className="flex items-center justify-between px-2 pt-1">
              <button type="button" onClick={() => navigate('/')} className="font-display text-xl font-extrabold tracking-tight flex items-center gap-2.5 whitespace-nowrap shrink-0">
                <BrandMark />
                <span>CONNECT</span>
              </button>
              <button
                type="button"
                onClick={toggleTheme}
                aria-label="Toggle theme"
                className="w-9 h-9 rounded-xl clay-secondary flex items-center justify-center"
              >
                {resolvedTheme === 'dark' ? <Sun className="w-4 h-4 text-[#B9A6FF]" /> : <Moon className="w-4 h-4 text-[#6C4CE3]" />}
              </button>
            </div>

            <nav className="space-y-1">
              {navItems.map((item) => {
                const Icon = item.icon;
                const active = isActive(item.path);
                return (
                  <button
                    key={item.path}
                    type="button"
                    onClick={() => navigate(item.path)}
                    className={`w-full px-3.5 py-2.5 rounded-xl flex items-center justify-between text-sm font-medium transition-all whitespace-nowrap ${
                      active
                        ? 'clay-button font-semibold'
                        : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-black/5 dark:hover:bg-white/5'
                    }`}
                  >
                    <span className="flex items-center gap-3">
                      <Icon className="w-[18px] h-[18px] shrink-0" />
                      <span>{item.label}</span>
                    </span>
                    {item.badge ? (
                      <span className="font-mono text-xs px-1.5 py-0.5 rounded-md bg-[#F3B8D8]/20 text-[#F3B8D8]">
                        {item.badge}
                      </span>
                    ) : null}
                  </button>
                );
              })}
            </nav>

            <button
              type="button"
              onClick={onOpenComposer}
              className="w-full py-2.5 px-4 rounded-xl clay-button font-semibold text-sm flex items-center justify-center gap-2 whitespace-nowrap"
            >
              <PlusSquare className="w-4 h-4" />
              Create Post
            </button>
          </div>

          {user && (
            <div className="pt-3 border-t border-[var(--border-hairline)] flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => navigate(`/profile/${user.username}`)}
                className="flex items-center gap-2.5 min-w-0 flex-1 text-left hover:opacity-90"
              >
                <Avatar src={user.profile?.avatarUrl} name={user.profile?.displayName || user.username} size="sm" isOnline={user.isOnline} />
                <div className="min-w-0">
                  <p className="text-xs font-semibold truncate">{user.profile?.displayName || user.username}</p>
                  <p className="text-[11px] text-[var(--text-secondary)] truncate">@{user.username}</p>
                </div>
              </button>
              <button
                type="button"
                onClick={logout}
                title="Sign out"
                aria-label="Sign out"
                className="w-9 h-9 rounded-xl hover:bg-rose-500/10 text-[var(--text-secondary)] hover:text-rose-400 flex items-center justify-center shrink-0"
              >
                <LogOut className="w-4 h-4" />
              </button>
            </div>
          )}
        </aside>

        {/* Center Viewport */}
        <main className="flex-1 min-w-0">{children}</main>

        {/* Right Discovery & Activity Sidebar */}
        {!hideRightRail && (
          <aside className="hidden xl:block w-[320px] shrink-0 p-5 border-l border-[var(--border-hairline)] space-y-6">
            {railError && (
              <div className="clay-surface p-3 text-xs text-rose-400 border border-rose-500/30">{railError}</div>
            )}
            {announcements.length > 0 && (
              <div className="clay-surface p-4 space-y-2">
                <p className="text-xs font-semibold text-[#8CCBFF] flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5" /> Platform Notice
                </p>
                {announcements.slice(0, 1).map((a) => (
                  <div key={a.id}>
                    <p className="text-sm font-semibold">{a.title}</p>
                    <p className="text-xs text-[var(--text-secondary)] mt-0.5 leading-relaxed">{a.body}</p>
                  </div>
                ))}
              </div>
            )}

            {suggestions.length > 0 && (
              <div className="clay-surface p-4 space-y-3.5">
                <div className="flex items-center justify-between">
                  <h2 className="font-display text-sm font-bold flex items-center gap-1.5">
                    <Users className="w-4 h-4 text-[#B9A6FF]" /> Suggested People
                  </h2>
                  <button type="button" onClick={() => navigate('/explore')} className="text-xs text-[#6C4CE3] dark:text-[#B9A6FF] hover:underline">
                    See all
                  </button>
                </div>
                <div className="space-y-3">
                  {suggestions.map((u) => (
                    <div key={u.id} className="flex items-center justify-between gap-2.5">
                      <button
                        type="button"
                        onClick={() => navigate(`/profile/${u.username}`)}
                        className="flex items-center gap-2.5 min-w-0 text-left"
                      >
                        <Avatar src={u.avatarUrl} name={u.displayName} size="sm" />
                        <div className="min-w-0">
                          <div className="flex items-center gap-1">
                            <span className="text-xs font-semibold truncate">{u.displayName}</span>
                            {u.isVerified && <VerifiedBadge />}
                          </div>
                          <p className="text-[11px] text-[var(--text-secondary)] truncate">
                            @{u.username} · {u.followersCount} followers
                          </p>
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleFollowQuick(u.id)}
                        className="px-3 py-1.5 rounded-xl text-xs font-semibold clay-secondary hover:bg-[#6C4CE3] hover:text-white transition-colors shrink-0 inline-flex items-center gap-1"
                      >
                        <UserPlus className="w-3.5 h-3.5" /> Follow
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {trendingTags.length > 0 && (
              <div className="clay-surface p-4 space-y-3">
                <h2 className="font-display text-sm font-bold flex items-center gap-1.5">
                  <Flame className="w-4 h-4 text-amber-400" /> Trending Hashtags
                </h2>
                <div className="space-y-2.5">
                  {trendingTags.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => navigate(`/explore?q=${encodeURIComponent('#' + t.tag)}`)}
                      className="w-full flex items-center justify-between text-left hover:text-[#6C4CE3] dark:hover:text-[#B9A6FF] transition-colors"
                    >
                      <span className="text-sm font-medium inline-flex items-center gap-1">
                        <Hash className="w-3.5 h-3.5 text-[#B9A6FF]" />
                        {t.tag}
                      </span>
                      <span className="font-mono text-xs text-[var(--text-secondary)]">{t.usageCount} posts</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </aside>
        )}
      </div>

      {/* Mobile Fixed Bottom Dock (56px height, <15% viewport cap) */}
      <nav className="lg:hidden fixed bottom-0 left-0 right-0 z-30 h-[56px] glass-panel border-t border-[var(--border-hairline)] grid grid-cols-5 items-center px-1">
        <button
          type="button"
          onClick={() => navigate('/')}
          className={`flex flex-col items-center justify-center min-h-[44px] ${isActive('/') ? 'text-[#6C4CE3] dark:text-[#B9A6FF]' : 'text-[var(--text-secondary)]'}`}
        >
          <Home className="w-5 h-5" />
          <span className="text-[10px] font-medium mt-0.5">Home</span>
        </button>
        <button
          type="button"
          onClick={() => navigate('/explore')}
          className={`flex flex-col items-center justify-center min-h-[44px] ${isActive('/explore') ? 'text-[#6C4CE3] dark:text-[#B9A6FF]' : 'text-[var(--text-secondary)]'}`}
        >
          <Compass className="w-5 h-5" />
          <span className="text-[10px] font-medium mt-0.5">Explore</span>
        </button>
        <button
          type="button"
          onClick={onOpenComposer}
          aria-label="Create Post"
          className="flex flex-col items-center justify-center min-h-[44px]"
        >
          <span className="w-10 h-9 rounded-xl clay-button flex items-center justify-center">
            <PlusSquare className="w-5 h-5" />
          </span>
        </button>
        <button
          type="button"
          onClick={() => navigate('/reels')}
          className={`flex flex-col items-center justify-center min-h-[44px] ${isActive('/reels') ? 'text-[#6C4CE3] dark:text-[#B9A6FF]' : 'text-[var(--text-secondary)]'}`}
        >
          <Film className="w-5 h-5" />
          <span className="text-[10px] font-medium mt-0.5">Reels</span>
        </button>
        <button
          type="button"
          onClick={() => navigate('/messages')}
          className={`relative flex flex-col items-center justify-center min-h-[44px] ${isActive('/messages') ? 'text-[#6C4CE3] dark:text-[#B9A6FF]' : 'text-[var(--text-secondary)]'}`}
        >
          <MessageSquare className="w-5 h-5" />
          {(user?.unreadMessages || 0) > 0 && (
            <span className="absolute top-1.5 right-3.5 min-w-[16px] h-4 px-1 rounded-full bg-[#6C4CE3] text-white font-mono text-[9px] font-bold flex items-center justify-center">
              {(user?.unreadMessages || 0) > 99 ? '99+' : user?.unreadMessages}
            </span>
          )}
          <span className="text-[10px] font-medium mt-0.5">Messages</span>
        </button>
      </nav>
    </div>
  );
}
