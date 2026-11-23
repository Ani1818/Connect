import React, { useEffect, useState } from 'react';
import {
  Archive,
  CheckCircle2,
  Database,
  HardDrive,
  Megaphone,
  RotateCcw,
  Shield,
  Users,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { apiFetch, formatBytes } from '../../lib/api';

export function AdminDashboardView({ onToast }: { onToast: (msg: string) => void }) {
  const { user } = useAuth();
  const [tab, setTab] = useState<'overview' | 'users' | 'reports' | 'announcements' | 'audit' | 'backups'>('overview');

  const [overview, setOverview] = useState<any>(null);
  const [users, setUsers] = useState<any[]>([]);
  const [userSearch, setUserSearch] = useState('');
  const [reports, setReports] = useState<any[]>([]);
  const [announcements, setAnnouncements] = useState<any[]>([]);
  const [auditLogs, setAuditLogs] = useState<any[]>([]);
  const [backups, setBackups] = useState<any[]>([]);

  const [annTitle, setAnnTitle] = useState('');
  const [annBody, setAnnBody] = useState('');
  const [annSeverity, setAnnSeverity] = useState('INFO');
  const [busyBackup, setBusyBackup] = useState(false);

  const loadAll = async () => {
    try {
      const [ov, uRes, rRes, aRes, logRes] = await Promise.all([
        apiFetch('/api/admin/overview'),
        apiFetch<{ users: any[] }>(`/api/admin/users${userSearch ? `?q=${encodeURIComponent(userSearch)}` : ''}`),
        apiFetch<{ reports: any[] }>('/api/admin/reports'),
        apiFetch<{ announcements: any[] }>('/api/admin/announcements'),
        apiFetch<{ logs: any[] }>('/api/admin/audit-logs'),
      ]);
      setOverview(ov);
      setUsers(uRes.users);
      setReports(rRes.reports);
      setAnnouncements(aRes.announcements);
      setAuditLogs(logRes.logs);

      if (user?.role === 'ADMIN') {
        const bRes = await apiFetch<{ backups: any[] }>('/api/admin/backups').catch(() => ({ backups: [] }));
        setBackups(bRes.backups);
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Admin data load failed.');
    }
  };

  useEffect(() => {
    loadAll();
  }, [userSearch]);

  if (!user || !['ADMIN', 'MODERATOR'].includes(user.role)) {
    return (
      <div className="max-w-xl mx-auto px-4 py-12">
        <div className="clay-surface p-8 text-center space-y-2">
          <Shield className="w-8 h-8 mx-auto text-rose-400" />
          <h1 className="font-display text-xl font-bold">Access Denied</h1>
          <p className="text-sm text-[var(--text-secondary)]">Administrator or Moderator privileges are required.</p>
        </div>
      </div>
    );
  }

  const updateUser = async (userId: string, patch: Record<string, unknown>) => {
    try {
      await apiFetch(`/api/admin/users/${userId}`, {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
      onToast('User updated.');
      loadAll();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Action failed.');
    }
  };

  const resolveReport = async (reportId: string, status: string, removeTargetContent = false) => {
    await apiFetch(`/api/admin/reports/${reportId}`, {
      method: 'PATCH',
      body: JSON.stringify({ status, removeTargetContent }),
    });
    onToast(`Report marked ${status.toLowerCase()}.`);
    loadAll();
  };

  const createAnnouncement = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/admin/announcements', {
        method: 'POST',
        body: JSON.stringify({ title: annTitle, body: annBody, severity: annSeverity }),
      });
      setAnnTitle('');
      setAnnBody('');
      onToast('Platform announcement published.');
      loadAll();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to publish announcement.');
    }
  };

  const createBackup = async () => {
    setBusyBackup(true);
    try {
      await apiFetch('/api/admin/backups', { method: 'POST' });
      onToast('Full local backup snapshot created.');
      loadAll();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Backup failed.');
    } finally {
      setBusyBackup(false);
    }
  };

  const restoreBackup = async (filename: string) => {
    try {
      await apiFetch(`/api/admin/backups/${encodeURIComponent(filename)}/restore`, { method: 'POST' });
      onToast(`Restored from ${filename}.`);
      loadAll();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Restore failed.');
    }
  };

  return (
    <div className="max-w-6xl mx-auto px-4 py-6 space-y-6">
      <div className="flex items-center justify-between gap-4 flex-wrap">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight flex items-center gap-2">
            <Shield className="w-6 h-6 text-[#8CCBFF]" /> Admin & Governance Console
          </h1>
          <p className="text-sm text-[var(--text-secondary)]">RBAC-protected platform metrics, user moderation, local disk health, audit logs, and backups.</p>
        </div>
      </div>

      <div className="flex items-center gap-1 p-1 rounded-2xl clay-secondary overflow-x-auto max-w-full">
        {(['overview', 'users', 'reports', 'announcements', 'audit', ...(user.role === 'ADMIN' ? (['backups'] as const) : [])] as const).map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => setTab(t as any)}
            className={`px-4 py-1.5 rounded-xl text-xs font-semibold capitalize whitespace-nowrap ${
              tab === t ? 'clay-button' : 'text-[var(--text-secondary)]'
            }`}
          >
            {t}
          </button>
        ))}
      </div>

      {tab === 'overview' && overview && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            {[
              { label: 'Total Users', value: overview.metrics.totalUsers },
              { label: '24h Active Users', value: overview.metrics.activeUsers },
              { label: 'Total Posts', value: overview.metrics.totalPosts },
              { label: 'Total Messages', value: overview.metrics.totalMessages },
              { label: 'Communities', value: overview.metrics.totalCommunities },
              { label: 'Open Reports', value: overview.metrics.openReports },
              { label: 'Database Health', value: overview.metrics.dbHealthy ? 'Healthy' : 'Error' },
              { label: 'Total Local Disk', value: formatBytes(overview.storage.totalBytes + overview.storage.dbBytes) },
            ].map((m) => (
              <div key={m.label} className="clay-surface p-4 space-y-1">
                <p className="text-xs text-[var(--text-secondary)]">{m.label}</p>
                <p className="font-mono text-xl font-bold">{m.value}</p>
              </div>
            ))}
          </div>

          <section className="clay-surface p-5 space-y-3">
            <h2 className="font-display text-base font-bold flex items-center gap-2">
              <HardDrive className="w-4 h-4 text-[#B9A6FF]" /> Local Storage Directory Breakdown
            </h2>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              {Object.entries(overview.storage.breakdown).map(([cat, info]: [string, any]) => (
                <div key={cat} className="p-3 rounded-xl clay-secondary text-xs space-y-1">
                  <p className="font-semibold">{cat}/</p>
                  <p className="font-mono text-[var(--text-secondary)]">
                    {info.files} files · {formatBytes(info.bytes)}
                  </p>
                </div>
              ))}
              <div className="p-3 rounded-xl clay-secondary text-xs space-y-1">
                <p className="font-semibold flex items-center gap-1"><Database className="w-3.5 h-3.5" /> connect.db</p>
                <p className="font-mono text-[var(--text-secondary)]">{formatBytes(overview.storage.dbBytes)}</p>
              </div>
            </div>
          </section>
        </div>
      )}

      {tab === 'users' && (
        <div className="clay-surface p-5 space-y-4">
          <div className="flex items-center justify-between gap-3">
            <h2 className="font-display text-base font-bold flex items-center gap-2">
              <Users className="w-4 h-4" /> User Management
            </h2>
            <input
              type="search"
              value={userSearch}
              onChange={(e) => setUserSearch(e.target.value)}
              placeholder="Filter by username or email..."
              className="px-3.5 py-2 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-hairline)] text-xs w-64"
            />
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-[var(--border-hairline)] text-[var(--text-secondary)]">
                  <th className="py-2.5 pr-3">User</th>
                  <th className="py-2.5 px-3">Role</th>
                  <th className="py-2.5 px-3 text-right">Posts</th>
                  <th className="py-2.5 px-3 text-right">Followers</th>
                  <th className="py-2.5 px-3">Status</th>
                  <th className="py-2.5 pl-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-hairline)]">
                {users.map((u) => (
                  <tr key={u.id} className="h-11">
                    <td className="py-2 pr-3 font-medium">
                      {u.displayName} <span className="text-[var(--text-secondary)]">@{u.username}</span>
                    </td>
                    <td className="py-2 px-3">
                      {user.role === 'ADMIN' ? (
                        <select
                          value={u.role}
                          onChange={(e) => updateUser(u.id, { role: e.target.value })}
                          className="px-2 py-1 rounded-lg bg-[var(--bg-surface-elevated)] border border-[var(--border-hairline)] text-xs"
                        >
                          <option value="USER">USER</option>
                          <option value="CREATOR">CREATOR</option>
                          <option value="MODERATOR">MODERATOR</option>
                          <option value="ADMIN">ADMIN</option>
                        </select>
                      ) : (
                        <span className="font-mono">{u.role}</span>
                      )}
                    </td>
                    <td className="py-2 px-3 text-right font-mono">{u.counts.posts}</td>
                    <td className="py-2 px-3 text-right font-mono">{u.counts.followers}</td>
                    <td className="py-2 px-3">{u.isSuspended ? 'Suspended' : 'Active'}</td>
                    <td className="py-2 pl-3 text-right space-x-2">
                      <button
                        type="button"
                        onClick={() => updateUser(u.id, { isVerified: !u.isVerified })}
                        className="text-[#8CCBFF] hover:underline"
                      >
                        {u.isVerified ? 'Unverify' : 'Verify'}
                      </button>
                      <button
                        type="button"
                        onClick={() => updateUser(u.id, { isSuspended: !u.isSuspended })}
                        className="text-rose-400 hover:underline"
                      >
                        {u.isSuspended ? 'Restore' : 'Suspend'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'reports' && (
        <div className="clay-surface p-5 space-y-3">
          <h2 className="font-display text-base font-bold">Moderation Reports ({reports.length})</h2>
          {reports.length === 0 ? (
            <p className="text-xs text-[var(--text-secondary)]">No reports filed.</p>
          ) : (
            <div className="divide-y divide-[var(--border-hairline)]">
              {reports.map((r) => (
                <div key={r.id} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                  <div className="space-y-0.5">
                    <p className="font-semibold">
                      {r.targetType} · {r.reason} <span className="font-mono text-[var(--text-secondary)]">({r.status})</span>
                    </p>
                    <p className="text-[var(--text-secondary)]">
                      Reported by @{r.reporter?.username} · {r.details || 'No extra details'}
                    </p>
                  </div>
                  {r.status === 'OPEN' && (
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => resolveReport(r.id, 'RESOLVED', true)}
                        className="px-3 py-1.5 rounded-xl bg-rose-500/20 text-rose-400 font-semibold"
                      >
                        Remove & Resolve
                      </button>
                      <button
                        type="button"
                        onClick={() => resolveReport(r.id, 'DISMISSED', false)}
                        className="px-3 py-1.5 rounded-xl clay-secondary font-semibold"
                      >
                        Dismiss
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {tab === 'announcements' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {user.role === 'ADMIN' && (
            <form onSubmit={createAnnouncement} className="lg:col-span-5 clay-surface p-5 space-y-3 h-fit">
              <h2 className="font-display text-base font-bold flex items-center gap-2">
                <Megaphone className="w-4 h-4 text-[#F3B8D8]" /> New Announcement
              </h2>
              <input
                type="text"
                required
                value={annTitle}
                onChange={(e) => setAnnTitle(e.target.value)}
                placeholder="Announcement headline..."
                className="w-full px-3.5 py-2 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-hairline)] text-sm"
              />
              <textarea
                rows={3}
                required
                value={annBody}
                onChange={(e) => setAnnBody(e.target.value)}
                placeholder="Message to all users..."
                className="w-full px-3.5 py-2 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-hairline)] text-sm"
              />
              <select
                value={annSeverity}
                onChange={(e) => setAnnSeverity(e.target.value)}
                className="w-full px-3.5 py-2 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-hairline)] text-xs"
              >
                <option value="INFO">Info</option>
                <option value="WARNING">Warning</option>
                <option value="MAINTENANCE">Maintenance</option>
              </select>
              <button type="submit" className="w-full py-2.5 rounded-xl clay-button text-xs font-semibold">
                Broadcast Announcement
              </button>
            </form>
          )}
          <div className="lg:col-span-7 clay-surface p-5 space-y-3">
            <h2 className="font-display text-base font-bold">Platform Announcements</h2>
            <div className="divide-y divide-[var(--border-hairline)]">
              {announcements.map((a) => (
                <div key={a.id} className="py-3 flex items-center justify-between gap-3 text-xs">
                  <div>
                    <p className="font-semibold">{a.title}</p>
                    <p className="text-[var(--text-secondary)]">{a.body}</p>
                  </div>
                  <span className="font-mono text-[#8CCBFF]">{a.isActive ? 'Active' : 'Archived'}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {tab === 'audit' && (
        <div className="clay-surface p-5 space-y-3">
          <h2 className="font-display text-base font-bold">Security Audit Logs</h2>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-[var(--border-hairline)] text-[var(--text-secondary)]">
                  <th className="py-2 pr-3">Timestamp</th>
                  <th className="py-2 px-3">Actor</th>
                  <th className="py-2 px-3">Action</th>
                  <th className="py-2 pl-3">Target</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-hairline)] font-mono">
                {auditLogs.map((l) => (
                  <tr key={l.id} className="h-9">
                    <td className="py-1.5 pr-3 text-[var(--text-secondary)]">{new Date(l.createdAt).toLocaleString()}</td>
                    <td className="py-1.5 px-3">{l.actor?.username || 'system'}</td>
                    <td className="py-1.5 px-3 text-[#8CCBFF]">{l.action}</td>
                    <td className="py-1.5 pl-3">{l.targetType}:{l.targetId.slice(0, 10)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'backups' && user.role === 'ADMIN' && (
        <div className="clay-surface p-5 space-y-4">
          <div className="flex items-center justify-between gap-4 flex-wrap">
            <div>
              <h2 className="font-display text-base font-bold flex items-center gap-2">
                <Archive className="w-4 h-4 text-[#B9A6FF]" /> Local Database & Storage Backups
              </h2>
              <p className="text-xs text-[var(--text-secondary)]">Creates full `.zip` snapshots of `database/connect.db` and `storage/` in `backups/`.</p>
            </div>
            <button
              type="button"
              disabled={busyBackup}
              onClick={createBackup}
              className="px-4 py-2 rounded-xl clay-button text-xs font-semibold flex items-center gap-2"
            >
              <CheckCircle2 className="w-4 h-4" /> {busyBackup ? 'Archiving...' : 'Create Backup Now'}
            </button>
          </div>
          {backups.length === 0 ? (
            <p className="text-xs text-[var(--text-secondary)]">No backups created yet.</p>
          ) : (
            <div className="divide-y divide-[var(--border-hairline)]">
              {backups.map((b) => (
                <div key={b.filename} className="py-3 flex items-center justify-between gap-3 text-xs">
                  <div>
                    <p className="font-mono font-semibold">{b.filename}</p>
                    <p className="font-mono text-[var(--text-secondary)]">
                      {formatBytes(b.sizeBytes)} · {new Date(b.createdAt).toLocaleString()}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => restoreBackup(b.filename)}
                    className="px-3 py-1.5 rounded-xl clay-secondary font-semibold flex items-center gap-1.5 text-amber-300"
                  >
                    <RotateCcw className="w-3.5 h-3.5" /> Restore
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
