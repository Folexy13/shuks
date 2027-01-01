import { Router } from 'express';
import { SafetyShareRequestSchema, SafetySosRequestSchema } from '@shuks/shared';
import { prisma } from '../lib/prisma.js';
import { env } from '../config/env.js';
import { generateSecureToken, sha256Hex } from '../lib/crypto.js';
import { dispatchGuardedSosWebhook } from '../lib/ssrf.js';
import { wsHub } from '../lib/ws-hub.js';
import {
  ApiError,
  createRateLimiter,
  recordAuditLog,
  requireAuth,
} from '../middleware/security.js';

export const safetyRouter = Router();

const publicShareLimiter = createRateLimiter(15 * 60 * 1000, 60);

// API-15: POST /api/v1/safety/share
safetyRouter.post('/share', requireAuth, async (req, res, next) => {
  try {
    const input = SafetyShareRequestSchema.parse(req.body);
    const trip = await prisma.trip.findUnique({ where: { id: input.tripId } });
    if (!trip) throw new ApiError(404, 'TRIP_NOT_FOUND', 'Trip not found');
    if (
      trip.passengerId !== req.user!.id &&
      trip.driverId !== req.user!.id &&
      req.user!.role !== 'OPERATOR' &&
      req.user!.role !== 'ADMIN'
    ) {
      throw new ApiError(403, 'FORBIDDEN', 'Only trip participants can share live tracking links');
    }

    // >= 256 bits of cryptographic entropy; store ONLY SHA-256 hash
    const rawToken = generateSecureToken(32);
    const tokenHash = sha256Hex(rawToken);
    const expiresAt = new Date(Date.now() + input.expiresInMinutes * 60 * 1000);

    await prisma.trip.update({
      where: { id: trip.id },
      data: {
        shareTokenHash: tokenHash,
        shareExpiresAt: expiresAt,
      },
    });

    const shareUrl = `${env.appBaseUrl}/share/${rawToken}`;
    res.status(201).json({
      shareUrl,
      token: rawToken,
      expiresAt: expiresAt.toISOString(),
    });
  } catch (err) {
    next(err);
  }
});

// Public Read-Only Live Share Route: GET /api/v1/safety/share/:token
safetyRouter.get('/share/:token', publicShareLimiter, async (req, res, next) => {
  try {
    const rawToken = String(req.params.token || '');
    if (rawToken.length < 24) {
      throw new ApiError(404, 'SHARE_NOT_FOUND', 'Live tracking link not found or expired');
    }
    const tokenHash = sha256Hex(rawToken);
    const trip = await prisma.trip.findUnique({
      where: { shareTokenHash: tokenHash },
      include: {
        driver: {
          select: {
            fullName: true,
            ratingAvg: true,
            driverProfile: {
              select: {
                currentLat: true,
                currentLng: true,
                heading: true,
                vehicles: {
                  take: 1,
                  select: { make: true, model: true, color: true, plateNumber: true },
                },
              },
            },
          },
        },
      },
    });

    if (!trip || !trip.shareExpiresAt || trip.shareExpiresAt.getTime() < Date.now()) {
      throw new ApiError(404, 'SHARE_EXPIRED', 'Live tracking link has expired');
    }

    const vehicle = trip.driver?.driverProfile?.vehicles[0];
    // Strict CISO PII minimization: NO phone, NO email, NO saved addresses
    res.json({
      tripId: trip.id,
      status: trip.status,
      vehicleTier: trip.vehicleTier,
      route: {
        pickup: { lat: trip.pickupLat, lng: trip.pickupLng, label: 'Pickup Area' },
        dropoff: { lat: trip.dropoffLat, lng: trip.dropoffLng, label: 'Destination Area' },
      },
      driver: trip.driver
        ? {
            firstName: trip.driver.fullName.split(' ')[0],
            rating: Number(trip.driver.ratingAvg),
            currentLat: trip.driver.driverProfile?.currentLat ?? trip.pickupLat,
            currentLng: trip.driver.driverProfile?.currentLng ?? trip.pickupLng,
            heading: trip.driver.driverProfile?.heading ?? 0,
            vehicle: vehicle
              ? {
                  make: vehicle.make,
                  model: vehicle.model,
                  color: vehicle.color,
                  plateMasked: `${vehicle.plateNumber.slice(0, 3)}***`,
                }
              : null,
          }
        : null,
      expiresAt: trip.shareExpiresAt.toISOString(),
    });
  } catch (err) {
    next(err);
  }
});

// API-16: POST /api/v1/safety/sos
safetyRouter.post('/sos', requireAuth, async (req, res, next) => {
  try {
    const input = SafetySosRequestSchema.parse(req.body);
    const trip = await prisma.trip.findUnique({ where: { id: input.tripId } });
    if (!trip) throw new ApiError(404, 'TRIP_NOT_FOUND', 'Trip not found');

    const isPrivileged = req.user!.role === 'OPERATOR' || req.user!.role === 'ADMIN';
    if (!isPrivileged && trip.passengerId !== req.user!.id && trip.driverId !== req.user!.id) {
      throw new ApiError(403, 'FORBIDDEN', 'Only trip participants can trigger SOS for this trip');
    }

    const alert = await prisma.sosAlert.create({
      data: {
        tripId: trip.id,
        triggeredById: req.user!.id,
        lat: input.lat,
        lng: input.lng,
        status: 'OPEN',
        resolutionNotes: input.notes,
      },
    });

    const webhookOutcome = await dispatchGuardedSosWebhook({
      event: 'shuks.safety.sos.triggered',
      alertId: alert.id,
      tripId: trip.id,
      triggeredAt: alert.createdAt.toISOString(),
      coordinates: { lat: input.lat, lng: input.lng },
    });

    if (webhookOutcome.dispatched) {
      await prisma.sosAlert.update({
        where: { id: alert.id },
        data: { webhookDispatched: true },
      });
    }

    await recordAuditLog({
      actorId: req.user!.id,
      actorRole: req.user!.role,
      action: 'SOS_TRIGGERED',
      targetType: 'SosAlert',
      targetId: alert.id,
      metadata: {
        tripId: trip.id,
        webhookDispatched: webhookOutcome.dispatched,
      },
      req,
    });

    wsHub.broadcast('sos', {
      type: 'SOS_ALERT_OPENED',
      priority: 'CRITICAL',
      alertId: alert.id,
      tripId: trip.id,
      lat: alert.lat,
      lng: alert.lng,
      status: alert.status,
      webhookDispatched: webhookOutcome.dispatched,
    });

    res.status(201).json({
      alertId: alert.id,
      status: 'OPEN',
      webhookDispatched: webhookOutcome.dispatched,
      createdAt: alert.createdAt.toISOString(),
    });
  } catch (err) {
    next(err);
  }
});
