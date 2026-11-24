import crypto from 'crypto';
import path from 'path';
import { describe, expect, it } from 'vitest';
import {
  BACKUPS_ROOT,
  STORAGE_ROOT,
  computeTotpCode,
  generateTotpSecret,
  hashPassword,
  parseCookieHeader,
  resolveSafeBackupPath,
  resolveSafeStoragePath,
  safeJsonParse,
  sanitizeExternalUrl,
  signMediaAccessToken,
  signUserMediaSessionToken,
  validatePasswordStrength,
  verifyMediaAccessToken,
  verifyPassword,
  verifyTotpCode,
  verifyUserMediaSessionToken,
} from '../../server/security.js';

describe('Security & Path Confinement Unit Tests', () => {
  it('hashes passwords with bcrypt and verifies valid/invalid passwords', () => {
    const hash = hashPassword('MySecurePass@2026!');
    expect(hash.startsWith('$2')).toBe(true);
    expect(verifyPassword('MySecurePass@2026!', hash)).toBe(true);
    expect(verifyPassword('WrongPassword', hash)).toBe(false);
    expect(verifyPassword('anything', '!BOOTSTRAP_PENDING!')).toBe(false);
  });

  it('enforces strong password policy and rejects weak/disallowed passwords', () => {
    expect(validatePasswordStrength('short').valid).toBe(false);
    expect(validatePasswordStrength('alllowercase123!').valid).toBe(false);
    expect(validatePasswordStrength('NoDigitsHere!!').valid).toBe(false);
    expect(validatePasswordStrength('NoSpecialChar123').valid).toBe(false);
    expect(validatePasswordStrength('Password123!').valid).toBe(false);
    expect(validatePasswordStrength('V9!mK2#pQ8$zL4@x').valid).toBe(true);
  });

  it('supports legacy scrypt password hashes cleanly', () => {
    const salt = crypto.randomBytes(16).toString('hex');
    const derived = crypto.scryptSync('LegacyPass123!', salt, 64).toString('hex');
    const legacy = `${salt}:${derived}`;
    expect(verifyPassword('LegacyPass123!', legacy)).toBe(true);
    expect(verifyPassword('OtherPass', legacy)).toBe(false);
  });

  it('generates and validates RFC 6238 TOTP authenticator codes', () => {
    const secret = generateTotpSecret();
    const code = computeTotpCode(secret, 0);
    expect(code).toMatch(/^\d{6}$/);
    expect(verifyTotpCode(secret, code)).toBe(true);
    expect(verifyTotpCode(secret, '000000')).toBe(code === '000000');
  });

  it('signs and verifies scoped media access tokens cleanly', () => {
    const mediaTok = signUserMediaSessionToken('user_123');
    expect(verifyUserMediaSessionToken(mediaTok)).toBe('user_123');
    expect(verifyUserMediaSessionToken(`${mediaTok}tamper`)).toBeNull();

    const fileTok = signMediaAccessToken('user_456', 'messages', 'att.png');
    expect(verifyMediaAccessToken(fileTok, 'messages', 'att.png')).toEqual({ userId: 'user_456' });
    expect(verifyMediaAccessToken(fileTok, 'documents', 'att.png')).toBeNull();
  });

  it('sanitizes external URLs and blocks javascript/data schemes', () => {
    expect(sanitizeExternalUrl('example.com/about')).toBe('https://example.com/about');
    expect(sanitizeExternalUrl('http://localhost:3000')).toBe('http://localhost:3000/');
    expect(sanitizeExternalUrl('javascript:alert(1)')).toBe('');
    expect(sanitizeExternalUrl('data:text/html,<script>alert(1)</script>')).toBe('');
  });

  it('confines storage paths to allowed categories and rejects traversal', () => {
    const ok = resolveSafeStoragePath('posts', 'photo_123.png');
    expect(ok).toBe(path.resolve(STORAGE_ROOT, 'posts', 'photo_123.png'));
    expect(resolveSafeStoragePath('invalid_cat', 'photo.png')).toBeNull();
    expect(resolveSafeStoragePath('posts', '../secret.db')).toBeNull();
    expect(resolveSafeStoragePath('posts', '.env')).toBeNull();
  });

  it('confines backup paths to .zip archives inside backups/', () => {
    const ok = resolveSafeBackupPath('connect-backup-2026.zip');
    expect(ok).toBe(path.resolve(BACKUPS_ROOT, 'connect-backup-2026.zip'));
    expect(resolveSafeBackupPath('../../connect.db')).toBeNull();
    expect(resolveSafeBackupPath('notes.txt')).toBeNull();
  });

  it('parses HTTP Cookie headers and JSON strings safely', () => {
    const parsed = parseCookieHeader('foo=bar; connect_session=abc%3D123; theme=dark');
    expect(parsed.foo).toBe('bar');
    expect(parsed.connect_session).toBe('abc=123');
    expect(parsed.theme).toBe('dark');

    expect(safeJsonParse('{bad-json', { ok: false })).toEqual({ ok: false });
    expect(safeJsonParse('{"ok":true}', { ok: false })).toEqual({ ok: true });
  });
});
