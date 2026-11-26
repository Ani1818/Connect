import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import type { Request, Response } from 'express';
import fs from 'fs';
import path from 'path';
import { prisma } from './db.js';

const FALLBACK_SECRET = crypto.randomBytes(32).toString('hex');
let cachedAutoProdSecret: string | null = null;
export const SESSION_COOKIE_NAME = 'connect_session';

const DISALLOWED_PASSWORD_HASHES = new Set([
  'ba33f9a8b6019fa704d1e35ed43c3603b9a6d7165f5f55a4adadd071e026fe2b',
  'f8110ea63436f8eec10a3b064191ecee80e66dccac9727d826ccd5b724026bca',
  'a109e36947ad56de1dca1cc49f0ef8ac9ad9a7b1aa0df41fb3c4cb73c1ff01ea',
  'cd1f429fa9db6773af251e8443e63b5e1ecda1bcd2cb8737e25b4098a338ae15',
  'ef797c8118f02dfb649607dd5d3f8c7623048c9c063d532cc95c5ed7a898a64f',
  '5e884898da28047151d0e56f8dc6292773603d0d6aabbdd62a11ef721d1542d8',
]);

function getOrCreatePersistedSecret(): string {
  if (cachedAutoProdSecret) return cachedAutoProdSecret;
  const secretFile = path.resolve(process.cwd(), 'database', '.session_secret');
  try {
    if (fs.existsSync(secretFile)) {
      const existing = fs.readFileSync(secretFile, 'utf8').trim();
      if (existing.length >= 32) {
        cachedAutoProdSecret = existing;
        return existing;
      }
    }
    const generated = crypto.randomBytes(32).toString('hex');
    fs.mkdirSync(path.dirname(secretFile), { recursive: true });
    fs.writeFileSync(secretFile, generated, { mode: 0o600 });
    cachedAutoProdSecret = generated;
    return generated;
  } catch {
    cachedAutoProdSecret = FALLBACK_SECRET;
    return FALLBACK_SECRET;
  }
}

export function getSessionSecret(): string {
  const configured = process.env.SESSION_SECRET?.trim();
  if (configured && configured.length >= 32) {
    return configured;
  }
  if (process.env.NODE_ENV === 'production') {
    return getOrCreatePersistedSecret();
  }
  if (configured && configured.length > 0) {
    return configured;
  }
  return FALLBACK_SECRET;
}

export function assertProductionSecrets(): void {
  if (process.env.NODE_ENV !== 'production') return;
  const configured = process.env.SESSION_SECRET?.trim() || '';
  if (configured.length < 32) {
    getOrCreatePersistedSecret();
    console.warn(
      JSON.stringify({
        level: 'warn',
        event: 'SESSION_SECRET_AUTO_GENERATED',
        message: 'SESSION_SECRET was not configured (>=32 chars); using an auto-generated server secret.',
      })
    );
  }
}

export function validatePasswordStrength(password: string): { valid: boolean; reason?: string } {
  if (typeof password !== 'string') {
    return { valid: false, reason: 'Password is required.' };
  }
  if (password.length < 10 || password.length > 128) {
    return { valid: false, reason: 'Password must be between 10 and 128 characters.' };
  }
  const digest = crypto.createHash('sha256').update(password).digest('hex');
  if (DISALLOWED_PASSWORD_HASHES.has(digest)) {
    return { valid: false, reason: 'Choose a unique password — shared or common passwords are not allowed.' };
  }
  if (!/[A-Z]/.test(password)) {
    return { valid: false, reason: 'Password must include at least one uppercase letter.' };
  }
  if (!/[a-z]/.test(password)) {
    return { valid: false, reason: 'Password must include at least one lowercase letter.' };
  }
  if (!/[0-9]/.test(password)) {
    return { valid: false, reason: 'Password must include at least one number.' };
  }
  if (!/[^A-Za-z0-9]/.test(password)) {
    return { valid: false, reason: 'Password must include at least one special character.' };
  }
  return { valid: true };
}

export function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw || typeof raw !== 'string') return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function cleanupUploadedFiles(
  files?: Express.Multer.File | Express.Multer.File[] | null
): void {
  if (!files) return;
  const list = Array.isArray(files) ? files : [files];
  for (const f of list) {
    if (f?.path) {
      fs.promises.unlink(f.path).catch(() => {});
    }
  }
}

export function hashPassword(password: string): string {
  return bcrypt.hashSync(password, 12);
}

export function verifyPassword(password: string, stored: string): boolean {
  if (!stored || stored.startsWith('!')) return false;
  if (stored.startsWith('$2a$') || stored.startsWith('$2b$') || stored.startsWith('$2y$')) {
    return bcrypt.compareSync(password, stored);
  }
  const parts = stored.split(':');
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

export function generateSessionToken(): string {
  return crypto.randomBytes(32).toString('base64url');
}

export function hashToken(token: string): string {
  return crypto.createHmac('sha256', getSessionSecret()).update(token).digest('hex');
}

export function parseCookieHeader(cookieHeader = ''): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) {
      try {
        out[key] = decodeURIComponent(val);
      } catch {
        out[key] = val;
      }
    }
  }
  return out;
}

export function setSessionCookie(req: Request, res: Response, rawToken: string): void {
  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(rawToken)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${7 * 24 * 60 * 60}`,
  ];
  if (isHttps) {
    parts.push('SameSite=None', 'Secure', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.append('Set-Cookie', parts.join('; '));
}

export function clearSessionCookie(req: Request, res: Response): void {
  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
  const parts = [
    `${SESSION_COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    'Max-Age=0',
  ];
  if (isHttps) {
    parts.push('SameSite=None', 'Secure', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.append('Set-Cookie', parts.join('; '));
}

export function signMediaAccessToken(userId: string | null, category: string, filename: string): string {
  const exp = Date.now() + 1000 * 60 * 60; // 1 hour
  const payload = `${userId || 'anon'}:${category}:${filename}:${exp}`;
  const sig = crypto.createHmac('sha256', getSessionSecret()).update(payload).digest('base64url');
  return Buffer.from(`${payload}:${sig}`).toString('base64url');
}

export function verifyMediaAccessToken(
  token: string,
  expectedCategory: string,
  expectedFilename: string
): { userId: string | null } | null {
  if (!token || typeof token !== 'string') return null;
  try {
    const decoded = Buffer.from(token, 'base64url').toString('utf8');
    const parts = decoded.split(':');
    if (parts.length !== 5) return null;
    const [userId, category, filename, expStr, providedSig] = parts;
    if (!userId || !category || !filename || !expStr || !providedSig) return null;
    if (category !== expectedCategory || filename !== expectedFilename) return null;
    const exp = Number(expStr);
    if (!Number.isFinite(exp) || exp < Date.now()) return null;

    const payload = `${userId}:${category}:${filename}:${expStr}`;
    const expectedSig = crypto.createHmac('sha256', getSessionSecret()).update(payload).digest('base64url');
    const a = Buffer.from(providedSig);
    const b = Buffer.from(expectedSig);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    return { userId: userId === 'anon' ? null : userId };
  } catch {
    return null;
  }
}

export function signUserMediaSessionToken(userId: string): string {
  const exp = Date.now() + 1000 * 60 * 60 * 12; // 12 hours
  const payload = `media:${userId}:${exp}`;
  const sig = crypto.createHmac('sha256', getSessionSecret()).update(payload).digest('base64url');
  return Buffer.from(`${payload}:${sig}`).toString('base64url');
}

export function verifyUserMediaSessionToken(token: string): string | null {
  if (!token || typeof token !== 'string') return null;
  try {
    const decoded = Buffer.from(token, 'base64url').toString('utf8');
    const parts = decoded.split(':');
    if (parts.length !== 4 || parts[0] !== 'media') return null;
    const [, userId, expStr, providedSig] = parts;
    const exp = Number(expStr);
    if (!userId || !Number.isFinite(exp) || exp < Date.now()) return null;
    const payload = `media:${userId}:${expStr}`;
    const expectedSig = crypto.createHmac('sha256', getSessionSecret()).update(payload).digest('base64url');
    const a = Buffer.from(providedSig);
    const b = Buffer.from(expectedSig);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    return userId;
  } catch {
    return null;
  }
}

export function sanitizeExternalUrl(url: string): string {
  const trimmed = (url || '').trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed.startsWith('http://') || trimmed.startsWith('https://') ? trimmed : `https://${trimmed}`);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return '';
    }
    return parsed.toString();
  } catch {
    return '';
  }
}

// RFC 6238 TOTP Implementation using Node built-in crypto
const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function generateTotpSecret(bytesLength = 20): string {
  const bytes = crypto.randomBytes(bytesLength);
  let bits = 0;
  let value = 0;
  let output = '';
  for (let i = 0; i < bytes.length; i++) {
    value = (value << 8) | bytes[i];
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

function base32ToBuffer(base32: string): Buffer {
  const clean = base32.toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const ch of clean) {
    const idx = BASE32_ALPHABET.indexOf(ch);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

export function computeTotpCode(secret: string, stepOffset = 0): string {
  const key = base32ToBuffer(secret);
  const counter = Math.floor(Date.now() / 1000 / 30) + stepOffset;
  const buf = Buffer.alloc(8);
  buf.writeUInt32BE(Math.floor(counter / 0x100000000), 0);
  buf.writeUInt32BE(counter >>> 0, 4);
  const hmac = crypto.createHmac('sha1', key).update(buf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const code =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  return (code % 1000000).toString().padStart(6, '0');
}

export function verifyTotpCode(secret: string, candidate: string): boolean {
  const normalized = candidate.replace(/\s+/g, '');
  if (!/^\d{6}$/.test(normalized)) return false;
  for (const offset of [-1, 0, 1]) {
    const expected = computeTotpCode(secret, offset);
    if (crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(normalized))) {
      return true;
    }
  }
  return false;
}

export function getOtpAuthUri(username: string, secret: string): string {
  const label = encodeURIComponent(`CONNECT:${username}`);
  return `otpauth://totp/${label}?secret=${secret}&issuer=CONNECT&algorithm=SHA1&digits=6&period=30`;
}

export const STORAGE_CATEGORIES = [
  'profiles',
  'posts',
  'stories',
  'reels',
  'messages',
  'documents',
  'voice-notes',
] as const;

export type StorageCategory = (typeof STORAGE_CATEGORIES)[number];

export const STORAGE_ROOT = path.resolve(process.cwd(), 'storage');
export const DATABASE_ROOT = path.resolve(process.cwd(), 'database');
export const BACKUPS_ROOT = path.resolve(process.cwd(), 'backups');

export function resolveSafeStoragePath(category: string, filename: string): string | null {
  if (!STORAGE_CATEGORIES.includes(category as StorageCategory)) {
    return null;
  }
  const safeName = path.basename(filename);
  if (!safeName || safeName !== filename || safeName.startsWith('.')) {
    return null;
  }
  const categoryDir = path.resolve(STORAGE_ROOT, category);
  const resolved = path.resolve(categoryDir, safeName);
  if (!resolved.startsWith(categoryDir + path.sep)) {
    return null;
  }
  return resolved;
}

export function resolveSafeBackupPath(filename: string): string | null {
  const safeName = path.basename(filename);
  if (!safeName || safeName !== filename || !safeName.endsWith('.zip')) {
    return null;
  }
  const resolved = path.resolve(BACKUPS_ROOT, safeName);
  if (!resolved.startsWith(BACKUPS_ROOT + path.sep)) {
    return null;
  }
  return resolved;
}

const SENSITIVE_LOG_KEYS = new Set([
  'password',
  'passwordhash',
  'token',
  'secret',
  'passcode',
  'twofactorsecret',
]);

function redactMetadata(metadata: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(metadata)) {
    if (SENSITIVE_LOG_KEYS.has(key.toLowerCase())) {
      out[key] = '[REDACTED]';
    } else {
      out[key] = val;
    }
  }
  return out;
}

export async function logAudit(
  actorId: string | null,
  action: string,
  targetType: string,
  targetId: string,
  metadata: Record<string, unknown> = {},
  ipAddress = '127.0.0.1'
): Promise<void> {
  try {
    await prisma.auditLog.create({
      data: {
        actorId,
        action,
        targetType,
        targetId,
        metadataJson: JSON.stringify(redactMetadata(metadata)),
        ipAddress,
      },
    });
  } catch {
    // Audit logging should not crash primary user flows if DB is resetting
  }
}
