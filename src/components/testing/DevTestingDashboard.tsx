import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  ClipboardCheck,
  Copy,
  Download,
  FlaskConical,
  History,
  Play,
  RotateCcw,
  ShieldAlert,
  XCircle,
} from 'lucide-react';
import { useRouter } from '../../context/RouterContext';
import { apiFetch } from '../../lib/api';

type ChecklistStatus = 'NOT_TESTED' | 'PASSED' | 'FAILED';

interface ChecklistItem {
  id: string;
  moduleId: string;
  moduleTitle: string;
  title: string;
  description: string;
  kind: 'automated' | 'manual';
  status: ChecklistStatus;
  lastRunAt: string | null;
  durationMs: number | null;
  error: string | null;
  notes: string;
}

interface Summary {
  total: number;
  passed: number;
  failed: number;
  notTested: number;
  percent: number;
  automatedTotal: number;
  automatedPassed: number;
  manualTotal: number;
  manualPassed: number;
}

interface TestRunEntry {
  id: string;
  startedAt: string;
  finishedAt: string;
  mode: string;
  totalExecuted: number;
  passed: number;
  failed: number;
  durationMs: number;
}

export function DevTestingDashboard({ onToast }: { onToast: (msg: string) => void }) {
  const { navigate } = useRouter();
  const [summary, setSummary] = useState<Summary | null>(null);
  const [items, setItems] = useState<ChecklistItem[]>([]);
  const [history, setHistory] = useState<TestRunEntry[]>([]);
  const [filter, setFilter] = useState<'all' | 'automated' | 'manual' | 'failed'>('all');
  const [running, setRunning] = useState(false);
  const [runningSingleId, setRunningSingleId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState('');

  const loadState = async () => {
    try {
      const data = await apiFetch<{ summary: Summary; items: ChecklistItem[]; history: TestRunEntry[] }>(
        '/api/dev/testing/state'
      );
      setSummary(data.summary);
      setItems(data.items);
      setHistory(data.history);
      setErrorMsg('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Dev testing endpoint unavailable.');
    }
  };

  useEffect(() => {
    if (import.meta.env.DEV) {
      loadState();
    }
  }, []);

  if (!import.meta.env.DEV) {
    return (
      <div className="max-w-xl mx-auto px-4 py-12">
        <div className="clay-surface p-8 text-center space-y-2">
          <ShieldAlert className="w-8 h-8 mx-auto text-rose-400" />
          <h1 className="font-display text-xl font-bold">Development Only</h1>
          <p className="text-sm text-[var(--text-secondary)]">The QA Testing Dashboard is disabled in production builds.</p>
        </div>
      </div>
    );
  }

  const runAutomated = async (mode: 'all' | 'failed' | 'single', itemId?: string) => {
    if (itemId) setRunningSingleId(itemId);
    else setRunning(true);
    try {
      const data = await apiFetch<{ summary: Summary; items: ChecklistItem[]; history: TestRunEntry[]; run: TestRunEntry }>(
        '/api/dev/testing/run-automated',
        {
          method: 'POST',
          body: JSON.stringify({ mode, itemId }),
        }
      );
      setSummary(data.summary);
      setItems(data.items);
      setHistory(data.history);
      onToast(`Executed ${data.run.totalExecuted} check(s): ${data.run.passed} passed, ${data.run.failed} failed.`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Automated run failed.');
    } finally {
      setRunning(false);
      setRunningSingleId(null);
    }
  };

  const setManualStatus = async (id: string, status: ChecklistStatus) => {
    try {
      const data = await apiFetch<{ summary: Summary; items: ChecklistItem[]; history: TestRunEntry[] }>(
        `/api/dev/testing/checklist/${id}`,
        {
          method: 'POST',
          body: JSON.stringify({ status }),
        }
      );
      setSummary(data.summary);
      setItems(data.items);
      setHistory(data.history);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not update checklist item.');
    }
  };

  const resetChecklist = async () => {
    try {
      const data = await apiFetch<{ summary: Summary; items: ChecklistItem[]; history: TestRunEntry[] }>(
        '/api/dev/testing/reset',
        { method: 'POST' }
      );
      setSummary(data.summary);
      setItems(data.items);
      setHistory(data.history);
      onToast('Checklist reset to 0/72.');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Reset failed.');
    }
  };

  const buildMarkdownReport = () => {
    if (!summary) return '';
    const lines = [
      `# CONNECT End-to-End Test Report`,
      `Progress: ${summary.passed}/${summary.total} (${summary.percent}%) · Failed: ${summary.failed}`,
      `Automated: ${summary.automatedPassed}/${summary.automatedTotal} · Manual: ${summary.manualPassed}/${summary.manualTotal}`,
      '',
    ];
    for (const item of items) {
      const mark = item.status === 'PASSED' ? '[x]' : item.status === 'FAILED' ? '[!]' : '[ ]';
      lines.push(`- ${mark} (${item.kind}) **${item.moduleTitle}** — ${item.title}${item.error ? ` — ERROR: ${item.error}` : ''}`);
    }
    return lines.join('\n');
  };

  const copyReport = () => {
    navigator.clipboard?.writeText(buildMarkdownReport());
    onToast('Test report copied to clipboard.');
  };

  const downloadReport = () => {
    const payload = { exportedAt: new Date().toISOString(), summary, items, history };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `connect-qa-report-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    onToast('JSON test report downloaded.');
  };

  const filteredItems = items.filter((item) => {
    if (filter === 'automated') return item.kind === 'automated';
    if (filter === 'manual') return item.kind === 'manual';
    if (filter === 'failed') return item.status === 'FAILED';
    return true;
  });

  const modulesMap = new Map<string, { title: string; items: ChecklistItem[] }>();
  for (const item of filteredItems) {
    const entry = modulesMap.get(item.moduleId);
    if (entry) entry.items.push(item);
    else modulesMap.set(item.moduleId, { title: item.moduleTitle, items: [item] });
  }

  return (
    <div className="max-w-6xl mx-auto px-4 py-6 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight flex items-center gap-2">
            <FlaskConical className="w-6 h-6 text-[#8CCBFF]" /> Development E2E Testing Dashboard
          </h1>
          <p className="text-sm text-[var(--text-secondary)]">
            Complete 72-item A–Z verification across automated live API checks and manual browser scenarios.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => navigate('/')}
            className="px-3.5 py-2 rounded-xl clay-secondary text-xs font-semibold"
          >
            Back to App
          </button>
          <button
            type="button"
            disabled={running}
            onClick={() => runAutomated('all')}
            className="px-4 py-2 rounded-xl clay-button text-xs font-semibold flex items-center gap-1.5"
          >
            <Play className="w-3.5 h-3.5" /> {running ? 'Running Checks...' : 'Run Automated Checks'}
          </button>
          <button
            type="button"
            disabled={running || !summary?.failed}
            onClick={() => runAutomated('failed')}
            className="px-3.5 py-2 rounded-xl clay-secondary text-xs font-semibold disabled:opacity-40"
          >
            Rerun Failed
          </button>
          <button
            type="button"
            onClick={resetChecklist}
            className="px-3.5 py-2 rounded-xl clay-secondary text-xs font-semibold flex items-center gap-1.5 text-amber-300"
          >
            <RotateCcw className="w-3.5 h-3.5" /> Reset
          </button>
          <button
            type="button"
            onClick={copyReport}
            className="px-3.5 py-2 rounded-xl clay-secondary text-xs font-semibold flex items-center gap-1.5"
          >
            <Copy className="w-3.5 h-3.5" /> Copy Report
          </button>
          <button
            type="button"
            onClick={downloadReport}
            className="px-3.5 py-2 rounded-xl clay-secondary text-xs font-semibold flex items-center gap-1.5"
          >
            <Download className="w-3.5 h-3.5" /> Export JSON
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="clay-surface p-4 border border-rose-500/40 text-rose-400 text-xs">{errorMsg}</div>
      )}

      {/* Seeded Dev Accounts Reference (Usernames & Emails only — never expose passwords in frontend) */}
      <div className="clay-surface p-4 grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
        <div className="space-y-1">
          <p className="font-semibold text-[#8CCBFF]">Development Seed Accounts (Sign in via /login)</p>
          <p className="text-[var(--text-secondary)]">
            Admin: <span className="font-mono text-[var(--text-primary)]">connect_admin</span> (
            <span className="font-mono">admin@connect.local</span>) · Regular Users:{' '}
            <span className="font-mono text-[var(--text-primary)]">test_user1..3</span> (
            <span className="font-mono">user1@connect.local</span> .. <span className="font-mono">user3@connect.local</span>)
          </p>
        </div>
        <div className="space-y-1">
          <p className="font-semibold text-[#B9A6FF]">CLI Commands</p>
          <p className="font-mono text-[var(--text-secondary)]">
            npm run db:seed · npm test (Vitest) · npm run test:e2e (Playwright)
          </p>
        </div>
      </div>

      {/* Overall Progress */}
      {summary && (
        <div className="clay-surface p-5 space-y-4">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <p className="text-xs text-[var(--text-secondary)]">Overall Testing Progress</p>
              <p className="font-display text-3xl font-extrabold font-mono">
                {summary.passed}/{summary.total}{' '}
                <span className="text-base font-normal text-[var(--text-secondary)]">
                  ({summary.percent}% completed)
                </span>
              </p>
            </div>
            <div className="flex items-center gap-4 text-xs font-mono">
              <span className="text-emerald-400">
                Automated: {summary.automatedPassed}/{summary.automatedTotal}
              </span>
              <span className="text-[#8CCBFF]">
                Manual Browser: {summary.manualPassed}/{summary.manualTotal}
              </span>
              <span className="text-rose-400">Failed: {summary.failed}</span>
            </div>
          </div>
          <div className="h-3 rounded-full bg-black/30 overflow-hidden">
            <div
              className="h-full bg-gradient-to-r from-[#6C4CE3] via-[#B9A6FF] to-[#8CCBFF] transition-all duration-300"
              style={{ width: `${summary.percent}%` }}
            />
          </div>
        </div>
      )}

      {/* Filter Tabs */}
      <div className="flex items-center gap-1 p-1 rounded-2xl clay-secondary w-fit">
        {(
          [
            { id: 'all', label: `All (${summary?.total || 72})` },
            { id: 'automated', label: `Automated Checks (${summary?.automatedTotal || 60})` },
            { id: 'manual', label: `Manual Browser Checks (${summary?.manualTotal || 12})` },
            { id: 'failed', label: `Failed (${summary?.failed || 0})` },
          ] as const
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setFilter(t.id)}
            className={`px-4 py-1.5 rounded-xl text-xs font-semibold ${
              filter === t.id ? 'clay-button' : 'text-[var(--text-secondary)]'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Checklist Modules */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {Array.from(modulesMap.entries()).map(([moduleId, group]) => {
          const allModuleItems = items.filter((i) => i.moduleId === moduleId);
          const modulePassed = allModuleItems.filter((i) => i.status === 'PASSED').length;
          return (
            <section key={moduleId} className="clay-surface p-5 space-y-3">
              <div className="flex items-center justify-between gap-2 pb-2 border-b border-[var(--border-hairline)]">
                <h2 className="font-display text-base font-bold flex items-center gap-2">
                  <ClipboardCheck className="w-4 h-4 text-[#B9A6FF]" />
                  {group.title}
                </h2>
                <span className="font-mono text-xs text-[var(--text-secondary)]">
                  {modulePassed}/{allModuleItems.length} passed
                </span>
              </div>

              <div className="divide-y divide-[var(--border-hairline)]">
                {group.items.map((item) => (
                  <div key={item.id} className="py-2.5 space-y-1.5">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex items-center gap-2 flex-wrap">
                          {item.status === 'PASSED' ? (
                            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                          ) : item.status === 'FAILED' ? (
                            <XCircle className="w-4 h-4 text-rose-400 shrink-0" />
                          ) : (
                            <span className="w-4 h-4 rounded-full border border-[var(--border-hairline)] inline-block shrink-0" />
                          )}
                          <span className="text-xs font-semibold">{item.title}</span>
                          <span className="text-[10px] font-mono uppercase text-[var(--text-secondary)]">
                            [{item.kind}]
                          </span>
                        </div>
                        <p className="text-[11px] text-[var(--text-secondary)] pl-6">{item.description}</p>
                        {(item.lastRunAt || item.durationMs !== null) && (
                          <p className="text-[10px] font-mono text-[var(--text-secondary)] pl-6">
                            {item.lastRunAt ? new Date(item.lastRunAt).toLocaleTimeString() : ''}
                            {item.durationMs !== null ? ` · ${item.durationMs}ms` : ''}
                          </p>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {item.kind === 'automated' ? (
                          <button
                            type="button"
                            disabled={running || runningSingleId === item.id}
                            onClick={() => runAutomated('single', item.id)}
                            className="px-2.5 py-1 rounded-lg clay-secondary text-[11px] font-semibold hover:text-[#8CCBFF]"
                          >
                            {runningSingleId === item.id ? 'Running...' : 'Run'}
                          </button>
                        ) : (
                          <>
                            <button
                              type="button"
                              onClick={() => setManualStatus(item.id, 'PASSED')}
                              className={`px-2 py-1 rounded-lg text-[11px] font-semibold ${
                                item.status === 'PASSED' ? 'bg-emerald-500/20 text-emerald-400' : 'clay-secondary'
                              }`}
                            >
                              Pass
                            </button>
                            <button
                              type="button"
                              onClick={() => setManualStatus(item.id, 'FAILED')}
                              className={`px-2 py-1 rounded-lg text-[11px] font-semibold ${
                                item.status === 'FAILED' ? 'bg-rose-500/20 text-rose-400' : 'clay-secondary'
                              }`}
                            >
                              Fail
                            </button>
                          </>
                        )}
                      </div>
                    </div>

                    {item.error && (
                      <div className="ml-6 p-2 rounded-lg bg-rose-500/10 border border-rose-500/30 text-[11px] text-rose-400 font-mono">
                        {item.error}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </section>
          );
        })}
      </div>

      {/* Execution History */}
      {history.length > 0 && (
        <section className="clay-surface p-5 space-y-3">
          <h2 className="font-display text-base font-bold flex items-center gap-2">
            <History className="w-4 h-4 text-[#8CCBFF]" /> Automated Execution History
          </h2>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs font-mono">
              <thead>
                <tr className="border-b border-[var(--border-hairline)] text-[var(--text-secondary)]">
                  <th className="py-2 pr-3">Timestamp</th>
                  <th className="py-2 px-3">Mode</th>
                  <th className="py-2 px-3 text-right">Executed</th>
                  <th className="py-2 px-3 text-right">Passed</th>
                  <th className="py-2 px-3 text-right">Failed</th>
                  <th className="py-2 pl-3 text-right">Duration</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-hairline)]">
                {history.map((h) => (
                  <tr key={h.id} className="h-9">
                    <td className="py-1.5 pr-3 text-[var(--text-secondary)]">{new Date(h.startedAt).toLocaleString()}</td>
                    <td className="py-1.5 px-3">{h.mode}</td>
                    <td className="py-1.5 px-3 text-right">{h.totalExecuted}</td>
                    <td className="py-1.5 px-3 text-right text-emerald-400">{h.passed}</td>
                    <td className="py-1.5 px-3 text-right text-rose-400">{h.failed}</td>
                    <td className="py-1.5 pl-3 text-right">{h.durationMs}ms</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
