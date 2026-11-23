import React, { useState } from 'react';
import { BadgeCheck, Flag, X } from 'lucide-react';
import { apiFetch, mediaUrl } from '../../lib/api';

export function Avatar({
  src,
  name,
  size = 'md',
  isOnline,
  hasStoryRing,
}: {
  src?: string | null;
  name: string;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  isOnline?: boolean;
  hasStoryRing?: boolean;
}) {
  const [broken, setBroken] = useState(false);
  const sizeClass =
    size === 'xs'
      ? 'w-7 h-7 text-xs'
      : size === 'sm'
      ? 'w-9 h-9 text-xs'
      : size === 'md'
      ? 'w-11 h-11 text-sm'
      : size === 'lg'
      ? 'w-14 h-14 text-base'
      : 'w-24 h-24 text-2xl';

  const initials = (name || '?')
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || '')
    .join('');

  return (
    <div className={`relative inline-flex shrink-0 ${hasStoryRing ? 'p-[2.5px] rounded-full bg-gradient-to-tr from-[#6C4CE3] via-[#F3B8D8] to-[#8CCBFF]' : ''}`}>
      <div
        className={`${sizeClass} rounded-full overflow-hidden flex items-center justify-center font-display font-bold select-none bg-[#6C4CE3]/20 text-[#6C4CE3] dark:text-[#B9A6FF] border border-black/10 dark:border-white/10`}
      >
        {src && !broken ? (
          <img
            src={mediaUrl(src)}
            alt={name}
            referrerPolicy="no-referrer"
            onError={() => setBroken(true)}
            className="w-full h-full object-cover"
          />
        ) : (
          <span>{initials}</span>
        )}
      </div>
      {isOnline && (
        <span
          aria-label="Online"
          className="absolute bottom-0 right-0 w-3 h-3 rounded-full bg-emerald-500 ring-2 ring-[var(--bg-surface)]"
        />
      )}
    </div>
  );
}

export function VerifiedBadge() {
  return <BadgeCheck className="w-4 h-4 text-[#8CCBFF] inline-block shrink-0" aria-label="Verified" />;
}

export function GlassModal({
  open,
  onClose,
  title,
  children,
  maxWidth = 'max-w-lg',
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
  maxWidth?: string;
}) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm" onClick={onClose}>
      <div
        className={`w-full ${maxWidth} clay-surface p-6 max-h-[90vh] overflow-y-auto`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-4 pb-4 mb-4 border-b border-[var(--border-hairline)]">
          <h3 className="font-display text-lg font-bold tracking-tight">{title}</h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="min-w-[40px] min-h-[40px] rounded-xl flex items-center justify-center hover:bg-black/5 dark:hover:bg-white/10 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function ReportModal({
  target,
  onClose,
  onSubmitted,
}: {
  target: { type: 'USER' | 'POST' | 'COMMENT' | 'REEL' | 'COMMUNITY' | 'MESSAGE'; id: string; label: string } | null;
  onClose: () => void;
  onSubmitted: (msg: string) => void;
}) {
  const [reason, setReason] = useState('Spam or misleading');
  const [details, setDetails] = useState('');
  const [busy, setBusy] = useState(false);

  if (!target) return null;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await apiFetch('/api/admin/reports', {
        method: 'POST',
        body: JSON.stringify({ targetType: target.type, targetId: target.id, reason, details }),
      });
      onSubmitted('Report submitted for moderation review.');
      onClose();
    } catch (err) {
      onSubmitted(err instanceof Error ? err.message : 'Failed to submit report.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <GlassModal open={Boolean(target)} onClose={onClose} title={`Report ${target.label}`}>
      <form onSubmit={submit} className="space-y-4">
        <div>
          <label className="block text-sm font-medium mb-1.5">Reason</label>
          <select
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            className="w-full px-3.5 py-2.5 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-hairline)] text-sm"
          >
            <option>Spam or misleading</option>
            <option>Harassment or hate speech</option>
            <option>Inappropriate or explicit media</option>
            <option>Impersonation</option>
            <option>Privacy violation</option>
          </select>
        </div>
        <div>
          <label className="block text-sm font-medium mb-1.5">Additional context</label>
          <textarea
            rows={3}
            value={details}
            onChange={(e) => setDetails(e.target.value)}
            placeholder="Describe what happened..."
            className="w-full px-3.5 py-2.5 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-hairline)] text-sm"
          />
        </div>
        <div className="flex justify-end gap-3 pt-2">
          <button type="button" onClick={onClose} className="px-4 py-2 rounded-xl text-sm clay-secondary">
            Cancel
          </button>
          <button type="submit" disabled={busy} className="px-4 py-2 rounded-xl text-sm font-semibold clay-button flex items-center gap-2">
            <Flag className="w-4 h-4" />
            {busy ? 'Submitting...' : 'Submit Report'}
          </button>
        </div>
      </form>
    </GlassModal>
  );
}
