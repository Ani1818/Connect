import fs from 'fs';
import path from 'path';
import { Router, Request, Response } from 'express';
import { prisma } from '../db.js';
import { DATABASE_ROOT, resolveSafeBackupPath } from '../security.js';
import { seedDevTestAccounts } from '../seed-dev.js';

export type ChecklistStatus = 'NOT_TESTED' | 'PASSED' | 'FAILED';
export type ChecklistKind = 'automated' | 'manual';

export interface ChecklistItemDef {
  id: string;
  moduleId: string;
  moduleTitle: string;
  title: string;
  description: string;
  kind: ChecklistKind;
}

export interface ChecklistItemState extends ChecklistItemDef {
  status: ChecklistStatus;
  lastRunAt: string | null;
  durationMs: number | null;
  error: string | null;
  notes: string;
}

export interface TestRunEntry {
  id: string;
  startedAt: string;
  finishedAt: string;
  mode: string;
  totalExecuted: number;
  passed: number;
  failed: number;
  durationMs: number;
}

interface DevTestingStore {
  items: Record<
    string,
    {
      status: ChecklistStatus;
      lastRunAt: string | null;
      durationMs: number | null;
      error: string | null;
      notes: string;
    }
  >;
  history: TestRunEntry[];
}

export const CHECKLIST_DEFINITIONS: ChecklistItemDef[] = [
  // 1. Registration and login (8)
  { id: 'reg-1', moduleId: 'registration', moduleTitle: '1. Registration and login', title: 'Create a new account', description: 'Registers a fresh user account and issues an authenticated session.', kind: 'automated' },
  { id: 'reg-2', moduleId: 'registration', moduleTitle: '1. Registration and login', title: 'Validate duplicate email and username', description: 'Rejects duplicate email or username registrations with 409 Conflict.', kind: 'automated' },
  { id: 'reg-3', moduleId: 'registration', moduleTitle: '1. Registration and login', title: 'Test password requirements', description: 'Enforces minimum 8-character password policy on registration.', kind: 'automated' },
  { id: 'reg-4', moduleId: 'registration', moduleTitle: '1. Registration and login', title: 'Test login and logout', description: 'Authenticates seeded test accounts and revokes session on logout.', kind: 'automated' },
  { id: 'reg-5', moduleId: 'registration', moduleTitle: '1. Registration and login', title: 'Test incorrect password', description: 'Rejects invalid password credentials with HTTP 401.', kind: 'automated' },
  { id: 'reg-6', moduleId: 'registration', moduleTitle: '1. Registration and login', title: 'Test forgot password', description: 'Issues a reset code and updates password hash, invalidating old sessions.', kind: 'automated' },
  { id: 'reg-7', moduleId: 'registration', moduleTitle: '1. Registration and login', title: 'Test session persistence', description: 'Verifies HttpOnly cookie session persists across /api/auth/me reloads.', kind: 'automated' },
  { id: 'reg-8', moduleId: 'registration', moduleTitle: '1. Registration and login', title: 'Test account verification flow', description: 'Requests and confirms email verification code for a user account.', kind: 'automated' },

  // 2. Profile and relationships (7)
  { id: 'prof-1', moduleId: 'profile', moduleTitle: '2. Profile and relationships', title: 'Upload profile picture', description: 'Uploads an avatar image and verifies it streams back via /api/media/profiles.', kind: 'automated' },
  { id: 'prof-2', moduleId: 'profile', moduleTitle: '2. Profile and relationships', title: 'Edit username and bio', description: 'Updates username, displayName, and bio via PATCH /api/users/me/profile.', kind: 'automated' },
  { id: 'prof-3', moduleId: 'profile', moduleTitle: '2. Profile and relationships', title: 'Follow another account', description: 'Follows a public user and updates follower/following counters.', kind: 'automated' },
  { id: 'prof-4', moduleId: 'profile', moduleTitle: '2. Profile and relationships', title: 'Accept and reject follow requests', description: 'Tests follow request creation, acceptance, and rejection on private profiles.', kind: 'automated' },
  { id: 'prof-5', moduleId: 'profile', moduleTitle: '2. Profile and relationships', title: 'Unfollow an account', description: 'Toggles follow off and verifies relationship removal.', kind: 'automated' },
  { id: 'prof-6', moduleId: 'profile', moduleTitle: '2. Profile and relationships', title: 'Block, mute and restrict users', description: 'Applies and removes block, mute, and restrict controls between accounts.', kind: 'automated' },
  { id: 'prof-7', moduleId: 'profile', moduleTitle: '2. Profile and relationships', title: 'Test private profile visibility', description: 'Hides private profile posts from non-followers and exposes them after approval.', kind: 'automated' },

  // 3. Posts and feed (8)
  { id: 'post-1', moduleId: 'posts', moduleTitle: '3. Posts and feed', title: 'Create image post', description: 'Creates an image post with hashtags and verifies media retrieval.', kind: 'automated' },
  { id: 'post-2', moduleId: 'posts', moduleTitle: '3. Posts and feed', title: 'Create video post', description: 'Upload a video file from the composer and verify HTML5 video playback in browser.', kind: 'manual' },
  { id: 'post-3', moduleId: 'posts', moduleTitle: '3. Posts and feed', title: 'Edit and delete post', description: 'Updates post caption and deletes post cleanly.', kind: 'automated' },
  { id: 'post-4', moduleId: 'posts', moduleTitle: '3. Posts and feed', title: 'Like and unlike post', description: 'Toggles like state and verifies persisted like counters.', kind: 'automated' },
  { id: 'post-5', moduleId: 'posts', moduleTitle: '3. Posts and feed', title: 'Add comments and replies', description: 'Creates top-level comment and nested reply under a post.', kind: 'automated' },
  { id: 'post-6', moduleId: 'posts', moduleTitle: '3. Posts and feed', title: 'Share and save posts', description: 'Bookmarks a post and increments share count via /share.', kind: 'automated' },
  { id: 'post-7', moduleId: 'posts', moduleTitle: '3. Posts and feed', title: 'Test post visibility', description: 'Verifies FOLLOWERS and PRIVATE audience posts are gated from strangers.', kind: 'automated' },
  { id: 'post-8', moduleId: 'posts', moduleTitle: '3. Posts and feed', title: 'Test feed refresh and pagination', description: 'Verifies paginated feed responses (page, limit, hasMore) and refresh.', kind: 'automated' },

  // 4. Stories and reels (8)
  { id: 'story-1', moduleId: 'stories', moduleTitle: '4. Stories and reels', title: 'Create image story', description: 'Uploads an image story and confirms appearance in /api/stories.', kind: 'automated' },
  { id: 'story-2', moduleId: 'stories', moduleTitle: '4. Stories and reels', title: 'Create video story', description: 'Upload a short video story in the UI and confirm autoplay inside Story Viewer.', kind: 'manual' },
  { id: 'story-3', moduleId: 'stories', moduleTitle: '4. Stories and reels', title: 'View story from another account', description: 'Marks story viewed by another user and increments view count.', kind: 'automated' },
  { id: 'story-4', moduleId: 'stories', moduleTitle: '4. Stories and reels', title: 'React and reply to story', description: 'Sends an emoji reaction and DM reply to a story author.', kind: 'automated' },
  { id: 'story-5', moduleId: 'stories', moduleTitle: '4. Stories and reels', title: 'Check story viewer list', description: 'Confirms story author sees viewer list while non-authors do not.', kind: 'automated' },
  { id: 'story-6', moduleId: 'stories', moduleTitle: '4. Stories and reels', title: 'Test 24-hour expiration', description: 'Confirms expiresAt is ~24h ahead and expired stories are filtered out.', kind: 'automated' },
  { id: 'story-7', moduleId: 'stories', moduleTitle: '4. Stories and reels', title: 'Create and watch a reel', description: 'Upload a vertical video reel in Reels Studio and verify smooth playback.', kind: 'manual' },
  { id: 'story-8', moduleId: 'stories', moduleTitle: '4. Stories and reels', title: 'Like, comment and share reels', description: 'Tests reel like, comment, and share endpoints.', kind: 'automated' },

  // 5. Messaging (13)
  { id: 'msg-1', moduleId: 'messaging', moduleTitle: '5. Messaging', title: 'Send a private text message', description: 'Creates a 1:1 DM room and sends a text message.', kind: 'automated' },
  { id: 'msg-2', moduleId: 'messaging', moduleTitle: '5. Messaging', title: 'Receive message on another account', description: 'Verifies recipient reads the delivered message in conversation history.', kind: 'automated' },
  { id: 'msg-3', moduleId: 'messaging', moduleTitle: '5. Messaging', title: 'Test typing indicator', description: 'Open two browser sessions and verify live Socket.IO typing indicator updates.', kind: 'manual' },
  { id: 'msg-4', moduleId: 'messaging', moduleTitle: '5. Messaging', title: 'Test delivered and read status', description: 'Calls /read receipt endpoint and confirms unreadCount clears to 0.', kind: 'automated' },
  { id: 'msg-5', moduleId: 'messaging', moduleTitle: '5. Messaging', title: 'Reply to a message', description: 'Sends a threaded reply referencing replyToId.', kind: 'automated' },
  { id: 'msg-6', moduleId: 'messaging', moduleTitle: '5. Messaging', title: 'Edit and delete a message', description: 'Edits message text (isEdited=true) and soft-deletes message (isDeleted=true).', kind: 'automated' },
  { id: 'msg-7', moduleId: 'messaging', moduleTitle: '5. Messaging', title: 'React to a message', description: 'Adds and toggles emoji reaction on a chat message.', kind: 'automated' },
  { id: 'msg-8', moduleId: 'messaging', moduleTitle: '5. Messaging', title: 'Send image, video and document', description: 'Uploads image and document attachments in a DM and verifies access.', kind: 'automated' },
  { id: 'msg-9', moduleId: 'messaging', moduleTitle: '5. Messaging', title: 'Send voice note', description: 'Record a voice note via microphone in Messenger UI and verify playback.', kind: 'manual' },
  { id: 'msg-10', moduleId: 'messaging', moduleTitle: '5. Messaging', title: 'Create group chat', description: 'Creates a multi-member group conversation with owner role.', kind: 'automated' },
  { id: 'msg-11', moduleId: 'messaging', moduleTitle: '5. Messaging', title: 'Add and remove group members', description: 'Group owner adds a third user and removes them.', kind: 'automated' },
  { id: 'msg-12', moduleId: 'messaging', moduleTitle: '5. Messaging', title: 'Test group admin permissions', description: 'Verifies regular group members receive 403 when trying to add/remove members.', kind: 'automated' },
  { id: 'msg-13', moduleId: 'messaging', moduleTitle: '5. Messaging', title: 'Search and pin messages', description: 'Searches conversation messages with ?q= and pins/unpins a message.', kind: 'automated' },

  // 6. Calls and notifications (8)
  { id: 'call-1', moduleId: 'calls', moduleTitle: '6. Calls and notifications', title: 'Test voice call', description: 'Initiate an audio WebRTC call between two browser tabs and verify audio stream.', kind: 'manual' },
  { id: 'call-2', moduleId: 'calls', moduleTitle: '6. Calls and notifications', title: 'Test video call', description: 'Initiate a video WebRTC call between two browser tabs and verify video frames.', kind: 'manual' },
  { id: 'call-3', moduleId: 'calls', moduleTitle: '6. Calls and notifications', title: 'Test microphone and camera controls', description: 'Toggle mute/unmute and camera on/off controls inside active CallOverlay.', kind: 'manual' },
  { id: 'call-4', moduleId: 'calls', moduleTitle: '6. Calls and notifications', title: 'Test incoming call', description: 'Verify incoming call modal rings and supports Accept / Decline actions.', kind: 'manual' },
  { id: 'call-5', moduleId: 'calls', moduleTitle: '6. Calls and notifications', title: 'Test missed call', description: 'End a ringing call unanswered and confirm MISSED call history record.', kind: 'manual' },
  { id: 'call-6', moduleId: 'calls', moduleTitle: '6. Calls and notifications', title: 'Test notification generation', description: 'Triggers follow/like/comment notifications and verifies retrieval.', kind: 'automated' },
  { id: 'call-7', moduleId: 'calls', moduleTitle: '6. Calls and notifications', title: 'Mark notifications as read', description: 'Marks all notifications read and confirms unreadNotifications resets to 0.', kind: 'automated' },
  { id: 'call-8', moduleId: 'calls', moduleTitle: '6. Calls and notifications', title: 'Test notification preferences', description: 'Updates pushNotifications & emailNotifications toggles in user settings.', kind: 'automated' },

  // 7. Communities and admin (10)
  { id: 'comm-1', moduleId: 'communities', moduleTitle: '7. Communities and admin', title: 'Create a community', description: 'Creates a public community with default channels and owner membership.', kind: 'automated' },
  { id: 'comm-2', moduleId: 'communities', moduleTitle: '7. Communities and admin', title: 'Join and leave community', description: 'Another user joins and leaves the community cleanly.', kind: 'automated' },
  { id: 'comm-3', moduleId: 'communities', moduleTitle: '7. Communities and admin', title: 'Create text channel', description: 'Community owner creates a new TEXT channel inside the community.', kind: 'automated' },
  { id: 'comm-4', moduleId: 'communities', moduleTitle: '7. Communities and admin', title: 'Assign community roles', description: 'Owner promotes a member to MODERATOR and verifies role update.', kind: 'automated' },
  { id: 'comm-5', moduleId: 'communities', moduleTitle: '7. Communities and admin', title: 'Send messages in channels', description: 'Member posts and retrieves messages in the community text channel.', kind: 'automated' },
  { id: 'comm-6', moduleId: 'communities', moduleTitle: '7. Communities and admin', title: 'Open admin dashboard', description: 'Admin accesses /api/admin/overview (200) while normal USER gets 403.', kind: 'automated' },
  { id: 'comm-7', moduleId: 'communities', moduleTitle: '7. Communities and admin', title: 'Search and filter users', description: 'Admin searches users by query and filters by active/suspended/admin status.', kind: 'automated' },
  { id: 'comm-8', moduleId: 'communities', moduleTitle: '7. Communities and admin', title: 'Suspend and reactivate user', description: 'Suspends a test user (blocks login 403) and reactivates them.', kind: 'automated' },
  { id: 'comm-9', moduleId: 'communities', moduleTitle: '7. Communities and admin', title: 'Review and resolve report', description: 'User files a report and Admin resolves it with audit logging.', kind: 'automated' },
  { id: 'comm-10', moduleId: 'communities', moduleTitle: '7. Communities and admin', title: 'Create platform announcement and audit log', description: 'Admin broadcasts an announcement and verifies audit log record.', kind: 'automated' },

  // 8. Storage, security and performance (10)
  { id: 'sec-1', moduleId: 'security', moduleTitle: '8. Storage, security and performance', title: 'Verify file upload restrictions', description: 'Rejects disallowed .exe file extensions / MIME types on media upload.', kind: 'automated' },
  { id: 'sec-2', moduleId: 'security', moduleTitle: '8. Storage, security and performance', title: 'Check path traversal protection', description: 'Rejects directory traversal attempts on /api/media/* endpoints.', kind: 'automated' },
  { id: 'sec-3', moduleId: 'security', moduleTitle: '8. Storage, security and performance', title: 'Verify unauthenticated route protection', description: 'Confirms protected routes (/api/admin/overview, /api/messages/conversations) return 401.', kind: 'automated' },
  { id: 'sec-4', moduleId: 'security', moduleTitle: '8. Storage, security and performance', title: 'Verify private media access control', description: 'Blocks non-members from accessing private message attachments.', kind: 'automated' },
  { id: 'sec-5', moduleId: 'security', moduleTitle: '8. Storage, security and performance', title: 'Test rate limiting on auth endpoints', description: 'Verifies authRateLimiter headers and 429 response under synthetic burst.', kind: 'automated' },
  { id: 'sec-6', moduleId: 'security', moduleTitle: '8. Storage, security and performance', title: 'Verify password hashing & secret hygiene', description: 'Confirms bcrypt hashes in DB and zero credential/hash leakage in public endpoints.', kind: 'automated' },
  { id: 'sec-7', moduleId: 'security', moduleTitle: '8. Storage, security and performance', title: 'Test backup snapshot & storage metrics', description: 'Verifies storage metrics and backup zip creation in Admin API.', kind: 'automated' },
  { id: 'sec-8', moduleId: 'security', moduleTitle: '8. Storage, security and performance', title: 'Test responsive desktop & mobile layouts', description: 'Verify 390px mobile dock & drawer and 1440px three-column desktop layout.', kind: 'manual' },
  { id: 'sec-9', moduleId: 'security', moduleTitle: '8. Storage, security and performance', title: 'Verify dark and light theme switching', description: 'Toggle between Dark and Light mode and inspect contrast across cards & inputs.', kind: 'manual' },
  { id: 'sec-10', moduleId: 'security', moduleTitle: '8. Storage, security and performance', title: 'Check SQLite database health & query latency', description: 'Verifies /api/health returns healthy sqlite-local status within 250ms.', kind: 'automated' },
];

const STATE_FILE = path.join(DATABASE_ROOT, 'dev-testing-state.json');

function loadStore(): DevTestingStore {
  try {
    if (fs.existsSync(STATE_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(STATE_FILE, 'utf-8')) as DevTestingStore;
      return {
        items: parsed.items || {},
        history: Array.isArray(parsed.history) ? parsed.history : [],
      };
    }
  } catch {
    // Fallback to clean store
  }
  return { items: {}, history: [] };
}

function saveStore(store: DevTestingStore): void {
  fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true });
  fs.writeFileSync(STATE_FILE, JSON.stringify(store, null, 2), 'utf-8');
}

function buildStatePayload(store: DevTestingStore) {
  const items: ChecklistItemState[] = CHECKLIST_DEFINITIONS.map((def) => {
    const saved = store.items[def.id];
    return {
      ...def,
      status: saved?.status || 'NOT_TESTED',
      lastRunAt: saved?.lastRunAt || null,
      durationMs: saved?.durationMs ?? null,
      error: saved?.error || null,
      notes: saved?.notes || '',
    };
  });

  const total = items.length;
  const passed = items.filter((i) => i.status === 'PASSED').length;
  const failed = items.filter((i) => i.status === 'FAILED').length;
  const automatedTotal = items.filter((i) => i.kind === 'automated').length;
  const automatedPassed = items.filter((i) => i.kind === 'automated' && i.status === 'PASSED').length;
  const manualTotal = items.filter((i) => i.kind === 'manual').length;
  const manualPassed = items.filter((i) => i.kind === 'manual' && i.status === 'PASSED').length;

  return {
    summary: {
      total,
      passed,
      failed,
      notTested: total - passed - failed,
      percent: Math.round((passed / total) * 100),
      automatedTotal,
      automatedPassed,
      manualTotal,
      manualPassed,
    },
    items,
    history: store.history.slice(0, 20),
  };
}

// 1x1 PNG buffer for real multipart upload checks
const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64'
);

async function apiJson(
  baseUrl: string,
  urlPath: string,
  options: { method?: string; token?: string; body?: unknown; headers?: Record<string, string> } = {}
) {
  const headers: Record<string, string> = {
    ...(options.headers || {}),
  };
  if (options.token) headers['Authorization'] = `Bearer ${options.token}`;
  if (options.body !== undefined && !(options.body instanceof FormData)) {
    headers['Content-Type'] = 'application/json';
  }
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method: options.method || 'GET',
    headers,
    body:
      options.body === undefined
        ? undefined
        : options.body instanceof FormData
        ? options.body
        : JSON.stringify(options.body),
  });
  const text = await res.text();
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = text;
  }
  return { status: res.status, headers: res.headers, data: json };
}

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) {
    throw new Error(message);
  }
}

async function runSingleAutomatedCheck(id: string, baseUrl: string): Promise<void> {
  await seedDevTestAccounts();
  const suffix = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const checkIp = `198.51.100.${Math.floor(Math.random() * 200) + 20}`;
  const callApi = (
    urlPath: string,
    options: { method?: string; token?: string; body?: unknown; headers?: Record<string, string> } = {}
  ) =>
    apiJson(baseUrl, urlPath, {
      ...options,
      headers: { 'X-Forwarded-For': checkIp, ...(options.headers || {}) },
    });

  const devUserPass = process.env.DEV_TEST_USER_PASSWORD?.trim() || 'UserTest@123';
  const devAdminPass = process.env.DEV_ADMIN_PASSWORD?.trim() || 'ConnectAdmin@2026!';
  const createdUserIds: string[] = [];

  const registerTempUser = async (tag: string, password = 'QaStrongPassword1!') => {
    const uname = `qa_${tag}_${suffix}`.slice(0, 24);
    const email = `${uname}@connect.local`;
    const r = await callApi('/api/auth/register', {
      method: 'POST',
      body: { username: uname, email, password, displayName: `QA ${tag}`, acceptTerms: true },
    });
    assert(r.status === 201 && r.data?.token && r.data?.user?.id, `Register failed for ${uname}: ${r.status}`);
    createdUserIds.push(r.data.user.id);
    return { username: uname, email, password, token: r.data.token as string, id: r.data.user.id as string };
  };

  try {
    switch (id) {
      case 'reg-1': {
        const u = await registerTempUser('r1');
        const me = await callApi('/api/auth/me', { token: u.token });
        assert(me.status === 200 && me.data?.user?.username === u.username, 'Registered user could not load /api/auth/me');
        break;
      }
      case 'reg-2': {
        const u = await registerTempUser('r2');
        const dupEmail = await callApi('/api/auth/register', {
          method: 'POST',
          body: { username: `other_${suffix}`.slice(0, 24), email: u.email, password: 'QaStrongPassword1!', acceptTerms: true },
        });
        assert(dupEmail.status === 409, `Expected 409 for duplicate email, got ${dupEmail.status}`);
        const dupUname = await callApi('/api/auth/register', {
          method: 'POST',
          body: { username: u.username, email: `alt_${suffix}@connect.local`, password: 'QaStrongPassword1!', acceptTerms: true },
        });
        assert(dupUname.status === 409, `Expected 409 for duplicate username, got ${dupUname.status}`);
        break;
      }
      case 'reg-3': {
        const weak = await callApi('/api/auth/register', {
          method: 'POST',
          body: { username: `weak_${suffix}`.slice(0, 24), email: `weak_${suffix}@connect.local`, password: 'short', acceptTerms: true },
        });
        assert(weak.status === 400, `Expected 400 for short password, got ${weak.status}`);
        break;
      }
      case 'reg-4': {
        const login = await callApi('/api/auth/login', {
          method: 'POST',
          body: { identifier: 'user1@connect.local', password: devUserPass },
        });
        assert(login.status === 200 && login.data?.token, `Seeded test_user1 login failed: ${login.status}`);
        const logout = await callApi('/api/auth/logout', { method: 'POST', token: login.data.token });
        assert(logout.status === 200, 'Logout failed');
        const after = await callApi('/api/auth/me', { token: login.data.token });
        assert(after.status === 401, 'Token remained valid after logout');
        break;
      }
      case 'reg-5': {
        const bad = await callApi('/api/auth/login', {
          method: 'POST',
          body: { identifier: 'test_user1', password: 'WrongPassword999!' },
        });
        assert(bad.status === 401, `Expected 401 for bad password, got ${bad.status}`);
        break;
      }
      case 'reg-6': {
        const u = await registerTempUser('r6');
        const forgot = await callApi('/api/auth/forgot-password', {
          method: 'POST',
          body: { identifier: u.email },
        });
        assert(forgot.status === 200 && forgot.data?.previewCode, 'Forgot password did not return previewCode');
        const reset = await callApi('/api/auth/reset-password', {
          method: 'POST',
          body: { code: forgot.data.previewCode, newPassword: 'NewQaPassword99!' },
        });
        assert(reset.status === 200, 'Reset password failed');
        const relogin = await callApi('/api/auth/login', {
          method: 'POST',
          body: { identifier: u.username, password: 'NewQaPassword99!' },
        });
        assert(relogin.status === 200 && relogin.data?.token, 'Login with reset password failed');
        break;
      }
      case 'reg-7': {
        const res = await fetch(`${baseUrl}/api/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': checkIp },
          body: JSON.stringify({ identifier: 'test_user1', password: devUserPass }),
        });
        assert(res.status === 200, 'Login for session persistence failed');
        const setCookie = res.headers.get('set-cookie') || '';
        assert(setCookie.includes('connect_session='), 'Session cookie was not set on login');
        const cookiePair = setCookie.split(';')[0];
        const me = await fetch(`${baseUrl}/api/auth/me`, { headers: { Cookie: cookiePair, 'X-Forwarded-For': checkIp } });
        assert(me.status === 200, `Cookie session /api/auth/me failed with ${me.status}`);
        const data = await me.json();
        assert(data?.user?.username === 'test_user1' && data?.token, 'Session rehydration payload invalid');
        await callApi('/api/auth/logout', { method: 'POST', token: data.token });
        break;
      }
      case 'reg-8': {
        const u = await registerTempUser('r8');
        const reqVer = await callApi('/api/auth/verify-email/request', { method: 'POST', token: u.token });
        assert(reqVer.status === 200 && reqVer.data?.previewCode, 'Verify email request failed');
        const conf = await callApi('/api/auth/verify-email/confirm', {
          method: 'POST',
          token: u.token,
          body: { code: reqVer.data.previewCode },
        });
        assert(conf.status === 200 && conf.data?.user?.isEmailVerified === true, 'Email verification confirm failed');
        break;
      }
      case 'prof-1': {
        const u = await registerTempUser('p1');
        const form = new FormData();
        form.append('file', new Blob([TINY_PNG], { type: 'image/png' }), 'avatar.png');
        const up = await callApi('/api/users/me/avatar', { method: 'POST', token: u.token, body: form });
        assert(up.status === 200 && up.data?.avatarUrl, 'Avatar upload failed');
        const media = await fetch(`${baseUrl}${up.data.avatarUrl}`);
        assert(media.status === 200, 'Uploaded avatar could not be fetched');
        break;
      }
      case 'prof-2': {
        const u = await registerTempUser('p2');
        const nextName = `edited_${suffix}`.slice(0, 24);
        const upd = await callApi('/api/users/me/profile', {
          method: 'PATCH',
          token: u.token,
          body: { username: nextName, displayName: 'Edited QA Name', bio: 'Updated QA bio text' },
        });
        assert(upd.status === 200 && upd.data?.username === nextName, 'Profile edit failed');
        const check = await callApi(`/api/users/${nextName}`, { token: u.token });
        assert(check.status === 200 && check.data?.profile?.bio === 'Updated QA bio text', 'Updated bio not persisted');
        break;
      }
      case 'prof-3': {
        const a = await registerTempUser('p3a');
        const b = await registerTempUser('p3b');
        const fol = await callApi(`/api/users/${b.id}/follow`, { method: 'POST', token: a.token });
        assert(fol.status === 200 && fol.data?.status === 'following', 'Follow failed');
        const prof = await callApi(`/api/users/${b.username}`, { token: a.token });
        assert(prof.data?.profile?.viewerState?.isFollowing === true, 'Following state not reflected');
        break;
      }
      case 'prof-4': {
        const priv = await registerTempUser('p4p');
        const reqr = await registerTempUser('p4r');
        const rej = await registerTempUser('p4x');
        await callApi('/api/users/me/profile', { method: 'PATCH', token: priv.token, body: { isPrivate: true } });
        const send1 = await callApi(`/api/users/${priv.id}/follow`, { method: 'POST', token: reqr.token });
        const send2 = await callApi(`/api/users/${priv.id}/follow`, { method: 'POST', token: rej.token });
        assert(send1.data?.status === 'requested' && send2.data?.status === 'requested', 'Follow requests not queued');
        const list = await callApi('/api/users/me/follow-requests', { token: priv.token });
        assert(Array.isArray(list.data?.requests) && list.data.requests.length === 2, 'Pending follow requests missing');
        const r1 = list.data.requests.find((r: any) => r.sender.id === reqr.id);
        const r2 = list.data.requests.find((r: any) => r.sender.id === rej.id);
        await callApi(`/api/users/follow-requests/${r1.id}/respond`, { method: 'POST', token: priv.token, body: { action: 'accept' } });
        await callApi(`/api/users/follow-requests/${r2.id}/respond`, { method: 'POST', token: priv.token, body: { action: 'reject' } });
        const pAfter = await callApi(`/api/users/${priv.username}`, { token: reqr.token });
        assert(pAfter.data?.profile?.viewerState?.isFollowing === true, 'Accepted follower did not get access');
        break;
      }
      case 'prof-5': {
        const a = await registerTempUser('p5a');
        const b = await registerTempUser('p5b');
        await callApi(`/api/users/${b.id}/follow`, { method: 'POST', token: a.token });
        const unfol = await callApi(`/api/users/${b.id}/follow`, { method: 'POST', token: a.token });
        assert(unfol.status === 200 && unfol.data?.status === 'unfollowed', 'Unfollow failed');
        break;
      }
      case 'prof-6': {
        const a = await registerTempUser('p6a');
        const b = await registerTempUser('p6b');
        const mute = await callApi(`/api/users/${b.id}/mute`, { method: 'POST', token: a.token });
        const restrict = await callApi(`/api/users/${b.id}/restrict`, { method: 'POST', token: a.token });
        const block = await callApi(`/api/users/${b.id}/block`, { method: 'POST', token: a.token });
        assert(mute.data?.muted && restrict.data?.restricted && block.data?.blocked, 'Block/mute/restrict failed');
        const lists = await callApi('/api/users/me/safety-lists', { token: a.token });
        assert(lists.data?.blocked?.length === 1 && lists.data?.muted?.length === 1 && lists.data?.restricted?.length === 1, 'Safety lists incomplete');
        await callApi(`/api/users/${b.id}/block`, { method: 'DELETE', token: a.token });
        break;
      }
      case 'prof-7': {
        const priv = await registerTempUser('p7p');
        const stranger = await registerTempUser('p7s');
        await callApi('/api/users/me/profile', { method: 'PATCH', token: priv.token, body: { isPrivate: true } });
        await callApi('/api/posts', { method: 'POST', token: priv.token, body: { caption: `Secret post ${suffix}` } });
        const view = await callApi(`/api/users/${priv.username}`, { token: stranger.token });
        assert(view.data?.profile?.viewerState?.canViewContent === false && view.data?.profile?.posts?.length === 0, 'Private profile posts leaked to stranger');
        break;
      }
      case 'post-1': {
        const u = await registerTempUser('po1');
        const form = new FormData();
        form.append('caption', `QA Image Post #qa_${suffix}`);
        form.append('media', new Blob([TINY_PNG], { type: 'image/png' }), 'photo.png');
        const created = await callApi('/api/posts', { method: 'POST', token: u.token, body: form });
        assert(created.status === 201 && created.data?.post?.media?.length === 1, 'Image post creation failed');
        const img = await fetch(`${baseUrl}${created.data.post.media[0].url}`);
        assert(img.status === 200, 'Uploaded post image could not be streamed');
        break;
      }
      case 'post-3': {
        const u = await registerTempUser('po3');
        const created = await callApi('/api/posts', { method: 'POST', token: u.token, body: { caption: 'Initial caption' } });
        const postId = created.data.post.id;
        const edited = await callApi(`/api/posts/${postId}`, { method: 'PATCH', token: u.token, body: { caption: 'Updated caption' } });
        assert(edited.status === 200 && edited.data?.post?.caption === 'Updated caption', 'Post edit failed');
        const del = await callApi(`/api/posts/${postId}`, { method: 'DELETE', token: u.token });
        assert(del.status === 200, 'Post delete failed');
        break;
      }
      case 'post-4': {
        const u = await registerTempUser('po4');
        const created = await callApi('/api/posts', { method: 'POST', token: u.token, body: { caption: 'Like test' } });
        const postId = created.data.post.id;
        const liked = await callApi(`/api/posts/${postId}/like`, { method: 'POST', token: u.token });
        assert(liked.data?.liked === true && liked.data?.likesCount === 1, 'Like failed');
        const unliked = await callApi(`/api/posts/${postId}/like`, { method: 'POST', token: u.token });
        assert(unliked.data?.liked === false && unliked.data?.likesCount === 0, 'Unlike failed');
        break;
      }
      case 'post-5': {
        const u = await registerTempUser('po5');
        const created = await callApi('/api/posts', { method: 'POST', token: u.token, body: { caption: 'Comment test' } });
        const postId = created.data.post.id;
        const c1 = await callApi(`/api/posts/${postId}/comments`, { method: 'POST', token: u.token, body: { content: 'Top comment' } });
        assert(c1.status === 201 && c1.data?.comment?.id, 'Comment failed');
        const c2 = await callApi(`/api/posts/${postId}/comments`, {
          method: 'POST',
          token: u.token,
          body: { content: 'Nested reply', parentId: c1.data.comment.id },
        });
        assert(c2.status === 201 && c2.data?.comment?.parentId === c1.data.comment.id, 'Comment reply failed');
        break;
      }
      case 'post-6': {
        const u = await registerTempUser('po6');
        const created = await callApi('/api/posts', { method: 'POST', token: u.token, body: { caption: 'Share & Save test' } });
        const postId = created.data.post.id;
        const saved = await callApi(`/api/posts/${postId}/save`, { method: 'POST', token: u.token });
        const shared = await callApi(`/api/posts/${postId}/share`, { method: 'POST', token: u.token });
        assert(saved.data?.saved === true && shared.data?.sharesCount === 1, 'Save or Share post failed');
        break;
      }
      case 'post-7': {
        const author = await registerTempUser('po7a');
        const stranger = await registerTempUser('po7s');
        const folPost = await callApi('/api/posts', {
          method: 'POST',
          token: author.token,
          body: { caption: `FollowersOnly_${suffix}`, audience: 'FOLLOWERS' },
        });
        const privPost = await callApi('/api/posts', {
          method: 'POST',
          token: author.token,
          body: { caption: `PrivateOnly_${suffix}`, audience: 'PRIVATE' },
        });
        const feed = await callApi('/api/posts?tab=latest&limit=30', { token: stranger.token });
        const ids = (feed.data?.posts || []).map((p: any) => p.id);
        assert(!ids.includes(folPost.data.post.id) && !ids.includes(privPost.data.post.id), 'Restricted audience post visible to non-follower');
        break;
      }
      case 'post-8': {
        const u = await registerTempUser('po8');
        await callApi('/api/posts', { method: 'POST', token: u.token, body: { caption: `PageA_${suffix}` } });
        await callApi('/api/posts', { method: 'POST', token: u.token, body: { caption: `PageB_${suffix}` } });
        const p1 = await callApi('/api/posts?tab=latest&page=1&limit=1', { token: u.token });
        const p2 = await callApi('/api/posts?tab=latest&page=2&limit=1', { token: u.token });
        assert(p1.data?.posts?.length === 1 && p1.data?.hasMore === true && p2.data?.posts?.length === 1, 'Feed pagination failed');
        assert(p1.data.posts[0].id !== p2.data.posts[0].id, 'Feed pagination returned duplicate items');
        break;
      }
      case 'story-1': {
        const u = await registerTempUser('st1');
        const form = new FormData();
        form.append('textContent', `Story ${suffix}`);
        form.append('media', new Blob([TINY_PNG], { type: 'image/png' }), 'story.png');
        const res = await callApi('/api/stories', { method: 'POST', token: u.token, body: form });
        assert(res.status === 201 && res.data?.story?.mediaType === 'IMAGE', 'Image story creation failed');
        break;
      }
      case 'story-3': {
        const a = await registerTempUser('st3a');
        const b = await registerTempUser('st3b');
        const st = await callApi('/api/stories', { method: 'POST', token: a.token, body: { textContent: `View me ${suffix}` } });
        await callApi(`/api/stories/${st.data.story.id}/view`, { method: 'POST', token: b.token, body: {} });
        const list = await callApi('/api/stories', { token: b.token });
        const group = (list.data?.storyGroups || []).find((g: any) => g.author.id === a.id);
        assert(group && group.items[0].viewedByMe === true, 'Story view was not recorded');
        break;
      }
      case 'story-4': {
        const a = await registerTempUser('st4a');
        const b = await registerTempUser('st4b');
        const st = await callApi('/api/stories', { method: 'POST', token: a.token, body: { textContent: `React me ${suffix}` } });
        const react = await callApi(`/api/stories/${st.data.story.id}/view`, {
          method: 'POST',
          token: b.token,
          body: { reaction: '🔥' },
        });
        assert(react.status === 200, 'Story reaction failed');
        const conv = await callApi('/api/messages/conversations', { method: 'POST', token: b.token, body: { targetUserId: a.id } });
        const reply = await callApi(`/api/messages/conversations/${conv.data.conversationId}/messages`, {
          method: 'POST',
          token: b.token,
          body: { content: 'Story reply: nice!' },
        });
        assert(reply.status === 201, 'Story DM reply failed');
        break;
      }
      case 'story-5': {
        const a = await registerTempUser('st5a');
        const b = await registerTempUser('st5b');
        const st = await callApi('/api/stories', { method: 'POST', token: a.token, body: { textContent: `Viewer list ${suffix}` } });
        await callApi(`/api/stories/${st.data.story.id}/view`, { method: 'POST', token: b.token, body: {} });
        const ownerStories = await callApi('/api/stories', { token: a.token });
        const ownerGroup = (ownerStories.data?.storyGroups || []).find((g: any) => g.author.id === a.id);
        assert(ownerGroup?.items?.[0]?.viewers?.some((v: any) => v.id === b.id), 'Story author missing viewer list');
        const otherStories = await callApi('/api/stories', { token: b.token });
        const otherGroup = (otherStories.data?.storyGroups || []).find((g: any) => g.author.id === a.id);
        assert(otherGroup?.items?.[0]?.viewers?.length === 0, 'Non-author saw private story viewer list');
        break;
      }
      case 'story-6': {
        const u = await registerTempUser('st6');
        const st = await callApi('/api/stories', { method: 'POST', token: u.token, body: { textContent: `Expiry ${suffix}` } });
        const expMs = new Date(st.data.story.expiresAt).getTime() - new Date(st.data.story.createdAt).getTime();
        assert(expMs >= 23.5 * 3600 * 1000 && expMs <= 24.5 * 3600 * 1000, 'Story expiration window not set to 24h');
        await prisma.story.update({ where: { id: st.data.story.id }, data: { expiresAt: new Date(Date.now() - 60000) } });
        const feed = await callApi('/api/stories', { token: u.token });
        const group = (feed.data?.storyGroups || []).find((g: any) => g.author.id === u.id);
        assert(!group, 'Expired story was still returned in active stories feed');
        break;
      }
      case 'story-8': {
        const u = await registerTempUser('st8');
        const reel = await prisma.reel.create({
          data: { authorId: u.id, videoUrl: '/api/media/reels/qa-placeholder.mp4', caption: `QA Reel ${suffix}` },
        });
        const like = await callApi(`/api/reels/${reel.id}/like`, { method: 'POST', token: u.token });
        const comment = await callApi(`/api/reels/${reel.id}/comments`, {
          method: 'POST',
          token: u.token,
          body: { content: 'Great reel!' },
        });
        const share = await callApi(`/api/reels/${reel.id}/share`, { method: 'POST', token: u.token });
        assert(like.data?.liked === true && comment.status === 201 && share.status === 200, 'Reel interaction failed');
        break;
      }
      case 'msg-1':
      case 'msg-2':
      case 'msg-4':
      case 'msg-5':
      case 'msg-6':
      case 'msg-7':
      case 'msg-13': {
        const a = await registerTempUser('m1a');
        const b = await registerTempUser('m1b');
        const conv = await callApi('/api/messages/conversations', { method: 'POST', token: a.token, body: { targetUserId: b.id } });
        const convId = conv.data.conversationId;
        const sent = await callApi(`/api/messages/conversations/${convId}/messages`, {
          method: 'POST',
          token: a.token,
          body: { content: `Hello DM ${suffix}` },
        });
        assert(sent.status === 201, 'Send DM failed');
        const msgId = sent.data.message.id;

        if (id === 'msg-2') {
          const hist = await callApi(`/api/messages/conversations/${convId}/messages`, { token: b.token });
          assert(hist.data?.messages?.some((m: any) => m.id === msgId), 'Recipient did not receive message');
        } else if (id === 'msg-4') {
          const read = await callApi(`/api/messages/conversations/${convId}/read`, { method: 'POST', token: b.token });
          assert(read.status === 200, 'Read receipt failed');
          const convs = await callApi('/api/messages/conversations?filter=requests', { token: b.token });
          const targetConv = (convs.data?.conversations || []).find((c: any) => c.id === convId);
          assert(!targetConv || targetConv.unreadCount === 0, 'Unread count not cleared on read');
        } else if (id === 'msg-5') {
          const rep = await callApi(`/api/messages/conversations/${convId}/messages`, {
            method: 'POST',
            token: b.token,
            body: { content: 'Replying back', replyToId: msgId },
          });
          assert(rep.status === 201 && rep.data?.message?.replyToId === msgId, 'Message reply failed');
        } else if (id === 'msg-6') {
          const ed = await callApi(`/api/messages/messages/${msgId}`, {
            method: 'PATCH',
            token: a.token,
            body: { content: 'Edited DM text' },
          });
          assert(ed.data?.message?.isEdited === true && ed.data?.message?.content === 'Edited DM text', 'Edit message failed');
          const del = await callApi(`/api/messages/messages/${msgId}`, { method: 'DELETE', token: a.token });
          assert(del.data?.message?.isDeleted === true, 'Delete message failed');
        } else if (id === 'msg-7') {
          const react = await callApi(`/api/messages/messages/${msgId}/react`, {
            method: 'POST',
            token: b.token,
            body: { emoji: '🔥' },
          });
          assert(react.status === 200 && react.data?.reactions?.length === 1, 'Message reaction failed');
        } else if (id === 'msg-13') {
          const pin = await callApi(`/api/messages/messages/${msgId}/pin`, { method: 'POST', token: a.token });
          assert(pin.data?.isPinned === true, 'Pin message failed');
          const search = await callApi(`/api/messages/conversations/${convId}/messages?q=${encodeURIComponent(suffix)}`, { token: a.token });
          assert(search.data?.messages?.length === 1, 'Search message failed');
        }
        break;
      }
      case 'msg-8': {
        const a = await registerTempUser('m8a');
        const b = await registerTempUser('m8b');
        const conv = await callApi('/api/messages/conversations', { method: 'POST', token: a.token, body: { targetUserId: b.id } });
        const convId = conv.data.conversationId;
        const imgForm = new FormData();
        imgForm.append('file', new Blob([TINY_PNG], { type: 'image/png' }), 'dm.png');
        const imgRes = await callApi(`/api/messages/conversations/${convId}/attachments`, { method: 'POST', token: a.token, body: imgForm });
        assert(imgRes.status === 201 && imgRes.data?.message?.msgType === 'IMAGE', 'DM image upload failed');

        const docForm = new FormData();
        docForm.append('file', new Blob([Buffer.from('CONNECT QA DOC')], { type: 'text/plain' }), 'notes.txt');
        const docRes = await callApi(`/api/messages/conversations/${convId}/attachments?kind=document`, { method: 'POST', token: a.token, body: docForm });
        assert(docRes.status === 201 && docRes.data?.message?.msgType === 'DOCUMENT', 'DM document upload failed');
        const fetchDoc = await fetch(`${baseUrl}${docRes.data.message.attachments[0].url}`, { headers: { Authorization: `Bearer ${b.token}` } });
        assert(fetchDoc.status === 200, 'Recipient could not download DM document');
        break;
      }
      case 'msg-10':
      case 'msg-11':
      case 'msg-12': {
        const owner = await registerTempUser('g_own');
        const m2 = await registerTempUser('g_m2');
        const m3 = await registerTempUser('g_m3');
        const grp = await callApi('/api/messages/conversations', {
          method: 'POST',
          token: owner.token,
          body: { isGroup: true, title: `QA Group ${suffix}`, memberIds: [m2.id] },
        });
        assert(grp.status === 201 && grp.data?.conversationId, 'Create group chat failed');
        const convId = grp.data.conversationId;
        if (id === 'msg-11') {
          const add = await callApi(`/api/messages/conversations/${convId}/members`, {
            method: 'POST',
            token: owner.token,
            body: { userId: m3.id },
          });
          assert(add.status === 200, 'Add group member failed');
          const rem = await callApi(`/api/messages/conversations/${convId}/members/${m3.id}`, {
            method: 'DELETE',
            token: owner.token,
          });
          assert(rem.status === 200, 'Remove group member failed');
        } else if (id === 'msg-12') {
          const unauthAdd = await callApi(`/api/messages/conversations/${convId}/members`, {
            method: 'POST',
            token: m2.token,
            body: { userId: m3.id },
          });
          assert(unauthAdd.status === 403, `Expected 403 for non-admin adding group member, got ${unauthAdd.status}`);
        }
        break;
      }
      case 'call-6':
      case 'call-7': {
        const a = await registerTempUser('n1a');
        const b = await registerTempUser('n1b');
        await callApi(`/api/users/${b.id}/follow`, { method: 'POST', token: a.token });
        const notifs = await callApi('/api/notifications', { token: b.token });
        assert(notifs.status === 200 && notifs.data?.notifications?.length >= 1, 'Notification was not generated');
        if (id === 'call-7') {
          await callApi('/api/notifications/read-all', { method: 'POST', token: b.token });
          const me = await callApi('/api/auth/me', { token: b.token });
          assert(me.data?.user?.unreadNotifications === 0, 'Notifications were not marked read');
        }
        break;
      }
      case 'call-8': {
        const u = await registerTempUser('n8');
        const res = await callApi('/api/users/me/settings', {
          method: 'PATCH',
          token: u.token,
          body: { pushNotifications: false, emailNotifications: false },
        });
        assert(res.status === 200 && res.data?.settings?.pushNotifications === false, 'Notification preferences did not save');
        break;
      }
      case 'comm-1':
      case 'comm-2':
      case 'comm-3':
      case 'comm-4':
      case 'comm-5': {
        const owner = await registerTempUser('c_own');
        const mem = await registerTempUser('c_mem');
        const comm = await callApi('/api/communities', {
          method: 'POST',
          token: owner.token,
          body: { name: `QA Guild ${suffix}`, description: 'Automated testing community', isPublic: true },
        });
        assert(comm.status === 201 && comm.data?.community?.id, 'Create community failed');
        const commId = comm.data.community.id;
        try {
          if (id === 'comm-2') {
            const join = await callApi(`/api/communities/${commId}/join`, { method: 'POST', token: mem.token });
            assert(join.data?.joined === true, 'Join community failed');
            const leave = await callApi(`/api/communities/${commId}/leave`, { method: 'POST', token: mem.token });
            assert(leave.data?.joined === false, 'Leave community failed');
          } else if (id === 'comm-3') {
            const ch = await callApi(`/api/communities/${commId}/channels`, {
              method: 'POST',
              token: owner.token,
              body: { name: 'qa-testing', type: 'TEXT' },
            });
            assert(ch.status === 201 && ch.data?.channel?.name === 'qa-testing', 'Create channel failed');
          } else if (id === 'comm-4') {
            await callApi(`/api/communities/${commId}/join`, { method: 'POST', token: mem.token });
            const roleRes = await callApi(`/api/communities/${commId}/members/${mem.id}/role`, {
              method: 'PATCH',
              token: owner.token,
              body: { role: 'MODERATOR' },
            });
            assert(roleRes.status === 200, 'Assign community role failed');
            const detail = await callApi(`/api/communities/${commId}`, { token: owner.token });
            const updatedMember = detail.data?.community?.members?.find((m: any) => m.userId === mem.id);
            assert(updatedMember?.role === 'MODERATOR', 'Assigned MODERATOR role did not persist');
          } else if (id === 'comm-5') {
            const chId = comm.data.community.channels.find((c: any) => c.type === 'TEXT')?.id;
            assert(chId, 'Default TEXT channel missing');
            const msg = await callApi(`/api/communities/channels/${chId}/messages`, {
              method: 'POST',
              token: owner.token,
              body: { content: `Channel test ${suffix}` },
            });
            assert(msg.status === 201, 'Send channel message failed');
          }
        } finally {
          await prisma.community.deleteMany({ where: { id: commId } }).catch(() => {});
        }
        break;
      }
      case 'comm-6':
      case 'comm-7':
      case 'comm-8':
      case 'comm-9':
      case 'comm-10': {
        const adminLogin = await callApi('/api/auth/login', {
          method: 'POST',
          body: { identifier: 'connect_admin', password: devAdminPass },
        });
        assert(adminLogin.status === 200 && adminLogin.data?.token, 'connect_admin login failed');
        const adminToken = adminLogin.data.token as string;
        try {
          if (id === 'comm-6') {
            const userLogin = await callApi('/api/auth/login', {
              method: 'POST',
              body: { identifier: 'test_user1', password: devUserPass },
            });
            const denied = await callApi('/api/admin/overview', { token: userLogin.data.token });
            assert(denied.status === 403, `Expected 403 for USER on /api/admin/overview, got ${denied.status}`);
            const ok = await callApi('/api/admin/overview', { token: adminToken });
            assert(ok.status === 200 && ok.data?.metrics?.totalUsers >= 4, 'Admin overview failed');
            await callApi('/api/auth/logout', { method: 'POST', token: userLogin.data.token });
          } else if (id === 'comm-7') {
            const res = await callApi('/api/admin/users?q=test_user&status=active', { token: adminToken });
            assert(res.status === 200 && res.data?.users?.some((u: any) => u.username === 'test_user1'), 'Admin user search failed');
          } else if (id === 'comm-8') {
            const target = await registerTempUser('adm_susp');
            await callApi(`/api/admin/users/${target.id}`, {
              method: 'PATCH',
              token: adminToken,
              body: { isSuspended: true },
            });
            const blockedLogin = await callApi('/api/auth/login', {
              method: 'POST',
              body: { identifier: target.username, password: target.password },
            });
            assert(blockedLogin.status === 403, 'Suspended user was still able to log in');
            await callApi(`/api/admin/users/${target.id}`, {
              method: 'PATCH',
              token: adminToken,
              body: { isSuspended: false },
            });
            const restoredLogin = await callApi('/api/auth/login', {
              method: 'POST',
              body: { identifier: target.username, password: target.password },
            });
            assert(restoredLogin.status === 200, 'Reactivated user could not log in');
          } else if (id === 'comm-9') {
            const reporter = await registerTempUser('rep');
            const postRes = await callApi('/api/posts', { method: 'POST', token: reporter.token, body: { caption: `Reportable ${suffix}` } });
            const rep = await callApi('/api/admin/reports', {
              method: 'POST',
              token: reporter.token,
              body: { targetType: 'POST', targetId: postRes.data.post.id, reason: 'QA test report' },
            });
            assert(rep.status === 201, 'Filing report failed');
            const resolved = await callApi(`/api/admin/reports/${rep.data.report.id}`, {
              method: 'PATCH',
              token: adminToken,
              body: { status: 'RESOLVED', removeTargetContent: true },
            });
            assert(resolved.status === 200 && resolved.data?.report?.status === 'RESOLVED', 'Resolving report failed');
            await prisma.report.deleteMany({ where: { id: rep.data.report.id } }).catch(() => {});
          } else if (id === 'comm-10') {
            const ann = await callApi('/api/admin/announcements', {
              method: 'POST',
              token: adminToken,
              body: { title: `QA Notice ${suffix}`, body: 'Automated announcement check', severity: 'INFO' },
            });
            assert(ann.status === 201, 'Announcement creation failed');
            const logs = await callApi('/api/admin/audit-logs', { token: adminToken });
            assert(logs.status === 200 && logs.data?.logs?.some((l: any) => l.action === 'ANNOUNCEMENT_CREATED'), 'Audit log missing announcement entry');
            await prisma.platformAnnouncement.deleteMany({ where: { id: ann.data.announcement.id } }).catch(() => {});
          }
        } finally {
          await callApi('/api/auth/logout', { method: 'POST', token: adminToken });
        }
        break;
      }
      case 'sec-1': {
        const u = await registerTempUser('sec1');
        const form = new FormData();
        form.append('file', new Blob([Buffer.from('MZbad')], { type: 'application/x-msdownload' }), 'malware.exe');
        const res = await callApi('/api/users/me/avatar', { method: 'POST', token: u.token, body: form });
        assert(res.status >= 400 && res.status < 500, `Expected 4xx for .exe upload, got ${res.status}`);
        break;
      }
      case 'sec-2': {
        const res = await fetch(`${baseUrl}/api/media/posts/..%2F..%2Fpackage.json`);
        assert(res.status === 400 || res.status === 404, `Path traversal check expected 400/404, got ${res.status}`);
        break;
      }
      case 'sec-3': {
        const r1 = await callApi('/api/admin/overview');
        const r2 = await callApi('/api/messages/conversations');
        assert(r1.status === 401 && r2.status === 401, 'Protected routes did not return 401 when unauthenticated');
        break;
      }
      case 'sec-4': {
        const a = await registerTempUser('s4a');
        const b = await registerTempUser('s4b');
        const intruder = await registerTempUser('s4c');
        const conv = await callApi('/api/messages/conversations', { method: 'POST', token: a.token, body: { targetUserId: b.id } });
        const form = new FormData();
        form.append('file', new Blob([TINY_PNG], { type: 'image/png' }), 'secret.png');
        const up = await callApi(`/api/messages/conversations/${conv.data.conversationId}/attachments`, {
          method: 'POST',
          token: a.token,
          body: form,
        });
        const mediaPath = up.data.message.attachments[0].url;
        const unauthFetch = await fetch(`${baseUrl}${mediaPath}`);
        assert(unauthFetch.status === 401, `Expected 401 for anonymous private media fetch, got ${unauthFetch.status}`);
        const intruderFetch = await fetch(`${baseUrl}${mediaPath}`, { headers: { Authorization: `Bearer ${intruder.token}` } });
        assert(intruderFetch.status === 403, `Expected 403 for non-member private media fetch, got ${intruderFetch.status}`);
        break;
      }
      case 'sec-5': {
        // Use synthetic forwarded IP so we verify real 429 enforcement without locking out 127.0.0.1
        const probeIp = `203.0.113.${Math.floor(Math.random() * 200) + 10}`;
        let got429 = false;
        let sawHeader = false;
        for (let i = 0; i < 50; i++) {
          const r = await callApi('/api/auth/login', {
            method: 'POST',
            headers: { 'X-Forwarded-For': probeIp },
            body: { identifier: 'nobody_qa', password: 'wrong' },
          });
          if (r.headers.get('ratelimit-limit')) sawHeader = true;
          if (r.status === 429) {
            got429 = true;
            break;
          }
        }
        assert(sawHeader && got429, 'authRateLimiter did not expose RateLimit headers or enforce 429');
        break;
      }
      case 'sec-6': {
        const demo = await callApi('/api/auth/demo-accounts');
        const text = JSON.stringify(demo.data);
        assert(!text.includes('ConnectAdmin@2026!') && !text.includes('UserTest@123') && !text.includes('passwordHash'), 'Sensitive secret leaked in demo-accounts');
        const adminRow = await prisma.user.findUnique({ where: { username: 'connect_admin' } });
        assert(adminRow && adminRow.passwordHash.startsWith('$2'), 'connect_admin password is not bcrypt hashed');
        break;
      }
      case 'sec-7': {
        const adminLogin = await callApi('/api/auth/login', {
          method: 'POST',
          body: { identifier: 'connect_admin', password: devAdminPass },
        });
        assert(adminLogin.status === 200 && adminLogin.data?.token, `connect_admin login failed (${adminLogin.status})`);
        const ov = await callApi('/api/admin/overview', { token: adminLogin.data.token });
        assert(ov.status === 200 && typeof ov.data?.storage?.dbBytes === 'number', 'Storage overview missing dbBytes');
        const bk = await callApi('/api/admin/backups', { method: 'POST', token: adminLogin.data.token });
        assert(bk.status === 201 && bk.data?.backup?.filename, 'Backup snapshot creation failed');
        const safeBk = resolveSafeBackupPath(bk.data.backup.filename);
        if (safeBk && fs.existsSync(safeBk)) {
          fs.unlinkSync(safeBk);
        }
        await callApi('/api/auth/logout', { method: 'POST', token: adminLogin.data.token });
        break;
      }
      case 'sec-10': {
        const t0 = Date.now();
        const h = await callApi('/api/health');
        const dt = Date.now() - t0;
        assert(h.status === 200 && h.data?.status === 'ok' && dt < 250, `Health check slow or unhealthy (${h.status}, ${dt}ms)`);
        break;
      }
      default:
        throw new Error(`No automated runner defined for ${id}`);
    }
  } finally {
    if (createdUserIds.length > 0) {
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } }).catch(() => {});
    }
  }
}

const router = Router();

// Hard block in production even if accidentally mounted
router.use((_req, res, next) => {
  if (process.env.NODE_ENV === 'production') {
    res.status(404).json({ error: 'Not found.' });
    return;
  }
  next();
});

router.get('/state', (_req: Request, res: Response) => {
  const store = loadStore();
  res.json(buildStatePayload(store));
});

router.post('/checklist/:id', (req: Request, res: Response) => {
  const id = String(req.params.id);
  const def = CHECKLIST_DEFINITIONS.find((d) => d.id === id);
  if (!def) {
    res.status(404).json({ error: 'Checklist item not found.' });
    return;
  }
  const store = loadStore();
  const prev = store.items[id] || { status: 'NOT_TESTED', lastRunAt: null, durationMs: null, error: null, notes: '' };
  const nextStatus = ['NOT_TESTED', 'PASSED', 'FAILED'].includes(String(req.body?.status))
    ? (String(req.body.status) as ChecklistStatus)
    : prev.status;
  store.items[id] = {
    status: nextStatus,
    lastRunAt: new Date().toISOString(),
    durationMs: prev.durationMs,
    error: nextStatus === 'FAILED' ? String(req.body?.error || prev.error || 'Marked failed manually') : null,
    notes: req.body?.notes !== undefined ? String(req.body.notes).slice(0, 500) : prev.notes,
  };
  saveStore(store);
  res.json(buildStatePayload(store));
});

router.post('/reset', (_req: Request, res: Response) => {
  const empty: DevTestingStore = { items: {}, history: [] };
  saveStore(empty);
  res.json(buildStatePayload(empty));
});

router.post('/run-automated', async (req: Request, res: Response) => {
  const mode = String(req.body?.mode || 'all'); // all | failed | single
  const itemId = req.body?.itemId ? String(req.body.itemId) : null;
  const store = loadStore();

  const candidates = CHECKLIST_DEFINITIONS.filter((def) => {
    if (def.kind !== 'automated') return false;
    if (mode === 'single' && itemId) return def.id === itemId;
    if (mode === 'failed') return store.items[def.id]?.status === 'FAILED';
    return true;
  });

  const port = Number(process.env.PORT || 3000);
  const baseUrl = `http://127.0.0.1:${port}`;
  const runStart = Date.now();
  const startedAt = new Date(runStart).toISOString();
  let passed = 0;
  let failed = 0;

  for (const item of candidates) {
    const t0 = Date.now();
    try {
      await runSingleAutomatedCheck(item.id, baseUrl);
      passed++;
      store.items[item.id] = {
        status: 'PASSED',
        lastRunAt: new Date().toISOString(),
        durationMs: Date.now() - t0,
        error: null,
        notes: store.items[item.id]?.notes || '',
      };
    } catch (err) {
      failed++;
      store.items[item.id] = {
        status: 'FAILED',
        lastRunAt: new Date().toISOString(),
        durationMs: Date.now() - t0,
        error: err instanceof Error ? err.message : String(err),
        notes: store.items[item.id]?.notes || '',
      };
    }
  }

  const entry: TestRunEntry = {
    id: `run_${Date.now()}`,
    startedAt,
    finishedAt: new Date().toISOString(),
    mode,
    totalExecuted: candidates.length,
    passed,
    failed,
    durationMs: Date.now() - runStart,
  };
  store.history = [entry, ...store.history].slice(0, 25);
  saveStore(store);
  res.json({ run: entry, ...buildStatePayload(store) });
});

export default router;
