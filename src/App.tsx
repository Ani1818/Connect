import React, { Component, Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Compass, Home, Loader2, RefreshCw } from 'lucide-react';
import { AuthPages, OnboardingWizard } from './components/auth/AuthPages';
import { CallOverlay } from './components/calls/CallOverlay';
import { ExploreView } from './components/explore/ExploreView';
import { HomeFeed } from './components/feed/HomeFeed';
import { PostComposer } from './components/feed/PostComposer';
import { AppShell } from './components/layout/AppShell';
import { MessengerView } from './components/messages/MessengerView';
import { NotificationsView } from './components/notifications/NotificationsView';
import { ProfileView } from './components/profile/ProfileView';
import { ReelsView } from './components/reels/ReelsView';
import { BrandMark, ReportModal } from './components/ui/Primitives';
import { AuthProvider, useAuth } from './context/AuthContext';
import { RouterProvider, useRouter } from './context/RouterContext';
import { SocketProvider } from './context/SocketContext';
import { ThemeProvider } from './context/ThemeContext';

const AdminDashboardView = lazy(() =>
  import('./components/admin/AdminDashboardView').then((m) => ({ default: m.AdminDashboardView }))
);
const CreatorStudioView = lazy(() =>
  import('./components/creator/CreatorStudioView').then((m) => ({ default: m.CreatorStudioView }))
);
const CommunitiesView = lazy(() =>
  import('./components/communities/CommunitiesView').then((m) => ({ default: m.CommunitiesView }))
);
const LiveStreamsView = lazy(() =>
  import('./components/live/LiveStreamsView').then((m) => ({ default: m.LiveStreamsView }))
);
const SettingsView = lazy(() =>
  import('./components/settings/SettingsView').then((m) => ({ default: m.SettingsView }))
);

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

class ErrorBoundary extends Component<{ children: React.ReactNode }, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, message: error?.message || 'An unexpected UI error occurred.' };
  }

  componentDidCatch(error: Error) {
    if (import.meta.env.DEV) {
      console.error('CONNECT ErrorBoundary caught error:', error);
    }
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)] flex items-center justify-center p-6">
          <div className="clay-surface max-w-md w-full p-6 text-center space-y-4">
            <div className="w-12 h-12 rounded-2xl bg-amber-500/15 text-amber-400 mx-auto flex items-center justify-center">
              <AlertTriangle className="w-6 h-6" />
            </div>
            <h1 className="font-display text-xl font-bold">Something went wrong</h1>
            <p className="text-xs text-[var(--text-secondary)]">
              {import.meta.env.DEV
                ? this.state.message
                : 'CONNECT encountered a rendering error. Reload the page to continue.'}
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="px-4 py-2 rounded-xl clay-button text-xs font-semibold inline-flex items-center gap-2"
            >
              <RefreshCw className="w-4 h-4" /> Reload Application
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

function ViewFallback() {
  return (
    <div className="max-w-2xl mx-auto px-4 py-10">
      <div className="clay-surface p-6 flex items-center justify-center gap-2.5 text-xs text-[var(--text-secondary)]">
        <Loader2 className="w-4 h-4 animate-spin text-[#B9A6FF]" />
        <span>Loading view...</span>
      </div>
    </div>
  );
}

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
  const toastTimerRef = useRef<number | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, 3400);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  if (loading && !user) {
    return (
      <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)] flex items-center justify-center">
        <div className="clay-surface px-6 py-4 text-sm font-semibold flex items-center gap-3">
          <BrandMark size="sm" />
          <Loader2 className="w-4 h-4 animate-spin text-[#B9A6FF]" />
          <span>Loading CONNECT...</span>
        </div>
      </div>
    );
  }

  if (!user) {
    const mode = pathname === '/register' ? 'register' : 'login';
    return (
      <>
        <AuthPages mode={mode} onToast={showToast} />
        {toast && (
          <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 px-5 py-2.5 rounded-2xl clay-surface text-xs font-semibold shadow-xl flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-[#8CCBFF] shrink-0" />
            <span>{toast}</span>
          </div>
        )}
      </>
    );
  }

  const hideRightRail =
    pathname.startsWith('/messages') ||
    pathname.startsWith('/communities') ||
    pathname.startsWith('/creator') ||
    pathname.startsWith('/admin');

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
      return <ExploreView onToast={showToast} />;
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
      return (
        <Suspense fallback={<ViewFallback />}>
          <CommunitiesView selectedId={commId} onToast={showToast} />
        </Suspense>
      );
    }
    if (pathname.startsWith('/live')) {
      return (
        <Suspense fallback={<ViewFallback />}>
          <LiveStreamsView onToast={showToast} />
        </Suspense>
      );
    }
    if (pathname.startsWith('/notifications')) {
      return <NotificationsView onToast={showToast} />;
    }
    if (pathname.startsWith('/creator')) {
      return (
        <Suspense fallback={<ViewFallback />}>
          <CreatorStudioView onToast={showToast} />
        </Suspense>
      );
    }
    if (pathname.startsWith('/settings')) {
      return (
        <Suspense fallback={<ViewFallback />}>
          <SettingsView onToast={showToast} />
        </Suspense>
      );
    }
    if (pathname.startsWith('/admin')) {
      return (
        <Suspense fallback={<ViewFallback />}>
          <AdminDashboardView onToast={showToast} />
        </Suspense>
      );
    }
    if (pathname.startsWith('/profile/')) {
      const uname = pathname.slice('/profile/'.length).split('/')[0];
      return <ProfileView username={uname} onReport={(t) => setReportTarget(t)} onToast={showToast} />;
    }
    return (
      <div className="max-w-xl mx-auto px-4 py-12 text-center clay-surface mt-8 space-y-3">
        <Compass className="w-8 h-8 mx-auto text-[#B9A6FF]" />
        <p className="font-display text-lg font-bold">Page not found</p>
        <button
          type="button"
          onClick={() => navigate('/')}
          className="px-4 py-2 rounded-xl clay-button text-xs font-semibold inline-flex items-center gap-2"
        >
          <Home className="w-4 h-4" /> Return Home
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
        <div className="fixed bottom-20 lg:bottom-6 left-1/2 -translate-x-1/2 z-50 px-5 py-2.5 rounded-2xl clay-surface text-xs font-semibold shadow-xl flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-[#8CCBFF] shrink-0" />
          <span>{toast}</span>
        </div>
      )}
    </AppShell>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <ThemeProvider>
        <RouterProvider>
          <AuthProvider>
            <SocketProvider>
              <AppContent />
            </SocketProvider>
          </AuthProvider>
        </RouterProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
}
