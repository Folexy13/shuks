import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import type { Response } from 'express';
import type { UserRole } from '@shuks/shared';
import { env } from '../config/env.js';
import { generateSecureToken, sha256Hex } from './crypto.js';

export interface AccessTokenPayload {
  sub: string;
  role: UserRole;
  jti: string;
  type: 'access';
}

export interface RefreshTokenPayload {
  sub: string;
  familyId: string;
  jti: string;
  type: 'refresh';
}

export function signAccessToken(userId: string, role: UserRole): { token: string; jti: string } {
  const jti = crypto.randomUUID();
  const token = jwt.sign(
    { sub: userId, role, jti, type: 'access' } satisfies AccessTokenPayload,
    env.jwtSecret,
    { expiresIn: '15m', issuer: 'shuks-api', audience: 'shuks-clients' }
  );
  return { token, jti };
}

export function verifyAccessToken(token: string): AccessTokenPayload | null {
  try {
    const decoded = jwt.verify(token, env.jwtSecret, {
      issuer: 'shuks-api',
      audience: 'shuks-clients',
    }) as AccessTokenPayload;
    if (decoded.type !== 'access' || !decoded.sub || !decoded.role || !decoded.jti) return null;
    return decoded;
  } catch {
    return null;
  }
}

export function signRefreshToken(
  userId: string,
  familyId: string
): { token: string; tokenHash: string; expiresAt: Date } {
  const jti = crypto.randomUUID();
  const token = jwt.sign(
    { sub: userId, familyId, jti, type: 'refresh' } satisfies RefreshTokenPayload,
    env.jwtRefreshSecret,
    { expiresIn: '7d', issuer: 'shuks-api', audience: 'shuks-clients' }
  );
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
  return { token, tokenHash: sha256Hex(token), expiresAt };
}

export function verifyRefreshToken(token: string): RefreshTokenPayload | null {
  try {
    const decoded = jwt.verify(token, env.jwtRefreshSecret, {
      issuer: 'shuks-api',
      audience: 'shuks-clients',
    }) as RefreshTokenPayload;
    if (decoded.type !== 'refresh' || !decoded.sub || !decoded.familyId) return null;
    return decoded;
  } catch {
    return null;
  }
}

export function setWebAuthCookies(
  res: Response,
  accessToken: string,
  refreshToken: string
): string {
  const csrfToken = generateSecureToken(24);
  const cookieBase = {
    httpOnly: true,
    secure: env.isProduction,
    sameSite: 'lax' as const,
    path: '/',
  };
  res.cookie('shuks_access', accessToken, { ...cookieBase, maxAge: 15 * 60 * 1000 });
  res.cookie('shuks_refresh', refreshToken, {
    ...cookieBase,
    maxAge: 7 * 24 * 60 * 60 * 1000,
    path: '/api/v1/auth',
  });
  res.cookie('shuks_csrf', csrfToken, {
    httpOnly: false,
    secure: env.isProduction,
    sameSite: 'lax' as const,
    path: '/',
    maxAge: 7 * 24 * 60 * 60 * 1000,
  });
  return csrfToken;
}

export function clearWebAuthCookies(res: Response): void {
  res.clearCookie('shuks_access', { path: '/' });
  res.clearCookie('shuks_refresh', { path: '/api/v1/auth' });
  res.clearCookie('shuks_csrf', { path: '/' });
}
