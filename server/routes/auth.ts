import crypto from 'crypto';
import { Router, Request, Response } from 'express';
import QRCode from 'qrcode';
import {
  BootstrapError,
  BOOTSTRAP_PENDING_HASH,
  completeOneTimeAdminSetup,
  getBootstrapStatus,
} from '../bootstrap-admin.js';
import { prisma } from '../db.js';
import { asyncHandler, AuthedRequest, authRateLimiter, requireAuth } from '../middleware.js';
import {
  clearSessionCookie,
  generateSessionToken,
  generateTotpSecret,
  getOtpAuthUri,
  hashPassword,
  hashToken,
  logAudit,
  setSessionCookie,
  signUserMediaSessionToken,
  validatePasswordStrength,
  verifyPassword,
  verifyTotpCode,
} from '../security.js';
import { getUserUnreadMessageSummary } from './messages.js';

const router = Router();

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
  const [unreadNotifications, pendingFollowRequests, unreadMsgSummary] = await Promise.all([
    prisma.notification.count({ where: { recipientId: user.id, isRead: false } }),
    prisma.followRequest.count({ where: { receiverId: user.id, status: 'PENDING' } }),
    getUserUnreadMessageSummary(user.id),
  ]);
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
    isOnline: user.isOnline,
    lastActiveAt: user.lastActiveAt,
    createdAt: user.createdAt,
    profile: user.profile,
    settings: user.settings,
    counts: user._count,
    unreadNotifications,
    unreadMessages: unreadMsgSummary.totalUnread,
    pendingFollowRequests,
  };
}

router.get('/bootstrap-status', asyncHandler(async (_req: Request, res: Response) => {
  const status = await getBootstrapStatus();
  res.json(status);
}));

router.post('/bootstrap-admin', authRateLimiter, asyncHandler(async (req: Request, res: Response) => {
  try {
    const { email, username, password, displayName, setupToken } = req.body || {};
    const { userId } = await completeOneTimeAdminSetup({
      email: String(email || ''),
      username: String(username || 'admin'),
      password: String(password || ''),
      displayName: displayName ? String(displayName) : undefined,
      setupToken: setupToken ? String(setupToken) : undefined,
      ipAddress: req.ip || '127.0.0.1',
    });

    const { rawToken } = await createSessionForUser(userId, req);
    setSessionCookie(req, res, rawToken);
    const me = await serializeUserMe(userId);
    const mediaToken = signUserMediaSessionToken(userId);
    res.status(201).json({ token: rawToken, mediaToken, user: me });
  } catch (err) {
    if (err instanceof BootstrapError) {
      res.status(err.status).json({ error: err.message });
      return;
    }
    throw err;
  }
}));

router.get('/check-username', asyncHandler(async (req: Request, res: Response) => {
  const raw = String(req.query.username || '').trim().toLowerCase();
  if (!/^[a-z0-9_]{3,24}$/.test(raw)) {
    res.json({ available: false, reason: 'Username must be 3–24 characters (letters, numbers, underscores).' });
    return;
  }
  const existing = await prisma.user.findUnique({ where: { username: raw } });
  res.json({ available: !existing, reason: existing ? 'Username is already taken.' : 'Available' });
}));

router.post('/register', authRateLimiter, asyncHandler(async (req: Request, res: Response) => {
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
    if (cleanEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      res.status(400).json({ error: 'Enter a valid email address.' });
      return;
    }
    if (cleanPhone && !/^\+?[0-9\s()-]{7,20}$/.test(cleanPhone)) {
      res.status(400).json({ error: 'Enter a valid phone number.' });
      return;
    }

    const strength = validatePasswordStrength(String(password || ''));
    if (!strength.valid) {
      res.status(400).json({ error: strength.reason });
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
        isEmailVerified: false,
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
    const mediaToken = signUserMediaSessionToken(user.id);
    res.status(201).json({ token: rawToken, mediaToken, user: me });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Registration failed.' });
  }
}));

router.post('/login', authRateLimiter, asyncHandler(async (req: Request, res: Response) => {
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

    if (!user) {
      res.status(401).json({ error: 'Invalid username/email or password.' });
      return;
    }

    if (user.passwordHash === BOOTSTRAP_PENDING_HASH || user.passwordHash.startsWith('!')) {
      res.status(403).json({
        error: 'Initial administrator setup is required before signing in to this account.',
      });
      return;
    }

    if (process.env.NODE_ENV === 'production' && user.isDevAccount) {
      res.status(403).json({ error: 'Development accounts are disabled in production.' });
      return;
    }

    if (!verifyPassword(String(password), user.passwordHash)) {
      res.status(401).json({ error: 'Invalid username/email or password.' });
      return;
    }

    if (user.isSuspended) {
      res.status(403).json({ error: 'This account has been suspended by a moderator.' });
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
    const mediaToken = signUserMediaSessionToken(user.id);
    res.json({ token: rawToken, mediaToken, user: me });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Login failed.' });
  }
}));

router.post('/forgot-password', authRateLimiter, asyncHandler(async (req: Request, res: Response) => {
  const { identifier } = req.body || {};
  const clean = String(identifier || '').trim().toLowerCase();
  if (!clean) {
    res.status(400).json({ error: 'Enter your username or email address.' });
    return;
  }

  const user = await prisma.user.findFirst({
    where: {
      OR: [{ email: clean }, { username: clean }],
      passwordHash: { not: BOOTSTRAP_PENDING_HASH },
    },
  });

  if (!user) {
    res.json({ ok: true, message: 'If an account matches, a reset token has been generated.' });
    return;
  }

  const code = crypto.randomBytes(6).toString('hex').toUpperCase();
  const tokenHash = hashToken(`reset:${code}`);
  await prisma.verificationToken.deleteMany({
    where: { userId: user.id, purpose: 'PASSWORD_RESET', usedAt: null },
  });
  await prisma.verificationToken.create({
    data: {
      userId: user.id,
      purpose: 'PASSWORD_RESET',
      tokenHash,
      expiresAt: new Date(Date.now() + 15 * 60 * 1000),
    },
  });

  await logAudit(user.id, 'PASSWORD_RESET_REQUESTED', 'USER', user.id, {}, req.ip);
  res.json({
    ok: true,
    message: 'Reset verification code issued (valid for 15 minutes).',
    ...(process.env.NODE_ENV !== 'production' ? { previewCode: code } : {}),
  });
}));

router.post('/reset-password', authRateLimiter, asyncHandler(async (req: Request, res: Response) => {
  const { code, newPassword } = req.body || {};
  const normalizedCode = String(code || '').trim().toUpperCase();
  if (!normalizedCode) {
    res.status(400).json({ error: 'Verification code is required.' });
    return;
  }

  const strength = validatePasswordStrength(String(newPassword || ''));
  if (!strength.valid) {
    res.status(400).json({ error: strength.reason });
    return;
  }

  const tokenHash = hashToken(`reset:${normalizedCode}`);
  const tokenRecord = await prisma.verificationToken.findUnique({
    where: { tokenHash },
  });

  if (
    !tokenRecord ||
    tokenRecord.purpose !== 'PASSWORD_RESET' ||
    tokenRecord.usedAt !== null ||
    tokenRecord.expiresAt < new Date()
  ) {
    res.status(400).json({ error: 'Invalid or expired reset code.' });
    return;
  }

  const targetUser = await prisma.user.findUnique({ where: { id: tokenRecord.userId } });
  if (!targetUser) {
    res.status(404).json({ error: 'Account no longer exists.' });
    return;
  }

  await prisma.$transaction([
    prisma.user.update({
      where: { id: targetUser.id },
      data: { passwordHash: hashPassword(String(newPassword)), mustChangePassword: false },
    }),
    prisma.verificationToken.update({
      where: { id: tokenRecord.id },
      data: { usedAt: new Date() },
    }),
    prisma.session.deleteMany({ where: { userId: targetUser.id } }),
  ]);

  await logAudit(targetUser.id, 'PASSWORD_RESET_COMPLETED', 'USER', targetUser.id, {}, req.ip);
  res.json({ ok: true });
}));

router.get('/me', requireAuth, asyncHandler(async (req: AuthedRequest, res: Response) => {
  const me = await serializeUserMe(req.user!.id);
  if (!me) {
    res.status(404).json({ error: 'User not found.' });
    return;
  }
  const mediaToken = signUserMediaSessionToken(req.user!.id);
  res.json({ user: me, token: req.sessionToken, mediaToken });
}));

router.post('/verify-email/request', requireAuth, authRateLimiter, asyncHandler(async (req: AuthedRequest, res: Response) => {
  const code = crypto.randomInt(100000, 999999).toString();
  const tokenHash = hashToken(`verify:${req.user!.id}:${code}`);
  await prisma.verificationToken.deleteMany({
    where: { userId: req.user!.id, purpose: 'EMAIL_VERIFY', usedAt: null },
  });
  await prisma.verificationToken.create({
    data: {
      userId: req.user!.id,
      purpose: 'EMAIL_VERIFY',
      tokenHash,
      expiresAt: new Date(Date.now() + 15 * 60 * 1000),
    },
  });
  res.json({
    ok: true,
    message: 'Verification code generated.',
    ...(process.env.NODE_ENV !== 'production' ? { previewCode: code } : {}),
  });
}));

router.post('/verify-email/confirm', requireAuth, authRateLimiter, asyncHandler(async (req: AuthedRequest, res: Response) => {
  const candidate = String(req.body?.code || '').trim();
  if (!candidate) {
    res.status(400).json({ error: 'Verification code is required.' });
    return;
  }
  const tokenHash = hashToken(`verify:${req.user!.id}:${candidate}`);
  const record = await prisma.verificationToken.findUnique({ where: { tokenHash } });
  if (
    !record ||
    record.userId !== req.user!.id ||
    record.purpose !== 'EMAIL_VERIFY' ||
    record.usedAt !== null ||
    record.expiresAt < new Date()
  ) {
    res.status(400).json({ error: 'Invalid or expired verification code.' });
    return;
  }

  await prisma.$transaction([
    prisma.user.updateMany({
      where: { id: req.user!.id },
      data: { isEmailVerified: true },
    }),
    prisma.verificationToken.update({
      where: { id: record.id },
      data: { usedAt: new Date() },
    }),
  ]);

  await logAudit(req.user!.id, 'EMAIL_VERIFIED', 'USER', req.user!.id, {}, req.ip);
  const me = await serializeUserMe(req.user!.id);
  res.json({ ok: true, user: me });
}));

router.post('/onboarding', requireAuth, asyncHandler(async (req: AuthedRequest, res: Response) => {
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
  if (Array.isArray(followUserIds) && followUserIds.length > 0) {
    const candidateIds = followUserIds
      .filter((id): id is string => typeof id === 'string' && id !== req.user!.id)
      .slice(0, 10);
    if (candidateIds.length > 0) {
      const validTargets = await prisma.user.findMany({
        where: { id: { in: candidateIds }, isSuspended: false, isDeactivated: false },
        select: { id: true, profile: { select: { isPrivate: true } } },
      });
      for (const target of validTargets) {
        if (!target.profile?.isPrivate) {
          await prisma.follow
            .upsert({
              where: { followerId_followingId: { followerId: req.user!.id, followingId: target.id } },
              update: {},
              create: { followerId: req.user!.id, followingId: target.id },
            })
            .catch(() => {});
        }
      }
    }
  }
  const me = await serializeUserMe(req.user!.id);
  res.json({ user: me });
}));

router.post('/2fa/setup', requireAuth, asyncHandler(async (req: AuthedRequest, res: Response) => {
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
}));

router.post('/2fa/verify', requireAuth, asyncHandler(async (req: AuthedRequest, res: Response) => {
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
}));

router.post('/2fa/disable', requireAuth, asyncHandler(async (req: AuthedRequest, res: Response) => {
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
}));

router.post('/change-password', requireAuth, asyncHandler(async (req: AuthedRequest, res: Response) => {
  const { currentPassword, newPassword } = req.body || {};
  const strength = validatePasswordStrength(String(newPassword || ''));
  if (!strength.valid) {
    res.status(400).json({ error: strength.reason });
    return;
  }
  const user = await prisma.user.findUnique({ where: { id: req.user!.id } });
  if (!user || !verifyPassword(String(currentPassword || ''), user.passwordHash)) {
    res.status(401).json({ error: 'Current password is incorrect.' });
    return;
  }
  await prisma.$transaction([
    prisma.user.update({
      where: { id: user.id },
      data: { passwordHash: hashPassword(String(newPassword)), mustChangePassword: false },
    }),
    prisma.session.deleteMany({
      where: { userId: user.id, id: { not: req.user!.sessionId } },
    }),
  ]);
  await logAudit(user.id, 'PASSWORD_CHANGED', 'USER', user.id, {}, req.ip);
  res.json({ ok: true });
}));

router.get('/sessions', requireAuth, asyncHandler(async (req: AuthedRequest, res: Response) => {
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
}));

router.delete('/sessions/:sessionId', requireAuth, asyncHandler(async (req: AuthedRequest, res: Response) => {
  await prisma.session.deleteMany({
    where: { id: String(req.params.sessionId), userId: req.user!.id },
  });
  res.json({ ok: true });
}));

router.post('/logout', requireAuth, asyncHandler(async (req: AuthedRequest, res: Response) => {
  await prisma.session.deleteMany({ where: { id: req.user!.sessionId } });
  clearSessionCookie(req, res);
  res.json({ ok: true });
}));

router.post('/logout-all', requireAuth, asyncHandler(async (req: AuthedRequest, res: Response) => {
  await prisma.session.deleteMany({ where: { userId: req.user!.id } });
  clearSessionCookie(req, res);
  await logAudit(req.user!.id, 'LOGOUT_ALL_DEVICES', 'USER', req.user!.id, {}, req.ip);
  res.json({ ok: true });
}));

export default router;
