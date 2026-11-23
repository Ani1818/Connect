import React, { useState } from 'react';
import { AdminDashboardView } from './components/admin/AdminDashboardView';
import { AuthPages, OnboardingWizard } from './components/auth/AuthPages';
import { CallOverlay } from './components/calls/CallOverlay';
import { CommunitiesView } from './components/communities/CommunitiesView';
import { CreatorStudioView } from './components/creator/CreatorStudioView';
import { ExploreView } from './components/explore/ExploreView';
import { HomeFeed } from './components/feed/HomeFeed';
import { PostComposer } from './components/feed/PostComposer';
import { AppShell } from './components/layout/AppShell';
import { LiveStreamsView } from './components/live/LiveStreamsView';
import { MessengerView } from './components/messages/MessengerView';
import { NotificationsView } from './components/notifications/NotificationsView';
import { ProfileView } from './components/profile/ProfileView';
import { ReelsView } from './components/reels/ReelsView';
import { SettingsView } from './components/settings/SettingsView';
import { DevTestingDashboard } from './components/testing/DevTestingDashboard';
import { ReportModal } from './components/ui/Primitives';
import { AuthProvider, useAuth } from './context/AuthContext';
import { RouterProvider, useRouter } from './context/RouterContext';
import { SocketProvider } from './context/SocketContext';
import { ThemeProvider } from './context/ThemeContext';

function AppContent() {
  const { user, loading } = useAuth();
  const { pathname, navigate } = useRouter();

  const [composerOpen, setComposerOpen] = useState(false);
  const [feedRefreshSignal, setFeedRefreshSignal] = useState(0);
  const [reportTarget, setReportTarget] = useState<{
    type: 'USER' | 'POST' | 'COMMENT' | 'REEL' | 'COMMUNITY' | 'MESSAGE';
    id: string;
    label: string;
  } | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
    }, 3400);
  };

  if (import.meta.env.DEV && pathname.startsWith('/dev/testing') && !user) {
    return (
      <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)]">
        <DevTestingDashboard onToast={showToast} />
        {toast && (
          <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 px-5 py-2.5 rounded-2xl clay-surface text-xs font-semibold shadow-xl">
            {toast}
          </div>
        )}
      </div>
    );
  }

  if (loading && !user) {
    return (
      <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)] flex items-center justify-center">
        <div className="clay-surface px-6 py-4 text-sm font-semibold">Loading CONNECT...</div>
      </div>
    );
  }

  if (!user) {
    const mode = pathname === '/register' ? 'register' : 'login';
    return (
      <>
        <AuthPages mode={mode} onToast={showToast} />
        {toast && (
          <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 px-5 py-2.5 rounded-2xl clay-surface text-xs font-semibold shadow-xl">
            {toast}
          </div>
        )}
      </>
    );
  }

  const hideRightRail =
    pathname.startsWith('/messages') ||
    pathname.startsWith('/communities') ||
    pathname.startsWith('/creator') ||
    pathname.startsWith('/admin') ||
    pathname.startsWith('/dev/testing');

  const renderPage = () => {
    if (pathname === '/login' || pathname === '/register' || pathname === '/') {
      return (
        <HomeFeed
          onOpenComposer={() => setComposerOpen(true)}
          onReport={(t) => setReportTarget(t)}
          onToast={showToast}
          refreshSignal={feedRefreshSignal}
        />
      );
    }
    if (pathname.startsWith('/explore')) {
      return <ExploreView />;
    }
    if (pathname.startsWith('/reels')) {
      return <ReelsView onReport={(t) => setReportTarget(t)} onToast={showToast} />;
    }
    if (pathname.startsWith('/messages')) {
      return <MessengerView onToast={showToast} />;
    }
    if (pathname.startsWith('/communities')) {
      const parts = pathname.split('/').filter(Boolean);
      const commId = parts[1];
      return <CommunitiesView selectedId={commId} onToast={showToast} />;
    }
    if (pathname.startsWith('/live')) {
      return <LiveStreamsView onToast={showToast} />;
    }
    if (pathname.startsWith('/notifications')) {
      return <NotificationsView onToast={showToast} />;
    }
    if (pathname.startsWith('/creator')) {
      return <CreatorStudioView onToast={showToast} />;
    }
    if (pathname.startsWith('/settings')) {
      return <SettingsView onToast={showToast} />;
    }
    if (pathname.startsWith('/admin')) {
      return <AdminDashboardView onToast={showToast} />;
    }
    if (import.meta.env.DEV && pathname.startsWith('/dev/testing')) {
      return <DevTestingDashboard onToast={showToast} />;
    }
    if (pathname.startsWith('/profile/')) {
      const uname = pathname.slice('/profile/'.length).split('/')[0];
      return <ProfileView username={uname} onReport={(t) => setReportTarget(t)} onToast={showToast} />;
    }
    return (
      <div className="max-w-xl mx-auto px-4 py-12 text-center clay-surface mt-8 space-y-3">
        <p className="font-display text-lg font-bold">Page not found</p>
        <button type="button" onClick={() => navigate('/')} className="px-4 py-2 rounded-xl clay-button text-xs font-semibold">
          Return Home
        </button>
      </div>
    );
  };

  return (
    <AppShell onOpenComposer={() => setComposerOpen(true)} hideRightRail={hideRightRail}>
      {renderPage()}

      <PostComposer
        open={composerOpen}
        onClose={() => setComposerOpen(false)}
        onCreated={() => setFeedRefreshSignal((n) => n + 1)}
        onToast={showToast}
      />

      <ReportModal target={reportTarget} onClose={() => setReportTarget(null)} onSubmitted={showToast} />
      <OnboardingWizard onToast={showToast} />
      <CallOverlay />

      {toast && (
        <div className="fixed bottom-20 lg:bottom-6 left-1/2 -translate-x-1/2 z-50 px-5 py-2.5 rounded-2xl clay-surface text-xs font-semibold shadow-xl">
          {toast}
        </div>
      )}
    </AppShell>
  );
}

export default function App() {
  return (
    <ThemeProvider>
      <RouterProvider>
        <AuthProvider>
          <SocketProvider>
            <AppContent />
          </SocketProvider>
        </AuthProvider>
      </RouterProvider>
    </ThemeProvider>
  );
}
