import 'dotenv/config';
import fs from 'fs';
import path from 'path';
import {
  BOOTSTRAP_CONFIG_KEY,
  BOOTSTRAP_PENDING_HASH,
  ensureBootstrapAdmin,
} from '../server/bootstrap-admin.js';
import { prisma } from '../server/db.js';
import { DATABASE_ROOT, STORAGE_CATEGORIES, STORAGE_ROOT } from '../server/security.js';

const DEMO_NON_ADMIN_EMAILS = new Set([
  'user1@connect.local',
  'user2@connect.local',
  'user3@connect.local',
  'aria@connect.local',
  'marcus@connect.local',
  'elena@connect.local',
  'devon@connect.local',
]);

const DEMO_NON_ADMIN_USERNAMES = new Set([
  'test_user1',
  'test_user2',
  'test_user3',
  'aria',
  'marcus',
  'elena',
  'devon',
]);

const DEMO_HASHTAGS = ['designsystems', 'architecture', 'synthwave', 'localfirst'];

async function cleanupOrphanedSeedMedia(): Promise<number> {
  const [avatars, covers, postMedia, stories, reels, communityIcons, attachments] = await Promise.all([
    prisma.profile.findMany({ select: { avatarUrl: true, coverUrl: true } }),
    prisma.user.findMany({ select: { id: true } }),
    prisma.postMedia.findMany({ select: { url: true } }),
    prisma.story.findMany({ select: { mediaUrl: true } }),
    prisma.reel.findMany({ select: { videoUrl: true, coverUrl: true } }),
    prisma.community.findMany({ select: { iconUrl: true, bannerUrl: true } }),
    prisma.messageAttachment.findMany({ select: { url: true } }),
  ]);

  void covers;
  const referencedUrls = new Set<string>();
  for (const p of avatars) {
    if (p.avatarUrl) referencedUrls.add(p.avatarUrl);
    if (p.coverUrl) referencedUrls.add(p.coverUrl);
  }
  for (const m of postMedia) referencedUrls.add(m.url);
  for (const s of stories) if (s.mediaUrl) referencedUrls.add(s.mediaUrl);
  for (const r of reels) {
    if (r.videoUrl) referencedUrls.add(r.videoUrl);
    if (r.coverUrl) referencedUrls.add(r.coverUrl);
  }
  for (const c of communityIcons) {
    if (c.iconUrl) referencedUrls.add(c.iconUrl);
    if (c.bannerUrl) referencedUrls.add(c.bannerUrl);
  }
  for (const a of attachments) referencedUrls.add(a.url);

  let removedFiles = 0;
  for (const category of STORAGE_CATEGORIES) {
    const dir = path.join(STORAGE_ROOT, category);
    if (!fs.existsSync(dir)) continue;
    for (const file of fs.readdirSync(dir)) {
      if (!file.startsWith('seed_')) continue;
      const mediaPath = `/api/media/${category}/${file}`;
      if (!referencedUrls.has(mediaPath)) {
        fs.unlinkSync(path.join(dir, file));
        removedFiles += 1;
      }
    }
  }
  return removedFiles;
}

async function runCleanup(): Promise<void> {
  const allUsers = await prisma.user.findMany({
    select: {
      id: true,
      username: true,
      email: true,
      role: true,
      isDevAccount: true,
      passwordHash: true,
      createdAt: true,
    },
    orderBy: { createdAt: 'asc' },
  });

  const admins = allUsers.filter((u) => u.role === 'ADMIN');
  const primaryAdmin = admins[0] || null;

  // Non-admin demo accounts + any duplicate dev admins beyond the single primary admin
  const demoUsers = allUsers.filter((u) => {
    if (primaryAdmin && u.id === primaryAdmin.id) return false;
    if (u.role === 'ADMIN' && (u.isDevAccount || u.email === 'admin@connect.local')) return true;
    const emailLower = (u.email || '').toLowerCase();
    const unameLower = u.username.toLowerCase();
    return (
      DEMO_NON_ADMIN_EMAILS.has(emailLower) ||
      DEMO_NON_ADMIN_USERNAMES.has(unameLower) ||
      (u.isDevAccount && u.role !== 'ADMIN')
    );
  });

  const demoUserIds = demoUsers.map((u) => u.id);
  let removedConversations = 0;
  let removedCommunities = 0;
  let removedPosts = 0;
  let removedStories = 0;
  let removedReels = 0;
  let removedReports = 0;
  let removedAnnouncements = 0;

  if (demoUserIds.length > 0) {
    // 1. Identify demo-authored posts so associated reports can also be removed cleanly
    const demoPosts = await prisma.post.findMany({
      where: { authorId: { in: demoUserIds } },
      select: { id: true },
    });
    const demoPostIds = demoPosts.map((p) => p.id);

    // 2. Remove conversations whose entire membership consists of demo users (or empty after demo removal)
    const demoConvs = await prisma.conversation.findMany({
      where: {
        OR: [
          { createdById: { in: demoUserIds } },
          { members: { some: { userId: { in: demoUserIds } } } },
        ],
      },
      include: {
        members: { select: { userId: true } },
      },
    });
    const convIdsToDelete = demoConvs
      .filter((c) => c.members.every((m) => demoUserIds.includes(m.userId)))
      .map((c) => c.id);

    if (convIdsToDelete.length > 0) {
      const delConvs = await prisma.conversation.deleteMany({
        where: { id: { in: convIdsToDelete } },
      });
      removedConversations = delConvs.count;
    }

    // 3. Remove communities owned by demo users (cascade removes channels, channel messages, events, members)
    const delComms = await prisma.community.deleteMany({
      where: { ownerId: { in: demoUserIds } },
    });
    removedCommunities = delComms.count;

    // 4. Remove moderation reports filed by demo users or targeting demo users/posts
    const delReports = await prisma.report.deleteMany({
      where: {
        OR: [
          { reporterId: { in: demoUserIds } },
          ...(demoUserIds.length > 0 ? [{ targetType: 'USER', targetId: { in: demoUserIds } }] : []),
          ...(demoPostIds.length > 0 ? [{ targetType: 'POST', targetId: { in: demoPostIds } }] : []),
        ],
      },
    });
    removedReports = delReports.count;

    // 5. Remove announcements authored by demo users
    const delAnn = await prisma.platformAnnouncement.deleteMany({
      where: { authorId: { in: demoUserIds } },
    });
    removedAnnouncements = delAnn.count;

    // 6. Remove stories, reels, posts authored by demo users explicitly for accurate counts
    const [delStories, delReels, delPosts] = await Promise.all([
      prisma.story.deleteMany({ where: { authorId: { in: demoUserIds } } }),
      prisma.reel.deleteMany({ where: { authorId: { in: demoUserIds } } }),
      prisma.post.deleteMany({ where: { authorId: { in: demoUserIds } } }),
    ]);
    removedStories = delStories.count;
    removedReels = delReels.count;
    removedPosts = delPosts.count;

    // 7. Remove remaining relations & the demo user accounts themselves (cascading profile, settings, sessions, messages, notifications)
    await prisma.message.deleteMany({ where: { senderId: { in: demoUserIds } } });
    await prisma.auditLog.deleteMany({ where: { actorId: { in: demoUserIds } } });
    await prisma.user.deleteMany({ where: { id: { in: demoUserIds } } });
  }

  // 8. Prune orphaned zero-member conversations left from prior test/demo runs
  const orphanedConvs = await prisma.conversation.deleteMany({
    where: { members: { none: {} } },
  });
  removedConversations += orphanedConvs.count;

  // 9. Prune unused demo hashtags without touching genuine community hashtags
  for (const tag of DEMO_HASHTAGS) {
    const h = await prisma.hashtag.findUnique({
      where: { tag },
      include: { _count: { select: { posts: true } } },
    });
    if (h && h._count.posts === 0) {
      await prisma.hashtag.delete({ where: { id: h.id } });
    }
  }

  // 9. Preserve the single legitimate ADMIN account, but strip shared development credentials
  let adminAction = 'none';
  if (primaryAdmin) {
    const hasEnvAdmin = Boolean(process.env.ADMIN_EMAIL?.trim() && process.env.ADMIN_PASSWORD?.trim());
    const isDevSeededAdmin =
      primaryAdmin.isDevAccount ||
      primaryAdmin.email === 'admin@connect.local' ||
      primaryAdmin.username === 'connect_admin';

    await prisma.session.deleteMany({ where: { userId: primaryAdmin.id } });
    await prisma.verificationToken.deleteMany({ where: { userId: primaryAdmin.id } });

    if (hasEnvAdmin) {
      await ensureBootstrapAdmin();
      adminAction = 'rotated_via_env';
    } else if (isDevSeededAdmin) {
      const adminUsernameAvailable = !(await prisma.user.findFirst({
        where: { username: 'admin', id: { not: primaryAdmin.id } },
      }));
      await prisma.user.update({
        where: { id: primaryAdmin.id },
        data: {
          username: adminUsernameAvailable ? 'admin' : primaryAdmin.username,
          email: null,
          passwordHash: BOOTSTRAP_PENDING_HASH,
          isDevAccount: false,
          mustChangePassword: true,
          twoFactorEnabled: false,
          twoFactorSecret: null,
        },
      });
      await prisma.profile.upsert({
        where: { userId: primaryAdmin.id },
        update: {
          displayName: 'Platform Administrator',
          bio: 'CONNECT Platform Administrator',
        },
        create: {
          userId: primaryAdmin.id,
          displayName: 'Platform Administrator',
          bio: 'CONNECT Platform Administrator',
          onboardingDone: true,
        },
      });
      await prisma.systemConfig.deleteMany({ where: { key: BOOTSTRAP_CONFIG_KEY } });
      adminAction = 'preserved_admin_stripped_dev_credentials_pending_bootstrap';
    } else {
      adminAction = 'preserved_existing_production_admin';
    }
  } else if (process.env.ADMIN_EMAIL?.trim() && process.env.ADMIN_PASSWORD?.trim()) {
    await ensureBootstrapAdmin();
    adminAction = 'created_via_env';
  }

  // 10. Clean up orphaned seed media files & dev testing state file
  const removedSeedFiles = await cleanupOrphanedSeedMedia();
  const devStateFile = path.join(DATABASE_ROOT, 'dev-testing-state.json');
  let removedDevStateFile = false;
  if (fs.existsSync(devStateFile)) {
    fs.unlinkSync(devStateFile);
    removedDevStateFile = true;
  }

  // 11. Report final post-cleanup counts
  const remainingUsers = await prisma.user.findMany({
    select: { id: true, username: true, email: true, role: true, isDevAccount: true },
  });
  const remainingCounts = {
    users: remainingUsers.length,
    posts: await prisma.post.count(),
    stories: await prisma.story.count(),
    reels: await prisma.reel.count(),
    conversations: await prisma.conversation.count(),
    messages: await prisma.message.count(),
    communities: await prisma.community.count(),
    notifications: await prisma.notification.count(),
    reports: await prisma.report.count(),
    announcements: await prisma.platformAnnouncement.count(),
  };

  console.log(
    JSON.stringify(
      {
        status: 'cleanup_complete',
        removed: {
          demoUsers: demoUserIds.length,
          posts: removedPosts,
          stories: removedStories,
          reels: removedReels,
          conversations: removedConversations,
          communities: removedCommunities,
          reports: removedReports,
          announcements: removedAnnouncements,
          seedMediaFiles: removedSeedFiles,
          devTestingStateFile: removedDevStateFile,
        },
        adminAction,
        remainingUsers,
        remainingCounts,
      },
      null,
      2
    )
  );
}

runCleanup()
  .catch((err) => {
    console.error('Demo cleanup failed:', err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
