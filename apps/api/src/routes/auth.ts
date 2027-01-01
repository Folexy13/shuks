import crypto from 'node:crypto';
import { Router } from 'express';
import {
  OAuthLoginSchema,
  OtpRequestSchema,
  OtpVerifySchema,
  RefreshLogoutSchema,
  type UserRole,
} from '@shuks/shared';
import { env } from '../config/env.js';
import { prisma } from '../lib/prisma.js';
import {
  encryptTextPii,
  generateNumericOtp,
  hmacPhoneOrIdentifier,
  safeEqualHex,
  sha256Hex,
} from '../lib/crypto.js';
import {
  clearWebAuthCookies,
  setWebAuthCookies,
  signAccessToken,
  signRefreshToken,
  verifyRefreshToken,
} from '../lib/auth-tokens.js';
import { sendTransactionalNotification } from '../lib/providers.js';
import { geoCache } from '../lib/redis.js';
import { wsHub } from '../lib/ws-hub.js';
import {
  ApiError,
  createRateLimiter,
  hashIp,
  requireAuth,
} from '../middleware/security.js';

export const authRouter = Router();

const otpLimiter = createRateLimiter(15 * 60 * 1000, 10);
const verifyLimiter = createRateLimiter(15 * 60 * 1000, 20);

async function issueSession(params: {
  user: { id: string; role: UserRole; fullName: string };
  clientType: 'mobile' | 'web';
  deviceInfo: string;
  ipHash: string;
  res: Parameters<typeof setWebAuthCookies>[0];
}) {
  const familyId = crypto.randomUUID();
  const { token: accessToken } = signAccessToken(params.user.id, params.user.role);
  const { token: refreshToken, tokenHash, expiresAt } = signRefreshToken(params.user.id, familyId);

  await prisma.refreshToken.create({
    data: {
      userId: params.user.id,
      tokenHash,
      familyId,
      deviceInfo: params.deviceInfo,
      expiresAt,
      ipHash: params.ipHash,
    },
  });

  if (params.clientType === 'web') {
    const csrfToken = setWebAuthCookies(params.res, accessToken, refreshToken);
    return {
      user: params.user,
      accessToken,
      refreshToken,
      csrfToken,
    };
  }

  return {
    user: params.user,
    accessToken,
    refreshToken,
  };
}

// API-3: POST /api/v1/auth/otp/request
authRouter.post('/otp/request', otpLimiter, async (req, res, next) => {
  try {
    const input = OtpRequestSchema.parse(req.body);
    const identifierNormalized = input.identifier.trim().toLowerCase();
    const identifierHash = hmacPhoneOrIdentifier(identifierNormalized);

    // Check per-identifier burst limit (max 5 challenges in 15 min)
    const recentCount = await prisma.otpChallenge.count({
      where: {
        identifierHash,
        createdAt: { gte: new Date(Date.now() - 15 * 60 * 1000) },
      },
    });
    if (env.nodeEnv !== 'test' && recentCount >= 5) {
      throw new ApiError(429, 'OTP_RATE_LIMITED', 'Too many OTP requests for this identifier');
    }

    const code = generateNumericOtp();
    const codeHash = sha256Hex(`${identifierHash}:${code}`);
    const expiresInSeconds = 300;
    const expiresAt = new Date(Date.now() + expiresInSeconds * 1000);

    const challenge = await prisma.otpChallenge.create({
      data: {
        channel: input.channel,
        identifierHash,
        identifierRaw: encryptTextPii(identifierNormalized),
        role: input.role,
        codeHash,
        expiresAt,
      },
    });

    await sendTransactionalNotification({
      channel: input.channel === 'email' ? 'email' : 'sms',
      toMasked: '***',
      subject: 'Your Shuks verification code',
      template: 'otp_login',
    });

    // Fail-closed CISO rule: NEVER emit sandboxHint in production
    const responseBody: {
      challengeId: string;
      expiresInSeconds: number;
      sandboxHint?: string;
    } = {
      challengeId: challenge.id,
      expiresInSeconds,
    };

    if (!env.isProduction) {
      responseBody.sandboxHint = code;
    }

    res.status(200).json(responseBody);
  } catch (err) {
    next(err);
  }
});

// API-4: POST /api/v1/auth/otp/verify
authRouter.post('/otp/verify', verifyLimiter, async (req, res, next) => {
  try {
    const input = OtpVerifySchema.parse(req.body);
    const challenge = await prisma.otpChallenge.findUnique({
      where: { id: input.challengeId },
    });

    if (!challenge || challenge.consumedAt) {
      throw new ApiError(400, 'INVALID_CHALLENGE', 'OTP challenge not found or already used');
    }
    if (challenge.expiresAt.getTime() < Date.now()) {
      throw new ApiError(400, 'OTP_EXPIRED', 'OTP code has expired');
    }
    if (challenge.attempts >= challenge.maxAttempts) {
      throw new ApiError(429, 'OTP_LOCKED', 'Maximum OTP verification attempts exceeded');
    }

    const candidateHash = sha256Hex(`${challenge.identifierHash}:${input.code}`);
    if (!safeEqualHex(candidateHash, challenge.codeHash)) {
      await prisma.otpChallenge.update({
        where: { id: challenge.id },
        data: { attempts: { increment: 1 } },
      });
      throw new ApiError(401, 'INVALID_OTP', 'Incorrect verification code');
    }

    await prisma.otpChallenge.update({
      where: { id: challenge.id },
      data: { consumedAt: new Date() },
    });

    // Lookup existing user by email or phoneHash; preserve existing elevated role (e.g. seeded Operator/Admin)
    // Self-registration strictly allowlists PASSENGER or DRIVER only (enforced by OtpRequestSchema)
    let user =
      challenge.channel === 'email'
        ? await prisma.user.findFirst({
            where: {
              OR: [
                { phoneHash: challenge.identifierHash },
                { email: { equals: await resolveEmailMatch(challenge.identifierHash) } },
              ],
            },
          })
        : await prisma.user.findUnique({ where: { phoneHash: challenge.identifierHash } });

    if (!user) {
      const syntheticEmail =
        challenge.channel === 'email'
          ? `user-${challenge.identifierHash.slice(0, 12)}@shuks.local`
          : `rider-${challenge.identifierHash.slice(0, 12)}@phone.shuks.local`;
      const defaultName =
        input.fullName || (challenge.role === 'DRIVER' ? 'Shuks Driver' : 'Shuks Rider');

      user = await prisma.user.create({
        data: {
          email: syntheticEmail,
          phoneEncrypted: challenge.identifierRaw,
          phoneHash: challenge.identifierHash,
          fullName: defaultName,
          role: challenge.role === 'DRIVER' ? 'DRIVER' : 'PASSENGER',
          status: 'ACTIVE',
        },
      });

      if (user.role === 'DRIVER') {
        await prisma.driverProfile.upsert({
          where: { userId: user.id },
          create: { userId: user.id, kycStatus: 'PENDING', onlineStatus: 'OFFLINE' },
          update: {},
        });
      }
    }

    if (user.status === 'SUSPENDED' || user.deletedAt) {
      throw new ApiError(403, 'ACCOUNT_SUSPENDED', 'This account is suspended');
    }

    const session = await issueSession({
      user: { id: user.id, role: user.role as UserRole, fullName: user.fullName },
      clientType: input.clientType,
      deviceInfo: String(req.headers['user-agent'] || 'unknown').slice(0, 160),
      ipHash: hashIp(req),
      res,
    });

    res.status(200).json(session);
  } catch (err) {
    next(err);
  }
});

async function resolveEmailMatch(identifierHash: string): Promise<string> {
  // Check seeded or existing users whose lowercased email hashes to identifierHash
  const users = await prisma.user.findMany({ select: { email: true } });
  const found = users.find((u) => hmacPhoneOrIdentifier(u.email) === identifierHash);
  return found?.email ?? '__no_match__';
}

// API-5: POST /api/v1/auth/oauth
authRouter.post('/oauth', verifyLimiter, async (req, res, next) => {
  try {
    const input = OAuthLoginSchema.parse(req.body);
    const hasLiveProvider =
      (input.provider === 'google' && Boolean(env.oauthGoogleClientId)) ||
      (input.provider === 'apple' && Boolean(env.oauthAppleClientId));

    // CISO fail-closed guard: hard-disable OAuth sandbox fallback in production
    if (!hasLiveProvider && env.isProduction) {
      throw new ApiError(
        503,
        'OAUTH_NOT_CONFIGURED',
        `OAuth provider ${input.provider} is not configured for production`
      );
    }

    let oauthSub: string;
    let email: string;
    let fullName: string;

    if (hasLiveProvider && input.provider === 'google') {
      // Verify Google ID token via tokeninfo endpoint with tight timeout
      const verifyRes = await fetch(
        `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(input.idToken)}`,
        { signal: AbortSignal.timeout(4000) }
      );
      if (!verifyRes.ok) {
        throw new ApiError(401, 'INVALID_OAUTH_TOKEN', 'Google ID token verification failed');
      }
      const claims = (await verifyRes.json()) as {
        sub?: string;
        aud?: string;
        email?: string;
        name?: string;
      };
      if (!claims.sub || claims.aud !== env.oauthGoogleClientId) {
        throw new ApiError(401, 'OAUTH_AUDIENCE_MISMATCH', 'OAuth audience mismatch');
      }
      oauthSub = claims.sub;
      email = (claims.email || `${claims.sub}@google.shuks.local`).toLowerCase();
      fullName = claims.name || 'Shuks Member';
    } else {
      // Non-production deterministic sandbox OAuth verification
      if (!input.idToken.startsWith('sandbox_')) {
        throw new ApiError(
          401,
          'INVALID_SANDBOX_OAUTH_TOKEN',
          'Sandbox OAuth tokens must use the sandbox_<email> format'
        );
      }
      const rawHint = input.idToken.slice('sandbox_'.length).trim().toLowerCase();
      email = rawHint.includes('@') ? rawHint : `${rawHint}@sandbox.shuks.app`;
      oauthSub = `sandbox_${sha256Hex(`${input.provider}:${email}`).slice(0, 24)}`;
      fullName = email.split('@')[0].replace(/[._-]/g, ' ');
    }

    let user = await prisma.user.findFirst({
      where: {
        OR: [{ oauthProvider: input.provider, oauthSub }, { email }],
      },
    });

    if (!user) {
      user = await prisma.user.create({
        data: {
          email,
          phoneEncrypted: '',
          phoneHash: hmacPhoneOrIdentifier(email),
          fullName: fullName.slice(0, 80) || 'Shuks Member',
          role: input.role === 'DRIVER' ? 'DRIVER' : 'PASSENGER',
          oauthProvider: input.provider,
          oauthSub,
        },
      });
      if (user.role === 'DRIVER') {
        await prisma.driverProfile.upsert({
          where: { userId: user.id },
          create: { userId: user.id, kycStatus: 'PENDING', onlineStatus: 'OFFLINE' },
          update: {},
        });
      }
    }

    const session = await issueSession({
      user: { id: user.id, role: user.role as UserRole, fullName: user.fullName },
      clientType: input.clientType,
      deviceInfo: String(req.headers['user-agent'] || 'oauth').slice(0, 160),
      ipHash: hashIp(req),
      res,
    });

    res.status(200).json(session);
  } catch (err) {
    next(err);
  }
});

// API-6: POST /api/v1/auth/refresh
authRouter.post('/refresh', verifyLimiter, async (req, res, next) => {
  try {
    const parsed = RefreshLogoutSchema.parse(req.body ?? {});
    const rawToken = parsed.refreshToken || (req.cookies?.shuks_refresh as string | undefined);
    const viaCookie = !parsed.refreshToken && Boolean(req.cookies?.shuks_refresh);

    if (!rawToken) {
      throw new ApiError(401, 'MISSING_REFRESH_TOKEN', 'Refresh token is required');
    }

    const decoded = verifyRefreshToken(rawToken);
    if (!decoded) {
      throw new ApiError(401, 'INVALID_REFRESH_TOKEN', 'Refresh token is invalid or expired');
    }

    const tokenHash = sha256Hex(rawToken);
    const existing = await prisma.refreshToken.findUnique({
      where: { tokenHash },
      include: { user: true },
    });

    if (!existing) {
      throw new ApiError(401, 'REFRESH_TOKEN_UNKNOWN', 'Refresh token not recognized');
    }

    // Reuse detection: if already revoked, revoke entire family immediately!
    if (existing.revokedAt) {
      await prisma.refreshToken.updateMany({
        where: { familyId: existing.familyId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      wsHub.disconnectUser(existing.userId);
      clearWebAuthCookies(res);
      throw new ApiError(
        401,
        'REFRESH_TOKEN_REUSE_DETECTED',
        'Refresh token reuse detected; session family revoked'
      );
    }

    if (existing.expiresAt.getTime() < Date.now()) {
      throw new ApiError(401, 'REFRESH_TOKEN_EXPIRED', 'Refresh token expired');
    }

    // Rotate token atomically
    const { token: newAccessToken } = signAccessToken(
      existing.user.id,
      existing.user.role as UserRole
    );
    const {
      token: newRefreshToken,
      tokenHash: newHash,
      expiresAt,
    } = signRefreshToken(existing.user.id, existing.familyId);

    await prisma.$transaction([
      prisma.refreshToken.update({
        where: { id: existing.id },
        data: { revokedAt: new Date() },
      }),
      prisma.refreshToken.create({
        data: {
          userId: existing.user.id,
          tokenHash: newHash,
          familyId: existing.familyId,
          deviceInfo: existing.deviceInfo,
          expiresAt,
          ipHash: hashIp(req),
        },
      }),
    ]);

    if (viaCookie) {
      const csrfToken = setWebAuthCookies(res, newAccessToken, newRefreshToken);
      res.json({ accessToken: newAccessToken, refreshToken: newRefreshToken, csrfToken });
      return;
    }

    res.json({ accessToken: newAccessToken, refreshToken: newRefreshToken });
  } catch (err) {
    next(err);
  }
});

// API-7: POST /api/v1/auth/logout
authRouter.post('/logout', requireAuth, async (req, res, next) => {
  try {
    const parsed = RefreshLogoutSchema.parse(req.body ?? {});
    const rawRefresh = parsed.refreshToken || (req.cookies?.shuks_refresh as string | undefined);

    if (rawRefresh) {
      const tokenHash = sha256Hex(rawRefresh);
      const tokenRow = await prisma.refreshToken.findUnique({ where: { tokenHash } });
      if (tokenRow) {
        await prisma.refreshToken.updateMany({
          where: { familyId: tokenRow.familyId, revokedAt: null },
          data: { revokedAt: new Date() },
        });
      }
    } else {
      await prisma.refreshToken.updateMany({
        where: { userId: req.user!.id, revokedAt: null },
        data: { revokedAt: new Date() },
      });
    }

    await geoCache.revokeTokenJti(req.user!.jti);
    wsHub.disconnectUser(req.user!.id);
    clearWebAuthCookies(res);

    res.json({ revoked: true });
  } catch (err) {
    next(err);
  }
});

// Current authenticated profile
authRouter.get('/me', requireAuth, async (req, res, next) => {
  try {
    const user = await prisma.user.findUnique({
      where: { id: req.user!.id },
      select: {
        id: true,
        email: true,
        fullName: true,
        role: true,
        status: true,
        ratingAvg: true,
        driverProfile: {
          include: { vehicles: true },
        },
      },
    });
    if (!user) throw new ApiError(404, 'USER_NOT_FOUND', 'User not found');
    res.json({ user: { ...user, ratingAvg: Number(user.ratingAvg) } });
  } catch (err) {
    next(err);
  }
});
