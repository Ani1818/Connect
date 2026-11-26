import React, { useEffect, useState } from 'react';
import {
  ArrowRight,
  AtSign,
  Check,
  FileText,
  KeyRound,
  Lock,
  LogIn,
  Mail,
  MapPin,
  Moon,
  Phone,
  Rocket,
  Shield,
  ShieldCheck,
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
import { CurrentUser } from '../../types';
import { Avatar, BrandMark, GlassModal } from '../ui/Primitives';

interface SuggestedAccount {
  id: string;
  username: string;
  displayName: string;
  avatarUrl: string;
}

interface BootstrapStatus {
  setupRequired: boolean;
  locked: boolean;
  envConfigured: boolean;
  setupTokenRequired: boolean;
  isDevelopment: boolean;
}

export function AuthPages({
  mode,
  onToast,
}: {
  mode: 'login' | 'register';
  onToast: (msg: string) => void;
}) {
  const { loginWithToken } = useAuth();
  const { navigate } = useRouter();
  const { resolvedTheme, toggleTheme } = useTheme();

  const [bootstrapStatus, setBootstrapStatus] = useState<BootstrapStatus | null>(null);

  // Login state
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [needs2FA, setNeeds2FA] = useState(false);

  // Register state
  const [contactMode, setContactMode] = useState<'email' | 'phone'>('email');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [regPassword, setRegPassword] = useState('');
  const [acceptTerms, setAcceptTerms] = useState(true);
  const [usernameCheck, setUsernameCheck] = useState<{ available: boolean; reason: string } | null>(null);

  // Forgot password modal
  const [forgotOpen, setForgotOpen] = useState(false);
  const [resetIdentifier, setResetIdentifier] = useState('');
  const [resetCode, setResetCode] = useState('');
  const [newResetPassword, setNewResetPassword] = useState('');
  const [resetStep, setResetStep] = useState<1 | 2>(1);

  // Initial administrator setup modal (one-time bootstrap when no active admin credentials exist)
  const [setupModalOpen, setSetupModalOpen] = useState(false);
  const [setupEmail, setSetupEmail] = useState('');
  const [setupUsername, setSetupUsername] = useState('admin');
  const [setupDisplayName, setSetupDisplayName] = useState('Platform Administrator');
  const [setupPassword, setSetupPassword] = useState('');
  const [setupToken, setSetupToken] = useState('');

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [setupError, setSetupError] = useState('');

  useEffect(() => {
    let active = true;
    apiFetch<BootstrapStatus>('/api/auth/bootstrap-status')
      .then((status) => {
        if (!active) return;
        setBootstrapStatus(status);
        if (status.setupRequired) {
          setSetupModalOpen(true);
        }
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Unable to verify server bootstrap status.');
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (mode !== 'register' || username.trim().length < 3) {
      setUsernameCheck(null);
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => {
      apiFetch<{ available: boolean; reason: string }>(
        `/api/auth/check-username?username=${encodeURIComponent(username.trim())}`,
        { signal: controller.signal }
      )
        .then(setUsernameCheck)
        .catch(() => {
          setUsernameCheck(null);
        });
    }, 250);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [username, mode]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
        body: JSON.stringify({ identifier, password, totpCode: needs2FA ? totpCode : undefined }),
      });
      const data = await res.json();
      if (res.status === 202 && data.requires2FA) {
        setNeeds2FA(true);
        setBusy(false);
        return;
      }
      if (!res.ok) throw new Error(data.error || 'Login failed');
      loginWithToken(data.token, data.user, data.mediaToken);
      navigate('/');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Login failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const data = await apiFetch<{ token: string; mediaToken?: string; user: CurrentUser }>('/api/auth/register', {
        method: 'POST',
        body: JSON.stringify({
          username,
          displayName,
          email: contactMode === 'email' ? email : undefined,
          phone: contactMode === 'phone' ? phone : undefined,
          password: regPassword,
          acceptTerms,
        }),
      });
      loginWithToken(data.token, data.user, data.mediaToken);
      navigate('/');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Registration failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleBootstrapAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    setSetupError('');
    setBusy(true);
    try {
      const data = await apiFetch<{ token: string; mediaToken?: string; user: CurrentUser }>(
        '/api/auth/bootstrap-admin',
        {
          method: 'POST',
          body: JSON.stringify({
            email: setupEmail,
            username: setupUsername,
            displayName: setupDisplayName,
            password: setupPassword,
            setupToken: setupToken || undefined,
          }),
        }
      );
      loginWithToken(data.token, data.user, data.mediaToken);
      setSetupModalOpen(false);
      setBootstrapStatus((prev) => (prev ? { ...prev, setupRequired: false, locked: true } : prev));
      onToast('Administrator account initialized and setup locked.');
      navigate('/admin');
    } catch (err) {
      setSetupError(err instanceof Error ? err.message : 'Initial administrator setup failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleForgotSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      if (resetStep === 1) {
        const res = await apiFetch<{ message: string; previewCode?: string }>('/api/auth/forgot-password', {
          method: 'POST',
          body: JSON.stringify({ identifier: resetIdentifier }),
        });
        if (res.previewCode) setResetCode(res.previewCode);
        onToast(res.message);
        setResetStep(2);
      } else {
        await apiFetch('/api/auth/reset-password', {
          method: 'POST',
          body: JSON.stringify({ code: resetCode, newPassword: newResetPassword }),
        });
        onToast('Password reset complete. Sign in with your new password.');
        setForgotOpen(false);
        setResetStep(1);
        setResetCode('');
        setNewResetPassword('');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Reset failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {/* Header */}
      <header className="glass-panel sticky top-0 z-30 px-6 py-3.5 flex items-center justify-between gap-8">
        <button
          type="button"
          onClick={() => navigate('/login')}
          className="font-display text-xl font-extrabold tracking-tight flex items-center gap-2.5 whitespace-nowrap shrink-0"
        >
          <BrandMark />
          <span>CONNECT</span>
        </button>
        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={toggleTheme}
            aria-label="Toggle theme"
            className="min-w-[40px] min-h-[40px] rounded-xl clay-secondary flex items-center justify-center"
          >
            {resolvedTheme === 'dark' ? (
              <Sun className="w-4 h-4 text-[#B9A6FF]" />
            ) : (
              <Moon className="w-4 h-4 text-[#6C4CE3]" />
            )}
          </button>
          <button
            type="button"
            onClick={() => navigate(mode === 'login' ? '/register' : '/login')}
            className="px-4 py-2 rounded-xl text-sm font-semibold clay-button whitespace-nowrap shrink-0 inline-flex items-center gap-1.5"
          >
            {mode === 'login' ? <UserPlus className="w-4 h-4" /> : <LogIn className="w-4 h-4" />}
            <span>{mode === 'login' ? 'Create Account' : 'Sign In'}</span>
          </button>
        </div>
      </header>

      <main className="flex-1 max-w-6xl w-full mx-auto px-4 py-10 grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
        {/* Left Hero & First-Time Setup Prompt */}
        <section className="lg:col-span-7 space-y-6">
          <div className="space-y-4">
            <p className="text-sm font-semibold text-[#6C4CE3] dark:text-[#B9A6FF] inline-flex items-center gap-1.5">
              <Sparkles className="w-4 h-4" />
              <span>One platform · Every connection</span>
            </p>
            <h1 className="font-display text-4xl sm:text-5xl font-extrabold tracking-tight leading-[1.1] max-w-xl [text-wrap:balance]">
              Social feeds, real-time messaging, reels, and communities.
            </h1>
            <p className="text-base text-[var(--text-secondary)] max-w-xl leading-relaxed">
              Share photo carousels and short-form reels, connect in private or group rooms with WebRTC voice and video calls, and collaborate inside structured communities.
            </p>
          </div>

          {bootstrapStatus?.setupRequired && (
            <div className="clay-surface p-5 border border-[#6C4CE3]/40 space-y-3">
              <div className="flex items-start justify-between gap-4">
                <div className="space-y-1">
                  <h2 className="font-display text-base font-bold flex items-center gap-2">
                    <Shield className="w-4 h-4 text-[#8CCBFF]" />
                    Initial Administrator Setup Required
                  </h2>
                  <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                    No active administrator password is configured yet. Complete one-time administrator initialization before opening platform access. This action locks permanently once completed.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setSetupModalOpen(true)}
                  className="px-3.5 py-2 rounded-xl text-xs font-semibold clay-button whitespace-nowrap shrink-0 inline-flex items-center gap-1.5"
                >
                  <ShieldCheck className="w-3.5 h-3.5" /> Configure Admin
                </button>
              </div>
            </div>
          )}
        </section>

        {/* Right Auth Card */}
        <section className="lg:col-span-5">
          <div className="clay-surface p-6 sm:p-8 space-y-6">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="font-display text-2xl font-bold tracking-tight flex items-center gap-2">
                  {mode === 'login' ? (
                    <LogIn className="w-5 h-5 text-[#B9A6FF]" />
                  ) : (
                    <UserPlus className="w-5 h-5 text-[#B9A6FF]" />
                  )}
                  <span>{mode === 'login' ? 'Welcome back' : 'Create your account'}</span>
                </h2>
                <p className="text-sm text-[var(--text-secondary)] mt-1">
                  {mode === 'login'
                    ? 'Sign in with username, email, or phone.'
                    : 'Set up your profile on CONNECT.'}
                </p>
              </div>
            </div>

            {error && (
              <div role="alert" className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-500 text-sm">
                {error}
              </div>
            )}

            {mode === 'login' ? (
              <form onSubmit={handleLogin} className="space-y-4">
                <div>
                  <label className="text-xs font-semibold mb-1.5 text-[var(--text-secondary)] flex items-center gap-1.5">
                    <User className="w-3.5 h-3.5" /> Username, email, or phone
                  </label>
                  <input
                    type="text"
                    required
                    value={identifier}
                    onChange={(e) => setIdentifier(e.target.value)}
                    placeholder="username or you@domain.com"
                    className="w-full px-4 py-2.5 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-hairline)] text-sm focus:outline-none focus:ring-2 focus:ring-[#6C4CE3]"
                  />
                </div>
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="text-xs font-semibold text-[var(--text-secondary)] flex items-center gap-1.5">
                      <Lock className="w-3.5 h-3.5" /> Password
                    </label>
                    <button
                      type="button"
                      onClick={() => setForgotOpen(true)}
                      className="text-xs font-medium text-[#6C4CE3] dark:text-[#B9A6FF] hover:underline inline-flex items-center gap-1"
                    >
                      <KeyRound className="w-3 h-3" /> Forgot password?
                    </button>
                  </div>
                  <input
                    type="password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter your password"
                    className="w-full px-4 py-2.5 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-hairline)] text-sm focus:outline-none focus:ring-2 focus:ring-[#6C4CE3]"
                  />
                </div>

                {needs2FA && (
                  <div>
                    <label className="text-xs font-semibold mb-1.5 text-[#8CCBFF] flex items-center gap-1.5">
                      <ShieldCheck className="w-3.5 h-3.5" /> 6-Digit Authenticator Code
                    </label>
                    <input
                      type="text"
                      required
                      maxLength={6}
                      value={totpCode}
                      onChange={(e) => setTotpCode(e.target.value)}
                      placeholder="123456"
                      className="w-full px-4 py-2.5 rounded-xl bg-[var(--bg-surface-elevated)] border border-[#8CCBFF]/50 font-mono text-sm tracking-widest"
                    />
                  </div>
                )}

                <button
                  type="submit"
                  disabled={busy}
                  className="w-full py-3 rounded-xl font-semibold text-sm clay-button flex items-center justify-center gap-2"
                >
                  <Lock className="w-4 h-4" />
                  {busy ? 'Signing in...' : 'Sign In'}
                </button>
              </form>
            ) : (
              <form onSubmit={handleRegister} className="space-y-4">
                <div className="flex p-1 rounded-xl bg-[var(--bg-surface-elevated)]">
                  <button
                    type="button"
                    onClick={() => setContactMode('email')}
                    className={`flex-1 py-1.5 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors ${
                      contactMode === 'email' ? 'bg-[#6C4CE3] text-white' : 'text-[var(--text-secondary)]'
                    }`}
                  >
                    <Mail className="w-3.5 h-3.5" /> Email
                  </button>
                  <button
                    type="button"
                    onClick={() => setContactMode('phone')}
                    className={`flex-1 py-1.5 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors ${
                      contactMode === 'phone' ? 'bg-[#6C4CE3] text-white' : 'text-[var(--text-secondary)]'
                    }`}
                  >
                    <Phone className="w-3.5 h-3.5" /> Phone
                  </button>
                </div>

                {contactMode === 'email' ? (
                  <div>
                    <label className="text-xs font-semibold mb-1.5 text-[var(--text-secondary)] flex items-center gap-1.5">
                      <Mail className="w-3.5 h-3.5" /> Email address
                    </label>
                    <input
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="you@domain.com"
                      className="w-full px-4 py-2.5 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-hairline)] text-sm"
                    />
                  </div>
                ) : (
                  <div>
                    <label className="text-xs font-semibold mb-1.5 text-[var(--text-secondary)] flex items-center gap-1.5">
                      <Phone className="w-3.5 h-3.5" /> Phone number
                    </label>
                    <input
                      type="tel"
                      required
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="+1 555 019 2834"
                      className="w-full px-4 py-2.5 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-hairline)] text-sm"
                    />
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="text-xs font-semibold mb-1.5 text-[var(--text-secondary)] flex items-center gap-1.5">
                      <AtSign className="w-3.5 h-3.5" /> Username
                    </label>
                    <input
                      type="text"
                      required
                      value={username}
                      onChange={(e) => setUsername(e.target.value.toLowerCase())}
                      placeholder="your_handle"
                      className="w-full px-4 py-2.5 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-hairline)] text-sm"
                    />
                    {usernameCheck && (
                      <p
                        className={`text-[11px] mt-1 ${
                          usernameCheck.available ? 'text-emerald-400' : 'text-rose-400'
                        }`}
                      >
                        {usernameCheck.reason}
                      </p>
                    )}
                  </div>
                  <div>
                    <label className="text-xs font-semibold mb-1.5 text-[var(--text-secondary)] flex items-center gap-1.5">
                      <User className="w-3.5 h-3.5" /> Display Name
                    </label>
                    <input
                      type="text"
                      required
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      placeholder="Your Name"
                      className="w-full px-4 py-2.5 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-hairline)] text-sm"
                    />
                  </div>
                </div>

                <div>
                  <label className="text-xs font-semibold mb-1.5 text-[var(--text-secondary)] flex items-center gap-1.5">
                    <Lock className="w-3.5 h-3.5" /> Password (10+ chars: upper, lower, number, symbol)
                  </label>
                  <input
                    type="password"
                    required
                    minLength={10}
                    value={regPassword}
                    onChange={(e) => setRegPassword(e.target.value)}
                    placeholder="Create a strong password"
                    className="w-full px-4 py-2.5 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-hairline)] text-sm"
                  />
                </div>

                <label className="flex items-start gap-2.5 text-xs text-[var(--text-secondary)] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={acceptTerms}
                    onChange={(e) => setAcceptTerms(e.target.checked)}
                    className="mt-0.5 rounded accent-[#6C4CE3]"
                  />
                  <span>I agree to CONNECT’s Terms of Service and Privacy Policy.</span>
                </label>

                <button
                  type="submit"
                  disabled={busy}
                  className="w-full py-3 rounded-xl font-semibold text-sm clay-button flex items-center justify-center gap-2"
                >
                  <UserPlus className="w-4 h-4" />
                  {busy ? 'Creating account...' : 'Create Account'}
                </button>
              </form>
            )}

            <div className="pt-4 border-t border-[var(--border-hairline)] flex items-center justify-between text-xs text-[var(--text-secondary)]">
              <span>{mode === 'login' ? 'New to CONNECT?' : 'Already have an account?'}</span>
              <button
                type="button"
                onClick={() => navigate(mode === 'login' ? '/register' : '/login')}
                className="font-semibold text-[#6C4CE3] dark:text-[#B9A6FF] hover:underline inline-flex items-center gap-1"
              >
                <span>{mode === 'login' ? 'Register now' : 'Sign in instead'}</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </section>
      </main>

      {/* Forgot Password Modal */}
      <GlassModal
        open={forgotOpen}
        onClose={() => setForgotOpen(false)}
        title="Reset Password"
        titleIcon={<KeyRound className="w-4 h-4 text-[#B9A6FF]" />}
      >
        <form onSubmit={handleForgotSubmit} className="space-y-4">
          {resetStep === 1 ? (
            <div>
              <label className="text-xs font-semibold mb-1.5 text-[var(--text-secondary)] flex items-center gap-1.5">
                <User className="w-3.5 h-3.5" /> Username or Email
              </label>
              <input
                type="text"
                required
                value={resetIdentifier}
                onChange={(e) => setResetIdentifier(e.target.value)}
                placeholder="Enter your account username or email"
                className="w-full px-4 py-2.5 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-hairline)] text-sm"
              />
            </div>
          ) : (
            <>
              <div>
                <label className="text-xs font-semibold mb-1.5 text-[var(--text-secondary)] flex items-center gap-1.5">
                  <ShieldCheck className="w-3.5 h-3.5" /> Verification Code
                </label>
                <input
                  type="text"
                  required
                  value={resetCode}
                  onChange={(e) => setResetCode(e.target.value)}
                  className="w-full px-4 py-2.5 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-hairline)] font-mono text-sm"
                />
              </div>
              <div>
                <label className="text-xs font-semibold mb-1.5 text-[var(--text-secondary)] flex items-center gap-1.5">
                  <Lock className="w-3.5 h-3.5" /> New Strong Password (10+ chars)
                </label>
                <input
                  type="password"
                  required
                  minLength={10}
                  value={newResetPassword}
                  onChange={(e) => setNewResetPassword(e.target.value)}
                  className="w-full px-4 py-2.5 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-hairline)] text-sm"
                />
              </div>
            </>
          )}
          <div className="flex justify-end gap-3">
            <button
              type="button"
              onClick={() => setForgotOpen(false)}
              className="px-4 py-2 rounded-xl text-sm clay-secondary inline-flex items-center gap-1.5"
            >
              <X className="w-4 h-4" /> Cancel
            </button>
            <button type="submit" disabled={busy} className="px-4 py-2 rounded-xl text-sm font-semibold clay-button inline-flex items-center gap-1.5">
              <KeyRound className="w-4 h-4" />
              {resetStep === 1 ? 'Issue Reset Code' : 'Update Password'}
            </button>
          </div>
        </form>
      </GlassModal>

      {/* Initial Administrator One-Time Bootstrap Modal */}
      <GlassModal
        open={setupModalOpen && Boolean(bootstrapStatus?.setupRequired)}
        onClose={() => setSetupModalOpen(false)}
        title="Initial Administrator Setup"
        titleIcon={<Shield className="w-4 h-4 text-[#8CCBFF]" />}
      >
        <form onSubmit={handleBootstrapAdmin} className="space-y-4">
          <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
            Configure your primary administrator account. Once submitted, this setup endpoint locks permanently.
          </p>
          {setupError && (
            <div role="alert" className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-500 text-xs">
              {setupError}
            </div>
          )}
          <div>
            <label className="text-xs font-semibold mb-1.5 text-[var(--text-secondary)] flex items-center gap-1.5">
              <Mail className="w-3.5 h-3.5" /> Administrator Email
            </label>
            <input
              type="email"
              required
              value={setupEmail}
              onChange={(e) => setSetupEmail(e.target.value)}
              placeholder="admin@yourdomain.com"
              className="w-full px-4 py-2.5 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-hairline)] text-sm"
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-semibold mb-1.5 text-[var(--text-secondary)] flex items-center gap-1.5">
                <AtSign className="w-3.5 h-3.5" /> Admin Username
              </label>
              <input
                type="text"
                required
                value={setupUsername}
                onChange={(e) => setSetupUsername(e.target.value.toLowerCase())}
                className="w-full px-4 py-2.5 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-hairline)] text-sm"
              />
            </div>
            <div>
              <label className="text-xs font-semibold mb-1.5 text-[var(--text-secondary)] flex items-center gap-1.5">
                <User className="w-3.5 h-3.5" /> Display Name
              </label>
              <input
                type="text"
                required
                value={setupDisplayName}
                onChange={(e) => setSetupDisplayName(e.target.value)}
                className="w-full px-4 py-2.5 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-hairline)] text-sm"
              />
            </div>
          </div>
          <div>
            <label className="text-xs font-semibold mb-1.5 text-[var(--text-secondary)] flex items-center gap-1.5">
              <Lock className="w-3.5 h-3.5" /> Strong Password (10+ chars, upper/lower/number/symbol)
            </label>
            <input
              type="password"
              required
              minLength={10}
              value={setupPassword}
              onChange={(e) => setSetupPassword(e.target.value)}
              placeholder="Enter a strong unique password"
              className="w-full px-4 py-2.5 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-hairline)] text-sm"
            />
          </div>
          {bootstrapStatus?.setupTokenRequired && (
            <div>
              <label className="text-xs font-semibold mb-1.5 text-[var(--text-secondary)] flex items-center gap-1.5">
                <KeyRound className="w-3.5 h-3.5" /> Server Setup Token
              </label>
              <input
                type="password"
                required
                value={setupToken}
                onChange={(e) => setSetupToken(e.target.value)}
                placeholder="ADMIN_SETUP_TOKEN"
                className="w-full px-4 py-2.5 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-hairline)] text-sm"
              />
            </div>
          )}
          <div className="flex justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={() => setSetupModalOpen(false)}
              className="px-4 py-2 rounded-xl text-sm clay-secondary inline-flex items-center gap-1.5"
            >
              <X className="w-4 h-4" /> Later
            </button>
            <button
              type="submit"
              disabled={busy}
              className="px-4 py-2 rounded-xl text-sm font-semibold clay-button flex items-center gap-2"
            >
              <KeyRound className="w-4 h-4" />
              {busy ? 'Initializing...' : 'Initialize & Lock Setup'}
            </button>
          </div>
        </form>
      </GlassModal>
    </div>
  );
}

export function OnboardingWizard({ onToast }: { onToast: (msg: string) => void }) {
  const { user, refreshUser } = useAuth();
  const [displayName, setDisplayName] = useState(user?.profile?.displayName || '');
  const [bio, setBio] = useState(user?.profile?.bio || '');
  const [location, setLocation] = useState(user?.profile?.location || '');
  const [suggestions, setSuggestions] = useState<SuggestedAccount[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!user) return;
    setDisplayName(user.profile?.displayName || '');
    setBio(user.profile?.bio || '');
    setLocation(user.profile?.location || '');
  }, [user?.id, user?.profile?.displayName, user?.profile?.bio, user?.profile?.location]);

  useEffect(() => {
    if (!user || user.profile?.onboardingDone) return;
    apiFetch<{ users: SuggestedAccount[] }>('/api/users/suggestions')
      .then((d) => setSuggestions(d.users || []))
      .catch(() => {
        setSuggestions([]);
      });
  }, [user]);

  if (!user || user.profile?.onboardingDone) return null;

  const toggleFollow = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const finish = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await apiFetch('/api/auth/onboarding', {
        method: 'POST',
        body: JSON.stringify({ displayName, bio, location, followUserIds: selectedIds }),
      });
      await refreshUser();
      onToast('Profile setup complete!');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to save onboarding');
    } finally {
      setBusy(false);
    }
  };

  return (
    <GlassModal
      open={true}
      onClose={() => {}}
      dismissible={false}
      title="Welcome to CONNECT — Finish Your Profile"
      titleIcon={<Sparkles className="w-4 h-4 text-[#8CCBFF]" />}
    >
      <form onSubmit={finish} className="space-y-4">
        <div className="flex items-center gap-2 text-xs text-[#8CCBFF]">
          <Sparkles className="w-4 h-4" />
          <span>Personalize your identity to complete onboarding.</span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="text-xs font-semibold mb-1 flex items-center gap-1.5">
              <User className="w-3.5 h-3.5" /> Display Name
            </label>
            <input
              type="text"
              required
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              className="w-full px-3.5 py-2 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-hairline)] text-sm"
            />
          </div>
          <div>
            <label className="text-xs font-semibold mb-1 flex items-center gap-1.5">
              <MapPin className="w-3.5 h-3.5" /> Location
            </label>
            <input
              type="text"
              value={location}
              onChange={(e) => setLocation(e.target.value)}
              placeholder="City, Country"
              className="w-full px-3.5 py-2 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-hairline)] text-sm"
            />
          </div>
        </div>
        <div>
          <label className="text-xs font-semibold mb-1 flex items-center gap-1.5">
            <FileText className="w-3.5 h-3.5" /> Bio
          </label>
          <textarea
            rows={2}
            value={bio}
            onChange={(e) => setBio(e.target.value)}
            placeholder="Tell the community what you create or care about..."
            className="w-full px-3.5 py-2 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-hairline)] text-sm"
          />
        </div>

        {suggestions.length > 0 && (
          <div className="space-y-2">
            <label className="text-xs font-semibold flex items-center gap-1.5">
              <Users className="w-3.5 h-3.5 text-[#B9A6FF]" /> Suggested Accounts
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-44 overflow-y-auto">
              {suggestions.map((u) => {
                const picked = selectedIds.includes(u.id);
                return (
                  <button
                    key={u.id}
                    type="button"
                    onClick={() => toggleFollow(u.id)}
                    className={`p-2.5 rounded-xl border text-left flex items-center gap-2.5 transition-colors ${
                      picked
                        ? 'border-[#6C4CE3] bg-[#6C4CE3]/15'
                        : 'border-[var(--border-hairline)] bg-[var(--bg-surface-elevated)]'
                    }`}
                  >
                    <Avatar src={u.avatarUrl} name={u.displayName} size="sm" />
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-semibold truncate">{u.displayName}</p>
                      <p className="text-[11px] text-[var(--text-secondary)] truncate">@{u.username}</p>
                    </div>
                    {picked && <Check className="w-4 h-4 text-[#B9A6FF] shrink-0" />}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <div className="flex justify-end pt-2">
          <button type="submit" disabled={busy} className="px-5 py-2.5 rounded-xl text-sm font-semibold clay-button inline-flex items-center gap-2">
            <Rocket className="w-4 h-4" />
            {busy ? 'Saving...' : 'Launch CONNECT'}
          </button>
        </div>
      </form>
    </GlassModal>
  );
}
