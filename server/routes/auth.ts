import crypto from 'crypto';
import { Router, Request, Response } from 'express';
import QRCode from 'qrcode';
import { prisma } from '../db.js';
import { AuthedRequest, authRateLimiter, requireAuth } from '../middleware.js';
import {
  clearSessionCookie,
  generateSessionToken,
  generateTotpSecret,
  getOtpAuthUri,
  hashPassword,
  hashToken,
  logAudit,
  setSessionCookie,
  verifyPassword,
  verifyTotpCode,
} from '../security.js';

const router = Router();
const passwordResetTokens = new Map<string, { userId: string; expiresAt: number }>();
const emailVerificationCodes = new Map<string, { userId: string; code: string; expiresAt: number }>();

function parseDeviceName(ua = ''): string {
  if (/Mobile|Android|iPhone/i.test(ua)) return 'Mobile Browser';
  if (/Mac/i.test(ua)) return 'macOS Web';
  if (/Windows/i.test(ua)) return 'Windows Web';
  if (/Linux/i.test(ua)) return 'Linux Web';
  return 'Web Browser';
}

async function createSessionForUser(userId: string, req: Request) {
  const rawToken = generateSessionToken();
  const tokenHash = hashToken(rawToken);
  const ua = (req.headers['user-agent'] || '').slice(0, 200);
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
  const session = await prisma.session.create({
    data: {
      userId,
      tokenHash,
      deviceName: parseDeviceName(ua),
      ipAddress: req.ip || '127.0.0.1',
      userAgent: ua,
      expiresAt,
    },
  });
  return { rawToken, session };
}

export async function serializeUserMe(userId: string) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    include: {
      profile: true,
      settings: true,
      _count: {
        select: {
          followers: true,
          following: true,
          posts: { where: { isDraft: false, isArchived: false } },
        },
      },
    },
  });
  if (!user) return null;
  const unreadNotifications = await prisma.notification.count({
    where: { recipientId: user.id, isRead: false },
  });
  const pendingFollowRequests = await prisma.followRequest.count({
    where: { receiverId: user.id, status: 'PENDING' },
  });
  return {
    id: user.id,
    username: user.username,
    email: user.email,
    phone: user.phone,
    role: user.role,
    isVerified: user.isVerified,
    isEmailVerified: user.isEmailVerified,
    twoFactorEnabled: user.twoFactorEnabled,
    mustChangePassword: user.mustChangePassword,
    isDevAccount: user.isDevAccount,
    isOnline: user.isOnline,
    lastActiveAt: user.lastActiveAt,
    createdAt: user.createdAt,
    profile: user.profile,
    settings: user.settings,
    counts: user._count,
    unreadNotifications,
    pendingFollowRequests,
  };
}

router.get('/check-username', async (req: Request, res: Response) => {
  const raw = String(req.query.username || '').trim().toLowerCase();
  if (!/^[a-z0-9_]{3,24}$/.test(raw)) {
    res.json({ available: false, reason: 'Username must be 3–24 characters (letters, numbers, underscores).' });
    return;
  }
  const existing = await prisma.user.findUnique({ where: { username: raw } });
  res.json({ available: !existing, reason: existing ? 'Username is already taken.' : 'Available' });
});

router.get('/demo-accounts', async (_req: Request, res: Response) => {
  const demoUsers = await prisma.user.findMany({
    where: { username: { in: ['aria', 'marcus', 'elena', 'devon'] } },
    include: { profile: true },
    orderBy: { username: 'asc' },
  });
  const adminCount = await prisma.user.count({ where: { role: 'ADMIN' } });
  res.json({
    accounts: demoUsers.map((u) => ({
      id: u.id,
      username: u.username,
      role: u.role,
      displayName: u.profile?.displayName || u.username,
      avatarUrl: u.profile?.avatarUrl || '',
      bio: u.profile?.bio || '',
      isVerified: u.isVerified,
    })),
    adminClaimed: adminCount > 0,
    adminPasscodeConfigured: Boolean(process.env.ADMIN_PASSCODE && process.env.ADMIN_PASSCODE.trim().length > 0),
    isDevelopment: process.env.NODE_ENV !== 'production',
  });
});

router.post('/register', authRateLimiter, async (req: Request, res: Response) => {
  try {
    const { username, email, phone, password, displayName, acceptTerms } = req.body || {};
    if (!acceptTerms) {
      res.status(400).json({ error: 'You must accept the Terms of Service and Privacy Policy.' });
      return;
    }
    const cleanUsername = String(username || '').trim().toLowerCase();
    if (!/^[a-z0-9_]{3,24}$/.test(cleanUsername)) {
      res.status(400).json({ error: 'Username must be 3–24 lowercase letters, numbers, or underscores.' });
      return;
    }
    const cleanEmail = email ? String(email).trim().toLowerCase() : null;
    const cleanPhone = phone ? String(phone).trim() : null;
    if (!cleanEmail && !cleanPhone) {
      res.status(400).json({ error: 'Provide either an email address or phone number.' });
      return;
    }
    if (!password || String(password).length < 8) {
      res.status(400).json({ error: 'Password must be at least 8 characters long.' });
      return;
    }

    const existing = await prisma.user.findFirst({
      where: {
        OR: [
          { username: cleanUsername },
          ...(cleanEmail ? [{ email: cleanEmail }] : []),
          ...(cleanPhone ? [{ phone: cleanPhone }] : []),
        ],
      },
    });
    if (existing) {
      res.status(409).json({ error: 'An account with that username, email, or phone already exists.' });
      return;
    }

    const user = await prisma.user.create({
      data: {
        username: cleanUsername,
        email: cleanEmail,
        phone: cleanPhone,
        passwordHash: hashPassword(String(password)),
        role: 'USER',
        isEmailVerified: Boolean(cleanEmail),
        profile: {
          create: {
            displayName: String(displayName || cleanUsername).trim().slice(0, 60),
            onboardingDone: false,
          },
        },
        settings: {
          create: { theme: 'dark', accentColor: '#6C4CE3' },
        },
      },
    });

    const { rawToken } = await createSessionForUser(user.id, req);
    setSessionCookie(req, res, rawToken);
    await logAudit(user.id, 'USER_REGISTERED', 'USER', user.id, { username: user.username }, req.ip);
    const me = await serializeUserMe(user.id);
    res.status(201).json({ token: rawToken, user: me });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Registration failed.' });
  }
});

router.post('/login', authRateLimiter, async (req: Request, res: Response) => {
  try {
    const { identifier, password, totpCode } = req.body || {};
    const cleanId = String(identifier || '').trim().toLowerCase();
    if (!cleanId || !password) {
      res.status(400).json({ error: 'Credentials are required.' });
      return;
    }

    const user = await prisma.user.findFirst({
      where: {
        OR: [{ username: cleanId }, { email: cleanId }, { phone: String(identifier || '').trim() }],
      },
    });

    if (!user || !verifyPassword(String(password), user.passwordHash)) {
      res.status(401).json({ error: 'Invalid username/email or password.' });
      return;
    }

    if (user.isSuspended) {
      res.status(403).json({ error: 'This account has been suspended by a moderator.' });
      return;
    }
    if (process.env.NODE_ENV === 'production' && user.isDevAccount) {
      res.status(403).json({ error: 'Development test accounts are disabled in production.' });
      return;
    }
    if (user.isDeactivated) {
      await prisma.user.update({ where: { id: user.id }, data: { isDeactivated: false, deactivatedAt: null } });
    }

    if (user.twoFactorEnabled && user.twoFactorSecret) {
      if (!totpCode) {
        res.status(202).json({ requires2FA: true, message: 'Enter your 6-digit authenticator code.' });
        return;
      }
      if (!verifyTotpCode(user.twoFactorSecret, String(totpCode))) {
        res.status(401).json({ error: 'Invalid 2FA verification code.' });
        return;
      }
    }

    const { rawToken } = await createSessionForUser(user.id, req);
    setSessionCookie(req, res, rawToken);
    await logAudit(user.id, 'USER_LOGIN', 'USER', user.id, {}, req.ip);
    const me = await serializeUserMe(user.id);
    res.json({ token: rawToken, user: me });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Login failed.' });
  }
});

router.post('/quick-login', authRateLimiter, async (req: Request, res: Response) => {
  if (process.env.NODE_ENV === 'production' || process.env.ENABLE_DEMO_LOGIN === 'false') {
    res.status(403).json({ error: 'Quick demo login is disabled in this environment.' });
    return;
  }
  const { username } = req.body || {};
  const clean = String(username || '').trim().toLowerCase();
  if (!['aria', 'marcus', 'elena', 'devon'].includes(clean)) {
    res.status(400).json({ error: 'Quick login is only available for seeded demo personas.' });
    return;
  }
  const user = await prisma.user.findUnique({ where: { username: clean } });
  if (!user || user.isSuspended) {
    res.status(404).json({ error: 'Demo account unavailable.' });
    return;
  }
  const { rawToken } = await createSessionForUser(user.id, req);
  setSessionCookie(req, res, rawToken);
  const me = await serializeUserMe(user.id);
  res.json({ token: rawToken, user: me });
});

router.post('/claim-admin', authRateLimiter, async (req: Request, res: Response) => {
  try {
    const { username, password, passcode } = req.body || {};
    const envPasscode = process.env.ADMIN_PASSCODE?.trim();
    const existingAdmin = await prisma.user.findFirst({ where: { role: 'ADMIN' } });

    if (envPasscode) {
      if (passcode !== envPasscode) {
        res.status(403).json({ error: 'Invalid server ADMIN_PASSCODE.' });
        return;
      }
      let adminUser = existingAdmin;
      if (!adminUser) {
        const cleanUsername = String(username || 'admin').trim().toLowerCase().replace(/[^a-z0-9_]/g, '') || 'admin';
        adminUser = await prisma.user.create({
          data: {
            username: cleanUsername,
            email: `${cleanUsername}@connect.local`,
            passwordHash: hashPassword(String(password || envPasscode)),
            role: 'ADMIN',
            isVerified: true,
            isEmailVerified: true,
            profile: { create: { displayName: 'Platform Admin', bio: 'CONNECT System Administrator', onboardingDone: true } },
            settings: { create: { theme: 'dark', accentColor: '#6C4CE3' } },
          },
        });
      }
      const { rawToken } = await createSessionForUser(adminUser.id, req);
      setSessionCookie(req, res, rawToken);
      await logAudit(adminUser.id, 'ADMIN_ACCESS_PASSCODE', 'USER', adminUser.id, {}, req.ip);
      const me = await serializeUserMe(adminUser.id);
      res.json({ token: rawToken, user: me });
      return;
    }

    if (existingAdmin) {
      res.status(409).json({ error: 'Admin account has already been claimed. Sign in with your admin password.' });
      return;
    }

    const cleanPass = String(password || '');
    if (cleanPass.length < 8) {
      res.status(400).json({ error: 'Choose an admin password of at least 8 characters.' });
      return;
    }

    const cleanUsername = String(username || 'admin').trim().toLowerCase();
    if (!/^[a-z0-9_]{3,24}$/.test(cleanUsername)) {
      res.status(400).json({ error: 'Admin username must be 3–24 characters.' });
      return;
    }

    const existingUser = await prisma.user.findUnique({ where: { username: cleanUsername } });
    if (existingUser) {
      res.status(409).json({ error: 'Username already exists. Choose a dedicated admin username.' });
      return;
    }

    const adminUser = await prisma.user.create({
      data: {
        username: cleanUsername,
        email: `${cleanUsername}@connect.local`,
        passwordHash: hashPassword(cleanPass),
        role: 'ADMIN',
        isVerified: true,
        isEmailVerified: true,
        profile: {
          create: {
            displayName: 'Platform Admin',
            bio: 'CONNECT Administrator & Governance',
            onboardingDone: true,
          },
        },
        settings: { create: { theme: 'dark', accentColor: '#6C4CE3' } },
      },
    });

    const { rawToken } = await createSessionForUser(adminUser.id, req);
    setSessionCookie(req, res, rawToken);
    await logAudit(adminUser.id, 'ADMIN_CLAIMED', 'USER', adminUser.id, { username: adminUser.username }, req.ip);
    const me = await serializeUserMe(adminUser.id);
    res.status(201).json({ token: rawToken, user: me });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Admin claim failed.' });
  }
});

router.post('/forgot-password', authRateLimiter, async (req: Request, res: Response) => {
  const { identifier } = req.body || {};
  const clean = String(identifier || '').trim().toLowerCase();
  const user = await prisma.user.findFirst({
    where: { OR: [{ email: clean }, { username: clean }] },
  });
  if (!user) {
    res.json({ ok: true, message: 'If an account matches, a reset token has been generated.' });
    return;
  }
  const code = crypto.randomBytes(3).toString('hex').toUpperCase();
  passwordResetTokens.set(code, { userId: user.id, expiresAt: Date.now() + 15 * 60 * 1000 });
  await logAudit(user.id, 'PASSWORD_RESET_REQUESTED', 'USER', user.id, {}, req.ip);
  // In local self-hosted preview without SMTP, return previewCode only in non-production
  res.json({
    ok: true,
    message: 'Reset verification code issued (valid for 15 minutes).',
    previewCode: process.env.NODE_ENV !== 'production' ? code : undefined,
  });
});

router.post('/reset-password', authRateLimiter, async (req: Request, res: Response) => {
  const { code, newPassword } = req.body || {};
  const entry = passwordResetTokens.get(String(code || '').trim().toUpperCase());
  if (!entry || entry.expiresAt < Date.now()) {
    res.status(400).json({ error: 'Invalid or expired reset code.' });
    return;
  }
  if (!newPassword || String(newPassword).length < 8) {
    res.status(400).json({ error: 'New password must be at least 8 characters.' });
    return;
  }
  const targetUser = await prisma.user.findUnique({ where: { id: entry.userId } });
  if (!targetUser) {
    res.status(404).json({ error: 'Account no longer exists.' });
    return;
  }
  await prisma.user.update({
    where: { id: entry.userId },
    data: { passwordHash: hashPassword(String(newPassword)) },
  });
  passwordResetTokens.delete(String(code || '').trim().toUpperCase());
  await prisma.session.deleteMany({ where: { userId: entry.userId } });
  await logAudit(entry.userId, 'PASSWORD_RESET_COMPLETED', 'USER', entry.userId, {}, req.ip);
  res.json({ ok: true });
});

router.get('/me', requireAuth, async (req: AuthedRequest, res: Response) => {
  const me = await serializeUserMe(req.user!.id);
  if (!me) {
    res.status(404).json({ error: 'User not found.' });
    return;
  }
  res.json({ user: me, token: req.sessionToken });
});

router.post('/verify-email/request', requireAuth, async (req: AuthedRequest, res: Response) => {
  const code = crypto.randomInt(100000, 999999).toString();
  emailVerificationCodes.set(req.user!.id, {
    userId: req.user!.id,
    code,
    expiresAt: Date.now() + 15 * 60 * 1000,
  });
  res.json({
    ok: true,
    message: 'Verification code generated.',
    previewCode: process.env.NODE_ENV !== 'production' ? code : undefined,
  });
});

router.post('/verify-email/confirm', requireAuth, async (req: AuthedRequest, res: Response) => {
  const candidate = String(req.body?.code || '').trim();
  const entry = emailVerificationCodes.get(req.user!.id);
  if (!entry || entry.expiresAt < Date.now() || entry.code !== candidate) {
    res.status(400).json({ error: 'Invalid or expired verification code.' });
    return;
  }
  await prisma.user.updateMany({
    where: { id: req.user!.id },
    data: { isEmailVerified: true },
  });
  emailVerificationCodes.delete(req.user!.id);
  await logAudit(req.user!.id, 'EMAIL_VERIFIED', 'USER', req.user!.id, {}, req.ip);
  const me = await serializeUserMe(req.user!.id);
  res.json({ ok: true, user: me });
});

router.post('/onboarding', requireAuth, async (req: AuthedRequest, res: Response) => {
  const { displayName, bio, location, followUserIds } = req.body || {};
  const onboardingPatch = {
    ...(displayName ? { displayName: String(displayName).trim().slice(0, 60) } : {}),
    ...(bio !== undefined ? { bio: String(bio).slice(0, 280) } : {}),
    ...(location !== undefined ? { location: String(location).slice(0, 80) } : {}),
    onboardingDone: true,
  };
  await prisma.profile.upsert({
    where: { userId: req.user!.id },
    update: onboardingPatch,
    create: {
      userId: req.user!.id,
      displayName: String(displayName || req.user!.username).trim().slice(0, 60),
      ...onboardingPatch,
    },
  });
  if (Array.isArray(followUserIds)) {
    for (const targetId of followUserIds.slice(0, 10)) {
      if (typeof targetId === 'string' && targetId !== req.user!.id) {
        await prisma.follow
          .upsert({
            where: { followerId_followingId: { followerId: req.user!.id, followingId: targetId } },
            update: {},
            create: { followerId: req.user!.id, followingId: targetId },
          })
          .catch(() => {});
      }
    }
  }
  const me = await serializeUserMe(req.user!.id);
  res.json({ user: me });
});

router.post('/2fa/setup', requireAuth, async (req: AuthedRequest, res: Response) => {
  const user = await prisma.user.findUnique({ where: { id: req.user!.id } });
  if (!user) {
    res.status(404).json({ error: 'User not found.' });
    return;
  }
  const secret = generateTotpSecret();
  await prisma.user.update({
    where: { id: user.id },
    data: { twoFactorSecret: secret },
  });
  const otpauthUrl = getOtpAuthUri(user.username, secret);
  const qrDataUrl = await QRCode.toDataURL(otpauthUrl);
  res.json({ secret, otpauthUrl, qrDataUrl });
});

router.post('/2fa/verify', requireAuth, async (req: AuthedRequest, res: Response) => {
  const { code } = req.body || {};
  const user = await prisma.user.findUnique({ where: { id: req.user!.id } });
  if (!user?.twoFactorSecret) {
    res.status(400).json({ error: 'Initialize 2FA setup first.' });
    return;
  }
  if (!verifyTotpCode(user.twoFactorSecret, String(code || ''))) {
    res.status(400).json({ error: 'Invalid 6-digit authenticator code.' });
    return;
  }
  await prisma.user.update({ where: { id: user.id }, data: { twoFactorEnabled: true } });
  await logAudit(user.id, 'TWO_FACTOR_ENABLED', 'USER', user.id, {}, req.ip);
  res.json({ ok: true, twoFactorEnabled: true });
});

router.post('/2fa/disable', requireAuth, async (req: AuthedRequest, res: Response) => {
  const { password } = req.body || {};
  const user = await prisma.user.findUnique({ where: { id: req.user!.id } });
  if (!user || !verifyPassword(String(password || ''), user.passwordHash)) {
    res.status(401).json({ error: 'Current password is required to disable 2FA.' });
    return;
  }
  await prisma.user.update({
    where: { id: user.id },
    data: { twoFactorEnabled: false, twoFactorSecret: null },
  });
  await logAudit(user.id, 'TWO_FACTOR_DISABLED', 'USER', user.id, {}, req.ip);
  res.json({ ok: true, twoFactorEnabled: false });
});

router.post('/change-password', requireAuth, async (req: AuthedRequest, res: Response) => {
  const { currentPassword, newPassword } = req.body || {};
  if (!newPassword || String(newPassword).length < 8) {
    res.status(400).json({ error: 'New password must be at least 8 characters.' });
    return;
  }
  const user = await prisma.user.findUnique({ where: { id: req.user!.id } });
  if (!user || !verifyPassword(String(currentPassword || ''), user.passwordHash)) {
    res.status(401).json({ error: 'Current password is incorrect.' });
    return;
  }
  await prisma.user.update({
    where: { id: user.id },
    data: { passwordHash: hashPassword(String(newPassword)), mustChangePassword: false },
  });
  await logAudit(user.id, 'PASSWORD_CHANGED', 'USER', user.id, {}, req.ip);
  res.json({ ok: true });
});

router.get('/sessions', requireAuth, async (req: AuthedRequest, res: Response) => {
  const sessions = await prisma.session.findMany({
    where: { userId: req.user!.id, expiresAt: { gt: new Date() } },
    orderBy: { lastUsedAt: 'desc' },
  });
  res.json({
    sessions: sessions.map((s) => ({
      id: s.id,
      deviceName: s.deviceName,
      ipAddress: s.ipAddress,
      lastUsedAt: s.lastUsedAt,
      createdAt: s.createdAt,
      isCurrent: s.id === req.user!.sessionId,
    })),
  });
});

router.delete('/sessions/:sessionId', requireAuth, async (req: AuthedRequest, res: Response) => {
  await prisma.session.deleteMany({
    where: { id: String(req.params.sessionId), userId: req.user!.id },
  });
  res.json({ ok: true });
});

router.post('/logout', requireAuth, async (req: AuthedRequest, res: Response) => {
  await prisma.session.deleteMany({ where: { id: req.user!.sessionId } });
  clearSessionCookie(req, res);
  res.json({ ok: true });
});

router.post('/logout-all', requireAuth, async (req: AuthedRequest, res: Response) => {
  await prisma.session.deleteMany({ where: { userId: req.user!.id } });
  clearSessionCookie(req, res);
  await logAudit(req.user!.id, 'LOGOUT_ALL_DEVICES', 'USER', req.user!.id, {}, req.ip);
  res.json({ ok: true });
});

export default router;
