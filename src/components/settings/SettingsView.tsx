import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  Download,
  KeyRound,
  Laptop,
  Lock,
  LogOut,
  MailCheck,
  Palette,
  PauseCircle,
  Settings,
  Shield,
  Trash2,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useTheme } from '../../context/ThemeContext';
import { apiFetch } from '../../lib/api';
import { GlassModal } from '../ui/Primitives';

export function SettingsView({ onToast }: { onToast: (msg: string) => void }) {
  const { user, refreshUser, logoutAll } = useAuth();
  const { setTheme, setReducedMotion } = useTheme();

  const [sessions, setSessions] = useState<any[]>([]);
  const [safetyLists, setSafetyLists] = useState<{ blocked: any[]; muted: any[]; restricted: any[] }>({
    blocked: [],
    muted: [],
    restricted: [],
  });

  // Password change
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');

  // 2FA setup
  const [twoFaQr, setTwoFaQr] = useState('');
  const [twoFaSecret, setTwoFaSecret] = useState('');
  const [twoFaCode, setTwoFaCode] = useState('');
  const [disablePass, setDisablePass] = useState('');
  const [verifyCode, setVerifyCode] = useState('');
  const [verifyPending, setVerifyPending] = useState(false);
  const [confirmAction, setConfirmAction] = useState<'deactivate' | 'delete' | null>(null);

  const loadExtra = async () => {
    try {
      const [sRes, safetyRes] = await Promise.all([
        apiFetch<{ sessions: any[] }>('/api/auth/sessions'),
        apiFetch<{ blocked: any[]; muted: any[]; restricted: any[] }>('/api/users/me/safety-lists'),
      ]);
      setSessions(sRes.sessions || []);
      setSafetyLists(safetyRes);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Unable to load security sessions.');
    }
  };

  useEffect(() => {
    loadExtra();
  }, []);

  if (!user || !user.settings) return null;

  const updateSetting = async (patch: Record<string, unknown>) => {
    try {
      await apiFetch('/api/users/me/settings', {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
      if (patch.theme) setTheme(patch.theme as any);
      if (patch.reducedMotion !== undefined) setReducedMotion(Boolean(patch.reducedMotion));
      await refreshUser();
      onToast('Preferences saved.');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Update failed.');
    }
  };

  const changePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      setCurrentPassword('');
      setNewPassword('');
      onToast('Password updated.');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Password update failed.');
    }
  };

  const start2FA = async () => {
    try {
      const res = await apiFetch<{ secret: string; qrDataUrl: string }>('/api/auth/2fa/setup', { method: 'POST' });
      setTwoFaSecret(res.secret);
      setTwoFaQr(res.qrDataUrl);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Unable to start 2FA setup.');
    }
  };

  const verify2FA = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/auth/2fa/verify', {
        method: 'POST',
        body: JSON.stringify({ code: twoFaCode }),
      });
      setTwoFaQr('');
      setTwoFaSecret('');
      setTwoFaCode('');
      await refreshUser();
      onToast('Two-factor authentication enabled!');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Invalid code.');
    }
  };

  const disable2FA = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/auth/2fa/disable', {
        method: 'POST',
        body: JSON.stringify({ password: disablePass }),
      });
      setDisablePass('');
      await refreshUser();
      onToast('Two-factor authentication disabled.');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to disable 2FA.');
    }
  };

  const requestEmailVerification = async () => {
    try {
      const res = await apiFetch<{ message: string; previewCode?: string }>('/api/auth/verify-email/request', {
        method: 'POST',
      });
      if (res.previewCode) setVerifyCode(res.previewCode);
      setVerifyPending(true);
      onToast(res.message);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Verification request failed.');
    }
  };

  const confirmEmailVerification = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/auth/verify-email/confirm', {
        method: 'POST',
        body: JSON.stringify({ code: verifyCode }),
      });
      setVerifyPending(false);
      setVerifyCode('');
      await refreshUser();
      onToast('Email verified!');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Invalid verification code.');
    }
  };

  const revokeSession = async (id: string) => {
    try {
      await apiFetch(`/api/auth/sessions/${id}`, { method: 'DELETE' });
      setSessions((prev) => prev.filter((s) => s.id !== id));
      onToast('Session revoked.');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to revoke session.');
    }
  };

  const unblockUser = async (id: string) => {
    try {
      await apiFetch(`/api/users/${id}/block`, { method: 'DELETE' });
      loadExtra();
      onToast('User unblocked.');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to unblock user.');
    }
  };

  const exportData = async () => {
    try {
      const data = await apiFetch<any>('/api/users/me/export');
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `connect-${user.username}-export.json`;
      a.click();
      URL.revokeObjectURL(url);
      onToast('Personal archive downloaded.');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to export archive.');
    }
  };

  const confirmLifecycleAction = async () => {
    const action = confirmAction;
    setConfirmAction(null);
    if (!action) return;
    try {
      if (action === 'deactivate') {
        await apiFetch('/api/users/me/deactivate', { method: 'POST' });
      } else {
        await apiFetch('/api/users/me/account', { method: 'DELETE' });
      }
      await logoutAll();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Account action failed.');
    }
  };

  return (
    <div className="max-w-3xl mx-auto px-4 py-6 space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold tracking-tight flex items-center gap-2.5">
          <Settings className="w-6 h-6 text-[#B9A6FF]" />
          <span>Settings & Privacy</span>
        </h1>
        <p className="text-sm text-[var(--text-secondary)]">Manage appearance, privacy controls, 2FA security, active devices, and data ownership.</p>
      </div>

      {/* Appearance & Accessibility */}
      <section className="clay-surface p-5 space-y-4">
        <h2 className="font-display text-base font-bold flex items-center gap-2">
          <Palette className="w-4 h-4 text-[#B9A6FF]" />
          <span>Theme & Accessibility</span>
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-semibold mb-1.5 text-[var(--text-secondary)]">Theme</label>
            <select
              value={user.settings.theme}
              onChange={(e) => updateSetting({ theme: e.target.value })}
              className="w-full px-3.5 py-2 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-hairline)] text-sm"
            >
              <option value="dark">Dark Mode</option>
              <option value="light">Light Mode</option>
              <option value="system">System Default</option>
            </select>
          </div>
          <label className="flex items-center gap-2.5 text-sm cursor-pointer pt-5">
            <input
              type="checkbox"
              checked={user.settings.reducedMotion}
              onChange={(e) => updateSetting({ reducedMotion: e.target.checked })}
              className="accent-[#6C4CE3]"
            />
            <span>Reduced motion</span>
          </label>
        </div>
      </section>

      {/* Privacy & Communication Controls */}
      <section className="clay-surface p-5 space-y-4">
        <h2 className="font-display text-base font-bold flex items-center gap-2">
          <Lock className="w-4 h-4 text-[#8CCBFF]" />
          <span>Privacy & Interactions</span>
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <label className="flex items-center gap-2.5 text-sm cursor-pointer">
            <input
              type="checkbox"
              checked={user.settings.showOnlineStatus}
              onChange={(e) => updateSetting({ showOnlineStatus: e.target.checked })}
              className="accent-[#6C4CE3]"
            />
            <span>Show online status</span>
          </label>
          <label className="flex items-center gap-2.5 text-sm cursor-pointer">
            <input
              type="checkbox"
              checked={user.settings.showLastSeen}
              onChange={(e) => updateSetting({ showLastSeen: e.target.checked })}
              className="accent-[#6C4CE3]"
            />
            <span>Show last active timestamp</span>
          </label>
          <div>
            <label className="block text-xs font-semibold mb-1 text-[var(--text-secondary)]">Who can message you</label>
            <select
              value={user.settings.allowMessagesFrom}
              onChange={(e) => updateSetting({ allowMessagesFrom: e.target.value })}
              className="w-full px-3 py-2 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-hairline)] text-xs"
            >
              <option value="everyone">Everyone</option>
              <option value="followers">Followers only</option>
              <option value="nobody">Nobody</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1 text-[var(--text-secondary)]">Who can comment</label>
            <select
              value={user.settings.allowCommentsFrom}
              onChange={(e) => updateSetting({ allowCommentsFrom: e.target.value })}
              className="w-full px-3 py-2 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-hairline)] text-xs"
            >
              <option value="everyone">Everyone</option>
              <option value="followers">Followers only</option>
              <option value="nobody">Nobody</option>
            </select>
          </div>
          <label className="flex items-center gap-2.5 text-sm cursor-pointer">
            <input
              type="checkbox"
              checked={user.settings.pushNotifications}
              onChange={(e) => updateSetting({ pushNotifications: e.target.checked })}
              className="accent-[#6C4CE3]"
            />
            <span>Real-time push notifications</span>
          </label>
          <label className="flex items-center gap-2.5 text-sm cursor-pointer">
            <input
              type="checkbox"
              checked={user.settings.emailNotifications}
              onChange={(e) => updateSetting({ emailNotifications: e.target.checked })}
              className="accent-[#6C4CE3]"
            />
            <span>Email activity digests</span>
          </label>
        </div>
      </section>

      {/* Two-Factor Authentication & Password */}
      <section className="clay-surface p-5 space-y-4">
        <h2 className="font-display text-base font-bold flex items-center gap-2">
          <Shield className="w-4 h-4 text-[#8CCBFF]" /> Security & Two-Factor Authentication
        </h2>

        <div className="p-3.5 rounded-xl clay-secondary flex flex-wrap items-center justify-between gap-3 text-xs">
          <div>
            <p className="font-semibold flex items-center gap-1.5">
              <MailCheck className="w-4 h-4 text-[#8CCBFF]" />
              <span>Account Email Verification:</span>
              <span className={user.isEmailVerified ? 'text-emerald-400' : 'text-amber-300'}>
                {user.isEmailVerified ? 'Verified' : 'Unverified'}
              </span>
            </p>
            <p className="text-[var(--text-secondary)] mt-0.5">{user.email || 'No email attached'}</p>
          </div>
          {!verifyPending ? (
            <button type="button" onClick={requestEmailVerification} className="px-3 py-1.5 rounded-xl clay-button font-semibold flex items-center gap-1.5">
              <MailCheck className="w-3.5 h-3.5" /> {user.isEmailVerified ? 'Re-verify Email' : 'Verify Email'}
            </button>
          ) : (
            <form onSubmit={confirmEmailVerification} className="flex items-center gap-2">
              <input
                type="text"
                required
                value={verifyCode}
                onChange={(e) => setVerifyCode(e.target.value)}
                placeholder="6-digit code"
                className="w-28 px-2.5 py-1.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] font-mono text-xs"
              />
              <button type="submit" className="px-3 py-1.5 rounded-xl clay-button font-semibold">
                Confirm
              </button>
            </form>
          )}
        </div>

        {user.twoFactorEnabled ? (
          <form onSubmit={disable2FA} className="p-4 rounded-xl clay-secondary space-y-3">
            <p className="text-xs font-semibold text-emerald-400">2FA Authenticator is currently enabled.</p>
            <div className="flex gap-2">
              <input
                type="password"
                required
                value={disablePass}
                onChange={(e) => setDisablePass(e.target.value)}
                placeholder="Confirm password to disable 2FA"
                className="flex-1 px-3 py-2 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs"
              />
              <button type="submit" className="px-4 py-2 rounded-xl bg-rose-500/20 text-rose-400 text-xs font-semibold">
                Disable 2FA
              </button>
            </div>
          </form>
        ) : twoFaQr ? (
          <form onSubmit={verify2FA} className="p-4 rounded-xl clay-secondary space-y-3">
            <div className="flex flex-col sm:flex-row items-center gap-4">
              <img src={twoFaQr} alt="2FA QR Code" className="w-36 h-36 rounded-xl bg-white p-1.5" />
              <div className="space-y-2 text-xs">
                <p className="font-semibold">Scan with any TOTP Authenticator app</p>
                <p className="font-mono text-[11px] break-all text-[var(--text-secondary)]">Secret: {twoFaSecret}</p>
                <div className="flex gap-2">
                  <input
                    type="text"
                    required
                    maxLength={6}
                    value={twoFaCode}
                    onChange={(e) => setTwoFaCode(e.target.value)}
                    placeholder="6-digit code"
                    className="w-32 px-3 py-2 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] font-mono text-xs"
                  />
                  <button type="submit" className="px-4 py-2 rounded-xl clay-button text-xs font-semibold">
                    Verify & Enable
                  </button>
                </div>
              </div>
            </div>
          </form>
        ) : (
          <button type="button" onClick={start2FA} className="px-4 py-2 rounded-xl clay-secondary text-xs font-semibold flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-[#B9A6FF]" /> Set Up Authenticator 2FA
          </button>
        )}

        <form onSubmit={changePassword} className="pt-3 border-t border-[var(--border-hairline)] grid grid-cols-1 sm:grid-cols-3 gap-2">
          <input
            type="password"
            required
            value={currentPassword}
            onChange={(e) => setCurrentPassword(e.target.value)}
            placeholder="Current password"
            className="px-3 py-2 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-hairline)] text-xs"
          />
          <input
            type="password"
            required
            minLength={10}
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            placeholder="New strong password (10+ chars)"
            className="px-3 py-2 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-hairline)] text-xs"
          />
          <button type="submit" className="px-4 py-2 rounded-xl clay-button text-xs font-semibold flex items-center justify-center gap-1.5">
            <KeyRound className="w-3.5 h-3.5" /> Update Password
          </button>
        </form>
      </section>

      {/* Active Sessions */}
      <section className="clay-surface p-5 space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="font-display text-base font-bold flex items-center gap-2">
            <Laptop className="w-4 h-4 text-[#B9A6FF]" /> Active Sessions ({sessions.length})
          </h2>
          <button type="button" onClick={logoutAll} className="text-xs font-semibold text-rose-400 flex items-center gap-1">
            <LogOut className="w-3.5 h-3.5" /> Logout all devices
          </button>
        </div>
        <div className="divide-y divide-[var(--border-hairline)]">
          {sessions.map((s) => (
            <div key={s.id} className="py-2.5 flex items-center justify-between text-xs">
              <div>
                <p className="font-semibold">
                  {s.deviceName} {s.isCurrent && <span className="text-[#8CCBFF]">(Current)</span>}
                </p>
                <p className="font-mono text-[11px] text-[var(--text-secondary)]">
                  IP {s.ipAddress} · Last active {new Date(s.lastUsedAt).toLocaleString()}
                </p>
              </div>
              {!s.isCurrent && (
                <button type="button" onClick={() => revokeSession(s.id)} className="text-rose-400 font-semibold">
                  Revoke
                </button>
              )}
            </div>
          ))}
        </div>
      </section>

      {/* Blocked Accounts */}
      {safetyLists.blocked.length > 0 && (
        <section className="clay-surface p-5 space-y-3">
          <h2 className="font-display text-base font-bold flex items-center gap-2">
            <Ban className="w-4 h-4 text-rose-400" /> Blocked Users
          </h2>
          <div className="space-y-2">
            {safetyLists.blocked.map((b) => (
              <div key={b.id} className="flex items-center justify-between text-xs">
                <span>@{b.username}</span>
                <button type="button" onClick={() => unblockUser(b.id)} className="px-3 py-1 rounded-lg clay-secondary">
                  Unblock
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Data Export & Account Lifecycle */}
      <section className="clay-surface p-5 flex flex-wrap items-center justify-between gap-3">
        <button type="button" onClick={exportData} className="px-4 py-2 rounded-xl clay-secondary text-xs font-semibold flex items-center gap-2">
          <Download className="w-4 h-4 text-[#8CCBFF]" /> Export My Data (JSON)
        </button>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setConfirmAction('deactivate')}
            className="px-4 py-2 rounded-xl clay-secondary text-xs font-semibold text-amber-400 flex items-center gap-1.5"
          >
            <PauseCircle className="w-3.5 h-3.5" /> Deactivate Account
          </button>
          <button
            type="button"
            onClick={() => setConfirmAction('delete')}
            className="px-4 py-2 rounded-xl bg-rose-600/20 text-rose-400 text-xs font-semibold flex items-center gap-1.5"
          >
            <Trash2 className="w-3.5 h-3.5" /> Delete Account
          </button>
        </div>
      </section>

      <GlassModal
        open={Boolean(confirmAction)}
        onClose={() => setConfirmAction(null)}
        title={confirmAction === 'delete' ? 'Permanently Delete Account?' : 'Deactivate Account?'}
        titleIcon={<AlertTriangle className="w-4 h-4 text-rose-400" />}
      >
        <div className="space-y-4 text-xs">
          <p className="text-[var(--text-secondary)] leading-relaxed">
            {confirmAction === 'delete'
              ? 'This permanently removes your account, profile, sessions, and owned content. This action cannot be undone.'
              : 'Your account will be deactivated and signed out across all devices until reactivated by support or an administrator.'}
          </p>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setConfirmAction(null)} className="px-4 py-2 rounded-xl clay-secondary font-semibold flex items-center gap-1.5">
              <X className="w-3.5 h-3.5" /> Cancel
            </button>
            <button
              type="button"
              onClick={confirmLifecycleAction}
              className="px-4 py-2 rounded-xl bg-rose-600 text-white font-semibold flex items-center gap-1.5"
            >
              {confirmAction === 'delete' ? <Trash2 className="w-3.5 h-3.5" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
              <span>{confirmAction === 'delete' ? 'Delete Permanently' : 'Confirm Deactivation'}</span>
            </button>
          </div>
        </div>
      </GlassModal>
    </div>
  );
}
