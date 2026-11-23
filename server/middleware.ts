import { NextFunction, Request, Response } from 'express';
import rateLimit from 'express-rate-limit';
import { prisma } from './db.js';
import { SESSION_COOKIE_NAME, hashToken, parseCookieHeader } from './security.js';

export interface AuthUser {
  id: string;
  username: string;
  email: string | null;
  role: string;
  isVerified: boolean;
  isSuspended: boolean;
  isDeactivated: boolean;
  sessionId: string;
}

export interface AuthedRequest extends Request {
  user?: AuthUser;
  sessionToken?: string;
}

function isSameOriginCookieRequest(req: Request): boolean {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return true;
  if (req.headers['x-requested-with']) return true;
  const origin = req.headers.origin;
  const expectedHost = (req.headers['x-forwarded-host'] as string) || req.headers.host;
  if (!origin || !expectedHost) return false;
  try {
    return new URL(origin).host === expectedHost;
  } catch {
    return false;
  }
}

async function resolveSessionFromToken(rawToken: string): Promise<AuthUser | null> {
  if (!rawToken) return null;
  const tokenHash = hashToken(rawToken);
  const session = await prisma.session.findUnique({
    where: { tokenHash },
    include: { user: true },
  });
  if (!session || session.expiresAt < new Date()) {
    return null;
  }
  if (session.user.isSuspended || session.user.isDeactivated) {
    return null;
  }
  // Update lastUsedAt asynchronously without blocking or throwing P2025 if session was concurrently deleted
  prisma.session
    .updateMany({ where: { id: session.id }, data: { lastUsedAt: new Date() } })
    .catch(() => {});
  prisma.user
    .updateMany({ where: { id: session.user.id }, data: { lastActiveAt: new Date() } })
    .catch(() => {});

  return {
    id: session.user.id,
    username: session.user.username,
    email: session.user.email,
    role: session.user.role,
    isVerified: session.user.isVerified,
    isSuspended: session.user.isSuspended,
    isDeactivated: session.user.isDeactivated,
    sessionId: session.id,
  };
}

function extractToken(req: Request): { token: string; fromCookie: boolean } {
  const authHeader = req.headers.authorization;
  const bearer = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (bearer) return { token: bearer, fromCookie: false };
  const queryToken = typeof req.query.token === 'string' ? req.query.token.trim() : '';
  if (queryToken) return { token: queryToken, fromCookie: false };
  const cookies = parseCookieHeader(req.headers.cookie || '');
  const cookieToken = cookies[SESSION_COOKIE_NAME] || '';
  return { token: cookieToken, fromCookie: Boolean(cookieToken) };
}

export async function optionalAuth(req: AuthedRequest, _res: Response, next: NextFunction): Promise<void> {
  try {
    const { token, fromCookie } = extractToken(req);
    if (token && (!fromCookie || isSameOriginCookieRequest(req))) {
      const user = await resolveSessionFromToken(token);
      if (user) {
        req.user = user;
        req.sessionToken = token;
      }
    }
  } catch {
    // Ignore invalid optional auth
  }
  next();
}

export async function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): Promise<void> {
  try {
    const { token, fromCookie } = extractToken(req);
    if (!token) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (fromCookie && !isSameOriginCookieRequest(req)) {
      res.status(403).json({ error: 'Cross-origin cookie mutation rejected.' });
      return;
    }
    const user = await resolveSessionFromToken(token);
    if (!user) {
      res.status(401).json({ error: 'Session expired or invalid.' });
      return;
    }
    req.user = user;
    req.sessionToken = token;
    next();
  } catch {
    res.status(401).json({ error: 'Authentication failed.' });
  }
}

export function requireRole(...allowedRoles: string[]) {
  return (req: AuthedRequest, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (!allowedRoles.includes(req.user.role)) {
      res.status(403).json({ error: 'Insufficient permissions for this action.' });
      return;
    }
    next();
  };
}

export const authRateLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 45,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many authentication attempts. Please wait a minute.' },
});

export const apiRateLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 300,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Rate limit exceeded. Please slow down.' },
});
