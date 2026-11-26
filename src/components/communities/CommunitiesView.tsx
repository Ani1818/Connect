import React, { useEffect, useState } from 'react';
import {
  BarChart2,
  BookOpen,
  Calendar,
  CalendarPlus,
  Check,
  Hash,
  Link2,
  Megaphone,
  MessageSquare,
  Pin,
  Plus,
  Send,
  Shield,
  UserPlus,
  Users,
  Users2,
  Volume2,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useRouter } from '../../context/RouterContext';
import { useSocket } from '../../context/SocketContext';
import { apiFetch, copyToClipboard, formatRelativeTime, safeJsonParse } from '../../lib/api';
import { Avatar, GlassModal } from '../ui/Primitives';

interface CommunityListItem {
  id: string;
  name: string;
  description: string;
  iconUrl: string;
  isPublic: boolean;
  inviteCode: string;
  isMember: boolean;
  myRole: string | null;
  counts: { members: number; channels: number; events: number };
}

interface CommunityDetail {
  id: string;
  name: string;
  description: string;
  rules: string;
  inviteCode: string;
  isMember: boolean;
  myRole: string | null;
  channels: { id: string; name: string; description: string; type: string }[];
  members: { userId: string; role: string; user: { id: string; username: string; profile?: { displayName: string; avatarUrl: string } | null } }[];
  events: { id: string; title: string; description: string; startsAt: string; location: string; rsvpUserIdsJson: string }[];
}

export function CommunitiesView({
  selectedId,
  onToast,
}: {
  selectedId?: string;
  onToast: (msg: string) => void;
}) {
  const { user } = useAuth();
  const { navigate } = useRouter();
  const { socket } = useSocket();

  const [communities, setCommunities] = useState<CommunityListItem[]>([]);
  const [activeCommunity, setActiveCommunity] = useState<CommunityDetail | null>(null);
  const [activeChannelId, setActiveChannelId] = useState<string | null>(null);
  const [messages, setMessages] = useState<any[]>([]);
  const [msgText, setMsgText] = useState('');
  const [viewMode, setViewMode] = useState<'chat' | 'events' | 'rules'>('chat');

  // Modals
  const [createCommOpen, setCreateCommOpen] = useState(false);
  const [newCommName, setNewCommName] = useState('');
  const [newCommDesc, setNewCommDesc] = useState('');
  const [newCommPublic, setNewCommPublic] = useState(true);
  const [inviteJoinCode, setInviteJoinCode] = useState('');

  const [createChannelOpen, setCreateChannelOpen] = useState(false);
  const [newChanName, setNewChanName] = useState('');
  const [newChanType, setNewChanType] = useState('TEXT');

  const [createEventOpen, setCreateEventOpen] = useState(false);
  const [eventTitle, setEventTitle] = useState('');
  const [eventDesc, setEventDesc] = useState('');
  const [eventWhen, setEventWhen] = useState('');

  const [pollOpen, setPollOpen] = useState(false);
  const [pollQ, setPollQ] = useState('');
  const [pollO1, setPollO1] = useState('');
  const [pollO2, setPollO2] = useState('');

  const loadCommunities = async () => {
    try {
      const res = await apiFetch<{ communities: CommunityListItem[] }>('/api/communities');
      setCommunities(res.communities);
      const target = selectedId || res.communities[0]?.id;
      if (target) loadDetail(target);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to load communities.');
    }
  };

  const loadDetail = async (id: string) => {
    try {
      const res = await apiFetch<{ community: CommunityDetail }>(`/api/communities/${id}`);
      setActiveCommunity(res.community);
      const firstChan = res.community.channels.find((c) => c.type !== 'VOICE') || res.community.channels[0];
      if (firstChan) setActiveChannelId(firstChan.id);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to load community details.');
    }
  };

  const loadChannelMessages = async (chanId: string) => {
    try {
      const res = await apiFetch<{ messages: any[] }>(`/api/communities/channels/${chanId}/messages`);
      setMessages(res.messages);
    } catch (err) {
      setMessages([]);
      onToast(err instanceof Error ? err.message : 'Failed to load channel messages.');
    }
  };

  useEffect(() => {
    loadCommunities();
  }, [selectedId]);

  useEffect(() => {
    if (!activeChannelId) return;
    loadChannelMessages(activeChannelId);
    socket?.emit('channel:join', activeChannelId);
  }, [activeChannelId, socket]);

  useEffect(() => {
    if (!socket) return;
    const onMsg = ({ channelId, message }: { channelId: string; message: any }) => {
      if (channelId === activeChannelId) {
        setMessages((prev) => (prev.some((m) => m.id === message.id) ? prev : [...prev, message]));
      }
    };
    socket.on('channel:message', onMsg);
    return () => {
      socket.off('channel:message', onMsg);
    };
  }, [socket, activeChannelId]);

  const activeChannel = activeCommunity?.channels.find((c) => c.id === activeChannelId) || null;
  const canModerate = activeCommunity && ['OWNER', 'MODERATOR'].includes(activeCommunity.myRole || '');

  const sendChannelMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeChannelId || !msgText.trim()) return;
    try {
      const res = await apiFetch<{ message: any }>(`/api/communities/channels/${activeChannelId}/messages`, {
        method: 'POST',
        body: JSON.stringify({ content: msgText }),
      });
      setMessages((prev) => (prev.some((m) => m.id === res.message.id) ? prev : [...prev, res.message]));
      setMsgText('');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Cannot send message.');
    }
  };

  const sendChannelPoll = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeChannelId || !pollQ.trim()) return;
    try {
      await apiFetch(`/api/communities/channels/${activeChannelId}/messages`, {
        method: 'POST',
        body: JSON.stringify({
          content: pollQ,
          pollQuestion: pollQ,
          pollOptions: [pollO1 || 'Yes', pollO2 || 'No'],
        }),
      });
      setPollOpen(false);
      setPollQ('');
      setPollO1('');
      setPollO2('');
      loadChannelMessages(activeChannelId);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to create poll.');
    }
  };

  const voteChannelPoll = async (msgId: string, optId: string) => {
    try {
      const res = await apiFetch<{ message: any }>(`/api/communities/channel-messages/${msgId}/vote`, {
        method: 'POST',
        body: JSON.stringify({ optionId: optId }),
      });
      setMessages((prev) => prev.map((m) => (m.id === msgId ? res.message : m)));
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to submit vote.');
    }
  };

  const createCommunity = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiFetch<{ community: { id: string } }>('/api/communities', {
        method: 'POST',
        body: JSON.stringify({ name: newCommName, description: newCommDesc, isPublic: newCommPublic }),
      });
      setCreateCommOpen(false);
      setNewCommName('');
      setNewCommDesc('');
      onToast('Community created!');
      navigate(`/communities/${res.community.id}`);
      loadCommunities();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to create community.');
    }
  };

  const joinByInvite = async () => {
    if (!inviteJoinCode.trim()) return;
    try {
      const res = await apiFetch<{ communityId: string }>(`/api/communities/join/${encodeURIComponent(inviteJoinCode.trim())}`, {
        method: 'POST',
      });
      setCreateCommOpen(false);
      setInviteJoinCode('');
      navigate(`/communities/${res.communityId}`);
      loadCommunities();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Invalid invite code.');
    }
  };

  const toggleMembership = async () => {
    if (!activeCommunity) return;
    try {
      await apiFetch(`/api/communities/${activeCommunity.id}/${activeCommunity.isMember ? 'leave' : 'join'}`, {
        method: 'POST',
      });
      loadDetail(activeCommunity.id);
      loadCommunities();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Action failed.');
    }
  };

  const createChannel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeCommunity) return;
    try {
      const res = await apiFetch<{ channel: { id: string } }>(`/api/communities/${activeCommunity.id}/channels`, {
        method: 'POST',
        body: JSON.stringify({ name: newChanName, type: newChanType }),
      });
      setCreateChannelOpen(false);
      setNewChanName('');
      await loadDetail(activeCommunity.id);
      setActiveChannelId(res.channel.id);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to create channel.');
    }
  };

  const createEvent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeCommunity) return;
    try {
      await apiFetch(`/api/communities/${activeCommunity.id}/events`, {
        method: 'POST',
        body: JSON.stringify({ title: eventTitle, description: eventDesc, startsAt: eventWhen || undefined }),
      });
      setCreateEventOpen(false);
      setEventTitle('');
      setEventDesc('');
      loadDetail(activeCommunity.id);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to schedule event.');
    }
  };

  const toggleRsvp = async (eventId: string) => {
    try {
      await apiFetch(`/api/communities/events/${eventId}/rsvp`, { method: 'POST' });
      if (activeCommunity) loadDetail(activeCommunity.id);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to update RSVP.');
    }
  };

  const changeRole = async (targetUserId: string, role: 'MODERATOR' | 'MEMBER') => {
    if (!activeCommunity) return;
    try {
      await apiFetch(`/api/communities/${activeCommunity.id}/members/${targetUserId}/role`, {
        method: 'PATCH',
        body: JSON.stringify({ role }),
      });
      loadDetail(activeCommunity.id);
      onToast('Member role updated.');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to update member role.');
    }
  };

  const channelIcon = (type: string) => {
    if (type === 'ANNOUNCEMENT') return <Megaphone className="w-3.5 h-3.5 text-[#F3B8D8]" />;
    if (type === 'VOICE') return <Volume2 className="w-3.5 h-3.5 text-[#8CCBFF]" />;
    if (type === 'DISCUSSION') return <MessageSquare className="w-3.5 h-3.5 text-[#B9A6FF]" />;
    return <Hash className="w-3.5 h-3.5 text-[var(--text-secondary)]" />;
  };

  return (
    <div className="h-[calc(100vh-108px)] lg:h-screen flex overflow-hidden">
      {/* Server / Community Icon Rail */}
      <aside className="w-16 sm:w-20 shrink-0 border-r border-[var(--border-hairline)] glass-panel p-2.5 flex flex-col items-center gap-3 overflow-y-auto">
        {communities.map((c) => (
          <button
            key={c.id}
            type="button"
            title={c.name}
            onClick={() => {
              navigate(`/communities/${c.id}`);
              loadDetail(c.id);
            }}
            className={`rounded-2xl p-0.5 transition-all ${
              activeCommunity?.id === c.id ? 'ring-2 ring-[#6C4CE3]' : 'opacity-80 hover:opacity-100'
            }`}
          >
            <Avatar src={c.iconUrl} name={c.name} size="md" />
          </button>
        ))}
        <button
          type="button"
          onClick={() => setCreateCommOpen(true)}
          title="Create or join community"
          className="w-11 h-11 rounded-2xl clay-button flex items-center justify-center shrink-0"
        >
          <Plus className="w-5 h-5" />
        </button>
      </aside>

      {/* Channel Sidebar */}
      {activeCommunity && (
        <aside className="hidden md:flex w-64 shrink-0 border-r border-[var(--border-hairline)] glass-panel flex-col justify-between p-4 overflow-y-auto">
          <div className="space-y-5">
            <div className="space-y-1.5">
              <h2 className="font-display font-bold text-base truncate">{activeCommunity.name}</h2>
              <p className="text-xs text-[var(--text-secondary)] line-clamp-2">{activeCommunity.description}</p>
              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={toggleMembership}
                  className={`flex-1 py-1.5 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 ${
                    activeCommunity.isMember ? 'clay-secondary' : 'clay-button'
                  }`}
                >
                  {activeCommunity.isMember ? <Check className="w-3.5 h-3.5" /> : <UserPlus className="w-3.5 h-3.5" />}
                  <span>{activeCommunity.isMember ? 'Joined' : 'Join Server'}</span>
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    const ok = await copyToClipboard(activeCommunity.inviteCode);
                    onToast(ok ? `Invite code copied: ${activeCommunity.inviteCode}` : `Invite code: ${activeCommunity.inviteCode}`);
                  }}
                  className="px-2.5 py-1.5 rounded-xl clay-secondary text-xs font-mono flex items-center gap-1"
                  title="Copy invite code"
                >
                  <Link2 className="w-3.5 h-3.5" /> Invite
                </button>
              </div>
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between text-xs font-semibold text-[var(--text-secondary)] px-1 pb-1">
                <span>Channels</span>
                {canModerate && (
                  <button type="button" onClick={() => setCreateChannelOpen(true)} title="New channel">
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
              {activeCommunity.channels.map((ch) => (
                <button
                  key={ch.id}
                  type="button"
                  onClick={() => {
                    setActiveChannelId(ch.id);
                    setViewMode('chat');
                  }}
                  className={`w-full px-3 py-2 rounded-xl flex items-center gap-2 text-xs font-medium ${
                    activeChannelId === ch.id && viewMode === 'chat'
                      ? 'clay-button'
                      : 'text-[var(--text-secondary)] hover:bg-black/5 dark:hover:bg-white/5'
                  }`}
                >
                  {channelIcon(ch.type)}
                  <span className="truncate">{ch.name}</span>
                </button>
              ))}
            </div>

            <div className="space-y-1 pt-2 border-t border-[var(--border-hairline)]">
              <button
                type="button"
                onClick={() => setViewMode('events')}
                className={`w-full px-3 py-2 rounded-xl flex items-center gap-2 text-xs font-medium ${
                  viewMode === 'events' ? 'clay-button' : 'text-[var(--text-secondary)]'
                }`}
              >
                <Calendar className="w-3.5 h-3.5" /> Events ({activeCommunity.events.length})
              </button>
              <button
                type="button"
                onClick={() => setViewMode('rules')}
                className={`w-full px-3 py-2 rounded-xl flex items-center gap-2 text-xs font-medium ${
                  viewMode === 'rules' ? 'clay-button' : 'text-[var(--text-secondary)]'
                }`}
              >
                <Shield className="w-3.5 h-3.5" /> Rules & Members
              </button>
            </div>
          </div>
        </aside>
      )}

      {/* Main Channel Viewport */}
      <main className="flex-1 flex flex-col min-w-0 bg-[var(--bg-canvas)]">
        {!activeCommunity ? (
          <div className="flex-1 flex items-center justify-center p-8 text-center">
            <div className="space-y-3">
              <Users2 className="w-10 h-10 mx-auto text-[#B9A6FF]" />
              <p className="font-display font-bold text-lg">No community selected</p>
              <button type="button" onClick={() => setCreateCommOpen(true)} className="px-5 py-2.5 rounded-xl clay-button text-xs font-semibold inline-flex items-center gap-1.5">
                <Plus className="w-4 h-4" /> Create or Join Community
              </button>
            </div>
          </div>
        ) : viewMode === 'events' ? (
          <div className="flex-1 overflow-y-auto p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-xl font-bold flex items-center gap-2">
                <Calendar className="w-5 h-5 text-[#B9A6FF]" />
                <span>Community Events</span>
              </h2>
              <button type="button" onClick={() => setCreateEventOpen(true)} className="px-4 py-2 rounded-xl clay-button text-xs font-semibold flex items-center gap-1.5">
                <CalendarPlus className="w-4 h-4" /> Schedule Event
              </button>
            </div>
            {activeCommunity.events.length === 0 ? (
              <p className="text-sm text-[var(--text-secondary)]">No upcoming events.</p>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {activeCommunity.events.map((ev) => {
                  const rsvps = safeJsonParse<string[]>(ev.rsvpUserIdsJson, []);
                  const going = user ? rsvps.includes(user.id) : false;
                  return (
                    <div key={ev.id} className="clay-surface p-5 space-y-3">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <h3 className="font-display font-bold text-base">{ev.title}</h3>
                          <p className="text-xs text-[#8CCBFF] font-mono mt-0.5">
                            {new Date(ev.startsAt).toLocaleString()} · {ev.location}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => toggleRsvp(ev.id)}
                          className={`px-3 py-1.5 rounded-xl text-xs font-semibold ${going ? 'clay-button' : 'clay-secondary'}`}
                        >
                          {going ? 'Going' : 'RSVP'} ({rsvps.length})
                        </button>
                      </div>
                      <p className="text-xs text-[var(--text-secondary)]">{ev.description}</p>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        ) : viewMode === 'rules' ? (
          <div className="flex-1 overflow-y-auto p-6 space-y-6">
            <div className="clay-surface p-5 space-y-2">
              <h2 className="font-display font-bold text-lg flex items-center gap-2">
                <BookOpen className="w-5 h-5 text-[#8CCBFF]" />
                <span>Community Rules</span>
              </h2>
              <p className="text-sm text-[var(--text-secondary)] whitespace-pre-wrap">{activeCommunity.rules}</p>
            </div>
            <div className="clay-surface p-5 space-y-3">
              <h2 className="font-display font-bold text-lg flex items-center gap-2">
                <Users className="w-5 h-5 text-[#B9A6FF]" />
                <span>Members ({activeCommunity.members.length})</span>
              </h2>
              <div className="divide-y divide-[var(--border-hairline)]">
                {activeCommunity.members.map((m) => (
                  <div key={m.userId} className="py-2.5 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <Avatar src={m.user.profile?.avatarUrl} name={m.user.profile?.displayName || m.user.username} size="sm" />
                      <div>
                        <p className="text-sm font-semibold">{m.user.profile?.displayName || m.user.username}</p>
                        <p className="text-xs text-[var(--text-secondary)]">@{m.user.username} · {m.role.toLowerCase()}</p>
                      </div>
                    </div>
                    {activeCommunity.myRole === 'OWNER' && m.role !== 'OWNER' && (
                      <button
                        type="button"
                        onClick={() => changeRole(m.userId, m.role === 'MODERATOR' ? 'MEMBER' : 'MODERATOR')}
                        className="px-3 py-1 rounded-xl clay-secondary text-xs font-semibold"
                      >
                        {m.role === 'MODERATOR' ? 'Demote to Member' : 'Make Moderator'}
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          </div>
        ) : (
          <>
            <header className="glass-panel px-4 py-3 border-b border-[var(--border-hairline)] flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 min-w-0">
                {activeChannel && channelIcon(activeChannel.type)}
                <h2 className="font-display font-bold text-sm truncate">#{activeChannel?.name || 'channel'}</h2>
                {activeChannel?.description && (
                  <span className="hidden sm:inline text-xs text-[var(--text-secondary)] truncate">· {activeChannel.description}</span>
                )}
              </div>
              <div className="flex items-center gap-2 md:hidden">
                <button type="button" onClick={() => setViewMode('events')} className="px-2.5 py-1 rounded-lg clay-secondary text-xs flex items-center gap-1">
                  <Calendar className="w-3.5 h-3.5" /> Events
                </button>
                <button type="button" onClick={() => setViewMode('rules')} className="px-2.5 py-1 rounded-lg clay-secondary text-xs flex items-center gap-1">
                  <Users className="w-3.5 h-3.5" /> Members
                </button>
              </div>
            </header>

            {activeChannel?.type === 'VOICE' ? (
              <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-4">
                <div className="w-16 h-16 rounded-3xl clay-button flex items-center justify-center">
                  <Volume2 className="w-8 h-8" />
                </div>
                <h3 className="font-display text-xl font-bold">#{activeChannel.name} Voice Channel</h3>
                <p className="text-sm text-[var(--text-secondary)] max-w-md">
                  Drop-in voice lounge for community critiques and live discussions.
                </p>
                <button
                  type="button"
                  onClick={() => onToast(`Connected to #${activeChannel.name} voice room.`)}
                  className="px-5 py-2.5 rounded-xl clay-button text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <Volume2 className="w-4 h-4" /> Join Voice Lounge
                </button>
              </div>
            ) : (
              <>
                <div className="flex-1 overflow-y-auto p-4 space-y-3">
                  {messages.length === 0 ? (
                    <p className="text-sm text-[var(--text-secondary)] text-center py-10">No messages in #{activeChannel?.name} yet.</p>
                  ) : (
                    messages.map((m) => {
                      const poll = m.pollJson
                        ? safeJsonParse<{ question: string; options: { id: string; label: string; voterIds: string[] }[] } | null>(
                            m.pollJson,
                            null
                          )
                        : null;
                      return (
                        <div key={m.id} className="flex items-start gap-3 p-2.5 rounded-2xl hover:bg-black/5 dark:hover:bg-white/5">
                          <Avatar src={m.author.profile?.avatarUrl} name={m.author.profile?.displayName || m.author.username} size="sm" />
                          <div className="flex-1 min-w-0 space-y-1">
                            <div className="flex items-center gap-2 text-xs">
                              <span className="font-semibold">{m.author.profile?.displayName || m.author.username}</span>
                              <span className="font-mono text-[var(--text-secondary)]">{formatRelativeTime(m.createdAt)}</span>
                              {m.isPinned && <Pin className="w-3 h-3 text-[#B9A6FF]" />}
                            </div>
                            {poll ? (
                              <div className="clay-surface p-3 space-y-2 max-w-sm">
                                <p className="font-semibold text-xs">{poll.question}</p>
                                {poll.options.map((o) => (
                                  <button
                                    key={o.id}
                                    type="button"
                                    onClick={() => voteChannelPoll(m.id, o.id)}
                                    className="w-full px-3 py-1.5 rounded-xl clay-secondary flex items-center justify-between text-xs"
                                  >
                                    <span>{o.label}</span>
                                    <span className="font-mono">{o.voterIds.length}</span>
                                  </button>
                                ))}
                              </div>
                            ) : (
                              <p className="text-sm break-words">{m.content}</p>
                            )}
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>

                <form onSubmit={sendChannelMessage} className="glass-panel p-3 border-t border-[var(--border-hairline)] flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setPollOpen(true)}
                    title="Create channel poll"
                    className="w-10 h-10 rounded-xl clay-secondary flex items-center justify-center shrink-0"
                  >
                    <BarChart2 className="w-4 h-4" />
                  </button>
                  <input
                    type="text"
                    value={msgText}
                    onChange={(e) => setMsgText(e.target.value)}
                    placeholder={`Message #${activeChannel?.name || 'channel'}...`}
                    className="flex-1 px-4 py-2.5 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-hairline)] text-sm"
                  />
                  <button type="submit" disabled={!msgText.trim()} className="w-10 h-10 rounded-xl clay-button flex items-center justify-center shrink-0">
                    <Send className="w-4 h-4" />
                  </button>
                </form>
              </>
            )}
          </>
        )}
      </main>

      {/* Create / Join Community Modal */}
      <GlassModal
        open={createCommOpen}
        onClose={() => setCreateCommOpen(false)}
        title="Create or Join Community"
        titleIcon={<Users2 className="w-4 h-4 text-[#B9A6FF]" />}
      >
        <div className="space-y-5">
          <form onSubmit={createCommunity} className="space-y-3">
            <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--text-secondary)]">Create New Community</h3>
            <input
              type="text"
              required
              value={newCommName}
              onChange={(e) => setNewCommName(e.target.value)}
              placeholder="Community name..."
              className="w-full px-3.5 py-2 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-hairline)] text-sm"
            />
            <textarea
              rows={2}
              value={newCommDesc}
              onChange={(e) => setNewCommDesc(e.target.value)}
              placeholder="What is this community about?"
              className="w-full px-3.5 py-2 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-hairline)] text-sm"
            />
            <label className="flex items-center gap-2 text-xs cursor-pointer">
              <input type="checkbox" checked={newCommPublic} onChange={(e) => setNewCommPublic(e.target.checked)} className="accent-[#6C4CE3]" />
              <span>Public community (discoverable in Explore)</span>
            </label>
            <button type="submit" className="w-full py-2.5 rounded-xl clay-button text-xs font-semibold flex items-center justify-center gap-1.5">
              <Plus className="w-3.5 h-3.5" /> Create Community
            </button>
          </form>

          <div className="pt-4 border-t border-[var(--border-hairline)] space-y-2">
            <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--text-secondary)]">Join via Invite Code</h3>
            <div className="flex gap-2">
              <input
                type="text"
                value={inviteJoinCode}
                onChange={(e) => setInviteJoinCode(e.target.value)}
                placeholder="Enter invite code"
                className="flex-1 px-3.5 py-2 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-hairline)] text-sm"
              />
              <button type="button" onClick={joinByInvite} className="px-4 py-2 rounded-xl clay-secondary text-xs font-semibold flex items-center gap-1.5">
                <Link2 className="w-3.5 h-3.5" /> Join
              </button>
            </div>
          </div>
        </div>
      </GlassModal>

      {/* Create Channel Modal */}
      <GlassModal
        open={createChannelOpen}
        onClose={() => setCreateChannelOpen(false)}
        title="Create Channel"
        titleIcon={<Hash className="w-4 h-4 text-[#B9A6FF]" />}
      >
        <form onSubmit={createChannel} className="space-y-3">
          <input
            type="text"
            required
            value={newChanName}
            onChange={(e) => setNewChanName(e.target.value)}
            placeholder="channel-name"
            className="w-full px-3.5 py-2 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-hairline)] text-sm"
          />
          <select
            value={newChanType}
            onChange={(e) => setNewChanType(e.target.value)}
            className="w-full px-3.5 py-2 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-hairline)] text-sm"
          >
            <option value="TEXT">Text Channel</option>
            <option value="ANNOUNCEMENT">Announcement Channel</option>
            <option value="DISCUSSION">Discussion Channel</option>
            <option value="VOICE">Voice Channel</option>
          </select>
          <button type="submit" className="w-full py-2.5 rounded-xl clay-button text-xs font-semibold flex items-center justify-center gap-1.5">
            <Plus className="w-3.5 h-3.5" /> Create Channel
          </button>
        </form>
      </GlassModal>

      {/* Create Event Modal */}
      <GlassModal
        open={createEventOpen}
        onClose={() => setCreateEventOpen(false)}
        title="Schedule Community Event"
        titleIcon={<CalendarPlus className="w-4 h-4 text-[#B9A6FF]" />}
      >
        <form onSubmit={createEvent} className="space-y-3">
          <input
            type="text"
            required
            value={eventTitle}
            onChange={(e) => setEventTitle(e.target.value)}
            placeholder="Event title..."
            className="w-full px-3.5 py-2 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-hairline)] text-sm"
          />
          <textarea
            rows={2}
            value={eventDesc}
            onChange={(e) => setEventDesc(e.target.value)}
            placeholder="Description..."
            className="w-full px-3.5 py-2 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-hairline)] text-sm"
          />
          <input
            type="datetime-local"
            value={eventWhen}
            onChange={(e) => setEventWhen(e.target.value)}
            className="w-full px-3.5 py-2 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-hairline)] text-sm"
          />
          <button type="submit" className="w-full py-2.5 rounded-xl clay-button text-xs font-semibold flex items-center justify-center gap-1.5">
            <CalendarPlus className="w-3.5 h-3.5" /> Publish Event
          </button>
        </form>
      </GlassModal>

      {/* Channel Poll Modal */}
      <GlassModal
        open={pollOpen}
        onClose={() => setPollOpen(false)}
        title="Channel Poll"
        titleIcon={<BarChart2 className="w-4 h-4 text-[#B9A6FF]" />}
      >
        <form onSubmit={sendChannelPoll} className="space-y-3">
          <input
            type="text"
            required
            value={pollQ}
            onChange={(e) => setPollQ(e.target.value)}
            placeholder="Poll question..."
            className="w-full px-3.5 py-2 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-hairline)] text-sm"
          />
          <input
            type="text"
            required
            value={pollO1}
            onChange={(e) => setPollO1(e.target.value)}
            placeholder="Option 1"
            className="w-full px-3.5 py-2 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-hairline)] text-sm"
          />
          <input
            type="text"
            required
            value={pollO2}
            onChange={(e) => setPollO2(e.target.value)}
            placeholder="Option 2"
            className="w-full px-3.5 py-2 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-hairline)] text-sm"
          />
          <button type="submit" className="w-full py-2.5 rounded-xl clay-button text-xs font-semibold flex items-center justify-center gap-1.5">
            <Send className="w-3.5 h-3.5" /> Post Poll
          </button>
        </form>
      </GlassModal>
    </div>
  );
}
