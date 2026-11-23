import React, { useEffect, useState } from 'react';
import { ArrowRight, Check, KeyRound, Lock, Mail, Moon, Phone, Shield, Sparkles, Sun, UserPlus } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useRouter } from '../../context/RouterContext';
import { useTheme } from '../../context/ThemeContext';
import { apiFetch } from '../../lib/api';
import { CurrentUser } from '../../types';
import { Avatar, GlassModal, VerifiedBadge } from '../ui/Primitives';

interface DemoAccount {
  id: string;
  username: string;
  role: string;
  displayName: string;
  avatarUrl: string;
  bio: string;
  isVerified: boolean;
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

  const [demoAccounts, setDemoAccounts] = useState<DemoAccount[]>([]);
  const [adminClaimed, setAdminClaimed] = useState(false);
  const [adminPasscodeConfigured, setAdminPasscodeConfigured] = useState(false);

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

  // Modals
  const [forgotOpen, setForgotOpen] = useState(false);
  const [resetIdentifier, setResetIdentifier] = useState('');
  const [resetCode, setResetCode] = useState('');
  const [newResetPassword, setNewResetPassword] = useState('');
  const [resetStep, setResetStep] = useState<1 | 2>(1);

  const [adminModalOpen, setAdminModalOpen] = useState(false);
  const [adminUsername, setAdminUsername] = useState('admin');
  const [adminPassword, setAdminPassword] = useState('');
  const [adminPasscode, setAdminPasscode] = useState('');

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    apiFetch<{ accounts: DemoAccount[]; adminClaimed: boolean; adminPasscodeConfigured: boolean }>('/api/auth/demo-accounts')
      .then((d) => {
        setDemoAccounts(d.accounts);
        setAdminClaimed(d.adminClaimed);
        setAdminPasscodeConfigured(d.adminPasscodeConfigured);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (mode !== 'register' || username.trim().length < 3) {
      setUsernameCheck(null);
      return;
    }
    const timer = setTimeout(() => {
      apiFetch<{ available: boolean; reason: string }>(
        `/api/auth/check-username?username=${encodeURIComponent(username.trim())}`
      )
        .then(setUsernameCheck)
        .catch(() => {});
    }, 250);
    return () => clearTimeout(timer);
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
      loginWithToken(data.token, data.user);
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
      const data = await apiFetch<{ token: string; user: CurrentUser }>('/api/auth/register', {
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
      loginWithToken(data.token, data.user);
      navigate('/');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Registration failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleQuickLogin = async (uname: string) => {
    setError('');
    setBusy(true);
    try {
      const data = await apiFetch<{ token: string; user: CurrentUser }>('/api/auth/quick-login', {
        method: 'POST',
        body: JSON.stringify({ username: uname }),
      });
      loginWithToken(data.token, data.user);
      navigate('/');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Quick login failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleClaimAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const data = await apiFetch<{ token: string; user: CurrentUser }>('/api/auth/claim-admin', {
        method: 'POST',
        body: JSON.stringify({
          username: adminUsername,
          password: adminPassword,
          passcode: adminPasscode || undefined,
        }),
      });
      loginWithToken(data.token, data.user);
      setAdminModalOpen(false);
      onToast('Admin session authenticated.');
      navigate('/admin');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Admin claim failed.');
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
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Reset failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {/* Minimal Header */}
      <header className="glass-panel sticky top-0 z-30 px-6 py-3.5 flex items-center justify-between gap-8">
        <button type="button" onClick={() => navigate('/login')} className="font-display text-xl font-extrabold tracking-tight flex items-center gap-2 whitespace-nowrap shrink-0">
          <span className="w-8 h-8 rounded-xl clay-button inline-flex items-center justify-center text-sm font-bold">C</span>
          <span>CONNECT</span>
        </button>
        <div className="flex items-center gap-3 shrink-0">
          {import.meta.env.DEV && (
            <button
              type="button"
              onClick={() => navigate('/dev/testing')}
              className="px-3 py-2 rounded-xl text-xs font-semibold clay-secondary text-[#8CCBFF] whitespace-nowrap shrink-0"
            >
              Dev Testing
            </button>
          )}
          <button
            type="button"
            onClick={toggleTheme}
            aria-label="Toggle theme"
            className="min-w-[40px] min-h-[40px] rounded-xl clay-secondary flex items-center justify-center"
          >
            {resolvedTheme === 'dark' ? <Sun className="w-4 h-4 text-[#B9A6FF]" /> : <Moon className="w-4 h-4 text-[#6C4CE3]" />}
          </button>
          <button
            type="button"
            onClick={() => navigate(mode === 'login' ? '/register' : '/login')}
            className="px-4 py-2 rounded-xl text-sm font-semibold clay-button whitespace-nowrap shrink-0"
          >
            {mode === 'login' ? 'Create Account' : 'Sign In'}
          </button>
        </div>
      </header>

      <main className="flex-1 max-w-6xl w-full mx-auto px-4 py-10 grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
        {/* Left Hero & Quick Demo Access */}
        <section className="lg:col-span-7 space-y-6">
          <div className="space-y-4">
            <p className="text-sm font-semibold text-[#6C4CE3] dark:text-[#B9A6FF]">
              One platform · Every connection
            </p>
            <h1 className="font-display text-4xl sm:text-5xl font-extrabold tracking-tight leading-[1.1] max-w-xl [text-wrap:balance]">
              Social feeds, real-time chat, reels, and communities owned locally.
            </h1>
            <p className="text-base text-[var(--text-secondary)] max-w-xl leading-relaxed">
              Publish carousels and short videos, talk in private or group rooms with WebRTC calls, and host Discord-style communities—backed by your local SQLite database and server disk storage.
            </p>
          </div>

          {/* Instant Demo Persona Picker */}
          {demoAccounts.length > 0 && (
            <div className="clay-surface p-5 space-y-4">
              <div className="flex items-center justify-between gap-4">
                <div>
                  <h2 className="font-display text-base font-bold">Quick Demo Sign-In</h2>
                  <p className="text-xs text-[var(--text-secondary)]">Jump directly into a seeded persona with existing posts, stories, chats, and communities.</p>
                </div>
                {(!adminClaimed || adminPasscodeConfigured) && (
                  <button
                    type="button"
                    onClick={() => setAdminModalOpen(true)}
                    className="px-3 py-1.5 rounded-xl text-xs font-semibold clay-secondary flex items-center gap-1.5 whitespace-nowrap shrink-0"
                  >
                    <Shield className="w-3.5 h-3.5 text-[#8CCBFF]" />
                    {adminClaimed ? 'Admin Passcode' : 'Claim Admin'}
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {demoAccounts.map((acc) => (
                  <button
                    key={acc.id}
                    type="button"
                    disabled={busy}
                    onClick={() => handleQuickLogin(acc.username)}
                    className="text-left p-3 rounded-2xl clay-secondary hover:border-[#6C4CE3]/50 transition-all flex items-center gap-3 group"
                  >
                    <Avatar src={acc.avatarUrl} name={acc.displayName} size="md" />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="font-semibold text-sm truncate">{acc.displayName}</span>
                        {acc.isVerified && <VerifiedBadge />}
                      </div>
                      <p className="text-xs text-[var(--text-secondary)] truncate">
                        @{acc.username} · {acc.role.toLowerCase()}
                      </p>
                    </div>
                    <ArrowRight className="w-4 h-4 text-[var(--text-secondary)] group-hover:text-[#6C4CE3] dark:group-hover:text-[#B9A6FF] shrink-0" />
                  </button>
                ))}
              </div>
            </div>
          )}
        </section>

        {/* Right Auth Card */}
        <section className="lg:col-span-5">
          <div className="clay-surface p-6 sm:p-8 space-y-6">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="font-display text-2xl font-bold tracking-tight">
                  {mode === 'login' ? 'Welcome back' : 'Create your account'}
                </h2>
                <p className="text-sm text-[var(--text-secondary)] mt-1">
                  {mode === 'login' ? 'Sign in with username, email, or phone.' : 'Set up your profile on CONNECT.'}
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
                  <label className="block text-xs font-semibold mb-1.5 text-[var(--text-secondary)]">Username, email, or phone</label>
                  <input
                    type="text"
                    required
                    value={identifier}
                    onChange={(e) => setIdentifier(e.target.value)}
                    placeholder="aria or aria@connect.local"
                    className="w-full px-4 py-2.5 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-hairline)] text-sm focus:outline-none focus:ring-2 focus:ring-[#6C4CE3]"
                  />
                </div>
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="text-xs font-semibold text-[var(--text-secondary)]">Password</label>
                    <button
                      type="button"
                      onClick={() => setForgotOpen(true)}
                      className="text-xs font-medium text-[#6C4CE3] dark:text-[#B9A6FF] hover:underline"
                    >
                      Forgot password?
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
                    <label className="block text-xs font-semibold mb-1.5 text-[#8CCBFF]">6-Digit Authenticator Code</label>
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
                    <label className="block text-xs font-semibold mb-1.5 text-[var(--text-secondary)]">Email address</label>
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
                    <label className="block text-xs font-semibold mb-1.5 text-[var(--text-secondary)]">Phone number</label>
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
                    <label className="block text-xs font-semibold mb-1.5 text-[var(--text-secondary)]">Username</label>
                    <input
                      type="text"
                      required
                      value={username}
                      onChange={(e) => setUsername(e.target.value.toLowerCase())}
                      placeholder="alex_studio"
                      className="w-full px-4 py-2.5 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-hairline)] text-sm"
                    />
                    {usernameCheck && (
                      <p className={`text-[11px] mt-1 ${usernameCheck.available ? 'text-emerald-400' : 'text-rose-400'}`}>
                        {usernameCheck.reason}
                      </p>
                    )}
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1.5 text-[var(--text-secondary)]">Display Name</label>
                    <input
                      type="text"
                      required
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      placeholder="Alex Rivera"
                      className="w-full px-4 py-2.5 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-hairline)] text-sm"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold mb-1.5 text-[var(--text-secondary)]">Password (8+ chars)</label>
                  <input
                    type="password"
                    required
                    minLength={8}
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
                  <span>I agree to CONNECT’s Terms of Service and local-first Privacy Policy.</span>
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
                className="font-semibold text-[#6C4CE3] dark:text-[#B9A6FF] hover:underline"
              >
                {mode === 'login' ? 'Register now' : 'Sign in instead'}
              </button>
            </div>
          </div>
        </section>
      </main>

      {/* Forgot Password Modal */}
      <GlassModal open={forgotOpen} onClose={() => setForgotOpen(false)} title="Reset Password">
        <form onSubmit={handleForgotSubmit} className="space-y-4">
          {resetStep === 1 ? (
            <div>
              <label className="block text-xs font-semibold mb-1.5 text-[var(--text-secondary)]">Username or Email</label>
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
                <label className="block text-xs font-semibold mb-1.5 text-[var(--text-secondary)]">Verification Code</label>
                <input
                  type="text"
                  required
                  value={resetCode}
                  onChange={(e) => setResetCode(e.target.value)}
                  className="w-full px-4 py-2.5 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-hairline)] font-mono text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1.5 text-[var(--text-secondary)]">New Password</label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={newResetPassword}
                  onChange={(e) => setNewResetPassword(e.target.value)}
                  className="w-full px-4 py-2.5 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-hairline)] text-sm"
                />
              </div>
            </>
          )}
          <div className="flex justify-end gap-3">
            <button type="button" onClick={() => setForgotOpen(false)} className="px-4 py-2 rounded-xl text-sm clay-secondary">
              Cancel
            </button>
            <button type="submit" disabled={busy} className="px-4 py-2 rounded-xl text-sm font-semibold clay-button">
              {resetStep === 1 ? 'Issue Reset Code' : 'Update Password'}
            </button>
          </div>
        </form>
      </GlassModal>

      {/* First-Run Admin Claim / Passcode Modal */}
      <GlassModal
        open={adminModalOpen}
        onClose={() => setAdminModalOpen(false)}
        title={adminPasscodeConfigured ? 'Admin Passcode Access' : 'First-Run Admin Claim'}
      >
        <form onSubmit={handleClaimAdmin} className="space-y-4">
          <p className="text-xs text-[var(--text-secondary)]">
            {adminPasscodeConfigured
              ? 'Enter your configured server ADMIN_PASSCODE to open the Admin Console.'
              : 'No administrator account has been claimed yet. Choose your admin username and password (8+ chars) to bootstrap platform administration.'}
          </p>
          <div>
            <label className="block text-xs font-semibold mb-1.5 text-[var(--text-secondary)]">Admin Username</label>
            <input
              type="text"
              required
              value={adminUsername}
              onChange={(e) => setAdminUsername(e.target.value.toLowerCase())}
              className="w-full px-4 py-2.5 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-hairline)] text-sm"
            />
          </div>
          {adminPasscodeConfigured ? (
            <div>
              <label className="block text-xs font-semibold mb-1.5 text-[var(--text-secondary)]">Server Admin Passcode</label>
              <input
                type="password"
                required
                value={adminPasscode}
                onChange={(e) => setAdminPasscode(e.target.value)}
                className="w-full px-4 py-2.5 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-hairline)] text-sm"
              />
            </div>
          ) : (
            <div>
              <label className="block text-xs font-semibold mb-1.5 text-[var(--text-secondary)]">Choose Admin Password</label>
              <input
                type="password"
                required
                minLength={8}
                value={adminPassword}
                onChange={(e) => setAdminPassword(e.target.value)}
                placeholder="Minimum 8 characters"
                className="w-full px-4 py-2.5 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-hairline)] text-sm"
              />
            </div>
          )}
          <div className="flex justify-end gap-3 pt-2">
            <button type="button" onClick={() => setAdminModalOpen(false)} className="px-4 py-2 rounded-xl text-sm clay-secondary">
              Cancel
            </button>
            <button type="submit" disabled={busy} className="px-4 py-2 rounded-xl text-sm font-semibold clay-button flex items-center gap-2">
              <KeyRound className="w-4 h-4" />
              {adminPasscodeConfigured ? 'Authenticate Admin' : 'Claim & Enter Admin'}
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
  const [suggestions, setSuggestions] = useState<DemoAccount[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    apiFetch<{ users: DemoAccount[] }>('/api/users/suggestions')
      .then((d) => setSuggestions(d.users))
      .catch(() => {});
  }, []);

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
    <GlassModal open={true} onClose={() => {}} title="Welcome to CONNECT — Finish Your Profile">
      <form onSubmit={finish} className="space-y-4">
        <div className="flex items-center gap-2 text-xs text-[#8CCBFF]">
          <Sparkles className="w-4 h-4" />
          <span>Personalize your identity and follow a few creators to populate your feed.</span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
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
          <div>
            <label className="block text-xs font-semibold mb-1">Location</label>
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
          <label className="block text-xs font-semibold mb-1">Bio</label>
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
            <label className="block text-xs font-semibold">Suggested Creators</label>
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
          <button type="submit" disabled={busy} className="px-5 py-2.5 rounded-xl text-sm font-semibold clay-button">
            {busy ? 'Saving...' : 'Launch CONNECT'}
          </button>
        </div>
      </form>
    </GlassModal>
  );
}
