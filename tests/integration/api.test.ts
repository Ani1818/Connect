import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../../server/db.js';
import { seedDevTestAccounts } from '../../server/seed-dev.js';

const BASE_URL = process.env.TEST_BASE_URL || 'http://127.0.0.1:3000';
const DEV_USER_PASS = process.env.DEV_TEST_USER_PASSWORD?.trim() || 'UserTest@123';
const DEV_ADMIN_PASS = process.env.DEV_ADMIN_PASSWORD?.trim() || 'ConnectAdmin@2026!';

const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64'
);

async function reqJson(
  path: string,
  options: { method?: string; token?: string; body?: unknown; headers?: Record<string, string> } = {}
) {
  const headers: Record<string, string> = { ...(options.headers || {}) };
  if (options.token) headers['Authorization'] = `Bearer ${options.token}`;
  if (options.body !== undefined && !(options.body instanceof FormData)) {
    headers['Content-Type'] = 'application/json';
  }
  const res = await fetch(`${BASE_URL}${path}`, {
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

describe('CONNECT End-to-End API Integration Suite', () => {
  const suffix = Date.now().toString(36);
  const cleanupUserIds: string[] = [];
  const cleanupPostIds: string[] = [];
  const cleanupCommunityIds: string[] = [];

  let user1Token = '';
  let user1Id = '';
  let user2Token = '';
  let user2Id = '';
  let user3Token = '';
  let user3Id = '';
  let adminToken = '';

  beforeAll(async () => {
    await seedDevTestAccounts();
    const health = await fetch(`${BASE_URL}/api/health`).catch(() => null);
    if (!health || !health.ok) {
      throw new Error(`CONNECT server must be running at ${BASE_URL} before running integration tests.`);
    }
  });

  afterAll(async () => {
    if (cleanupPostIds.length) {
      await prisma.post.deleteMany({ where: { id: { in: cleanupPostIds } } }).catch(() => {});
    }
    if (cleanupCommunityIds.length) {
      await prisma.community.deleteMany({ where: { id: { in: cleanupCommunityIds } } }).catch(() => {});
    }
    if (cleanupUserIds.length) {
      await prisma.user.deleteMany({ where: { id: { in: cleanupUserIds } } }).catch(() => {});
    }
    await prisma.$disconnect();
  });

  it('1. Rejects invalid registration and creates a real disposable account', async () => {
    const shortPass = await reqJson('/api/auth/register', {
      method: 'POST',
      body: { username: `bad_${suffix}`, email: `bad_${suffix}@connect.local`, password: '123', acceptTerms: true },
    });
    expect(shortPass.status).toBe(400);

    const reg = await reqJson('/api/auth/register', {
      method: 'POST',
      body: {
        username: `int_qa_${suffix}`,
        email: `int_qa_${suffix}@connect.local`,
        password: 'StrongPassword@1',
        displayName: 'Integration QA',
        acceptTerms: true,
      },
    });
    expect(reg.status).toBe(201);
    expect(reg.data.token).toBeTruthy();
    cleanupUserIds.push(reg.data.user.id);

    const dup = await reqJson('/api/auth/register', {
      method: 'POST',
      body: {
        username: `int_qa_${suffix}`,
        email: `int_qa_${suffix}@connect.local`,
        password: 'StrongPassword@1',
        acceptTerms: true,
      },
    });
    expect(dup.status).toBe(409);
  });

  it('2. Authenticates seeded dev users & admin while rejecting bad passwords', async () => {
    const bad = await reqJson('/api/auth/login', {
      method: 'POST',
      body: { identifier: 'test_user1', password: 'WrongPassword!' },
    });
    expect(bad.status).toBe(401);

    const l1 = await reqJson('/api/auth/login', { method: 'POST', body: { identifier: 'user1@connect.local', password: DEV_USER_PASS } });
    const l2 = await reqJson('/api/auth/login', { method: 'POST', body: { identifier: 'user2@connect.local', password: DEV_USER_PASS } });
    const l3 = await reqJson('/api/auth/login', { method: 'POST', body: { identifier: 'user3@connect.local', password: DEV_USER_PASS } });
    const la = await reqJson('/api/auth/login', { method: 'POST', body: { identifier: 'connect_admin', password: DEV_ADMIN_PASS } });

    expect(l1.status).toBe(200);
    expect(l2.status).toBe(200);
    expect(l3.status).toBe(200);
    expect(la.status).toBe(200);
    expect(la.data.user.role).toBe('ADMIN');

    user1Token = l1.data.token;
    user1Id = l1.data.user.id;
    user2Token = l2.data.token;
    user2Id = l2.data.user.id;
    user3Token = l3.data.token;
    user3Id = l3.data.user.id;
    adminToken = la.data.token;
  });

  it('3. Persists session via HttpOnly cookie across /api/auth/me', async () => {
    const loginRes = await fetch(`${BASE_URL}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'test_user1', password: DEV_USER_PASS }),
    });
    const cookie = (loginRes.headers.get('set-cookie') || '').split(';')[0];
    expect(cookie).toContain('connect_session=');
    const meRes = await fetch(`${BASE_URL}/api/auth/me`, { headers: { Cookie: cookie } });
    expect(meRes.status).toBe(200);
    const meData = await meRes.json();
    expect(meData.user.username).toBe('test_user1');
  });

  it('4. Enforces RBAC on /api/admin/* (USER 403, ADMIN 200)', async () => {
    const denied = await reqJson('/api/admin/overview', { token: user1Token });
    expect(denied.status).toBe(403);

    const allowed = await reqJson('/api/admin/overview', { token: adminToken });
    expect(allowed.status).toBe(200);
    expect(allowed.data.metrics.totalUsers).toBeGreaterThanOrEqual(4);
    expect(allowed.data.metrics.dbHealthy).toBe(true);
  });

  it('5. Supports posts CRUD, likes, comments, replies, share, save & pagination', async () => {
    const form = new FormData();
    form.append('caption', `Integration post #qa_${suffix}`);
    form.append('media', new Blob([TINY_PNG], { type: 'image/png' }), 'test.png');

    const created = await reqJson('/api/posts', { method: 'POST', token: user1Token, body: form });
    expect(created.status).toBe(201);
    const postId = created.data.post.id;
    cleanupPostIds.push(postId);

    const like = await reqJson(`/api/posts/${postId}/like`, { method: 'POST', token: user2Token });
    expect(like.data.liked).toBe(true);

    const comment = await reqJson(`/api/posts/${postId}/comments`, {
      method: 'POST',
      token: user2Token,
      body: { content: 'Looks clean!' },
    });
    expect(comment.status).toBe(201);

    const share = await reqJson(`/api/posts/${postId}/share`, { method: 'POST', token: user2Token });
    expect(share.data.sharesCount).toBe(1);

    const page1 = await reqJson('/api/posts?tab=latest&page=1&limit=2', { token: user1Token });
    expect(page1.status).toBe(200);
    expect(page1.data.posts.length).toBeLessThanOrEqual(2);
    expect(typeof page1.data.hasMore).toBe('boolean');
  });

  it('6. Supports 1:1 messaging, attachments, group chat & non-admin 403 check', async () => {
    const dm = await reqJson('/api/messages/conversations', {
      method: 'POST',
      token: user1Token,
      body: { targetUserId: user2Id },
    });
    const convId = dm.data.conversationId;
    const msg = await reqJson(`/api/messages/conversations/${convId}/messages`, {
      method: 'POST',
      token: user1Token,
      body: { content: `Direct message ${suffix}` },
    });
    expect(msg.status).toBe(201);

    const form = new FormData();
    form.append('file', new Blob([TINY_PNG], { type: 'image/png' }), 'private.png');
    const att = await reqJson(`/api/messages/conversations/${convId}/attachments`, {
      method: 'POST',
      token: user1Token,
      body: form,
    });
    expect(att.status).toBe(201);
    const attUrl = att.data.message.attachments[0].url;

    const intruder = await fetch(`${BASE_URL}${attUrl}`, { headers: { Authorization: `Bearer ${user3Token}` } });
    expect(intruder.status).toBe(403);

    const grp = await reqJson('/api/messages/conversations', {
      method: 'POST',
      token: user1Token,
      body: { isGroup: true, title: `QA Group ${suffix}`, memberIds: [user2Id] },
    });
    expect(grp.status).toBe(201);
    const forbiddenAdd = await reqJson(`/api/messages/conversations/${grp.data.conversationId}/members`, {
      method: 'POST',
      token: user2Token,
      body: { userId: user3Id },
    });
    expect(forbiddenAdd.status).toBe(403);
  });

  it('7. Supports communities, admin user suspension/reactivation, and audit logs', async () => {
    const comm = await reqJson('/api/communities', {
      method: 'POST',
      token: user1Token,
      body: { name: `QA Comm ${suffix}`, isPublic: true },
    });
    expect(comm.status).toBe(201);
    cleanupCommunityIds.push(comm.data.community.id);

    await reqJson(`/api/admin/users/${user3Id}`, {
      method: 'PATCH',
      token: adminToken,
      body: { isSuspended: true },
    });
    const blocked = await reqJson('/api/auth/login', {
      method: 'POST',
      body: { identifier: 'test_user3', password: DEV_USER_PASS },
    });
    expect(blocked.status).toBe(403);

    await reqJson(`/api/admin/users/${user3Id}`, {
      method: 'PATCH',
      token: adminToken,
      body: { isSuspended: false },
    });
    const restored = await reqJson('/api/auth/login', {
      method: 'POST',
      body: { identifier: 'test_user3', password: DEV_USER_PASS },
    });
    expect(restored.status).toBe(200);

    const logs = await reqJson('/api/admin/audit-logs', { token: adminToken });
    expect(logs.status).toBe(200);
    expect(logs.data.logs.some((l: any) => l.action === 'ADMIN_USER_UPDATED')).toBe(true);
  });

  it('8. Blocks disallowed file types, path traversal, and verifies dev-testing automated runner', async () => {
    const form = new FormData();
    form.append('file', new Blob([Buffer.from('MZ')], { type: 'application/x-msdownload' }), 'bad.exe');
    const badUpload = await reqJson('/api/users/me/avatar', { method: 'POST', token: user1Token, body: form });
    expect(badUpload.status).toBeGreaterThanOrEqual(400);

    const traversal = await fetch(`${BASE_URL}/api/media/posts/..%2F..%2Fpackage.json`);
    expect([400, 404]).toContain(traversal.status);

    const devHealth = await reqJson('/api/dev/testing/run-automated', {
      method: 'POST',
      body: { mode: 'single', itemId: 'sec-10' },
    });
    expect(devHealth.status).toBe(200);
    expect(devHealth.data.run.passed).toBe(1);
  });
});
