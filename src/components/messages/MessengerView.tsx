import React, { useEffect, useRef, useState } from 'react';
import {
  Archive,
  ArrowLeft,
  BarChart2,
  Check,
  CheckCheck,
  Clock,
  Copy,
  Edit3,
  FileText,
  Forward,
  Inbox,
  Link2,
  Mail,
  MessageSquare,
  Mic,
  Paperclip,
  Phone,
  Pin,
  Plus,
  Reply,
  Search,
  Send,
  SlidersHorizontal,
  Square,
  Trash2,
  User,
  UserPlus,
  Users,
  Video,
  VolumeX,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useRouter } from '../../context/RouterContext';
import { useSocket } from '../../context/SocketContext';
import { apiFetch, copyToClipboard, formatBytes, formatRelativeTime, mediaUrl, safeJsonParse } from '../../lib/api';
import { ChatMessage, ConversationSummary } from '../../types';
import { Avatar, GlassModal, MediaImage, ReactionIcon, getReactionLabel } from '../ui/Primitives';
import { SwipeReplyBubble } from './SwipeReplyBubble';

interface SimpleUser {
  id: string;
  username: string;
  displayName: string;
  avatarUrl: string;
}

export function MessengerView({ onToast }: { onToast: (msg: string) => void }) {
  const { user } = useAuth();
  const { searchParams } = useRouter();
  const {
    socket,
    onlineMap,
    typingUsersByConv,
    readReceiptsByConv,
    startOutgoingCall,
    joinConversation,
    sendTypingStart,
    sendTypingStop,
    emitMessageRead,
    getTypingIndicatorText,
  } = useSocket();

  const [filter, setFilter] = useState<'all' | 'unread' | 'requests' | 'archived'>('all');
  const [convSearch, setConvSearch] = useState('');
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [totalUnread, setTotalUnread] = useState(0);
  const [activeId, setActiveId] = useState<string | null>(searchParams.get('conv'));
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [msgText, setMsgText] = useState('');
  const [msgSearch, setMsgSearch] = useState('');
  const [replyTo, setReplyTo] = useState<ChatMessage | null>(null);
  const [editingMsg, setEditingMsg] = useState<ChatMessage | null>(null);

  // Modals
  const [newChatOpen, setNewChatOpen] = useState(false);
  const [newChatMode, setNewChatMode] = useState<'dm' | 'group' | 'invite'>('dm');
  const [peopleList, setPeopleList] = useState<SimpleUser[]>([]);
  const [groupTitle, setGroupTitle] = useState('');
  const [selectedMembers, setSelectedMembers] = useState<string[]>([]);
  const [inviteCodeInput, setInviteCodeInput] = useState('');

  const [pollOpen, setPollOpen] = useState(false);
  const [pollQuestion, setPollQuestion] = useState('');
  const [pollOpt1, setPollOpt1] = useState('');
  const [pollOpt2, setPollOpt2] = useState('');

  const [forwardMsg, setForwardMsg] = useState<ChatMessage | null>(null);
  const [callHistoryOpen, setCallHistoryOpen] = useState(false);
  const [callHistory, setCallHistory] = useState<any[]>([]);
  const [infoOpen, setInfoOpen] = useState(false);

  // Voice Note Recording
  const [recording, setRecording] = useState(false);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const recordingStartedAtRef = useRef<number>(0);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const composerInputRef = useRef<HTMLInputElement | null>(null);

  const activeConv = conversations.find((c) => c.id === activeId) || null;
  const requestedConvId = searchParams.get('conv');

  useEffect(() => {
    if (requestedConvId) {
      setActiveId(requestedConvId);
    }
  }, [requestedConvId]);

  const loadConversations = async () => {
    try {
      const data = await apiFetch<{ conversations: ConversationSummary[]; totalUnread?: number }>(
        `/api/messages/conversations?filter=${filter}${convSearch ? `&q=${encodeURIComponent(convSearch)}` : ''}`
      );
      const normalized = data.conversations.map((c) =>
        c.id === activeId ? { ...c, unreadCount: 0 } : c
      );
      setConversations(normalized);
      if (typeof data.totalUnread === 'number') {
        const activePrevUnread = activeId
          ? data.conversations.find((c) => c.id === activeId)?.unreadCount || 0
          : 0;
        setTotalUnread(Math.max(0, data.totalUnread - activePrevUnread));
      }
      if (!activeId && normalized[0]) {
        setActiveId(normalized[0].id);
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to load conversations.');
    }
  };

  const loadMessages = async (convId: string) => {
    try {
      const data = await apiFetch<{ messages: ChatMessage[] }>(
        `/api/messages/conversations/${convId}/messages${msgSearch ? `?q=${encodeURIComponent(msgSearch)}` : ''}`
      );
      setMessages(data.messages);
      if (socket?.connected) {
        emitMessageRead(convId);
      } else {
        await apiFetch(`/api/messages/conversations/${convId}/read`, { method: 'POST' });
      }
      setConversations((prev) => prev.map((c) => (c.id === convId ? { ...c, unreadCount: 0 } : c)));
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to load messages.');
    }
  };

  useEffect(() => {
    loadConversations();
  }, [filter, convSearch]);

  const activeTypingParticipants = activeId ? typingUsersByConv[activeId] || [] : [];
  const activeTypingText = activeId ? getTypingIndicatorText(activeId) : null;

  useEffect(() => {
    if (!activeId) return;
    loadMessages(activeId);
  }, [activeId, msgSearch]);

  useEffect(() => {
    if (!activeId) return;
    joinConversation(activeId);
    emitMessageRead(activeId);
    setConversations((prev) => prev.map((c) => (c.id === activeId ? { ...c, unreadCount: 0 } : c)));
    return () => {
      sendTypingStop(activeId);
    };
  }, [activeId, socket, joinConversation, emitMessageRead, sendTypingStop]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, activeTypingParticipants.length]);

  useEffect(() => {
    if (!socket) return;

    const onNew = ({ conversationId, message }: { conversationId: string; message: ChatMessage }) => {
      if (conversationId === activeId) {
        setMessages((prev) => (prev.some((m) => m.id === message.id) ? prev : [...prev, message]));
        if (message.senderId !== user?.id) {
          if (socket.connected) {
            emitMessageRead(conversationId);
          } else {
            apiFetch(`/api/messages/conversations/${conversationId}/read`, { method: 'POST' }).catch(() => {});
          }
        }
      } else if (message.senderId !== user?.id) {
        setConversations((prev) =>
          prev.map((c) =>
            c.id === conversationId
              ? {
                  ...c,
                  unreadCount: c.unreadCount + 1,
                  lastMessage: {
                    id: message.id,
                    content: message.content,
                    msgType: message.msgType,
                    createdAt: message.createdAt,
                    sender: { username: message.sender.username, profile: message.sender.profile },
                  },
                }
              : c
          )
        );
        setTotalUnread((prev) => prev + 1);
      }
      loadConversations();
    };

    const onUpdated = ({ conversationId, message }: { conversationId: string; message: ChatMessage }) => {
      if (conversationId === activeId) {
        setMessages((prev) => prev.map((m) => (m.id === message.id ? message : m)));
      }
    };

    const onDeleted = ({ conversationId, messageId }: { conversationId: string; messageId: string }) => {
      if (conversationId === activeId) {
        setMessages((prev) => prev.map((m) => (m.id === messageId ? { ...m, isDeleted: true, content: 'Message deleted' } : m)));
      }
      loadConversations();
    };

    const onReaction = ({ conversationId, messageId, reactions }: { conversationId: string; messageId: string; reactions: ChatMessage['reactions'] }) => {
      if (conversationId === activeId) {
        setMessages((prev) => prev.map((m) => (m.id === messageId ? { ...m, reactions } : m)));
      }
    };

    socket.on('message:new', onNew);
    socket.on('message:updated', onUpdated);
    socket.on('message:deleted', onDeleted);
    socket.on('message:reaction', onReaction);

    return () => {
      socket.off('message:new', onNew);
      socket.off('message:updated', onUpdated);
      socket.off('message:deleted', onDeleted);
      socket.off('message:reaction', onReaction);
    };
  }, [socket, activeId, user?.id]);

  const sendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeId || !msgText.trim()) return;
    sendTypingStop(activeId);

    try {
      if (editingMsg) {
        await apiFetch(`/api/messages/messages/${editingMsg.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ content: msgText }),
        });
        setEditingMsg(null);
        setMsgText('');
        return;
      }

      const res = await apiFetch<{ message: ChatMessage }>(`/api/messages/conversations/${activeId}/messages`, {
        method: 'POST',
        body: JSON.stringify({
          content: msgText,
          replyToId: replyTo?.id,
        }),
      });
      setMessages((prev) => (prev.some((m) => m.id === res.message.id) ? prev : [...prev, res.message]));
      setMsgText('');
      setReplyTo(null);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to send message.');
    }
  };

  const uploadAttachment = async (file: File, kind: 'media' | 'document' | 'voice', durationSec = 0) => {
    if (!activeId) return;
    const form = new FormData();
    form.append('file', file);
    if (durationSec) form.append('durationSec', String(durationSec));
    try {
      const res = await apiFetch<{ message: ChatMessage }>(
        `/api/messages/conversations/${activeId}/attachments?kind=${kind}`,
        { method: 'POST', body: form }
      );
      setMessages((prev) => (prev.some((m) => m.id === res.message.id) ? prev : [...prev, res.message]));
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Upload failed.');
    }
  };

  const toggleVoiceRecording = async () => {
    if (recording) {
      mediaRecorderRef.current?.stop();
      setRecording(false);
      return;
    }
    if (typeof MediaRecorder === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      onToast('Voice recording is not supported in this browser.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mr = new MediaRecorder(stream);
      audioChunksRef.current = [];
      recordingStartedAtRef.current = Date.now();
      mr.ondataavailable = (ev) => audioChunksRef.current.push(ev.data);
      mr.onstop = () => {
        const durationSec = Math.max(1, Math.round((Date.now() - recordingStartedAtRef.current) / 1000));
        const blob = new Blob(audioChunksRef.current, { type: 'audio/webm' });
        const file = new File([blob], `voice-${Date.now()}.webm`, { type: 'audio/webm' });
        uploadAttachment(file, 'voice', durationSec);
        stream.getTracks().forEach((t) => t.stop());
      };
      mr.start();
      mediaRecorderRef.current = mr;
      setRecording(true);
    } catch {
      onToast('Microphone access unavailable in this browser.');
    }
  };

  const openNewChatModal = async () => {
    setNewChatOpen(true);
    try {
      const res = await apiFetch<{ users: SimpleUser[] }>('/api/explore');
      setPeopleList(res.users.filter((u) => u.id !== user?.id));
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to load people.');
    }
  };

  const createConversation = async (targetId?: string) => {
    try {
      if (newChatMode === 'invite') {
        const res = await apiFetch<{ conversationId: string }>(`/api/messages/join/${encodeURIComponent(inviteCodeInput.trim())}`, {
          method: 'POST',
        });
        setActiveId(res.conversationId);
        setNewChatOpen(false);
        loadConversations();
        return;
      }
      const res = await apiFetch<{ conversationId: string }>('/api/messages/conversations', {
        method: 'POST',
        body: JSON.stringify(
          newChatMode === 'dm'
            ? { isGroup: false, targetUserId: targetId }
            : { isGroup: true, title: groupTitle || 'New Group', memberIds: selectedMembers }
        ),
      });
      setNewChatOpen(false);
      setGroupTitle('');
      setSelectedMembers([]);
      await loadConversations();
      setActiveId(res.conversationId);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to start conversation.');
    }
  };

  const sendPoll = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeId || !pollQuestion.trim()) return;
    try {
      await apiFetch(`/api/messages/conversations/${activeId}/messages`, {
        method: 'POST',
        body: JSON.stringify({
          msgType: 'POLL',
          content: pollQuestion,
          pollQuestion,
          pollOptions: [pollOpt1 || 'Option A', pollOpt2 || 'Option B'],
        }),
      });
      setPollOpen(false);
      setPollQuestion('');
      setPollOpt1('');
      setPollOpt2('');
      loadMessages(activeId);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to create poll.');
    }
  };

  const votePoll = async (messageId: string, optionId: string) => {
    try {
      const res = await apiFetch<{ message: ChatMessage }>(`/api/messages/messages/${messageId}/poll-vote`, {
        method: 'POST',
        body: JSON.stringify({ optionId }),
      });
      setMessages((prev) => prev.map((m) => (m.id === messageId ? res.message : m)));
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to submit vote.');
    }
  };

  const togglePinMsg = async (messageId: string) => {
    try {
      await apiFetch(`/api/messages/messages/${messageId}/pin`, { method: 'POST' });
      if (activeId) loadMessages(activeId);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to update pin.');
    }
  };

  const reactMsg = async (messageId: string, emoji: string) => {
    try {
      await apiFetch(`/api/messages/messages/${messageId}/react`, {
        method: 'POST',
        body: JSON.stringify({ emoji }),
      });
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to react to message.');
    }
  };

  const deleteMsg = async (messageId: string) => {
    try {
      await apiFetch(`/api/messages/messages/${messageId}`, { method: 'DELETE' });
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to delete message.');
    }
  };

  const forwardToConversation = async (targetConvId: string) => {
    if (!forwardMsg) return;
    try {
      await apiFetch(`/api/messages/conversations/${targetConvId}/messages`, {
        method: 'POST',
        body: JSON.stringify({ content: forwardMsg.content, forwardedFromId: forwardMsg.id }),
      });
      setForwardMsg(null);
      onToast('Message forwarded.');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to forward message.');
    }
  };

  const updateChatPref = async (patch: Record<string, unknown>) => {
    if (!activeId) return;
    try {
      await apiFetch(`/api/messages/conversations/${activeId}/preferences`, {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
      loadConversations();
      onToast('Chat preferences updated.');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to update chat preferences.');
    }
  };

  const loadCallHistory = async () => {
    setCallHistoryOpen(true);
    try {
      const res = await apiFetch<{ calls: any[] }>('/api/messages/calls/history');
      setCallHistory(res.calls);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to load call history.');
    }
  };

  const getMessageQuotePreview = (msg: { content: string; msgType?: string }) => {
    if (msg.content?.trim()) return msg.content;
    if (msg.msgType === 'VOICE') return '[Voice note]';
    if (msg.msgType === 'IMAGE') return '[Image]';
    if (msg.msgType === 'VIDEO') return '[Video]';
    if (msg.msgType === 'DOCUMENT') return '[Document]';
    if (msg.msgType === 'POLL') return '[Poll]';
    return 'Attachment';
  };

  const handleQuoteReply = (msg: ChatMessage) => {
    if (msg.isDeleted) return;
    setEditingMsg(null);
    setReplyTo(msg);
    setTimeout(() => composerInputRef.current?.focus(), 0);
  };

  const pinnedMessages = messages.filter((m) => m.isPinned && !m.isDeleted);
  const peerMember = activeConv && !activeConv.isGroup ? activeConv.members.find((m) => m.userId !== user?.id) : null;
  const peerOnline = peerMember ? onlineMap[peerMember.userId] ?? peerMember.isOnline : false;

  return (
    <div className="h-[calc(100vh-108px)] lg:h-screen flex flex-col lg:flex-row overflow-hidden">
      {/* Left Conversations List */}
      <aside className={`${activeId ? 'hidden lg:flex' : 'flex'} w-full lg:w-80 xl:w-96 shrink-0 flex-col border-r border-[var(--border-hairline)] glass-panel h-full`}>
        <div className="p-4 space-y-3 border-b border-[var(--border-hairline)]">
          <div className="flex items-center justify-between gap-2">
            <h1 className="font-display text-xl font-bold flex items-center gap-2">
              <MessageSquare className="w-5 h-5 text-[#B9A6FF]" />
              <span>Messages</span>
              {totalUnread > 0 && (
                <span
                  aria-label={`${totalUnread} total unread messages`}
                  className="font-mono text-[10px] font-bold px-2 py-0.5 rounded-full bg-gradient-to-r from-[#6C4CE3] to-[#8CCBFF] text-white"
                >
                  {totalUnread > 99 ? '99+' : totalUnread}
                </span>
              )}
            </h1>
            <div className="flex items-center gap-1.5">
              <button type="button" onClick={loadCallHistory} title="Call history" aria-label="Call history" className="w-9 h-9 rounded-xl clay-secondary flex items-center justify-center">
                <Phone className="w-4 h-4" />
              </button>
              <button type="button" onClick={openNewChatModal} title="New chat" aria-label="New chat" className="w-9 h-9 rounded-xl clay-button flex items-center justify-center">
                <Plus className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="relative">
            <Search className="w-4 h-4 text-[var(--text-secondary)] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={convSearch}
              onChange={(e) => setConvSearch(e.target.value)}
              placeholder="Search conversations..."
              className="w-full pl-9 pr-3 py-2 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-hairline)] text-xs"
            />
          </div>

          <div className="flex items-center gap-1 p-1 rounded-xl bg-[var(--bg-surface-elevated)]">
            {([
              { id: 'all', label: 'All', icon: <Inbox className="w-3 h-3" /> },
              { id: 'unread', label: totalUnread > 0 ? `Unread (${totalUnread > 99 ? '99+' : totalUnread})` : 'Unread', icon: <Mail className="w-3 h-3" /> },
              { id: 'requests', label: 'Requests', icon: <UserPlus className="w-3 h-3" /> },
              { id: 'archived', label: 'Archived', icon: <Archive className="w-3 h-3" /> },
            ] as const).map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setFilter(f.id)}
                className={`flex-1 py-1 rounded-lg text-[11px] font-semibold flex items-center justify-center gap-1 ${
                  filter === f.id ? 'clay-button' : 'text-[var(--text-secondary)]'
                }`}
              >
                {f.icon}
                <span>{f.label}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-[var(--border-hairline)]">
          {conversations.length === 0 ? (
            <div className="p-8 text-center text-xs text-[var(--text-secondary)] space-y-2.5">
              <MessageSquare className="w-8 h-8 text-[#B9A6FF] mx-auto opacity-80" />
              <p>No conversations here yet.</p>
              <button type="button" onClick={openNewChatModal} className="px-4 py-2 rounded-xl clay-button text-xs font-semibold inline-flex items-center gap-1.5">
                <Plus className="w-3.5 h-3.5" /> Start a Chat
              </button>
            </div>
          ) : (
            conversations.map((c) => {
              const other = !c.isGroup ? c.members.find((m) => m.userId !== user?.id) : null;
              const isOnline = other ? onlineMap[other.userId] ?? other.isOnline : false;
              const hasUnread = c.unreadCount > 0;
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setActiveId(c.id)}
                  className={`w-full p-3.5 flex items-center gap-3 text-left transition-colors border-l-2 ${
                    c.id === activeId
                      ? 'bg-[#6C4CE3]/15 border-l-[#6C4CE3]'
                      : hasUnread
                      ? 'bg-[#6C4CE3]/[0.08] border-l-[#8CCBFF] hover:bg-[#6C4CE3]/15'
                      : 'border-l-transparent hover:bg-black/5 dark:hover:bg-white/5'
                  }`}
                >
                  <Avatar src={c.avatarUrl} name={c.title} size="md" isOnline={isOnline} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className={`text-sm truncate flex items-center gap-1 ${hasUnread ? 'font-bold text-[var(--text-primary)]' : 'font-semibold'}`}>
                        {c.isPinned && <Pin className="w-3 h-3 text-[#B9A6FF]" />}
                        {c.title}
                      </span>
                      {c.lastMessage && (
                        <span className={`font-mono text-[10px] shrink-0 ${hasUnread ? 'text-[#8CCBFF] font-semibold' : 'text-[var(--text-secondary)]'}`}>
                          {formatRelativeTime(c.lastMessage.createdAt)}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center justify-between gap-2 mt-0.5">
                      {(() => {
                        const convTypingText = getTypingIndicatorText(c.id);
                        return convTypingText ? (
                          <p className="text-xs text-[#8CCBFF] font-medium truncate">{convTypingText}</p>
                        ) : (
                          <p className={`text-xs truncate ${hasUnread ? 'font-semibold text-[var(--text-primary)]' : 'text-[var(--text-secondary)]'}`}>
                            {c.lastMessage ? c.lastMessage.content || c.lastMessage.msgType : 'No messages yet'}
                          </p>
                        );
                      })()}
                      {hasUnread && (
                        <span
                          data-testid={`unread-badge-${c.id}`}
                          aria-label={`${c.unreadCount} unread message${c.unreadCount === 1 ? '' : 's'}`}
                          className="font-mono text-[10px] font-bold min-w-[20px] h-5 px-1.5 rounded-full bg-gradient-to-r from-[#6C4CE3] to-[#8CCBFF] text-white shadow-[0_2px_10px_rgba(108,76,227,0.45)] inline-flex items-center justify-center shrink-0"
                        >
                          {c.unreadCount > 99 ? '99+' : c.unreadCount}
                        </span>
                      )}
                    </div>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </aside>

      {/* Right Active Conversation Thread */}
      <section className={`${activeId ? 'flex' : 'hidden lg:flex'} flex-1 flex-col h-full min-w-0 bg-[var(--bg-canvas)]`}>
        {!activeConv ? (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-3">
            <Users className="w-10 h-10 text-[#B9A6FF]" />
            <p className="font-display text-lg font-bold">Select a conversation</p>
            <p className="text-sm text-[var(--text-secondary)] max-w-sm">
              Message anyone 1-on-1, start a group chat with polls, share files and voice notes, or start a live WebRTC call.
            </p>
          </div>
        ) : (
          <>
            {/* Thread Header */}
            <header className="glass-panel px-4 py-3 flex items-center justify-between gap-3 border-b border-[var(--border-hairline)]">
              <div className="flex items-center gap-3 min-w-0">
                <button
                  type="button"
                  onClick={() => setActiveId(null)}
                  className="lg:hidden px-2.5 py-1.5 rounded-xl clay-secondary text-xs font-semibold flex items-center gap-1"
                >
                  <ArrowLeft className="w-3.5 h-3.5" /> Back
                </button>
                <Avatar src={activeConv.avatarUrl} name={activeConv.title} size="sm" isOnline={peerOnline} />
                <div className="min-w-0">
                  <p className="font-display font-bold text-sm truncate">{activeConv.title}</p>
                  <p className="text-[11px] text-[var(--text-secondary)] truncate">
                    {activeTypingText ? (
                      <span className="text-[#8CCBFF] font-medium">{activeTypingText}</span>
                    ) : activeConv.isGroup ? (
                      `${activeConv.members.length} members`
                    ) : peerOnline ? (
                      'Online'
                    ) : peerMember?.lastActiveAt ? (
                      `Last seen ${formatRelativeTime(peerMember.lastActiveAt)} ago`
                    ) : (
                      'Offline'
                    )}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <input
                  type="search"
                  value={msgSearch}
                  onChange={(e) => setMsgSearch(e.target.value)}
                  placeholder="Find in chat..."
                  className="hidden sm:block w-36 px-2.5 py-1.5 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-hairline)] text-xs"
                />
                {peerMember && (
                  <>
                    <button
                      type="button"
                      onClick={() =>
                        startOutgoingCall({
                          conversationId: activeConv.id,
                          callType: 'VOICE',
                          peerUserId: peerMember.userId,
                          peerName: peerMember.displayName,
                          peerAvatar: peerMember.avatarUrl,
                        })
                      }
                      title="Voice Call"
                      aria-label="Voice Call"
                      className="w-9 h-9 rounded-xl clay-secondary flex items-center justify-center"
                    >
                      <Phone className="w-4 h-4 text-[#8CCBFF]" />
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        startOutgoingCall({
                          conversationId: activeConv.id,
                          callType: 'VIDEO',
                          peerUserId: peerMember.userId,
                          peerName: peerMember.displayName,
                          peerAvatar: peerMember.avatarUrl,
                        })
                      }
                      title="Video Call"
                      aria-label="Video Call"
                      className="w-9 h-9 rounded-xl clay-secondary flex items-center justify-center"
                    >
                      <Video className="w-4 h-4 text-[#B9A6FF]" />
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={() => setInfoOpen(true)}
                  className="px-3 py-1.5 rounded-xl clay-secondary text-xs font-semibold flex items-center gap-1.5"
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" /> Options
                </button>
              </div>
            </header>

            {/* Pinned Message Banner */}
            {pinnedMessages.length > 0 && (
              <div className="px-4 py-2 bg-[#6C4CE3]/10 border-b border-[var(--border-hairline)] flex items-center justify-between text-xs">
                <span className="truncate flex items-center gap-2">
                  <Pin className="w-3.5 h-3.5 text-[#B9A6FF] shrink-0" />
                  <strong>Pinned:</strong> {pinnedMessages[pinnedMessages.length - 1].content}
                </span>
              </div>
            )}

            {/* Message Feed */}
            <div className="flex-1 overflow-y-auto overflow-x-hidden p-4 space-y-3">
              {messages.map((m) => {
                const mine = m.senderId === user?.id;
                if (m.msgType === 'SYSTEM') {
                  return (
                    <div key={m.id} className="text-center text-xs text-[var(--text-secondary)] py-1">
                      {m.content}
                    </div>
                  );
                }

                const poll = m.pollDataJson
                  ? safeJsonParse<{ question: string; options: { id: string; label: string; voterIds: string[] }[] } | null>(
                      m.pollDataJson,
                      null
                    )
                  : null;

                return (
                  <div key={m.id} className={`flex flex-col ${mine ? 'items-end' : 'items-start'} group`}>
                    <SwipeReplyBubble
                      disabled={m.isDeleted}
                      direction={mine ? 'left' : 'right'}
                      onReply={() => handleQuoteReply(m)}
                      style={mine ? { background: activeConv.themeColor || '#6C4CE3' } : undefined}
                      className={`max-w-[78%] sm:max-w-[65%] rounded-2xl px-4 py-2.5 space-y-1.5 ${
                        mine ? 'text-white' : 'clay-surface'
                      }`}
                    >
                      {!mine && activeConv.isGroup && (
                        <p className="text-[11px] font-semibold text-[#8CCBFF]">
                          {m.sender.profile?.displayName || m.sender.username}
                        </p>
                      )}

                      {m.replyTo && (
                        <div className="px-2.5 py-1.5 rounded-xl bg-black/20 text-[11px] opacity-85">
                          <span className="font-semibold">@{m.replyTo.sender.username}: </span>
                          <span className="truncate">{getMessageQuotePreview(m.replyTo)}</span>
                        </div>
                      )}

                      {m.forwardedFromId && (
                        <p className="text-[10px] italic opacity-75">Forwarded</p>
                      )}

                      {/* Attachments */}
                      {m.attachments.map((att) => (
                        <div key={att.id} className="pt-1">
                          {att.mimeType.startsWith('image/') ? (
                            <MediaImage
                              src={mediaUrl(att.url)}
                              alt={att.fileName}
                              className="rounded-xl max-h-60 object-cover"
                              fallbackClassName="rounded-xl h-40 w-48"
                            />
                          ) : att.mimeType.startsWith('video/') ? (
                            <video src={mediaUrl(att.url)} controls className="rounded-xl max-h-60" />
                          ) : att.mimeType.startsWith('audio/') ? (
                            <audio src={mediaUrl(att.url)} controls className="max-w-full" />
                          ) : (
                            <a
                              href={mediaUrl(att.url)}
                              download={att.fileName}
                              className="flex items-center gap-2 p-2 rounded-xl bg-black/20 text-xs underline"
                            >
                              <FileText className="w-4 h-4" />
                              <span>{att.fileName}</span>
                              <span className="font-mono text-[10px]">({formatBytes(att.fileSize)})</span>
                            </a>
                          )}
                        </div>
                      ))}

                      {poll ? (
                        <div className="space-y-2 min-w-[210px]">
                          <p className="font-semibold text-sm">{poll.question}</p>
                          {poll.options.map((opt) => (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() => votePoll(m.id, opt.id)}
                              className="w-full px-3 py-1.5 rounded-xl bg-black/20 hover:bg-black/30 flex items-center justify-between text-xs"
                            >
                              <span>{opt.label}</span>
                              <span className="font-mono">{opt.voterIds.length}</span>
                            </button>
                          ))}
                        </div>
                      ) : (
                        m.content && (
                          <p className={`text-sm break-words ${m.isDeleted ? 'italic opacity-70' : ''}`}>
                            {m.content}
                          </p>
                        )
                      )}

                      <div className="flex items-center justify-end gap-1.5 text-[10px] font-mono">
                        {m.isEdited && <span className="opacity-75">edited</span>}
                        <span className="opacity-75">
                          {new Date(m.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                        </span>
                        {mine &&
                          (() => {
                            const msgCreatedMs = Date.parse(m.createdAt);
                            const convReceipts = readReceiptsByConv[activeConv.id] || {};
                            const isRead = activeConv.members.some((member) => {
                              if (member.userId === user?.id) return false;
                              const memberReadMs = member.lastReadAt ? Date.parse(member.lastReadAt) : 0;
                              const liveReadMs = convReceipts[member.userId] ? Date.parse(convReceipts[member.userId]) : 0;
                              const effectiveReadMs = Math.max(
                                Number.isNaN(memberReadMs) ? 0 : memberReadMs,
                                Number.isNaN(liveReadMs) ? 0 : liveReadMs
                              );
                              return effectiveReadMs >= msgCreatedMs;
                            });
                            return isRead ? (
                              <span title="Read" aria-label="Read" className="inline-flex items-center text-[#8CCBFF]">
                                <CheckCheck className="w-3.5 h-3.5" />
                              </span>
                            ) : (
                              <span title="Sent" aria-label="Sent" className="inline-flex items-center opacity-75">
                                <Check className="w-3 h-3" />
                              </span>
                            );
                          })()}
                      </div>
                    </SwipeReplyBubble>

                    {/* Reactions & Hover Toolbar */}
                    <div className="flex items-center gap-1.5 mt-1">
                      {m.reactions.length > 0 && (
                        <div className="flex gap-1 text-xs">
                          {Object.entries(
                            m.reactions.reduce((acc, r) => {
                              acc[r.emoji] = (acc[r.emoji] || 0) + 1;
                              return acc;
                            }, {} as Record<string, number>)
                          ).map(([em, count]) => (
                            <button
                              key={em}
                              type="button"
                              onClick={() => reactMsg(m.id, em)}
                              aria-label={`Toggle ${getReactionLabel(em)} reaction`}
                              className="px-1.5 py-0.5 rounded-lg clay-secondary text-[11px] flex items-center gap-1"
                            >
                              <ReactionIcon reaction={em} className="w-3.5 h-3.5" />
                              <span className="font-mono">{count}</span>
                            </button>
                          ))}
                        </div>
                      )}

                      {!m.isDeleted && (
                        <div className="opacity-100 sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100 transition-opacity flex items-center gap-1 text-[var(--text-secondary)]">
                          <button
                            type="button"
                            onClick={() => reactMsg(m.id, 'heart')}
                            aria-label="Love reaction"
                            className="p-1 hover:text-rose-400"
                          >
                            <ReactionIcon reaction="heart" className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => reactMsg(m.id, 'like')}
                            aria-label="Thumbs up reaction"
                            className="p-1 hover:text-sky-400"
                          >
                            <ReactionIcon reaction="like" className="w-3.5 h-3.5" />
                          </button>
                          <button type="button" onClick={() => handleQuoteReply(m)} title="Reply" aria-label="Reply" className="p-1"><Reply className="w-3.5 h-3.5" /></button>
                          <button type="button" onClick={() => setForwardMsg(m)} title="Forward" aria-label="Forward" className="p-1"><Forward className="w-3.5 h-3.5" /></button>
                          <button type="button" onClick={() => togglePinMsg(m.id)} title="Pin" aria-label="Pin" className="p-1"><Pin className="w-3.5 h-3.5" /></button>
                          {mine && (
                            <>
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingMsg(m);
                                  setMsgText(m.content);
                                }}
                                title="Edit"
                                aria-label="Edit message"
                                className="p-1"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                              </button>
                              <button type="button" onClick={() => deleteMsg(m.id)} title="Delete" aria-label="Delete message" className="p-1 hover:text-rose-400">
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
              {activeTypingText && (
                <div className="flex items-start" aria-live="polite">
                  <div className="clay-surface rounded-2xl px-4 py-2.5 flex items-center gap-2.5 text-xs text-[var(--text-secondary)]">
                    <span className="flex items-center gap-1" aria-hidden="true">
                      <span className="w-1.5 h-1.5 rounded-full bg-[#8CCBFF] animate-bounce [animation-delay:-0.24s]" />
                      <span className="w-1.5 h-1.5 rounded-full bg-[#B9A6FF] animate-bounce [animation-delay:-0.12s]" />
                      <span className="w-1.5 h-1.5 rounded-full bg-[#8CCBFF] animate-bounce" />
                    </span>
                    <span className="text-[#8CCBFF] font-medium">{activeTypingText}</span>
                  </div>
                </div>
              )}
              <div ref={bottomRef} />
            </div>

            {/* Reply / Edit Banner */}
            {(replyTo || editingMsg) && (
              <div
                data-testid="reply-edit-banner"
                className="px-4 py-2 bg-[var(--bg-surface-elevated)] border-t border-[var(--border-hairline)] flex items-center justify-between gap-3 text-xs"
              >
                <span className="truncate flex items-center gap-2 min-w-0">
                  {editingMsg ? (
                    <>
                      <Edit3 className="w-3.5 h-3.5 text-[#B9A6FF] shrink-0" />
                      <span className="truncate">Editing: {editingMsg.content}</span>
                    </>
                  ) : (
                    <>
                      <Reply className="w-3.5 h-3.5 text-[#8CCBFF] shrink-0" />
                      <span className="truncate">
                        Replying to <strong>@{replyTo?.sender.username}</strong>: {replyTo ? getMessageQuotePreview(replyTo) : ''}
                      </span>
                    </>
                  )}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    if (editingMsg) {
                      setMsgText('');
                      if (activeId) sendTypingStop(activeId);
                    }
                    setReplyTo(null);
                    setEditingMsg(null);
                  }}
                  className="text-rose-400 font-semibold flex items-center gap-1 shrink-0"
                >
                  <X className="w-3.5 h-3.5" /> Cancel
                </button>
              </div>
            )}

            {/* Composer Bar */}
            <form onSubmit={sendMessage} className="glass-panel p-3 border-t border-[var(--border-hairline)] flex items-center gap-2">
              <label title="Attach image, video, or document" className="w-10 h-10 rounded-xl clay-secondary flex items-center justify-center cursor-pointer shrink-0">
                <Paperclip className="w-4 h-4" />
                <input
                  type="file"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) {
                      const kind = f.type.startsWith('image/') || f.type.startsWith('video/') ? 'media' : 'document';
                      uploadAttachment(f, kind);
                    }
                    e.target.value = '';
                  }}
                />
              </label>

              <button
                type="button"
                onClick={toggleVoiceRecording}
                title={recording ? 'Stop recording' : 'Record voice note'}
                className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                  recording ? 'bg-rose-500 text-white' : 'clay-secondary'
                }`}
              >
                {recording ? <Square className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
              </button>

              {activeConv.isGroup && (
                <button
                  type="button"
                  onClick={() => setPollOpen(true)}
                  title="Create group poll"
                  className="w-10 h-10 rounded-xl clay-secondary flex items-center justify-center shrink-0"
                >
                  <BarChart2 className="w-4 h-4" />
                </button>
              )}

              <input
                ref={composerInputRef}
                type="text"
                value={msgText}
                onChange={(e) => {
                  const val = e.target.value;
                  setMsgText(val);
                  if (val.trim()) {
                    sendTypingStart(activeConv.id);
                  } else {
                    sendTypingStop(activeConv.id);
                  }
                }}
                onBlur={() => sendTypingStop(activeConv.id)}
                placeholder="Write a message..."
                className="flex-1 px-4 py-2.5 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-hairline)] text-sm focus:outline-none focus:ring-2 focus:ring-[#6C4CE3]"
              />

              <button type="submit" disabled={!msgText.trim()} className="w-10 h-10 rounded-xl clay-button flex items-center justify-center shrink-0">
                <Send className="w-4 h-4" />
              </button>
            </form>
          </>
        )}
      </section>

      {/* New Chat / Group / Join Modal */}
      <GlassModal
        open={newChatOpen}
        onClose={() => setNewChatOpen(false)}
        title="Start Conversation"
        titleIcon={<MessageSquare className="w-4 h-4 text-[#B9A6FF]" />}
      >
        <div className="space-y-4">
          <div className="flex p-1 rounded-xl bg-[var(--bg-surface-elevated)]">
            {([
              { id: 'dm', label: 'Direct Message', icon: <User className="w-3.5 h-3.5" /> },
              { id: 'group', label: 'New Group', icon: <Users className="w-3.5 h-3.5" /> },
              { id: 'invite', label: 'Join Invite', icon: <Link2 className="w-3.5 h-3.5" /> },
            ] as const).map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => setNewChatMode(m.id)}
                className={`flex-1 py-1.5 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 ${
                  newChatMode === m.id ? 'clay-button' : 'text-[var(--text-secondary)]'
                }`}
              >
                {m.icon}
                <span>{m.label}</span>
              </button>
            ))}
          </div>

          {newChatMode === 'dm' && (
            <div className="space-y-2 max-h-64 overflow-y-auto">
              {peopleList.map((u) => (
                <button
                  key={u.id}
                  type="button"
                  onClick={() => createConversation(u.id)}
                  className="w-full p-2.5 rounded-xl clay-secondary flex items-center gap-3 text-left"
                >
                  <Avatar src={u.avatarUrl} name={u.displayName} size="sm" />
                  <div>
                    <p className="text-sm font-semibold">{u.displayName}</p>
                    <p className="text-xs text-[var(--text-secondary)]">@{u.username}</p>
                  </div>
                </button>
              ))}
            </div>
          )}

          {newChatMode === 'group' && (
            <div className="space-y-3">
              <input
                type="text"
                value={groupTitle}
                onChange={(e) => setGroupTitle(e.target.value)}
                placeholder="Group name..."
                className="w-full px-3.5 py-2 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-hairline)] text-sm"
              />
              <div className="space-y-1.5 max-h-48 overflow-y-auto">
                {peopleList.map((u) => {
                  const picked = selectedMembers.includes(u.id);
                  return (
                    <button
                      key={u.id}
                      type="button"
                      onClick={() =>
                        setSelectedMembers((prev) => (picked ? prev.filter((x) => x !== u.id) : [...prev, u.id]))
                      }
                      className={`w-full p-2 rounded-xl border text-left flex items-center justify-between text-xs ${
                        picked ? 'border-[#6C4CE3] bg-[#6C4CE3]/15' : 'border-[var(--border-hairline)]'
                      }`}
                    >
                      <span>{u.displayName} (@{u.username})</span>
                      <span className="flex items-center gap-1 font-semibold">
                        {picked ? <Check className="w-3.5 h-3.5 text-[#B9A6FF]" /> : <Plus className="w-3.5 h-3.5" />}
                        <span>{picked ? 'Selected' : 'Add'}</span>
                      </span>
                    </button>
                  );
                })}
              </div>
              <button
                type="button"
                onClick={() => createConversation()}
                className="w-full py-2.5 rounded-xl clay-button text-xs font-semibold flex items-center justify-center gap-1.5"
              >
                <Users className="w-3.5 h-3.5" /> Create Group Chat
              </button>
            </div>
          )}

          {newChatMode === 'invite' && (
            <div className="space-y-3">
              <input
                type="text"
                value={inviteCodeInput}
                onChange={(e) => setInviteCodeInput(e.target.value)}
                placeholder="Enter group invite code"
                className="w-full px-3.5 py-2 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-hairline)] text-sm"
              />
              <button
                type="button"
                onClick={() => createConversation()}
                className="w-full py-2.5 rounded-xl clay-button text-xs font-semibold flex items-center justify-center gap-1.5"
              >
                <Link2 className="w-3.5 h-3.5" /> Join Group
              </button>
            </div>
          )}
        </div>
      </GlassModal>

      {/* Poll Modal */}
      <GlassModal
        open={pollOpen}
        onClose={() => setPollOpen(false)}
        title="Create Group Poll"
        titleIcon={<BarChart2 className="w-4 h-4 text-[#B9A6FF]" />}
      >
        <form onSubmit={sendPoll} className="space-y-3">
          <input
            type="text"
            required
            value={pollQuestion}
            onChange={(e) => setPollQuestion(e.target.value)}
            placeholder="Ask a question..."
            className="w-full px-3.5 py-2 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-hairline)] text-sm"
          />
          <input
            type="text"
            required
            value={pollOpt1}
            onChange={(e) => setPollOpt1(e.target.value)}
            placeholder="Option 1"
            className="w-full px-3.5 py-2 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-hairline)] text-sm"
          />
          <input
            type="text"
            required
            value={pollOpt2}
            onChange={(e) => setPollOpt2(e.target.value)}
            placeholder="Option 2"
            className="w-full px-3.5 py-2 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-hairline)] text-sm"
          />
          <button type="submit" className="w-full py-2.5 rounded-xl clay-button text-xs font-semibold flex items-center justify-center gap-1.5">
            <Send className="w-3.5 h-3.5" /> Send Poll
          </button>
        </form>
      </GlassModal>

      {/* Forward Message Modal */}
      <GlassModal
        open={Boolean(forwardMsg)}
        onClose={() => setForwardMsg(null)}
        title="Forward Message"
        titleIcon={<Forward className="w-4 h-4 text-[#B9A6FF]" />}
      >
        <div className="space-y-2 max-h-64 overflow-y-auto">
          {conversations.map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => forwardToConversation(c.id)}
              className="w-full p-3 rounded-xl clay-secondary text-left flex items-center justify-between text-sm"
            >
              <span>{c.title}</span>
              <Send className="w-4 h-4 text-[#B9A6FF]" />
            </button>
          ))}
        </div>
      </GlassModal>

      {/* Chat Options & Preferences Modal */}
      {activeConv && (
        <GlassModal
          open={infoOpen}
          onClose={() => setInfoOpen(false)}
          title={activeConv.title}
          titleIcon={<SlidersHorizontal className="w-4 h-4 text-[#B9A6FF]" />}
        >
          <div className="space-y-4">
            {activeConv.inviteCode && (
              <div className="p-3 rounded-xl bg-[var(--bg-surface-elevated)] text-xs flex items-center justify-between">
                <span>Invite code: <strong className="font-mono">{activeConv.inviteCode}</strong></span>
                <button
                  type="button"
                  onClick={async () => {
                    const ok = await copyToClipboard(activeConv.inviteCode || '');
                    onToast(ok ? 'Invite code copied!' : 'Unable to copy invite code.');
                  }}
                  className="text-[#8CCBFF] font-semibold flex items-center gap-1"
                >
                  <Copy className="w-3.5 h-3.5" /> Copy
                </button>
              </div>
            )}

            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => updateChatPref({ isPinned: !activeConv.isPinned })}
                className="p-2.5 rounded-xl clay-secondary text-xs font-semibold flex flex-col items-center gap-1"
              >
                <Pin className="w-4 h-4" /> {activeConv.isPinned ? 'Unpin' : 'Pin'}
              </button>
              <button
                type="button"
                onClick={() => updateChatPref({ isMuted: !activeConv.isMuted })}
                className="p-2.5 rounded-xl clay-secondary text-xs font-semibold flex flex-col items-center gap-1"
              >
                <VolumeX className="w-4 h-4" /> {activeConv.isMuted ? 'Unmute' : 'Mute'}
              </button>
              <button
                type="button"
                onClick={() => updateChatPref({ isArchived: !activeConv.isArchived })}
                className="p-2.5 rounded-xl clay-secondary text-xs font-semibold flex flex-col items-center gap-1"
              >
                <Archive className="w-4 h-4" /> {activeConv.isArchived ? 'Unarchive' : 'Archive'}
              </button>
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1.5">Chat Theme Accent</label>
              <div className="flex gap-2">
                {['#6C4CE3', '#3B82F6', '#EC4899', '#10B981'].map((hex) => (
                  <button
                    key={hex}
                    type="button"
                    onClick={() => updateChatPref({ themeColor: hex })}
                    style={{ background: hex }}
                    className={`w-8 h-8 rounded-full border-2 ${activeConv.themeColor === hex ? 'border-white' : 'border-transparent'}`}
                  />
                ))}
              </div>
            </div>

            <div>
              <label className="flex items-center gap-1.5 text-xs font-semibold mb-1.5">
                <Clock className="w-3.5 h-3.5 text-[#8CCBFF]" /> Disappearing Messages
              </label>
              <select
                value={activeConv.disappearingTtlSec || 0}
                onChange={(e) => updateChatPref({ disappearingTtlSec: Number(e.target.value) || null })}
                className="w-full px-3 py-2 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-hairline)] text-xs"
              >
                <option value={0}>Off</option>
                <option value={60}>60 seconds</option>
                <option value={86400}>24 hours</option>
              </select>
            </div>

            <div className="space-y-2">
              <p className="text-xs font-semibold flex items-center gap-1.5">
                <Users className="w-3.5 h-3.5 text-[#B9A6FF]" /> Members ({activeConv.members.length})
              </p>
              <div className="space-y-1.5 max-h-40 overflow-y-auto">
                {activeConv.members.map((m) => (
                  <div key={m.userId} className="flex items-center justify-between text-xs p-2 rounded-xl bg-[var(--bg-surface-elevated)]">
                    <span>{m.displayName} (@{m.username})</span>
                    <span className="font-mono text-[10px] text-[var(--text-secondary)]">{m.role.toLowerCase()}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </GlassModal>
      )}

      {/* Call History Modal */}
      <GlassModal
        open={callHistoryOpen}
        onClose={() => setCallHistoryOpen(false)}
        title="Call History"
        titleIcon={<Phone className="w-4 h-4 text-[#8CCBFF]" />}
      >
        <div className="space-y-2 max-h-80 overflow-y-auto">
          {callHistory.length === 0 ? (
            <p className="text-xs text-[var(--text-secondary)]">No recent voice or video calls.</p>
          ) : (
            callHistory.map((c) => (
              <div key={c.id} className="p-3 rounded-xl clay-secondary flex items-center justify-between text-xs">
                <div className="flex items-center gap-2.5">
                  {c.callType === 'VIDEO' ? (
                    <Video className="w-4 h-4 text-[#B9A6FF] shrink-0" />
                  ) : (
                    <Phone className="w-4 h-4 text-[#8CCBFF] shrink-0" />
                  )}
                  <div>
                    <p className="font-semibold">{c.conversation?.title || c.caller?.username}</p>
                    <p className="text-[var(--text-secondary)] font-mono">
                      {c.callType.toLowerCase()} · {c.status.toLowerCase()} · {c.durationSec}s
                    </p>
                  </div>
                </div>
                <span className="font-mono text-[var(--text-secondary)] flex items-center gap-1">
                  <Clock className="w-3 h-3" /> {formatRelativeTime(c.startedAt)}
                </span>
              </div>
            ))
          )}
        </div>
      </GlassModal>
    </div>
  );
}
