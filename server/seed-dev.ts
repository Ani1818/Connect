import { prisma } from './db.js';
import { hashPassword } from './security.js';

interface DevSeedSpec {
  username: string;
  email: string;
  password: string;
  role: 'ADMIN' | 'USER';
  displayName: string;
  bio: string;
  isVerified: boolean;
  mustChangePassword: boolean;
}

/**
 * Idempotent development-only account seeder.
 * Strictly disabled in production (`NODE_ENV === 'production'`).
 */
export async function seedDevTestAccounts(): Promise<{ seeded: boolean; usernames: string[] }> {
  if (process.env.NODE_ENV === 'production') {
    return { seeded: false, usernames: [] };
  }

  const adminPassword = process.env.DEV_ADMIN_PASSWORD?.trim() || 'ConnectAdmin@2026!';
  const userPassword = process.env.DEV_TEST_USER_PASSWORD?.trim() || 'UserTest@123';

  const specs: DevSeedSpec[] = [
    {
      username: 'connect_admin',
      email: 'admin@connect.local',
      password: adminPassword,
      role: 'ADMIN',
      displayName: 'CONNECT Admin',
      bio: 'Development Platform Administrator (change password before production).',
      isVerified: true,
      mustChangePassword: true,
    },
    {
      username: 'test_user1',
      email: 'user1@connect.local',
      password: userPassword,
      role: 'USER',
      displayName: 'Test User 1',
      bio: 'QA test account 1 for end-to-end social & messaging workflows.',
      isVerified: false,
      mustChangePassword: false,
    },
    {
      username: 'test_user2',
      email: 'user2@connect.local',
      password: userPassword,
      role: 'USER',
      displayName: 'Test User 2',
      bio: 'QA test account 2 for real-time messaging, calls & community testing.',
      isVerified: false,
      mustChangePassword: false,
    },
    {
      username: 'test_user3',
      email: 'user3@connect.local',
      password: userPassword,
      role: 'USER',
      displayName: 'Test User 3',
      bio: 'QA test account 3 for group chats, moderation & multi-user scenarios.',
      isVerified: false,
      mustChangePassword: false,
    },
  ];

  const createdUsernames: string[] = [];

  for (const spec of specs) {
    const existing = await prisma.user.findFirst({
      where: { OR: [{ username: spec.username }, { email: spec.email }] },
    });

    if (!existing) {
      await prisma.user.create({
        data: {
          username: spec.username,
          email: spec.email,
          passwordHash: hashPassword(spec.password),
          role: spec.role,
          isVerified: spec.isVerified,
          isEmailVerified: true,
          isDevAccount: true,
          mustChangePassword: spec.mustChangePassword,
          profile: {
            create: {
              displayName: spec.displayName,
              bio: spec.bio,
              onboardingDone: true,
            },
          },
          settings: {
            create: {
              theme: 'dark',
              accentColor: '#6C4CE3',
            },
          },
        },
      });
      createdUsernames.push(spec.username);
    } else {
      // Ensure role, email verification, and dev flags remain consistent without clobbering user-edited bio or custom passwords
      await prisma.user.update({
        where: { id: existing.id },
        data: {
          role: spec.role,
          isVerified: spec.isVerified || existing.isVerified,
          isEmailVerified: true,
          isDevAccount: true,
        },
      });
    }
  }

  return { seeded: true, usernames: createdUsernames };
}
