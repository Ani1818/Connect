import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { prisma } from './db.js';
import { hashPassword } from './security.js';
import { seedDevTestAccounts } from './seed-dev.js';
import { ensureLocalDirectories, ensureSampleReelVideo } from './storage.js';

function copyAssetToStorage(srcRelative: string, category: string, destFilename: string): string {
  const srcPath = path.resolve(process.cwd(), srcRelative);
  const destPath = path.resolve(process.cwd(), 'storage', category, destFilename);
  if (fs.existsSync(srcPath) && !fs.existsSync(destPath)) {
    fs.copyFileSync(srcPath, destPath);
  }
  if (fs.existsSync(destPath)) {
    return `/api/media/${category}/${destFilename}`;
  }
  return '';
}

export async function seedDatabaseIfEmpty(): Promise<void> {
  ensureLocalDirectories();
  const existingUsers = await prisma.user.count();
  if (existingUsers > 0) {
    if (process.env.NODE_ENV !== 'production') {
      await seedDevTestAccounts();
    }
    return;
  }

  const ariaAvatar = copyAssetToStorage(
    'src/assets/images/avatar_aria_1795440602417.jpg',
    'profiles',
    'seed_aria_avatar.jpg'
  );
  const marcusAvatar = copyAssetToStorage(
    'src/assets/images/avatar_marcus_1795440601120.jpg',
    'profiles',
    'seed_marcus_avatar.jpg'
  );
  const elenaAvatar = copyAssetToStorage(
    'src/assets/images/avatar_elena_1795440601852.jpg',
    'profiles',
    'seed_elena_avatar.jpg'
  );
  const archPostImg = copyAssetToStorage(
    'src/assets/images/post_architecture_1795440601522.jpg',
    'posts',
    'seed_architecture.jpg'
  );
  const synthPostImg = copyAssetToStorage(
    'src/assets/images/post_synth_studio_1795440602267.jpg',
    'posts',
    'seed_synth_studio.jpg'
  );

  // Copy studio images for story/cover usage
  const coverArch = copyAssetToStorage(
    'src/assets/images/post_architecture_1795440601522.jpg',
    'profiles',
    'seed_cover_arch.jpg'
  );
  const storyArch = copyAssetToStorage(
    'src/assets/images/post_architecture_1795440601522.jpg',
    'stories',
    'seed_story_arch.jpg'
  );
  const storySynth = copyAssetToStorage(
    'src/assets/images/post_synth_studio_1795440602267.jpg',
    'stories',
    'seed_story_synth.jpg'
  );

  // Generate real local MP4 reels via FFmpeg
  const reelVideo1 = await ensureSampleReelVideo('seed_reel_synth.mp4', '0x1B1833', '0x8CCBFF');
  const reelVideo2 = await ensureSampleReelVideo('seed_reel_arch.mp4', '0x251C3E', '0xF3B8D8');

  // Preview demo users use a per-boot ephemeral password hash and quick-login in preview
  const demoPass = () => hashPassword(crypto.randomBytes(16).toString('hex'));

  const aria = await prisma.user.create({
    data: {
      username: 'aria',
      email: 'aria@connect.local',
      passwordHash: demoPass(),
      role: 'CREATOR',
      isVerified: true,
      isEmailVerified: true,
      isOnline: true,
      profile: {
        create: {
          displayName: 'Aria Vance',
          bio: 'Architectural photographer & spatial designer. Documenting light, concrete, and quiet spaces.',
          website: 'https://ariavance.studio',
          location: 'San Francisco, CA',
          avatarUrl: ariaAvatar,
          coverUrl: coverArch,
          onboardingDone: true,
        },
      },
      settings: { create: { theme: 'dark', accentColor: '#6C4CE3' } },
    },
  });

  const marcus = await prisma.user.create({
    data: {
      username: 'marcus',
      email: 'marcus@connect.local',
      passwordHash: demoPass(),
      role: 'USER',
      isVerified: false,
      isEmailVerified: true,
      isOnline: true,
      profile: {
        create: {
          displayName: 'Marcus Chen',
          bio: 'Systems engineer & analog synth tinkerer. Building local-first tools.',
          website: 'https://marcuschen.dev',
          location: 'Seattle, WA',
          avatarUrl: marcusAvatar,
          coverUrl: synthPostImg,
          onboardingDone: true,
        },
      },
      settings: { create: { theme: 'dark', accentColor: '#8CCBFF' } },
    },
  });

  const elena = await prisma.user.create({
    data: {
      username: 'elena',
      email: 'elena@connect.local',
      passwordHash: demoPass(),
      role: 'CREATOR',
      isVerified: true,
      isEmailVerified: true,
      isOnline: false,
      profile: {
        create: {
          displayName: 'Elena Rostova',
          bio: 'Digital illustrator, clay UI explorer & community host.',
          website: 'https://elenarostova.art',
          location: 'Brooklyn, NY',
          avatarUrl: elenaAvatar,
          coverUrl: coverArch,
          onboardingDone: true,
        },
      },
      settings: { create: { theme: 'dark', accentColor: '#F3B8D8' } },
    },
  });

  const devon = await prisma.user.create({
    data: {
      username: 'devon',
      email: 'devon@connect.local',
      passwordHash: demoPass(),
      role: 'MODERATOR',
      isVerified: true,
      isEmailVerified: true,
      isOnline: true,
      profile: {
        create: {
          displayName: 'Devon Brooks',
          bio: 'Community steward & open-web moderator. Keeping spaces welcoming.',
          location: 'Austin, TX',
          avatarUrl: marcusAvatar,
          onboardingDone: true,
        },
      },
      settings: { create: { theme: 'dark', accentColor: '#6C4CE3' } },
    },
  });

  // Follow relationships
  await prisma.follow.createMany({
    data: [
      { followerId: aria.id, followingId: marcus.id, isCloseFriend: true },
      { followerId: aria.id, followingId: elena.id, isCloseFriend: true },
      { followerId: marcus.id, followingId: aria.id, isCloseFriend: true },
      { followerId: marcus.id, followingId: elena.id },
      { followerId: elena.id, followingId: aria.id },
      { followerId: elena.id, followingId: devon.id },
      { followerId: devon.id, followingId: aria.id },
    ],
  });

  // Hashtags
  const hDesign = await prisma.hashtag.create({ data: { tag: 'designsystems', usageCount: 14 } });
  const hArch = await prisma.hashtag.create({ data: { tag: 'architecture', usageCount: 22 } });
  const hSynth = await prisma.hashtag.create({ data: { tag: 'synthwave', usageCount: 11 } });
  const hLocal = await prisma.hashtag.create({ data: { tag: 'localfirst', usageCount: 18 } });

  // Posts (including carousel, single image, pinned, collaborative, text-only)
  const post1 = await prisma.post.create({
    data: {
      authorId: aria.id,
      collaboratorId: elena.id,
      caption:
        'Blue hour inside the new glass atrium. Testing natural tungsten reflections against deep twilight concrete. #architecture #designsystems',
      location: 'Pier 27 Studio, San Francisco',
      audience: 'PUBLIC',
      isPinned: true,
      viewsCount: 1240,
      media: {
        create: [
          { mediaType: 'IMAGE', url: archPostImg, orderIndex: 0 },
          { mediaType: 'IMAGE', url: synthPostImg, orderIndex: 1 },
        ],
      },
      hashtags: {
        create: [{ hashtagId: hArch.id }, { hashtagId: hDesign.id }],
      },
    },
  });

  const post2 = await prisma.post.create({
    data: {
      authorId: marcus.id,
      caption:
        'Late night routing session on the analog polysynth while shipping our new WebRTC signaling stack. Everything runs on local disk with zero cloud dependencies. #synthwave #localfirst',
      location: 'Capitol Hill Lab, Seattle',
      audience: 'PUBLIC',
      viewsCount: 890,
      media: {
        create: [{ mediaType: 'IMAGE', url: synthPostImg, orderIndex: 0 }],
      },
      hashtags: {
        create: [{ hashtagId: hSynth.id }, { hashtagId: hLocal.id }],
      },
    },
  });

  const post3 = await prisma.post.create({
    data: {
      authorId: elena.id,
      caption:
        'Exploring soft claymorphism paired with crisp frosted glass surfaces: the key is keeping elevation to a single subtle tier and letting generous spacing carry the hierarchy. #designsystems',
      audience: 'PUBLIC',
      viewsCount: 615,
      hashtags: {
        create: [{ hashtagId: hDesign.id }],
      },
    },
  });

  await prisma.like.createMany({
    data: [
      { userId: marcus.id, postId: post1.id },
      { userId: elena.id, postId: post1.id },
      { userId: devon.id, postId: post1.id },
      { userId: aria.id, postId: post2.id },
      { userId: elena.id, postId: post2.id },
      { userId: aria.id, postId: post3.id },
    ],
  });

  const c1 = await prisma.comment.create({
    data: {
      postId: post1.id,
      authorId: marcus.id,
      content: 'The warm amber pendant light against the cobalt skylight is unreal.',
    },
  });
  await prisma.comment.create({
    data: {
      postId: post1.id,
      authorId: aria.id,
      parentId: c1.id,
      content: 'Right? Caught it right around 5:45pm before the rain rolled in.',
    },
  });

  // Stories (24h active) + Highlights
  const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
  const story1 = await prisma.story.create({
    data: {
      authorId: aria.id,
      mediaType: 'IMAGE',
      mediaUrl: storyArch || archPostImg,
      stickerType: 'POLL',
      stickerDataJson: JSON.stringify({
        question: 'Prefer golden hour or blue hour shots?',
        options: [
          { label: 'Blue Hour', votes: 18 },
          { label: 'Golden Hour', votes: 11 },
        ],
      }),
      audience: 'PUBLIC',
      expiresAt,
    },
  });

  await prisma.story.create({
    data: {
      authorId: marcus.id,
      mediaType: 'IMAGE',
      mediaUrl: storySynth || synthPostImg,
      stickerType: 'QUESTION',
      stickerDataJson: JSON.stringify({ prompt: 'Drop a synth patch request for tonight!' }),
      audience: 'PUBLIC',
      expiresAt,
    },
  });

  await prisma.story.create({
    data: {
      authorId: elena.id,
      mediaType: 'TEXT',
      textContent: 'Sketching new tactile icon themes for CONNECT Communities tonight.',
      bgGradient: 'linear-gradient(135deg, #6C4CE3 0%, #F3B8D8 100%)',
      stickerType: 'SLIDER',
      stickerDataJson: JSON.stringify({ label: 'Hype level for dark clay UI', avg: 88 }),
      audience: 'PUBLIC',
      expiresAt,
    },
  });

  await prisma.highlight.create({
    data: {
      userId: aria.id,
      title: 'Studio Light',
      coverUrl: archPostImg,
      storyIdsJson: JSON.stringify([story1.id]),
    },
  });

  // Reels
  if (reelVideo1) {
    const r1 = await prisma.reel.create({
      data: {
        authorId: marcus.id,
        videoUrl: reelVideo1,
        coverUrl: synthPostImg,
        caption: 'Midnight modular patch — ambient wave textures in 6 seconds #synthwave #localfirst',
        audioTitle: 'Marcus Chen · Midnight Patch 04',
        hashtagsJson: JSON.stringify(['synthwave', 'localfirst']),
        durationSec: 6,
        trimEndSec: 6,
        viewsCount: 2430,
        sharesCount: 41,
      },
    });
    await prisma.reelLike.create({ data: { reelId: r1.id, userId: aria.id } });
  }
  if (reelVideo2) {
    await prisma.reel.create({
      data: {
        authorId: aria.id,
        videoUrl: reelVideo2,
        coverUrl: archPostImg,
        caption: 'Color grading twilight concrete & glass frames #architecture #designsystems',
        audioTitle: 'Aria Vance · Atrium Echoes',
        hashtagsJson: JSON.stringify(['architecture', 'designsystems']),
        durationSec: 6,
        trimEndSec: 6,
        viewsCount: 1850,
        sharesCount: 29,
      },
    });
  }

  // Conversations (1:1 DM + Group chat)
  const dm = await prisma.conversation.create({
    data: {
      isGroup: false,
      themeColor: '#6C4CE3',
      createdById: aria.id,
      members: {
        create: [
          { userId: aria.id, role: 'MEMBER', isPinned: true },
          { userId: marcus.id, role: 'MEMBER' },
        ],
      },
    },
  });

  const m1 = await prisma.message.create({
    data: {
      conversationId: dm.id,
      senderId: marcus.id,
      content: 'Hey Aria! Just uploaded the new twilight atrium test reel to local storage.',
      msgType: 'TEXT',
    },
  });
  await prisma.message.create({
    data: {
      conversationId: dm.id,
      senderId: aria.id,
      replyToId: m1.id,
      content: 'Watching it now — the contrast and grain look super crisp!',
      msgType: 'TEXT',
    },
  });
  await prisma.messageReaction.create({
    data: { messageId: m1.id, userId: aria.id, emoji: '🔥' },
  });

  const groupChat = await prisma.conversation.create({
    data: {
      isGroup: true,
      title: 'Studio Core Crew',
      description: 'Weekly design critiques, photo walks, and synth jams.',
      themeColor: '#8CCBFF',
      inviteCode: 'studio-core-2026',
      createdById: elena.id,
      members: {
        create: [
          { userId: elena.id, role: 'OWNER', isPinned: true },
          { userId: aria.id, role: 'ADMIN' },
          { userId: marcus.id, role: 'MEMBER' },
          { userId: devon.id, role: 'MEMBER' },
        ],
      },
    },
  });

  await prisma.message.create({
    data: {
      conversationId: groupChat.id,
      senderId: elena.id,
      content: 'Welcome to the group! Vote on Saturday’s meetup time below.',
      msgType: 'POLL',
      pollDataJson: JSON.stringify({
        question: 'Saturday studio jam?',
        options: [
          { id: 'opt1', label: '2:00 PM', voterIds: [elena.id, aria.id] },
          { id: 'opt2', label: '5:30 PM (Golden Hour)', voterIds: [marcus.id] },
        ],
      }),
    },
  });

  // Communities
  const comm1 = await prisma.community.create({
    data: {
      name: 'Design Systems Guild',
      slug: 'design-systems-guild',
      description: 'Claymorphism, spatial typography, accessible tokens, and UI craft.',
      rules: '1. Be constructive in critiques.\n2. Share source tokens when possible.\n3. Respect privacy.',
      iconUrl: elenaAvatar,
      bannerUrl: coverArch,
      isPublic: true,
      inviteCode: 'ds-guild',
      ownerId: elena.id,
      members: {
        create: [
          { userId: elena.id, role: 'OWNER' },
          { userId: aria.id, role: 'MODERATOR' },
          { userId: marcus.id, role: 'MEMBER' },
          { userId: devon.id, role: 'MODERATOR' },
        ],
      },
      channels: {
        create: [
          { name: 'announcements', description: 'Official guild updates & releases', type: 'ANNOUNCEMENT', position: 0 },
          { name: 'general-craft', description: 'Daily UI critiques and component patterns', type: 'TEXT', position: 1 },
          { name: 'critique-discussion', description: 'Long-form typography & layout threads', type: 'DISCUSSION', position: 2 },
          { name: 'design-lounge', description: 'Live voice & screen-share critiques', type: 'VOICE', position: 3 },
        ],
      },
    },
    include: { channels: true },
  });

  const generalChan = comm1.channels.find((c) => c.name === 'general-craft');
  const announceChan = comm1.channels.find((c) => c.name === 'announcements');
  if (announceChan) {
    await prisma.channelMessage.create({
      data: {
        channelId: announceChan.id,
        authorId: elena.id,
        content: 'Welcome to the Design Systems Guild! Drop your latest tactile UI experiments in #general-craft.',
        isPinned: true,
      },
    });
  }
  if (generalChan) {
    await prisma.channelMessage.create({
      data: {
        channelId: generalChan.id,
        authorId: aria.id,
        content: 'Just tested the new `#171622` dark canvas paired with `#6C4CE3` violet clay buttons — contrast hits 7.2:1 easily.',
      },
    });
  }

  await prisma.communityEvent.create({
    data: {
      communityId: comm1.id,
      creatorId: elena.id,
      title: 'Tactile UI Critique & Token Workshop',
      description: 'Bring your work-in-progress interfaces for live feedback in Design Lounge.',
      startsAt: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000),
      location: '#design-lounge Voice Channel',
      rsvpUserIdsJson: JSON.stringify([elena.id, aria.id, marcus.id]),
    },
  });

  await prisma.community.create({
    data: {
      name: 'Synth & Sound Lab',
      slug: 'synth-sound-lab',
      description: 'Hardware synthesizers, field recordings, WebAudio, and spatial sound.',
      rules: '1. Share patch notes.\n2. Keep audio levels safe.',
      iconUrl: marcusAvatar,
      bannerUrl: synthPostImg,
      isPublic: true,
      inviteCode: 'synth-lab',
      ownerId: marcus.id,
      members: {
        create: [
          { userId: marcus.id, role: 'OWNER' },
          { userId: aria.id, role: 'MEMBER' },
        ],
      },
      channels: {
        create: [
          { name: 'patch-notes', description: 'Share analog & modular patches', type: 'TEXT', position: 0 },
          { name: 'jam-stage', description: 'Voice room for live synth sessions', type: 'VOICE', position: 1 },
        ],
      },
    },
  });

  // Notifications
  await prisma.notification.createMany({
    data: [
      {
        recipientId: aria.id,
        actorId: marcus.id,
        type: 'LIKE',
        title: 'Marcus Chen liked your post',
        body: 'Blue hour inside the new glass atrium...',
        linkUrl: '/',
      },
      {
        recipientId: aria.id,
        actorId: elena.id,
        type: 'COMMUNITY',
        title: 'New event in Design Systems Guild',
        body: 'Tactile UI Critique & Token Workshop starts in 3 days.',
        linkUrl: `/communities/${comm1.id}`,
      },
      {
        recipientId: marcus.id,
        actorId: aria.id,
        type: 'MESSAGE',
        title: 'Aria Vance replied to your message',
        body: 'Watching it now — the contrast and grain look super crisp!',
        linkUrl: '/messages',
      },
    ],
  });

  // Sample Moderation Report & Platform Announcement
  await prisma.report.create({
    data: {
      reporterId: devon.id,
      targetType: 'POST',
      targetId: post3.id,
      reason: 'Sample review item',
      details: 'Demonstrates the moderation queue workflow for moderators and admins.',
      status: 'OPEN',
    },
  });

  await prisma.platformAnnouncement.create({
    data: {
      authorId: devon.id,
      title: 'Welcome to CONNECT',
      body: 'All media, messages, and profiles are stored locally on your host server disk.',
      severity: 'INFO',
      isActive: true,
    },
  });

  if (process.env.NODE_ENV !== 'production') {
    await seedDevTestAccounts();
  }
}
