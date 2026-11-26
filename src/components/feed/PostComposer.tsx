import React, { useState } from 'react';
import { Calendar, FileEdit, Globe, ImagePlus, MapPin, PlusSquare, Send, Users, X } from 'lucide-react';
import { apiFetch } from '../../lib/api';
import { PostItem } from '../../types';
import { GlassModal } from '../ui/Primitives';

export function PostComposer({
  open,
  onClose,
  onCreated,
  onToast,
}: {
  open: boolean;
  onClose: () => void;
  onCreated: (post: PostItem) => void;
  onToast: (msg: string) => void;
}) {
  const [caption, setCaption] = useState('');
  const [location, setLocation] = useState('');
  const [collaboratorUsername, setCollaboratorUsername] = useState('');
  const [audience, setAudience] = useState('PUBLIC');
  const [scheduledFor, setScheduledFor] = useState('');
  const [isDraft, setIsDraft] = useState(false);
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);

  const handleSubmit = async (e: React.FormEvent, saveAsDraft = false) => {
    e.preventDefault();
    if (!caption.trim() && files.length === 0) return;
    setBusy(true);
    try {
      const form = new FormData();
      form.append('caption', caption);
      form.append('location', location);
      form.append('audience', audience);
      form.append('isDraft', String(saveAsDraft || isDraft));
      if (scheduledFor) form.append('scheduledFor', scheduledFor);
      if (collaboratorUsername.trim()) form.append('collaboratorUsername', collaboratorUsername.trim());
      for (const f of files) {
        form.append('media', f);
      }

      const res = await apiFetch<{ post: PostItem }>('/api/posts', {
        method: 'POST',
        body: form,
      });

      if (saveAsDraft || isDraft) {
        onToast('Saved to drafts in Creator Studio.');
      } else if (scheduledFor) {
        onToast('Post scheduled.');
      } else {
        onCreated(res.post);
        onToast('Post published.');
      }
      setCaption('');
      setLocation('');
      setCollaboratorUsername('');
      setScheduledFor('');
      setFiles([]);
      setIsDraft(false);
      onClose();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to publish post.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <GlassModal
      open={open}
      onClose={onClose}
      title="Create Post"
      titleIcon={<PlusSquare className="w-4 h-4 text-[#B9A6FF]" />}
    >
      <form onSubmit={(e) => handleSubmit(e, false)} className="space-y-4">
        <textarea
          rows={4}
          value={caption}
          onChange={(e) => setCaption(e.target.value)}
          placeholder="What's on your mind? Use #hashtags and @mentions..."
          className="w-full px-4 py-3 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-hairline)] text-sm focus:outline-none focus:ring-2 focus:ring-[#6C4CE3]"
        />

        <div>
          <label className="flex items-center justify-center gap-2 px-4 py-3 rounded-xl border border-dashed border-[var(--border-hairline)] bg-[var(--bg-surface-elevated)] cursor-pointer hover:border-[#6C4CE3] text-xs font-medium">
            <ImagePlus className="w-4 h-4 text-[#B9A6FF]" />
            <span>Attach photos or videos (up to 8 for carousel)</span>
            <input
              type="file"
              multiple
              accept="image/*,video/*"
              className="hidden"
              onChange={(e) => setFiles(Array.from(e.target.files || []).slice(0, 8))}
            />
          </label>
          {files.length > 0 && (
            <div className="flex flex-wrap gap-2 mt-2">
              {files.map((f, idx) => (
                <div key={idx} className="px-2.5 py-1 rounded-lg bg-[var(--bg-surface-elevated)] text-xs flex items-center gap-1.5">
                  <span className="truncate max-w-[140px]">{f.name}</span>
                  <button
                    type="button"
                    onClick={() => setFiles((prev) => prev.filter((_, i) => i !== idx))}
                    aria-label="Remove file"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="text-[11px] font-semibold text-[var(--text-secondary)] flex items-center gap-1 mb-1">
              <MapPin className="w-3 h-3" /> Location
            </label>
            <input
              type="text"
              value={location}
              onChange={(e) => setLocation(e.target.value)}
              placeholder="City, Country"
              className="w-full px-3 py-2 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-hairline)] text-xs"
            />
          </div>
          <div>
            <label className="text-[11px] font-semibold text-[var(--text-secondary)] flex items-center gap-1 mb-1">
              <Users className="w-3 h-3" /> Collaborator (@username)
            </label>
            <input
              type="text"
              value={collaboratorUsername}
              onChange={(e) => setCollaboratorUsername(e.target.value)}
              placeholder="username"
              className="w-full px-3 py-2 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-hairline)] text-xs"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="text-[11px] font-semibold text-[var(--text-secondary)] flex items-center gap-1 mb-1">
              <Globe className="w-3 h-3" /> Audience
            </label>
            <select
              value={audience}
              onChange={(e) => setAudience(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-hairline)] text-xs"
            >
              <option value="PUBLIC">Public (Everyone)</option>
              <option value="FOLLOWERS">Followers Only</option>
              <option value="CLOSE_FRIENDS">Close Friends</option>
              <option value="PRIVATE">Only Me (Private)</option>
            </select>
          </div>
          <div>
            <label className="text-[11px] font-semibold text-[var(--text-secondary)] flex items-center gap-1 mb-1">
              <Calendar className="w-3 h-3" /> Schedule (optional)
            </label>
            <input
              type="datetime-local"
              value={scheduledFor}
              onChange={(e) => setScheduledFor(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-hairline)] text-xs"
            />
          </div>
        </div>

        <div className="flex items-center justify-end gap-2.5 pt-2">
          <button
            type="button"
            disabled={busy || (!caption.trim() && files.length === 0)}
            onClick={(e) => handleSubmit(e as unknown as React.FormEvent, true)}
            className="px-4 py-2 rounded-xl text-xs font-semibold clay-secondary inline-flex items-center gap-1.5"
          >
            <FileEdit className="w-3.5 h-3.5" /> Save Draft
          </button>
          <button
            type="submit"
            disabled={busy || (!caption.trim() && files.length === 0)}
            className="px-5 py-2 rounded-xl text-xs font-semibold clay-button flex items-center gap-2"
          >
            <Send className="w-3.5 h-3.5" />
            {busy ? 'Publishing...' : scheduledFor ? 'Schedule Post' : 'Publish Post'}
          </button>
        </div>
      </form>
    </GlassModal>
  );
}
