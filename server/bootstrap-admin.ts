import crypto from 'crypto';
import { prisma } from './db.js';
import { hashPassword, logAudit, validatePasswordStrength } from './security.js';

export const BOOTSTRAP_CONFIG_KEY = 'admin_bootstrapped';
export const BOOTSTRAP_PENDING_HASH = '!BOOTSTRAP_PENDING!';

function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

export async function getBootstrapStatus() {
  const [lockedConfig, activeAdmin] = await Promise.all([
    prisma.systemConfig.findUnique({ where: { key: BOOTSTRAP_CONFIG_KEY } }),
    prisma.user.findFirst({
      where: {
        role: 'ADMIN',
        isDevAccount: false,
        passwordHash: { not: BOOTSTRAP_PENDING_HASH },
      },
      select: { id: true },
    }),
  ]);

  const envConfigured = Boolean(process.env.ADMIN_EMAIL?.trim() && process.env.ADMIN_PASSWORD?.trim());
  const setupTokenRequired = Boolean(process.env.ADMIN_SETUP_TOKEN?.trim());
  const locked = lockedConfig?.value === 'true' || Boolean(activeAdmin);

  return {
    setupRequired: !locked,
    locked,
    envConfigured,
    setupTokenRequired,
    isDevelopment: process.env.NODE_ENV !== 'production',
  };
}

export async function ensureBootstrapAdmin(): Promise<void> {
  const adminEmail = process.env.ADMIN_EMAIL?.trim().toLowerCase() || '';
  const adminPassword = process.env.ADMIN_PASSWORD?.trim() || '';
  const adminUsername = (process.env.ADMIN_USERNAME?.trim().toLowerCase() || 'admin').replace(/[^a-z0-9_]/g, '') || 'admin';
  const adminDisplayName = (process.env.ADMIN_DISPLAY_NAME?.trim() || 'Platform Administrator').slice(0, 60);
  const requirePasswordChange = process.env.ADMIN_REQUIRE_PASSWORD_CHANGE === 'true';
  const forceReset = process.env.ADMIN_FORCE_RESET === 'true';

  if (!adminEmail && !adminPassword) {
    const status = await getBootstrapStatus();
    if (status.setupRequired) {
      console.log(
        JSON.stringify({
          level: 'warn',
          event: 'ADMIN_BOOTSTRAP_PENDING',
          message:
            'No active administrator credentials configured. Set ADMIN_EMAIL & ADMIN_PASSWORD or complete Initial Admin Setup via the UI.',
        })
      );
    }
    return;
  }

  if (!adminEmail || !isValidEmail(adminEmail)) {
    throw new Error('ADMIN_EMAIL must be a valid email address when ADMIN_PASSWORD is provided.');
  }
  const strength = validatePasswordStrength(adminPassword);
  if (!strength.valid) {
    throw new Error(`Invalid ADMIN_PASSWORD: ${strength.reason}`);
  }

  const passwordHash = hashPassword(adminPassword);

  const existingAdmin = await prisma.user.findFirst({
    where: { role: 'ADMIN' },
    orderBy: { createdAt: 'asc' },
  });

  const lockedConfig = await prisma.systemConfig.findUnique({ where: { key: BOOTSTRAP_CONFIG_KEY } });
  const isLocked = lockedConfig?.value === 'true';

  if (
    existingAdmin &&
    isLocked &&
    !forceReset &&
    existingAdmin.passwordHash !== BOOTSTRAP_PENDING_HASH &&
    !existingAdmin.isDevAccount
  ) {
    return;
  }

  const adminId = await prisma.$transaction(async (tx) => {
    let targetId: string;
    if (existingAdmin) {
      const usernameTaken = await tx.user.findFirst({
        where: { username: adminUsername, id: { not: existingAdmin.id } },
      });
      const emailTaken = await tx.user.findFirst({
        where: { email: adminEmail, id: { not: existingAdmin.id } },
      });
      if (usernameTaken || emailTaken) {
        throw new Error('ADMIN_USERNAME or ADMIN_EMAIL conflicts with an existing non-admin user.');
      }

      const updated = await tx.user.update({
        where: { id: existingAdmin.id },
        data: {
          username: adminUsername,
          email: adminEmail,
          passwordHash,
          role: 'ADMIN',
          isVerified: true,
          isEmailVerified: true,
          isDevAccount: false,
          isSuspended: false,
          isDeactivated: false,
          mustChangePassword: requirePasswordChange,
        },
      });
      await tx.profile.upsert({
        where: { userId: updated.id },
        update: { displayName: adminDisplayName, onboardingDone: true },
        create: {
          userId: updated.id,
          displayName: adminDisplayName,
          bio: 'CONNECT Platform Administrator',
          onboardingDone: true,
        },
      });
      await tx.userSettings.upsert({
        where: { userId: updated.id },
        update: {},
        create: { userId: updated.id, theme: 'dark', accentColor: '#6C4CE3' },
      });
      await tx.session.deleteMany({ where: { userId: updated.id } });
      targetId = updated.id;
    } else {
      const created = await tx.user.create({
        data: {
          username: adminUsername,
          email: adminEmail,
          passwordHash,
          role: 'ADMIN',
          isVerified: true,
          isEmailVerified: true,
          isDevAccount: false,
          mustChangePassword: requirePasswordChange,
          profile: {
            create: {
              displayName: adminDisplayName,
              bio: 'CONNECT Platform Administrator',
              onboardingDone: true,
            },
          },
          settings: {
            create: { theme: 'dark', accentColor: '#6C4CE3' },
          },
        },
      });
      targetId = created.id;
    }

    await tx.systemConfig.upsert({
      where: { key: BOOTSTRAP_CONFIG_KEY },
      update: { value: 'true' },
      create: { key: BOOTSTRAP_CONFIG_KEY, value: 'true' },
    });

    return targetId;
  });

  await logAudit(adminId, 'ADMIN_BOOTSTRAPPED_ENV', 'USER', adminId, { email: adminEmail, username: adminUsername });
}

export class BootstrapError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export async function completeOneTimeAdminSetup(params: {
  email: string;
  username: string;
  password: string;
  displayName?: string;
  setupToken?: string;
  ipAddress?: string;
}): Promise<{ userId: string }> {
  const cleanEmail = String(params.email || '').trim().toLowerCase();
  const cleanUsername = String(params.username || '').trim().toLowerCase();
  const cleanDisplayName = String(params.displayName || 'Platform Administrator').trim().slice(0, 60) || 'Platform Administrator';

  if (!isValidEmail(cleanEmail)) {
    throw new BootstrapError(400, 'Enter a valid administrator email address.');
  }
  if (!/^[a-z0-9_]{3,24}$/.test(cleanUsername)) {
    throw new BootstrapError(400, 'Admin username must be 3–24 lowercase letters, numbers, or underscores.');
  }

  const strength = validatePasswordStrength(String(params.password || ''));
  if (!strength.valid) {
    throw new BootstrapError(400, strength.reason || 'Choose a stronger password.');
  }

  const requiredSetupToken = process.env.ADMIN_SETUP_TOKEN?.trim();
  if (requiredSetupToken) {
    const provided = String(params.setupToken || '').trim();
    const a = Buffer.from(provided);
    const b = Buffer.from(requiredSetupToken);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      throw new BootstrapError(403, 'Invalid administrator setup token.');
    }
  }

  const passwordHash = hashPassword(String(params.password));

  const userId = await prisma.$transaction(async (tx) => {
    const locked = await tx.systemConfig.findUnique({ where: { key: BOOTSTRAP_CONFIG_KEY } });
    const existingActiveAdmin = await tx.user.findFirst({
      where: {
        role: 'ADMIN',
        isDevAccount: false,
        passwordHash: { not: BOOTSTRAP_PENDING_HASH },
      },
    });
    if (locked?.value === 'true' || existingActiveAdmin) {
      throw new BootstrapError(409, 'Initial administrator setup is already completed and locked.');
    }

    const pendingAdmin = await tx.user.findFirst({
      where: { role: 'ADMIN' },
      orderBy: { createdAt: 'asc' },
    });

    const conflict = await tx.user.findFirst({
      where: {
        OR: [{ username: cleanUsername }, { email: cleanEmail }],
        ...(pendingAdmin ? { id: { not: pendingAdmin.id } } : {}),
      },
    });
    if (conflict) {
      throw new BootstrapError(409, 'Username or email is already in use by another account.');
    }

    let adminId: string;
    if (pendingAdmin) {
      const updated = await tx.user.update({
        where: { id: pendingAdmin.id },
        data: {
          username: cleanUsername,
          email: cleanEmail,
          passwordHash,
          role: 'ADMIN',
          isVerified: true,
          isEmailVerified: true,
          isDevAccount: false,
          isSuspended: false,
          isDeactivated: false,
          mustChangePassword: false,
        },
      });
      await tx.profile.upsert({
        where: { userId: updated.id },
        update: { displayName: cleanDisplayName, onboardingDone: true },
        create: {
          userId: updated.id,
          displayName: cleanDisplayName,
          bio: 'CONNECT Platform Administrator',
          onboardingDone: true,
        },
      });
      await tx.userSettings.upsert({
        where: { userId: updated.id },
        update: {},
        create: { userId: updated.id, theme: 'dark', accentColor: '#6C4CE3' },
      });
      await tx.session.deleteMany({ where: { userId: updated.id } });
      adminId = updated.id;
    } else {
      const created = await tx.user.create({
        data: {
          username: cleanUsername,
          email: cleanEmail,
          passwordHash,
          role: 'ADMIN',
          isVerified: true,
          isEmailVerified: true,
          isDevAccount: false,
          mustChangePassword: false,
          profile: {
            create: {
              displayName: cleanDisplayName,
              bio: 'CONNECT Platform Administrator',
              onboardingDone: true,
            },
          },
          settings: {
            create: { theme: 'dark', accentColor: '#6C4CE3' },
          },
        },
      });
      adminId = created.id;
    }

    await tx.systemConfig.upsert({
      where: { key: BOOTSTRAP_CONFIG_KEY },
      update: { value: 'true' },
      create: { key: BOOTSTRAP_CONFIG_KEY, value: 'true' },
    });

    return adminId;
  });

  await logAudit(userId, 'ADMIN_BOOTSTRAPPED_SETUP', 'USER', userId, { email: cleanEmail, username: cleanUsername }, params.ipAddress || '127.0.0.1');
  return { userId };
}
