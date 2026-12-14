import bcrypt from 'bcryptjs';
import { Db, HttpError, nowIso, uuid } from './db';

export const SESSION_COOKIE = 'raqmi-session';
const SESSION_DAYS = 7;

export interface AuthUser {
  id: string;
  username: string;
}

export function readSessionToken(request: Request): string | null {
  const cookie = request.headers.get('Cookie') || '';
  const match = cookie.match(new RegExp(`(?:^|;\\s*)${SESSION_COOKIE}=([^;]+)`));
  return match ? decodeURIComponent(match[1]) : null;
}

export function sessionCookie(token: string, maxAgeSeconds: number) {
  return `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${maxAgeSeconds}`;
}

/** Resolves the Session row for a token (shared `Session` table), or null when missing/expired. */
export async function resolveSession(db: Db, token: string | null): Promise<AuthUser | null> {
  if (!token) return null;
  const row = await db.first<{ id: string; username: string; expiresAt: string }>(
    'SELECT u.id, u.username, s.expiresAt FROM Session s JOIN User u ON u.id = s.userId WHERE s.token = ?',
    token,
  );
  if (!row || new Date(row.expiresAt).getTime() < Date.now()) return null;
  return { id: row.id, username: row.username };
}

export async function requireUser(db: Db, request: Request): Promise<AuthUser> {
  const user = await resolveSession(db, readSessionToken(request));
  if (!user) throw new HttpError(401, 'Your session has ended. Please sign in again.');
  return user;
}

/** Verifies the password hash server-side; the hash never leaves the worker. */
export async function login(db: Db, username: string, password: string) {
  const user = await db.first<{ id: string; username: string; passwordHash: string }>(
    'SELECT id, username, passwordHash FROM User WHERE username = ?',
    username.trim(),
  );
  // Compare against a dummy hash when the user is missing so timing does not reveal usernames.
  const hash = user?.passwordHash ?? '$2b$12$bruv8LOuw6KM4hxYHTrSEuEDefKbJMOD1tnqz9z9noJocHit.GtoG';
  const valid = await bcrypt.compare(password, hash);
  if (!user || !valid) throw new HttpError(401, 'Invalid username or password');

  const token = `${uuid()}${uuid()}`.replace(/-/g, '');
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 86400000).toISOString();
  await db.run('INSERT INTO Session (id, userId, token, expiresAt, createdAt) VALUES (?, ?, ?, ?, ?)', uuid(), user.id, token, expiresAt, nowIso());
  // Opportunistic cleanup of this user's expired sessions.
  await db.run('DELETE FROM Session WHERE userId = ? AND expiresAt < ?', user.id, nowIso());
  return { token, maxAge: SESSION_DAYS * 86400, user: { id: user.id, username: user.username } };
}

export async function logout(db: Db, token: string | null) {
  if (token) await db.run('DELETE FROM Session WHERE token = ?', token);
}

/** 'write' grants every MCP tool; 'read' only the read-only ones. */
export const TOKEN_SCOPES = ['read', 'write'] as const;
export type TokenScope = (typeof TOKEN_SCOPES)[number];

/** Hex SHA-256. API tokens are random 256-bit values, so a plain hash is enough to make a leaked table useless. */
export async function hashToken(token: string) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
}

/** Resolves a personal API token from `Authorization: Bearer`. Only the MCP endpoint accepts these; the app itself stays cookie-only. */
export async function requireApiToken(db: Db, request: Request): Promise<{ user: AuthUser; scope: TokenScope }> {
  const token = request.headers.get('Authorization')?.match(/^Bearer\s+(\S+)$/i)?.[1];
  const row = token
    ? await db.first<{ id: string; userId: string; username: string; scope: TokenScope }>(
      'SELECT t.id, t.userId, u.username, t.scope FROM ApiToken t JOIN User u ON u.id = t.userId WHERE t.tokenHash = ?',
      await hashToken(token),
    )
    : null;
  if (!row) throw new HttpError(401, 'Missing, unknown or revoked API token.');
  // At most one write per token per minute: an assistant can make many calls in a burst.
  await db.run('UPDATE ApiToken SET lastUsedAt = ? WHERE id = ? AND (lastUsedAt IS NULL OR lastUsedAt < ?)', nowIso(), row.id, new Date(Date.now() - 60000).toISOString());
  return { user: { id: row.userId, username: row.username }, scope: row.scope === 'write' ? 'write' : 'read' };
}

export async function hashPassword(password: string) {
  const salt = await bcrypt.genSalt(12);
  return { hash: await bcrypt.hash(password, salt), salt };
}

export async function verifyPassword(db: Db, userId: string, password: string) {
  const row = await db.first<{ passwordHash: string }>('SELECT passwordHash FROM User WHERE id = ?', userId);
  return !!row && bcrypt.compare(password, row.passwordHash);
}
