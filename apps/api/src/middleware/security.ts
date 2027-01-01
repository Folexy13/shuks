import type { NextFunction, Request, Response } from 'express';
import rateLimit from 'express-rate-limit';
import { containsRawPciFields, type UserRole } from '@shuks/shared';
import { verifyAccessToken } from '../lib/auth-tokens.js';
import { geoCache } from '../lib/redis.js';
import { prisma } from '../lib/prisma.js';
import { sha256Hex } from '../lib/crypto.js';
import { env } from '../config/env.js';
import { logger } from '../lib/logger.js';

export interface AuthedUser {
  id: string;
  role: UserRole;
  jti: string;
  authViaCookie: boolean;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthedUser;
      requestId?: string;
    }
  }
}

export class ApiError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function hashIp(req: Request): string {
  const ip = req.ip || req.socket.remoteAddress || 'unknown';
  return sha256Hex(ip).slice(0, 32);
}

export function requestContextMiddleware(req: Request, res: Response, next: NextFunction): void {
  const reqId = (req.headers['x-request-id'] as string) || crypto.randomUUID();
  req.requestId = reqId;
  res.setHeader('X-Request-Id', reqId);
  const started = Date.now();
  res.on('finish', () => {
    logger.info({
      requestId: reqId,
      method: req.method,
      route: req.path,
      statusCode: res.statusCode,
      durationMs: Date.now() - started,
      userId: req.user?.id,
    });
  });
  next();
}

export function rejectRawPciMiddleware(req: Request, res: Response, next: NextFunction): void {
  if (req.body && containsRawPciFields(req.body)) {
    res.status(400).json({
      error: {
        code: 'PCI_RAW_CARD_REJECTED',
        message:
          'Raw card PAN/CVV fields are strictly forbidden (PCI-DSS SAQ-A). Use tokenized paymentMethodId.',
      },
    });
    return;
  }
  next();
}

export async function requireAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    let token: string | undefined;
    let authViaCookie = false;

    const authHeader = req.headers.authorization;
    if (authHeader?.startsWith('Bearer ')) {
      token = authHeader.slice(7).trim();
    } else if (typeof req.headers['x-access-token'] === 'string' && req.headers['x-access-token']) {
      token = req.headers['x-access-token'].trim();
    } else if (req.cookies?.shuks_access) {
      token = String(req.cookies.shuks_access);
      authViaCookie = true;
    }

    if (!token) {
      res.status(401).json({
        error: { code: 'UNAUTHORIZED', message: 'Authentication token is required' },
      });
      return;
    }

    const payload = verifyAccessToken(token);
    if (!payload) {
      res.status(401).json({
        error: { code: 'INVALID_TOKEN', message: 'Invalid or expired access token' },
      });
      return;
    }

    if (await geoCache.isTokenJtiRevoked(payload.jti)) {
      res.status(401).json({
        error: { code: 'SESSION_REVOKED', message: 'Session has been revoked' },
      });
      return;
    }

    // Enforce double-submit CSRF validation on mutating cookie-authenticated requests
    const isMutating = !['GET', 'HEAD', 'OPTIONS'].includes(req.method.toUpperCase());
    if (authViaCookie && isMutating) {
      const cookieCsrf = req.cookies?.shuks_csrf;
      const headerCsrf = req.headers['x-csrf-token'];
      if (!cookieCsrf || !headerCsrf || cookieCsrf !== headerCsrf) {
        res.status(403).json({
          error: { code: 'CSRF_MISMATCH', message: 'Missing or invalid X-CSRF-Token header' },
        });
        return;
      }
    }

    const userRecord = await prisma.user.findUnique({
      where: { id: payload.sub },
      select: { id: true, role: true, status: true, deletedAt: true },
    });

    if (!userRecord || userRecord.deletedAt || userRecord.status === 'SUSPENDED') {
      res.status(403).json({
        error: { code: 'ACCOUNT_INACTIVE', message: 'Account is suspended or inactive' },
      });
      return;
    }

    req.user = {
      id: userRecord.id,
      role: userRecord.role as UserRole,
      jti: payload.jti,
      authViaCookie,
    };
    next();
  } catch (err) {
    next(err);
  }
}

export function requireRoles(...roles: UserRole[]) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({
        error: { code: 'UNAUTHORIZED', message: 'Authentication required' },
      });
      return;
    }
    if (!roles.includes(req.user.role)) {
      res.status(403).json({
        error: {
          code: 'FORBIDDEN',
          message: `Role ${req.user.role} is not authorized to access this resource`,
        },
      });
      return;
    }
    next();
  };
}

export async function recordAuditLog(params: {
  actorId: string;
  actorRole: string;
  action: string;
  targetType: string;
  targetId: string;
  metadata: Record<string, unknown>;
  req?: Request;
}): Promise<string> {
  const entry = await prisma.auditLog.create({
    data: {
      actorId: params.actorId,
      actorRole: params.actorRole,
      action: params.action,
      targetType: params.targetType,
      targetId: params.targetId,
      metadataJson: params.metadata as never,
      ipHash: params.req ? hashIp(params.req) : null,
    },
  });
  return entry.id;
}

export function createRateLimiter(windowMs: number, max: number) {
  return rateLimit({
    windowMs,
    max: env.nodeEnv === 'test' ? max * 20 : max,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
      error: {
        code: 'RATE_LIMITED',
        message: 'Too many requests. Please slow down and try again shortly.',
      },
    },
  });
}

export function errorHandler(err: unknown, _req: Request, res: Response, _next: NextFunction): void {
  if (err instanceof ApiError) {
    res.status(err.status).json({
      error: { code: err.code, message: err.message },
    });
    return;
  }

  if (err && typeof err === 'object' && 'name' in err && (err as { name: string }).name === 'ZodError') {
    const zodErr = err as { issues?: Array<{ path: (string | number)[]; message: string }> };
    const detail = zodErr.issues?.[0]
      ? `${zodErr.issues[0].path.join('.') || 'body'}: ${zodErr.issues[0].message}`
      : 'Invalid request payload';
    res.status(400).json({
      error: { code: 'VALIDATION_ERROR', message: detail },
    });
    return;
  }

  logger.error({ errName: err instanceof Error ? err.name : 'UnknownError' }, 'Unhandled API error');
  res.status(500).json({
    error: { code: 'INTERNAL_ERROR', message: 'An unexpected server error occurred' },
  });
}
