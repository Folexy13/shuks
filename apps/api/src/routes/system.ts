import { Router } from 'express';
import { env, getIntegrationsInventory } from '../config/env.js';
import { prisma } from '../lib/prisma.js';
import { geoCache } from '../lib/redis.js';
import { decryptTextPii, hmacPhoneOrIdentifier } from '../lib/crypto.js';
import { recordAuditLog, requireAuth, requireRoles } from '../middleware/security.js';
import { wsHub } from '../lib/ws-hub.js';

export const systemRouter = Router();

// API-1: GET /api/v1/health
systemRouter.get('/health', async (_req, res) => {
  let dbStatus: 'up' | 'down' = 'down';
  try {
    await prisma.$queryRaw`SELECT 1`;
    dbStatus = 'up';
  } catch {
    dbStatus = 'down';
  }
  const redisStatus = await geoCache.status();

  res.status(dbStatus === 'up' ? 200 : 503).json({
    status: dbStatus === 'up' ? 'ok' : 'degraded',
    db: dbStatus === 'up' ? 'ok' : 'down',
    service: 'shuks-api',
    timestamp: new Date().toISOString(),
    checks: {
      database: dbStatus,
      redis: redisStatus,
    },
  });
});

// API-2: GET /api/v1/system/integrations (Operator/Admin)
systemRouter.get(
  '/system/integrations',
  requireAuth,
  requireRoles('OPERATOR', 'ADMIN'),
  (_req, res) => {
    const inventory = getIntegrationsInventory(env);
    res.json(inventory);
  }
);

// Public non-secret runtime client config (scoped publishable map mode only)
systemRouter.get('/system/client-config', (_req, res) => {
  res.json({
    mapsProvider: env.mapsProvider,
    hasMapboxToken: Boolean(env.mapboxToken),
    hasGoogleMapsKey: Boolean(env.googleMapsKey),
    hasStripePublishableKey: Boolean(env.stripePublishableKey),
    sandboxMode: !env.isProduction && getIntegrationsInventory(env).mode !== 'live',
  });
});

// OpenAPI 3.1 contract manifest
systemRouter.get('/openapi.json', (_req, res) => {
  res.json({
    openapi: '3.1.0',
    info: {
      title: 'Shuks Ride-Hailing Platform API',
      version: '1.0.0',
      description:
        'Full-scope ride-hailing platform API covering Passenger, Driver Companion, Safety Shield, Payments, and Real-Time Operations Command Center.',
    },
    servers: [{ url: `${env.apiBaseUrl}/api/v1` }],
    paths: {
      '/health': { get: { summary: 'API-1 Liveness & readiness probe' } },
      '/system/integrations': { get: { summary: 'API-2 Provider Live vs Sandbox readiness' } },
      '/auth/otp/request': { post: { summary: 'API-3 Request email/phone OTP' } },
      '/auth/otp/verify': { post: { summary: 'API-4 Verify OTP and issue tokens' } },
      '/auth/oauth': { post: { summary: 'API-5 Google/Apple OAuth login' } },
      '/auth/refresh': { post: { summary: 'API-6 Rotating refresh token' } },
      '/auth/logout': { post: { summary: 'API-7 Revoke session & clear cookies' } },
      '/places/autocomplete': { get: { summary: 'API-8 Places autocomplete + saved shortcuts' } },
      '/trips/estimate': { post: { summary: 'API-9 Upfront fare quotes & promo check' } },
      '/trips': { post: { summary: 'API-10 Create on-demand/multi-stop/scheduled trip' } },
      '/trips/{tripId}': { get: { summary: 'API-11 Fetch masked trip details & receipt' } },
      '/trips/{tripId}/status': { patch: { summary: 'API-12 Trip state machine transition' } },
      '/trips/{tripId}/rating': { post: { summary: 'API-13 Two-way rating & optional tip' } },
      '/trips/{tripId}/chat': { post: { summary: 'API-14 In-app chat & masked voice/SMS proxy' } },
      '/safety/share': { post: { summary: 'API-15 Create expiring live tracking share link' } },
      '/safety/share/{token}': { get: { summary: 'Public read-only live trip progress' } },
      '/safety/sos': { post: { summary: 'API-16 Trigger Safety Shield SOS alert' } },
      '/payments/intent': { post: { summary: 'API-17 Tokenized payment intent / wallet / tip' } },
      '/payments/webhook': { post: { summary: 'API-18 Stripe HMAC-verified webhook' } },
      '/drivers/location': { post: { summary: 'API-19 Driver online status & GPS telemetry' } },
      '/drivers/kyc': { post: { summary: 'API-20 Encrypted AES-256-GCM KYC document upload' } },
      '/drivers/earnings': { get: { summary: 'API-21 Driver earnings & payout ledger' } },
      '/operator/fleet': { get: { summary: 'API-22 Command Center fleet, trips, SOS & heatmap' } },
      '/operator/trips/{tripId}/override': { post: { summary: 'API-23 Audited trip override' } },
      '/operator/sos/{alertId}': { patch: { summary: 'API-24 Audited SOS resolution' } },
      '/operator/kyc/{documentId}': { patch: { summary: 'API-25 Audited KYC approval/rejection' } },
      '/operator/pricing-rules': { put: { summary: 'API-26 Dynamic geofence fare & promo config' } },
    },
  });
});

// CISO GDPR/CCPA User Data Export
systemRouter.get('/privacy/export', requireAuth, async (req, res, next) => {
  try {
    const userId = req.user!.id;
    const [user, savedPlaces, trips, payments, walletLedger] = await Promise.all([
      prisma.user.findUnique({
        where: { id: userId },
        select: {
          id: true,
          email: true,
          phoneEncrypted: true,
          fullName: true,
          role: true,
          status: true,
          ratingAvg: true,
          createdAt: true,
        },
      }),
      prisma.savedPlace.findMany({ where: { userId } }),
      prisma.trip.findMany({
        where: { OR: [{ passengerId: userId }, { driverId: userId }] },
        select: {
          id: true,
          status: true,
          vehicleTier: true,
          pickupAddress: true,
          dropoffAddress: true,
          estimatedFareCents: true,
          finalFareCents: true,
          createdAt: true,
        },
        take: 100,
        orderBy: { createdAt: 'desc' },
      }),
      prisma.paymentTransaction.findMany({
        where: { userId },
        select: {
          id: true,
          provider: true,
          amountCents: true,
          tipCents: true,
          status: true,
          createdAt: true,
        },
        take: 100,
      }),
      prisma.walletLedger.findMany({ where: { userId }, take: 100 }),
    ]);

    const auditLogId = await recordAuditLog({
      actorId: userId,
      actorRole: req.user!.role,
      action: 'GDPR_DATA_EXPORT',
      targetType: 'User',
      targetId: userId,
      metadata: { tripCount: trips.length },
      req,
    });

    res.json({
      exportedAt: new Date().toISOString(),
      auditLogId,
      profile: user
        ? {
            ...user,
            phone: decryptTextPii(user.phoneEncrypted) || null,
            phoneEncrypted: undefined,
          }
        : null,
      savedPlaces,
      trips,
      payments,
      walletLedger,
    });
  } catch (err) {
    next(err);
  }
});

// CISO GDPR/CCPA Erasure & Anonymization
systemRouter.delete('/privacy/erasure', requireAuth, async (req, res, next) => {
  try {
    const userId = req.user!.id;
    const anonSlug = `erased-${userId.slice(0, 8)}-${Date.now()}`;

    await prisma.$transaction(async (tx) => {
      await tx.savedPlace.deleteMany({ where: { userId } });
      await tx.refreshToken.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      await tx.driverProfile.updateMany({
        where: { userId },
        data: { onlineStatus: 'OFFLINE', currentLat: null, currentLng: null },
      });
      await tx.kycDocument.deleteMany({
        where: { driver: { userId } },
      });
      await tx.user.update({
        where: { id: userId },
        data: {
          email: `${anonSlug}@anonymized.shuks.local`,
          phoneEncrypted: '',
          phoneHash: hmacPhoneOrIdentifier(anonSlug),
          fullName: 'Deleted Shuks User',
          status: 'SUSPENDED',
          deletedAt: new Date(),
        },
      });
    });

    await geoCache.revokeTokenJti(req.user!.jti);
    wsHub.disconnectUser(userId);

    const auditLogId = await recordAuditLog({
      actorId: userId,
      actorRole: req.user!.role,
      action: 'GDPR_ERASURE_COMPLETED',
      targetType: 'User',
      targetId: userId,
      metadata: { anonymized: true },
      req,
    });

    res.json({ erased: true, auditLogId });
  } catch (err) {
    next(err);
  }
});
