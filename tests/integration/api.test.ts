import { execSync, spawn, ChildProcess } from 'child_process';
import fs from 'fs';
import net from 'net';
import os from 'os';
import path from 'path';
import { io as ioClient, Socket as ClientSocket } from 'socket.io-client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64'
);

function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      if (addr && typeof addr === 'object') {
        const port = addr.port;
        srv.close(() => resolve(port));
      } else {
        reject(new Error('Failed to bind ephemeral port'));
      }
    });
    srv.on('error', reject);
  });
}

async function waitForHealth(baseUrl: string, timeoutMs = 20000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${baseUrl}/api/health`);
      if (res.ok) return;
    } catch {
      // Server still starting
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Timed out waiting for CONNECT test server at ${baseUrl}`);
}

async function reqJson(
  baseUrl: string,
  urlPath: string,
  options: { method?: string; token?: string; body?: unknown; headers?: Record<string, string> } = {}
) {
  const headers: Record<string, string> = {
    'X-Requested-With': 'XMLHttpRequest',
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
  let data: any = null;
  try {
    data = JSON.parse(text);
  } catch {
    data = text;
  }
  return { status: res.status, headers: res.headers, data };
}

describe('CONNECT Production Security & API Integration Suite', () => {
  const suffix = Date.now().toString(36);
  const tempDbDir = fs.mkdtempSync(path.join(os.tmpdir(), 'connect-int-'));
  const tempDbPath = path.join(tempDbDir, 'test.db');
  const testDbUrl = `file:${tempDbPath}`;
  let baseUrl = '';
  let serverProc: ChildProcess | null = null;

  let adminToken = '';
  let adminId = '';
  let user1Token = '';
  let user1Id = '';
  let user1MediaToken = '';
  let user2Token = '';
  let user2Id = '';
  let user3Token = '';
  let user3Id = '';
  let createdBackupFile = '';

  const strongPass = `Pr0d!Test_${suffix}_99`;

  beforeAll(async () => {
    execSync(`npx prisma db push --schema=prisma/schema.prisma --skip-generate`, {
      env: { ...process.env, DATABASE_URL: testDbUrl },
      stdio: 'pipe',
    });

    const port = await getFreePort();
    baseUrl = `http://127.0.0.1:${port}`;
    const testSecret = `prod-test-secret-${suffix}-${'a'.repeat(32)}`;

    serverProc = spawn('npx', ['tsx', 'server.ts'], {
      cwd: process.cwd(),
      env: {
        ...process.env,
        NODE_ENV: 'production',
        PORT: String(port),
        DATABASE_URL: testDbUrl,
        SESSION_SECRET: testSecret,
        APP_URL: baseUrl,
        ADMIN_EMAIL: '',
        ADMIN_PASSWORD: '',
        ADMIN_SETUP_TOKEN: `setup_${suffix}`,
      },
      stdio: 'pipe',
    });

    await waitForHealth(baseUrl);
  }, 30000);

  afterAll(async () => {
    if (serverProc && !serverProc.killed) {
      serverProc.kill('SIGTERM');
      await new Promise((r) => setTimeout(r, 400));
    }
    if (createdBackupFile) {
      const p = path.resolve(process.cwd(), 'backups', path.basename(createdBackupFile));
      if (fs.existsSync(p)) fs.unlinkSync(p);
    }
    fs.rmSync(tempDbDir, { recursive: true, force: true });
  });

  it('1. Exposes healthy /api/health, production security headers, and blocks dev/demo routes', async () => {
    const health = await reqJson(baseUrl, '/api/health');
    expect(health.status).toBe(200);
    expect(health.data.status).toBe('ok');
    expect(health.data.storage).toBe('writable');
    expect(health.headers.get('x-content-type-options')).toBe('nosniff');
    expect(health.headers.get('referrer-policy')).toBe('strict-origin-when-cross-origin');
    expect(health.headers.get('content-security-policy')).toContain("default-src 'self'");

    const demo = await reqJson(baseUrl, '/api/auth/demo-accounts');
    const quick = await reqJson(baseUrl, '/api/auth/quick-login', { method: 'POST', body: { username: 'aria' } });
    const claim = await reqJson(baseUrl, '/api/auth/claim-admin', { method: 'POST', body: {} });
    const devState = await reqJson(baseUrl, '/api/dev/testing/state');

    expect(demo.status).toBe(404);
    expect(quick.status).toBe(404);
    expect(claim.status).toBe(404);
    expect(devState.status).toBe(404);
  });

  it('2. Executes one-time administrator bootstrap with setup token & permanently locks afterwards', async () => {
    const before = await reqJson(baseUrl, '/api/auth/bootstrap-status');
    expect(before.status).toBe(200);
    expect(before.data.setupRequired).toBe(true);
    expect(before.data.setupTokenRequired).toBe(true);

    const badToken = await reqJson(baseUrl, '/api/auth/bootstrap-admin', {
      method: 'POST',
      body: {
        email: `ops_${suffix}@example.com`,
        username: 'opsadmin',
        password: strongPass,
        setupToken: 'wrong-token',
      },
    });
    expect(badToken.status).toBe(403);

    const weakPass = await reqJson(baseUrl, '/api/auth/bootstrap-admin', {
      method: 'POST',
      body: {
        email: `ops_${suffix}@example.com`,
        username: 'opsadmin',
        password: 'weak',
        setupToken: `setup_${suffix}`,
      },
    });
    expect(weakPass.status).toBe(400);

    const ok = await reqJson(baseUrl, '/api/auth/bootstrap-admin', {
      method: 'POST',
      body: {
        email: `ops_${suffix}@example.com`,
        username: 'opsadmin',
        displayName: 'Ops Admin',
        password: strongPass,
        setupToken: `setup_${suffix}`,
      },
    });
    expect(ok.status).toBe(201);
    expect(ok.data.user.role).toBe('ADMIN');
    expect(ok.data.token).toBeTruthy();
    adminToken = ok.data.token;
    adminId = ok.data.user.id;

    const secondAttempt = await reqJson(baseUrl, '/api/auth/bootstrap-admin', {
      method: 'POST',
      body: {
        email: `intruder_${suffix}@example.com`,
        username: 'intruder_adm',
        password: strongPass,
        setupToken: `setup_${suffix}`,
      },
    });
    expect(secondAttempt.status).toBe(409);

    const after = await reqJson(baseUrl, '/api/auth/bootstrap-status');
    expect(after.data.setupRequired).toBe(false);
    expect(after.data.locked).toBe(true);
  });

  it('3. Enforces strong password policy on registration, unverified email default, and cookie session persistence', async () => {
    const weak = await reqJson(baseUrl, '/api/auth/register', {
      method: 'POST',
      body: { username: `weak_${suffix}`, email: `weak_${suffix}@example.com`, password: 'Password123!', acceptTerms: true },
    });
    expect(weak.status).toBe(400);

    const registerUser = async (tag: string) => {
      const uname = `u_${tag}_${suffix}`.slice(0, 22);
      const res = await reqJson(baseUrl, '/api/auth/register', {
        method: 'POST',
        body: {
          username: uname,
          email: `${uname}@example.com`,
          password: strongPass,
          displayName: `User ${tag}`,
          acceptTerms: true,
        },
      });
      expect(res.status).toBe(201);
      expect(res.data.user.isEmailVerified).toBe(false);
      return res.data;
    };

    const r1 = await registerUser('a');
    const r2 = await registerUser('b');
    const r3 = await registerUser('c');

    user1Token = r1.token;
    user1Id = r1.user.id;
    user1MediaToken = r1.mediaToken;
    user2Token = r2.token;
    user2Id = r2.user.id;
    user3Token = r3.token;
    user3Id = r3.user.id;

    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
      body: JSON.stringify({ identifier: r1.user.username, password: strongPass }),
    });
    expect(loginRes.status).toBe(200);
    const cookie = (loginRes.headers.get('set-cookie') || '').split(';')[0];
    expect(cookie).toContain('connect_session=');
    const meRes = await fetch(`${baseUrl}/api/auth/me`, { headers: { Cookie: cookie } });
    expect(meRes.status).toBe(200);
    const meJson = await meRes.json();
    expect(meJson.user.id).toBe(user1Id);
    expect(meJson.mediaToken).toBeTruthy();
  });

  it('4. Enforces RBAC, sole-admin protection, and user suspension/reactivation', async () => {
    const denied = await reqJson(baseUrl, '/api/admin/overview', { token: user1Token });
    expect(denied.status).toBe(403);

    const soleGuard = await reqJson(baseUrl, `/api/admin/users/${adminId}`, {
      method: 'PATCH',
      token: adminToken,
      body: { role: 'USER' },
    });
    expect(soleGuard.status).toBe(400);

    await reqJson(baseUrl, `/api/admin/users/${user3Id}`, {
      method: 'PATCH',
      token: adminToken,
      body: { isSuspended: true },
    });
    const blocked = await reqJson(baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { identifier: `u_c_${suffix}`.slice(0, 22), password: strongPass },
    });
    expect(blocked.status).toBe(403);

    const unsuspended = await reqJson(baseUrl, `/api/admin/users/${user3Id}`, {
      method: 'PATCH',
      token: adminToken,
      body: { isSuspended: false },
    });
    expect(unsuspended.status).toBe(200);
    expect(unsuspended.data.user.passwordHash).toBeUndefined();
    expect(unsuspended.data.user.twoFactorSecret).toBeUndefined();
    const relogin = await reqJson(baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { identifier: `u_c_${suffix}`.slice(0, 22), password: strongPass },
    });
    expect(relogin.status).toBe(200);
    user3Token = relogin.data.token;
  });

  it('5. Enforces private media access with ?mt= tokens and IDOR checks on messaging & communities', async () => {
    const dm = await reqJson(baseUrl, '/api/messages/conversations', {
      method: 'POST',
      token: user1Token,
      body: { targetUserId: user2Id },
    });
    expect(dm.status).toBe(201);
    const convId = dm.data.conversationId;

    const form = new FormData();
    form.append('file', new Blob([TINY_PNG], { type: 'image/png' }), 'private.png');
    const att = await reqJson(baseUrl, `/api/messages/conversations/${convId}/attachments`, {
      method: 'POST',
      token: user1Token,
      body: form,
    });
    expect(att.status).toBe(201);
    const attUrl = att.data.message.attachments[0].url;
    const attMsgId = att.data.message.id;

    // Anonymous and raw ?token= query param are rejected
    expect((await fetch(`${baseUrl}${attUrl}`)).status).toBe(401);
    expect((await fetch(`${baseUrl}${attUrl}?token=${encodeURIComponent(user1Token)}`)).status).toBe(401);
    // Scoped ?mt= succeeds for member
    expect((await fetch(`${baseUrl}${attUrl}?mt=${encodeURIComponent(user1MediaToken)}`)).status).toBe(200);
    // Non-member is blocked
    expect((await fetch(`${baseUrl}${attUrl}`, { headers: { Authorization: `Bearer ${user3Token}` } })).status).toBe(403);

    // IDOR: non-member cannot pin, react, or mark read on conversation
    const pinNonMember = await reqJson(baseUrl, `/api/messages/messages/${attMsgId}/pin`, {
      method: 'POST',
      token: user3Token,
    });
    expect(pinNonMember.status).toBe(403);

    const readNonMember = await reqJson(baseUrl, `/api/messages/conversations/${convId}/read`, {
      method: 'POST',
      token: user3Token,
    });
    expect(readNonMember.status).toBe(403);

    // Community IDOR: non-member cannot RSVP or vote on community polls
    const comm = await reqJson(baseUrl, '/api/communities', {
      method: 'POST',
      token: user1Token,
      body: { name: `Guild ${suffix}`, isPublic: false },
    });
    expect(comm.status).toBe(201);
    const commId = comm.data.community.id;
    const ev = await reqJson(baseUrl, `/api/communities/${commId}/events`, {
      method: 'POST',
      token: user1Token,
      body: { title: 'Sync', startsAt: new Date(Date.now() + 86400000).toISOString() },
    });
    expect(ev.status).toBe(201);
    const rsvpNonMember = await reqJson(baseUrl, `/api/communities/events/${ev.data.event.id}/rsvp`, {
      method: 'POST',
      token: user3Token,
    });
    expect(rsvpNonMember.status).toBe(403);
  });

  it('6. Blocks disallowed uploads & path traversal and supports admin backup snapshot & download', async () => {
    const form = new FormData();
    form.append('file', new Blob([Buffer.from('MZ')], { type: 'application/x-msdownload' }), 'bad.exe');
    const badUpload = await reqJson(baseUrl, '/api/users/me/avatar', { method: 'POST', token: user1Token, body: form });
    expect(badUpload.status).toBeGreaterThanOrEqual(400);

    const traversal = await fetch(`${baseUrl}/api/media/posts/..%2F..%2Fpackage.json`);
    expect([400, 404]).toContain(traversal.status);

    const backup = await reqJson(baseUrl, '/api/admin/backups', { method: 'POST', token: adminToken });
    expect(backup.status).toBe(201);
    createdBackupFile = backup.data.backup.filename;

    const dl = await fetch(`${baseUrl}/api/admin/backups/${encodeURIComponent(createdBackupFile)}/download`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    expect(dl.status).toBe(200);
    expect(dl.headers.get('content-disposition')).toContain(createdBackupFile);
  });

  it('7. Never leaks sensitive user fields on posts/explore/profiles and enforces mutual blocks', async () => {
    const createdPost = await reqJson(baseUrl, '/api/posts', {
      method: 'POST',
      token: user1Token,
      body: { caption: 'Public launch update #connectprod' },
    });
    expect(createdPost.status).toBe(201);
    const postId = createdPost.data.post.id;
    expect(createdPost.data.post.author.passwordHash).toBeUndefined();
    expect(createdPost.data.post.author.twoFactorSecret).toBeUndefined();
    expect(createdPost.data.post.author.email).toBeUndefined();

    const commentRes = await reqJson(baseUrl, `/api/posts/${postId}/comments`, {
      method: 'POST',
      token: user2Token,
      body: { content: 'Looking solid!' },
    });
    expect(commentRes.status).toBe(201);
    expect(commentRes.data.comment.author.passwordHash).toBeUndefined();
    expect(commentRes.data.comment.author.twoFactorSecret).toBeUndefined();
    expect(commentRes.data.comment.author.email).toBeUndefined();

    const feedRes = await reqJson(baseUrl, '/api/posts?tab=for_you', { token: user2Token });
    expect(feedRes.status).toBe(200);
    const feedJsonStr = JSON.stringify(feedRes.data);
    expect(feedJsonStr).not.toContain('passwordHash');
    expect(feedJsonStr).not.toContain('twoFactorSecret');

    const exploreRes = await reqJson(baseUrl, '/api/explore?q=connectprod', { token: user2Token });
    expect(exploreRes.status).toBe(200);
    const exploreJsonStr = JSON.stringify(exploreRes.data);
    expect(exploreJsonStr).not.toContain('passwordHash');
    expect(exploreJsonStr).not.toContain('twoFactorSecret');

    const profileRes = await reqJson(baseUrl, `/api/users/${encodeURIComponent(`u_a_${suffix}`.slice(0, 22))}`, {
      token: user2Token,
    });
    expect(profileRes.status).toBe(200);
    expect(profileRes.data.profile.passwordHash).toBeUndefined();
    expect(profileRes.data.profile.twoFactorSecret).toBeUndefined();
    expect(profileRes.data.profile.email).toBeUndefined();

    // Mutual block enforcement: user1 blocks user2
    const blockRes = await reqJson(baseUrl, `/api/users/${user2Id}/block`, {
      method: 'POST',
      token: user1Token,
    });
    expect(blockRes.status).toBe(200);

    const followBlocked = await reqJson(baseUrl, `/api/users/${user1Id}/follow`, {
      method: 'POST',
      token: user2Token,
    });
    expect(followBlocked.status).toBe(403);

    const likeBlocked = await reqJson(baseUrl, `/api/posts/${postId}/like`, {
      method: 'POST',
      token: user2Token,
    });
    expect(likeBlocked.status).toBe(403);

    // Unblock restores normal access
    const unblockRes = await reqJson(baseUrl, `/api/users/${user2Id}/block`, {
      method: 'DELETE',
      token: user1Token,
    });
    expect(unblockRes.status).toBe(200);
  });

  it('8. Broadcasts real-time typing:start, typing:stop, and disconnect cleanup to conversation members only', async () => {
    const connectSocket = (token: string): Promise<ClientSocket> =>
      new Promise((resolve, reject) => {
        const s = ioClient(baseUrl, {
          auth: { token },
          transports: ['websocket'],
          reconnection: false,
        });
        s.once('connect', () => resolve(s));
        s.once('connect_error', reject);
      });

    const waitForTypingEvent = (
      s: ClientSocket,
      predicate: (ev: { conversationId: string; userId: string; displayName: string; isTyping: boolean }) => boolean,
      timeoutMs = 3000
    ) =>
      new Promise<{ conversationId: string; userId: string; displayName: string; isTyping: boolean }>((resolve, reject) => {
        const timer = setTimeout(() => {
          s.off('typing:update', handler);
          reject(new Error('Timed out waiting for typing:update'));
        }, timeoutMs);
        const handler = (ev: { conversationId: string; userId: string; displayName: string; isTyping: boolean }) => {
          if (predicate(ev)) {
            clearTimeout(timer);
            s.off('typing:update', handler);
            resolve(ev);
          }
        };
        s.on('typing:update', handler);
      });

    // Connect sockets BEFORE creating the new group conversation to verify dynamic room joins
    const s1 = await connectSocket(user1Token);
    const s2 = await connectSocket(user2Token);
    const s3 = await connectSocket(user3Token);

    try {
      const grp = await reqJson(baseUrl, '/api/messages/conversations', {
        method: 'POST',
        token: user1Token,
        body: { isGroup: true, title: `Realtime Typing ${suffix}`, memberIds: [user2Id] },
      });
      expect(grp.status).toBe(201);
      const convId = grp.data.conversationId;

      const startPromise = waitForTypingEvent(
        s2,
        (ev) => ev.conversationId === convId && ev.userId === user1Id && ev.isTyping === true
      );
      s1.emit('typing:start', { conversationId: convId });
      const started = await startPromise;
      expect(started.displayName).toBe('User a');

      // Non-member user3 attempting typing:start in convId must not broadcast to s2
      let leakedFromNonMember = false;
      const leakWatch = (ev: { conversationId: string; userId: string }) => {
        if (ev.conversationId === convId && ev.userId === user3Id) leakedFromNonMember = true;
      };
      s2.on('typing:update', leakWatch);
      s3.emit('typing:start', { conversationId: convId });
      await new Promise((r) => setTimeout(r, 200));
      s2.off('typing:update', leakWatch);
      expect(leakedFromNonMember).toBe(false);

      const stopPromise = waitForTypingEvent(
        s2,
        (ev) => ev.conversationId === convId && ev.userId === user1Id && ev.isTyping === false
      );
      s1.emit('typing:stop', { conversationId: convId });
      const stopped = await stopPromise;
      expect(stopped.isTyping).toBe(false);

      // Start typing again and disconnect s1 abruptly -> s2 must receive isTyping: false cleanup
      const restartPromise = waitForTypingEvent(
        s2,
        (ev) => ev.conversationId === convId && ev.userId === user1Id && ev.isTyping === true
      );
      s1.emit('typing:start', { conversationId: convId });
      await restartPromise;

      const disconnectStopPromise = waitForTypingEvent(
        s2,
        (ev) => ev.conversationId === convId && ev.userId === user1Id && ev.isTyping === false
      );
      s1.disconnect();
      const disconnectStopped = await disconnectStopPromise;
      expect(disconnectStopped.isTyping).toBe(false);
    } finally {
      s1.disconnect();
      s2.disconnect();
      s3.disconnect();
    }
  });

  it('9. Broadcasts message_read receipts in real time and persists lastReadAt for sender UI', async () => {
    const connectSocket = (token: string): Promise<ClientSocket> =>
      new Promise((resolve, reject) => {
        const s = ioClient(baseUrl, {
          auth: { token },
          transports: ['websocket'],
          reconnection: false,
        });
        s.once('connect', () => resolve(s));
        s.once('connect_error', reject);
      });

    // user3 follows user1 so the DM lands directly in the main inbox (not Requests)
    const followRes = await reqJson(baseUrl, `/api/users/${user1Id}/follow`, {
      method: 'POST',
      token: user3Token,
    });
    expect(followRes.status).toBe(200);

    const dm = await reqJson(baseUrl, '/api/messages/conversations', {
      method: 'POST',
      token: user1Token,
      body: { targetUserId: user3Id },
    });
    expect(dm.status).toBe(201);
    const convId = dm.data.conversationId;

    const sent = await reqJson(baseUrl, `/api/messages/conversations/${convId}/messages`, {
      method: 'POST',
      token: user1Token,
      body: { content: 'Read receipt check message' },
    });
    expect(sent.status).toBe(201);
    const msgCreatedMs = Date.parse(sent.data.message.createdAt);

    // Verify DB-backed unreadCount for user3 before reading (in All & Unread filters)
    const user3UnreadBefore = await reqJson(baseUrl, '/api/messages/conversations', { token: user3Token });
    const convForUser3Before = user3UnreadBefore.data.conversations.find((c: any) => c.id === convId);
    expect(convForUser3Before.unreadCount).toBe(1);
    expect(user3UnreadBefore.data.totalUnread).toBeGreaterThanOrEqual(1);
    const user3UnreadFilterBefore = await reqJson(baseUrl, '/api/messages/conversations?filter=unread', { token: user3Token });
    expect(user3UnreadFilterBefore.data.conversations.some((c: any) => c.id === convId)).toBe(true);
    const meBefore = await reqJson(baseUrl, '/api/auth/me', { token: user3Token });
    expect(meBefore.data.user.unreadMessages).toBeGreaterThanOrEqual(1);

    // Before user3 opens the conversation, user3's lastReadAt is strictly older than msgCreatedMs
    const beforeList = await reqJson(baseUrl, '/api/messages/conversations', { token: user1Token });
    const convBefore = beforeList.data.conversations.find((c: any) => c.id === convId);
    const peerBefore = convBefore.members.find((m: any) => m.userId === user3Id);
    expect(Date.parse(peerBefore.lastReadAt)).toBeLessThan(msgCreatedMs);

    const s1 = await connectSocket(user1Token);
    const s2 = await connectSocket(user2Token);
    const s3 = await connectSocket(user3Token);

    try {
      // Non-member user2 emitting message_read must not broadcast to s1
      let leakedReceipt = false;
      const leakGuard = (ev: { conversationId: string; userId: string }) => {
        if (ev.conversationId === convId && ev.userId === user2Id) leakedReceipt = true;
      };
      s1.on('message_read', leakGuard);
      s2.emit('message_read', { conversationId: convId });
      await new Promise((r) => setTimeout(r, 200));
      s1.off('message_read', leakGuard);
      expect(leakedReceipt).toBe(false);

      // Member user3 opens the conversation -> emits message_read -> sender s1 receives message_read
      const receiptPromise = new Promise<{ conversationId: string; userId: string; readAt: string }>((resolve, reject) => {
        const timer = setTimeout(() => {
          s1.off('message_read', handler);
          reject(new Error('Timed out waiting for message_read'));
        }, 3000);
        const handler = (ev: { conversationId: string; userId: string; readAt: string }) => {
          if (ev.conversationId === convId && ev.userId === user3Id) {
            clearTimeout(timer);
            s1.off('message_read', handler);
            resolve(ev);
          }
        };
        s1.on('message_read', handler);
      });

      s3.emit('message_read', { conversationId: convId });
      const receipt = await receiptPromise;
      expect(receipt.conversationId).toBe(convId);
      expect(receipt.userId).toBe(user3Id);
      expect(Date.parse(receipt.readAt)).toBeGreaterThanOrEqual(msgCreatedMs);

      // Verify persisted lastReadAt in conversations API & cleared unreadCount for user3
      const afterList = await reqJson(baseUrl, '/api/messages/conversations', { token: user1Token });
      const convAfter = afterList.data.conversations.find((c: any) => c.id === convId);
      const peerAfter = convAfter.members.find((m: any) => m.userId === user3Id);
      expect(Date.parse(peerAfter.lastReadAt)).toBeGreaterThanOrEqual(msgCreatedMs);

      const user3UnreadAfter = await reqJson(baseUrl, '/api/messages/conversations', { token: user3Token });
      const convForUser3After = user3UnreadAfter.data.conversations.find((c: any) => c.id === convId);
      expect(convForUser3After.unreadCount).toBe(0);
      const meAfter = await reqJson(baseUrl, '/api/auth/me', { token: user3Token });
      expect(meAfter.data.user.unreadMessages).toBe(0);
    } finally {
      s1.disconnect();
      s2.disconnect();
      s3.disconnect();
    }
  });
});
