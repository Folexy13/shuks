import { Router } from 'express';
import {
  computeGeoCellId,
  DriverKycUploadSchema,
  DriverLocationRequestSchema,
} from '@shuks/shared';
import { prisma } from '../lib/prisma.js';
import { geoCache } from '../lib/redis.js';
import { wsHub } from '../lib/ws-hub.js';
import { validateKycBinary } from '../lib/crypto.js';
import { storeEncryptedKycObject } from '../lib/providers.js';
import { ApiError, requireAuth, requireRoles } from '../middleware/security.js';
import { env } from '../config/env.js';

export const driversRouter = Router();

// API-19: POST /api/v1/drivers/location
driversRouter.post(
  '/location',
  requireAuth,
  requireRoles('DRIVER', 'ADMIN'),
  async (req, res, next) => {
    try {
      const input = DriverLocationRequestSchema.parse(req.body);
      const profile = await prisma.driverProfile.upsert({
        where: { userId: req.user!.id },
        create: {
          userId: req.user!.id,
          kycStatus: 'PENDING',
          onlineStatus: input.onlineStatus,
          currentLat: input.lat,
          currentLng: input.lng,
          heading: input.heading ?? 0,
          lastSeenAt: new Date(),
        },
        update: {
          onlineStatus: input.onlineStatus,
          currentLat: input.lat,
          currentLng: input.lng,
          heading: input.heading ?? 0,
          lastSeenAt: new Date(),
        },
      });

      const h3Cell = computeGeoCellId(input.lat, input.lng);

      await geoCache.upsertDriverLocation({
        driverId: profile.id,
        userId: req.user!.id,
        lat: input.lat,
        lng: input.lng,
        heading: input.heading ?? 0,
        vehicleTier: profile.vehicleTier,
        onlineStatus: profile.onlineStatus,
        updatedAt: Date.now(),
      });

      // Broadcast anonymized vehicle coordinates to Passenger swarm channel
      if (input.onlineStatus === 'ONLINE') {
        wsHub.broadcast('nearby', {
          type: 'VEHICLE_SWARM_TICK',
          markerId: `veh_${profile.id.slice(0, 8)}`,
          tier: profile.vehicleTier,
          lat: input.lat,
          lng: input.lng,
          heading: input.heading ?? 0,
        });
      }

      // Broadcast detailed fleet telemetry to Command Center operators
      wsHub.broadcast('fleet', {
        type: 'DRIVER_LOCATION_UPDATE',
        driverId: profile.id,
        userId: req.user!.id,
        onlineStatus: profile.onlineStatus,
        vehicleTier: profile.vehicleTier,
        lat: input.lat,
        lng: input.lng,
        heading: input.heading ?? 0,
        h3Cell,
      });

      // If driver has an active trip, push live polyline coordinates to that trip's room
      const activeTrip = await prisma.trip.findFirst({
        where: {
          driverId: req.user!.id,
          status: { in: ['ACCEPTED', 'DRIVER_ARRIVED', 'IN_PROGRESS'] },
        },
        select: { id: true },
      });
      if (activeTrip) {
        wsHub.broadcast(`trip:${activeTrip.id}`, {
          type: 'DRIVER_ROUTE_LOCATION',
          tripId: activeTrip.id,
          lat: input.lat,
          lng: input.lng,
          heading: input.heading ?? 0,
        });
      }

      res.json({ acknowledged: true, h3Cell });
    } catch (err) {
      next(err);
    }
  }
);

// API-20: POST /api/v1/drivers/kyc
driversRouter.post(
  '/kyc',
  requireAuth,
  requireRoles('DRIVER', 'ADMIN'),
  async (req, res, next) => {
    try {
      const input = DriverKycUploadSchema.parse(req.body);

      let binary: Buffer;
      try {
        binary = Buffer.from(input.contentBase64, 'base64');
      } catch {
        throw new ApiError(400, 'INVALID_BASE64', 'Invalid base64 document payload');
      }

      const magicCheck = validateKycBinary(binary, input.mimeType);
      if (!magicCheck.valid) {
        throw new ApiError(400, 'INVALID_KYC_FILE', magicCheck.reason || 'File validation failed');
      }

      const profile = await prisma.driverProfile.upsert({
        where: { userId: req.user!.id },
        create: { userId: req.user!.id, kycStatus: 'IN_REVIEW', onlineStatus: 'OFFLINE' },
        update: { kycStatus: 'IN_REVIEW' },
      });

      const stored = await storeEncryptedKycObject({
        driverId: profile.id,
        docType: input.docType,
        buffer: binary,
      });

      const doc = await prisma.kycDocument.create({
        data: {
          driverId: profile.id,
          docType: input.docType,
          storageKey: stored.storageKey,
          encryptionIv: stored.encryptionIv,
          authTag: stored.authTag,
          keyVersion: stored.keyVersion,
          mimeType: input.mimeType,
          status: 'PENDING',
        },
      });

      wsHub.broadcast('fleet', {
        type: 'KYC_SUBMITTED',
        documentId: doc.id,
        driverId: profile.id,
        docType: doc.docType,
      });

      res.status(201).json({
        documentId: doc.id,
        status: 'PENDING',
        kycStatus: 'IN_REVIEW',
      });
    } catch (err) {
      next(err);
    }
  }
);

// Driver's own KYC onboarding status
driversRouter.get('/kyc', requireAuth, requireRoles('DRIVER', 'ADMIN'), async (req, res, next) => {
  try {
    const profile = await prisma.driverProfile.findUnique({
      where: { userId: req.user!.id },
      include: {
        kycDocuments: {
          orderBy: { createdAt: 'desc' },
          select: {
            id: true,
            docType: true,
            mimeType: true,
            status: true,
            reviewNotes: true,
            createdAt: true,
            reviewedAt: true,
          },
        },
      },
    });
    res.json({
      kycStatus: profile?.kycStatus ?? 'PENDING',
      onlineStatus: profile?.onlineStatus ?? 'OFFLINE',
      documents: profile?.kycDocuments ?? [],
    });
  } catch (err) {
    next(err);
  }
});

// Pending ride offers for approved online drivers
driversRouter.get('/offers', requireAuth, requireRoles('DRIVER', 'ADMIN'), async (req, res, next) => {
  try {
    const profile = await prisma.driverProfile.findUnique({
      where: { userId: req.user!.id },
    });
    if (!profile || profile.kycStatus !== 'APPROVED') {
      res.json({ eligible: false, kycStatus: profile?.kycStatus ?? 'PENDING', offers: [] });
      return;
    }

    const offers = await prisma.trip.findMany({
      where: {
        driverId: null,
        status: { in: ['REQUESTED', 'OFFERED'] },
      },
      orderBy: { createdAt: 'desc' },
      take: 10,
      select: {
        id: true,
        vehicleTier: true,
        pickupAddress: true,
        pickupLat: true,
        pickupLng: true,
        dropoffAddress: true,
        dropoffLat: true,
        dropoffLng: true,
        estimatedFareCents: true,
        surgeMultiplier: true,
        createdAt: true,
      },
    });

    res.json({
      eligible: true,
      kycStatus: profile.kycStatus,
      offers: offers.map((o) => ({
        ...o,
        surgeMultiplier: Number(o.surgeMultiplier),
        createdAt: o.createdAt.toISOString(),
      })),
    });
  } catch (err) {
    next(err);
  }
});

// API-21: GET /api/v1/drivers/earnings
driversRouter.get(
  '/earnings',
  requireAuth,
  requireRoles('DRIVER', 'ADMIN'),
  async (req, res, next) => {
    try {
      const profile = await prisma.driverProfile.findUnique({
        where: { userId: req.user!.id },
        include: {
          payouts: {
            orderBy: { createdAt: 'desc' },
            take: 50,
          },
        },
      });

      const payouts = profile?.payouts ?? [];
      const now = Date.now();
      const dayAgo = now - 24 * 60 * 60 * 1000;
      const weekAgo = now - 7 * 24 * 60 * 60 * 1000;

      const todayNetCents = payouts
        .filter((p) => p.createdAt.getTime() >= dayAgo)
        .reduce((acc, p) => acc + p.netCents, 0);
      const weekNetCents = payouts
        .filter((p) => p.createdAt.getTime() >= weekAgo)
        .reduce((acc, p) => acc + p.netCents, 0);

      const connectStatus = env.stripeConnectClientId
        ? profile?.stripeConnectAccountId
          ? 'ACTIVE'
          : 'ONBOARDING'
        : 'SANDBOX';

      res.json({
        todayNetCents,
        weekNetCents,
        connectStatus,
        payouts: payouts.map((p) => ({
          id: p.id,
          tripId: p.tripId,
          grossCents: p.grossCents,
          platformFeeCents: p.platformFeeCents,
          netCents: p.netCents,
          status: p.status,
          createdAt: p.createdAt.toISOString(),
        })),
      });
    } catch (err) {
      next(err);
    }
  }
);
