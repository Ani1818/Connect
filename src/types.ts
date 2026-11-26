export interface UserProfile {
  id: string;
  userId: string;
  displayName: string;
  bio: string;
  website: string;
  location: string;
  avatarUrl: string;
  coverUrl: string;
  isPrivate: boolean;
  onboardingDone: boolean;
}

export interface UserSettings {
  id: string;
  userId: string;
  theme: 'dark' | 'light' | 'system';
  accentColor: string;
  showOnlineStatus: boolean;
  showLastSeen: boolean;
  allowMessagesFrom: 'everyone' | 'followers' | 'nobody';
  allowCommentsFrom: 'everyone' | 'followers' | 'nobody';
  allowMentionsFrom: 'everyone' | 'followers' | 'nobody';
  storyAudienceDefault: 'PUBLIC' | 'FOLLOWERS' | 'CLOSE_FRIENDS';
  pushNotifications: boolean;
  emailNotifications: boolean;
  reducedMotion: boolean;
}

export interface CurrentUser {
  id: string;
  username: string;
  email: string | null;
  phone: string | null;
  role: 'USER' | 'CREATOR' | 'MODERATOR' | 'ADMIN';
  isVerified: boolean;
  isEmailVerified: boolean;
  twoFactorEnabled: boolean;
  mustChangePassword?: boolean;
  isDevAccount?: boolean;
  isOnline: boolean;
  lastActiveAt: string;
  createdAt: string;
  profile: UserProfile | null;
  settings: UserSettings | null;
  counts: {
    followers: number;
    following: number;
    posts: number;
  };
  unreadNotifications: number;
  unreadMessages?: number;
  pendingFollowRequests: number;
}

export interface AuthorSummary {
  id: string;
  username: string;
  isVerified?: boolean;
  displayName: string;
  avatarUrl: string;
}

export interface PostMediaItem {
  id: string;
  mediaType: 'IMAGE' | 'VIDEO';
  url: string;
  thumbnailUrl: string;
  orderIndex: number;
}

export interface CommentItem {
  id: string;
  postId: string;
  authorId: string;
  parentId: string | null;
  content: string;
  reactionsJson: string;
  createdAt: string;
  author: {
    id: string;
    username: string;
    isVerified?: boolean;
    profile?: { displayName: string; avatarUrl: string } | null;
  };
  replies?: CommentItem[];
}

export interface PostItem {
  id: string;
  caption: string;
  location: string;
  audience: string;
  isPinned: boolean;
  viewsCount: number;
  sharesCount?: number;
  createdAt: string;
  updatedAt: string;
  author: AuthorSummary;
  collaborator?: AuthorSummary | null;
  media: PostMediaItem[];
  comments: CommentItem[];
  counts: {
    likes: number;
    comments: number;
    reposts: number;
  };
  likedByMe: boolean;
  savedByMe: boolean;
  repostedByMe: boolean;
}

export interface StoryItem {
  id: string;
  mediaType: 'IMAGE' | 'VIDEO' | 'TEXT';
  mediaUrl: string;
  textContent: string;
  bgGradient: string;
  stickerType: 'POLL' | 'QUESTION' | 'SLIDER' | 'LINK' | 'MUSIC' | null;
  stickerData: Record<string, any>;
  audience: string;
  expiresAt: string;
  createdAt: string;
  viewedByMe: boolean;
  viewCount: number;
  viewers: {
    id: string;
    username: string;
    displayName: string;
    avatarUrl: string;
    reaction: string | null;
    viewedAt: string;
  }[];
}

export interface StoryGroup {
  author: AuthorSummary;
  items: StoryItem[];
  hasUnviewed: boolean;
}

export interface ReelItem {
  id: string;
  videoUrl: string;
  coverUrl: string;
  caption: string;
  audioTitle: string;
  hashtags: string[];
  durationSec: number;
  viewsCount: number;
  sharesCount: number;
  createdAt: string;
  author: AuthorSummary;
  comments: {
    id: string;
    content: string;
    createdAt: string;
    author: { id: string; username: string; profile?: { displayName: string; avatarUrl: string } | null };
  }[];
  counts: { likes: number; comments: number; saves: number };
  likedByMe: boolean;
  savedByMe: boolean;
}

export interface ConversationSummary {
  id: string;
  isGroup: boolean;
  title: string;
  description: string;
  avatarUrl: string;
  themeColor: string;
  disappearingTtlSec: number | null;
  inviteCode: string | null;
  myRole: string;
  isMuted: boolean;
  isPinned: boolean;
  isArchived: boolean;
  isRequest: boolean;
  lastReadAt: string;
  unreadCount: number;
  lastMessage: {
    id: string;
    content: string;
    msgType: string;
    createdAt: string;
    sender: { username: string; profile?: { displayName: string } | null };
  } | null;
  members: {
    userId: string;
    role: string;
    username: string;
    displayName: string;
    avatarUrl: string;
    isOnline: boolean;
    lastActiveAt: string | null;
    lastReadAt: string;
  }[];
  updatedAt: string;
}

export interface ChatMessage {
  id: string;
  conversationId: string;
  senderId: string;
  replyToId: string | null;
  forwardedFromId: string | null;
  content: string;
  msgType: 'TEXT' | 'IMAGE' | 'VIDEO' | 'DOCUMENT' | 'VOICE' | 'POLL' | 'SYSTEM';
  pollDataJson: string | null;
  isEdited: boolean;
  isDeleted: boolean;
  isPinned: boolean;
  createdAt: string;
  sender: {
    id: string;
    username: string;
    profile?: { displayName: string; avatarUrl: string } | null;
  };
  replyTo?: {
    id: string;
    content: string;
    sender: { username: string; profile?: { displayName: string } | null };
  } | null;
  attachments: {
    id: string;
    fileName: string;
    mimeType: string;
    fileSize: number;
    url: string;
    durationSec: number;
  }[];
  reactions: {
    id: string;
    emoji: string;
    userId: string;
    user?: { id: string; username: string };
  }[];
}
