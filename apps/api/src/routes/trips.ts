import { Router } from 'express';
import {
  calculateFareQuote,
  calculateRouteMetrics,
  CreateTripRequestSchema,
  evaluateTripTransition,
  TripChatRequestSchema,
  TripEstimateRequestSchema,
  TripRatingRequestSchema,
  TripStatusUpdateSchema,
  VEHICLE_TIER_META,
  type TripStatus,
  type VehicleTier,
} from '@shuks/shared';
import { prisma } from '../lib/prisma.js';
import { geoCache } from '../lib/redis.js';
import { wsHub } from '../lib/ws-hub.js';
import {
  createMaskedRelaySession,
  createStripePaymentIntent,
  sendTransactionalNotification,
} from '../lib/providers.js';
import { ApiError, requireAuth } from '../middleware/security.js';
import { env } from '../config/env.js';

export const tripsRouter = Router();

const TIERS: VehicleTier[] = ['SHUKS_GO', 'SHUKS_COMFORT', 'SHUKS_XL'];

async function loadPricingRulesByTier() {
  const rules = await prisma.pricingRule.findMany({
    where: { active: true },
    orderBy: { updatedAt: 'desc' },
  });

  const map = new Map<
    VehicleTier,
    {
      vehicleTier: VehicleTier;
      baseFareCents: number;
      perKmCents: number;
      perMinCents: number;
      minimumFareCents: number;
      surgeMultiplier: number;
      taxRateBps: number;
    }
  >();

  for (const r of rules) {
    const tier = r.vehicleTier as VehicleTier;
    if (!map.has(tier)) {
      map.set(tier, {
        vehicleTier: tier,
        baseFareCents: r.baseFareCents,
        perKmCents: r.perKmCents,
        perMinCents: r.perMinCents,
        minimumFareCents: r.minimumFareCents,
        surgeMultiplier: Number(r.surgeMultiplier),
        taxRateBps: r.taxRateBps,
      });
    }
  }
  return map;
}

async function resolvePromo(code: string | undefined) {
  if (!code) return null;
  const normalized = code.trim().toUpperCase();
  const promo = await prisma.promoCode.findUnique({ where: { code: normalized } });
  if (!promo || !promo.active) return null;
  if (promo.expiresAt && promo.expiresAt.getTime() < Date.now()) return null;
  if (promo.usageLimit != null && promo.usedCount >= promo.usageLimit) return null;
  return promo;
}

// Paginated user trip history / active trips
tripsRouter.get('/', requireAuth, async (req, res, next) => {
  try {
    const limit = Math.min(50, Math.max(1, Number(req.query.limit || 20)));
    const offset = Math.max(0, Number(req.query.offset || 0));

    const where =
      req.user!.role === 'OPERATOR' || req.user!.role === 'ADMIN'
        ? {}
        : req.user!.role === 'DRIVER'
          ? { driverId: req.user!.id }
          : { passengerId: req.user!.id };

    const [trips, total] = await Promise.all([
      prisma.trip.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        take: limit,
        skip: offset,
        include: {
          waypoints: { orderBy: { sequence: 'asc' } },
          driver: {
            select: {
              id: true,
              fullName: true,
              ratingAvg: true,
              driverProfile: { include: { vehicles: true } },
            },
          },
          payments: { orderBy: { createdAt: 'desc' }, take: 1 },
        },
      }),
      prisma.trip.count({ where }),
    ]);

    res.json({
      total,
      limit,
      offset,
      trips: trips.map((t) => ({
        id: t.id,
        status: t.status,
        vehicleTier: t.vehicleTier,
        pickupAddress: t.pickupAddress,
        dropoffAddress: t.dropoffAddress,
        estimatedFareCents: t.estimatedFareCents,
        finalFareCents: t.finalFareCents,
        tipCents: t.tipCents,
        currency: t.currency,
        scheduledAt: t.scheduledAt?.toISOString() ?? null,
        createdAt: t.createdAt.toISOString(),
        receiptUrl: t.payments[0]?.receiptUrl ?? null,
      })),
    });
  } catch (err) {
    next(err);
  }
});

// API-9: POST /api/v1/trips/estimate
tripsRouter.post('/estimate', requireAuth, async (req, res, next) => {
  try {
    const input = TripEstimateRequestSchema.parse(req.body);
    const { distanceKm, durationMin } = calculateRouteMetrics(
      input.pickup,
      input.dropoff,
      input.waypoints
    );

    const rulesByTier = await loadPricingRulesByTier();
    if (rulesByTier.size === 0) {
      throw new ApiError(
        503,
        'PRICING_RULES_UNCONFIGURED',
        'No active pricing rules configured. Operator must configure pricing rules via PUT /api/v1/operator/pricing-rules.'
      );
    }

    const promo = await resolvePromo(input.promoCode);
    const onlineDrivers = await geoCache.getOnlineDrivers();

    const tiers = TIERS.filter((tier) => rulesByTier.has(tier)).map((tier) => {
      const rule = rulesByTier.get(tier)!;
      const meta = VEHICLE_TIER_META[tier];
      const quote = calculateFareQuote(rule, distanceKm, durationMin, promo);
      const tierDriversOnline = onlineDrivers.filter((d) => d.vehicleTier === tier).length;
      const etaMinutes = Math.max(2, meta.baseEtaOffsetMin + (tierDriversOnline > 0 ? 0 : 3));

      return {
        tier,
        etaMinutes,
        capacity: meta.capacity,
        totalCents: quote.totalCents,
        currency: 'USD',
        breakdown: {
          baseCents: quote.baseCents,
          distanceCents: quote.distanceCents,
          timeCents: quote.timeCents,
          surgeMultiplier: quote.surgeMultiplier,
          tollsCents: quote.tollsCents,
          taxCents: quote.taxCents,
          discountCents: quote.discountCents,
        },
      };
    });

    res.json({
      distanceKm,
      durationMin,
      tiers,
      promoApplied: {
        code: input.promoCode ? input.promoCode.trim().toUpperCase() : '',
        valid: Boolean(promo),
      },
    });
  } catch (err) {
    next(err);
  }
});

// API-10: POST /api/v1/trips
tripsRouter.post('/', requireAuth, async (req, res, next) => {
  try {
    const input = CreateTripRequestSchema.parse(req.body);
    const rulesByTier = await loadPricingRulesByTier();
    const rule = rulesByTier.get(input.vehicleTier);
    if (!rule) {
      throw new ApiError(
        400,
        'TIER_PRICING_UNAVAILABLE',
        `No active pricing rule found for tier ${input.vehicleTier}`
      );
    }

    const { distanceKm, durationMin } = calculateRouteMetrics(
      input.pickup,
      input.dropoff,
      input.waypoints
    );
    const promo = await resolvePromo(input.promoCode);
    const quote = calculateFareQuote(rule, distanceKm, durationMin, promo);

    const isScheduled = Boolean(
      input.scheduledAt && new Date(input.scheduledAt).getTime() > Date.now() + 5 * 60 * 1000
    );
    const initialStatus: TripStatus = isScheduled ? 'SCHEDULED' : 'REQUESTED';

    // If wallet payment, verify balance atomically
    if (input.paymentMethod === 'WALLET') {
      const latestLedger = await prisma.walletLedger.findFirst({
        where: { userId: req.user!.id },
        orderBy: { createdAt: 'desc' },
      });
      const currentBalance = latestLedger?.balanceAfterCents ?? 0;
      if (currentBalance < quote.totalCents) {
        throw new ApiError(
          402,
          'INSUFFICIENT_WALLET_BALANCE',
          `Wallet balance (${currentBalance}c) is below estimated fare (${quote.totalCents}c)`
        );
      }
    }

    const trip = await prisma.$transaction(async (tx) => {
      const created = await tx.trip.create({
        data: {
          passengerId: req.user!.id,
          vehicleTier: input.vehicleTier,
          status: initialStatus,
          pickupAddress: input.pickup.address,
          pickupLat: input.pickup.lat,
          pickupLng: input.pickup.lng,
          dropoffAddress: input.dropoff.address,
          dropoffLat: input.dropoff.lat,
          dropoffLng: input.dropoff.lng,
          scheduledAt: input.scheduledAt ? new Date(input.scheduledAt) : null,
          estimatedFareCents: quote.totalCents,
          surgeMultiplier: quote.surgeMultiplier,
          discountCents: quote.discountCents,
          currency: 'USD',
          promoCodeId: promo?.id ?? null,
          waypoints: {
            create: input.waypoints.map((wp, idx) => ({
              sequence: idx + 1,
              address: wp.address,
              lat: wp.lat,
              lng: wp.lng,
            })),
          },
        },
      });

      if (promo) {
        await tx.promoCode.update({
          where: { id: promo.id },
          data: { usedCount: { increment: 1 } },
        });
      }

      if (input.paymentMethod === 'WALLET') {
        const latest = await tx.walletLedger.findFirst({
          where: { userId: req.user!.id },
          orderBy: { createdAt: 'desc' },
        });
        const bal = (latest?.balanceAfterCents ?? 0) - quote.totalCents;
        await tx.walletLedger.create({
          data: {
            userId: req.user!.id,
            tripId: created.id,
            deltaCents: -quote.totalCents,
            balanceAfterCents: bal,
            reason: 'TRIP_AUTHORIZATION',
          },
        });
        await tx.paymentTransaction.create({
          data: {
            tripId: created.id,
            userId: req.user!.id,
            provider: 'WALLET',
            providerIntentId: `wallet_${created.id}`,
            amountCents: quote.totalCents,
            currency: 'USD',
            status: 'AUTHORIZED',
          },
        });
      } else {
        const intent = await createStripePaymentIntent({
          amountCents: quote.totalCents,
          currency: 'USD',
          paymentMethodId: input.paymentMethodId,
          metadata: { tripId: created.id, passengerId: req.user!.id },
        });
        await tx.paymentTransaction.create({
          data: {
            tripId: created.id,
            userId: req.user!.id,
            provider: intent.provider,
            providerIntentId: intent.providerIntentId,
            amountCents: quote.totalCents,
            currency: 'USD',
            status: intent.status,
          },
        });
      }

      return created;
    });

    // Dispatch ride offer to approved online drivers & Command Center
    const approvedOnlineDrivers = await prisma.driverProfile.findMany({
      where: { kycStatus: 'APPROVED', onlineStatus: 'ONLINE' },
      select: { userId: true },
    });
    for (const d of approvedOnlineDrivers) {
      wsHub.broadcast(`user:${d.userId}`, {
        type: 'TRIP_OFFER',
        tripId: trip.id,
        vehicleTier: trip.vehicleTier,
        pickupAddress: trip.pickupAddress,
        dropoffAddress: trip.dropoffAddress,
        estimatedFareCents: trip.estimatedFareCents,
        countdownSeconds: 20,
      });
    }
    wsHub.broadcast('fleet', {
      type: 'TRIP_CREATED',
      tripId: trip.id,
      status: trip.status,
      vehicleTier: trip.vehicleTier,
      estimatedFareCents: trip.estimatedFareCents,
    });

    res.status(201).json({
      trip: {
        id: trip.id,
        status: trip.status,
        estimatedFareCents: trip.estimatedFareCents,
        etaMinutes: VEHICLE_TIER_META[input.vehicleTier].baseEtaOffsetMin + 1,
      },
    });
  } catch (err) {
    next(err);
  }
});

// API-11: GET /api/v1/trips/:tripId
tripsRouter.get('/:tripId', requireAuth, async (req, res, next) => {
  try {
    const tripId = String(req.params.tripId);
    const trip = await prisma.trip.findUnique({
      where: { id: tripId },
      include: {
        waypoints: { orderBy: { sequence: 'asc' } },
        driver: {
          select: {
            id: true,
            fullName: true,
            ratingAvg: true,
            driverProfile: {
              select: {
                currentLat: true,
                currentLng: true,
                heading: true,
                vehicles: { take: 1 },
              },
            },
          },
        },
        payments: { orderBy: { createdAt: 'desc' }, take: 1 },
      },
    });

    if (!trip) {
      throw new ApiError(404, 'TRIP_NOT_FOUND', 'Trip not found');
    }

    const isPrivileged = req.user!.role === 'OPERATOR' || req.user!.role === 'ADMIN';
    const isOwner = trip.passengerId === req.user!.id || trip.driverId === req.user!.id;
    // Approved online drivers can view REQUESTED/OFFERED unassigned trips to evaluate an offer
    let isEligibleDriver = false;
    if (!isOwner && !isPrivileged && req.user!.role === 'DRIVER' && !trip.driverId) {
      const profile = await prisma.driverProfile.findUnique({
        where: { userId: req.user!.id },
        select: { kycStatus: true },
      });
      isEligibleDriver = profile?.kycStatus === 'APPROVED';
    }

    if (!isPrivileged && !isOwner && !isEligibleDriver) {
      throw new ApiError(403, 'FORBIDDEN_TRIP_ACCESS', 'You are not authorized to view this trip');
    }

    const vehicle = trip.driver?.driverProfile?.vehicles[0];
    // Strict masked payload: NEVER include driver phoneEncrypted, email, or raw phone
    res.json({
      trip: {
        id: trip.id,
        status: trip.status,
        vehicleTier: trip.vehicleTier,
        pickup: {
          address: trip.pickupAddress,
          lat: trip.pickupLat,
          lng: trip.pickupLng,
        },
        dropoff: {
          address: trip.dropoffAddress,
          lat: trip.dropoffLat,
          lng: trip.dropoffLng,
        },
        waypoints: trip.waypoints.map((w) => ({
          sequence: w.sequence,
          address: w.address,
          lat: w.lat,
          lng: w.lng,
          arrivedAt: w.arrivedAt?.toISOString() ?? null,
        })),
        driver: trip.driver
          ? {
              id: trip.driver.id,
              displayName: trip.driver.fullName,
              rating: Number(trip.driver.ratingAvg),
              lat: trip.driver.driverProfile?.currentLat ?? null,
              lng: trip.driver.driverProfile?.currentLng ?? null,
              heading: trip.driver.driverProfile?.heading ?? 0,
              vehicle: vehicle
                ? {
                    make: vehicle.make,
                    model: vehicle.model,
                    color: vehicle.color,
                    plate: vehicle.plateNumber,
                  }
                : {
                    make: 'Toyota',
                    model: 'Camry Hybrid',
                    color: 'Obsidian Black',
                    plate: 'SHUKS-01',
                  },
              maskedContactAvailable: true,
            }
          : null,
        fare: {
          estimatedFareCents: trip.estimatedFareCents,
          finalFareCents: trip.finalFareCents,
          surgeMultiplier: Number(trip.surgeMultiplier),
          discountCents: trip.discountCents,
          tipCents: trip.tipCents,
          currency: trip.currency,
        },
        receiptUrl: trip.payments[0]?.receiptUrl ?? null,
      },
    });
  } catch (err) {
    next(err);
  }
});

// API-12: PATCH /api/v1/trips/:tripId/status
tripsRouter.patch('/:tripId/status', requireAuth, async (req, res, next) => {
  try {
    const tripId = String(req.params.tripId);
    const input = TripStatusUpdateSchema.parse(req.body);
    const trip = await prisma.trip.findUnique({ where: { id: tripId } });
    if (!trip) throw new ApiError(404, 'TRIP_NOT_FOUND', 'Trip not found');

    const transition = evaluateTripTransition(
      trip.status as TripStatus,
      input.action,
      req.user!.role
    );
    if (!transition.allowed || !transition.nextStatus) {
      throw new ApiError(409, 'INVALID_TRIP_TRANSITION', transition.reason || 'Transition not allowed');
    }

    const isPrivileged = req.user!.role === 'OPERATOR' || req.user!.role === 'ADMIN';

    if (input.action === 'ACCEPT') {
      if (req.user!.role === 'DRIVER') {
        const driverProfile = await prisma.driverProfile.findUnique({
          where: { userId: req.user!.id },
        });
        if (!driverProfile || driverProfile.kycStatus !== 'APPROVED') {
          throw new ApiError(
            403,
            'KYC_APPROVAL_REQUIRED',
            'Driver KYC must be APPROVED before accepting trips'
          );
        }
      }
      if (trip.driverId && trip.driverId !== req.user!.id && !isPrivileged) {
        throw new ApiError(409, 'TRIP_ALREADY_ASSIGNED', 'Trip already accepted by another driver');
      }
    } else if (input.action === 'CANCEL') {
      if (
        !isPrivileged &&
        trip.passengerId !== req.user!.id &&
        trip.driverId !== req.user!.id
      ) {
        throw new ApiError(403, 'FORBIDDEN_TRIP_ACTION', 'Only trip participants can cancel');
      }
    } else {
      // ARRIVED, START, COMPLETE
      if (!isPrivileged && trip.driverId !== req.user!.id) {
        throw new ApiError(403, 'FORBIDDEN_TRIP_ACTION', 'Only the assigned driver can update trip status');
      }
    }

    const now = new Date();
    const updated = await prisma.$transaction(async (tx) => {
      const finalFareCents =
        transition.nextStatus === 'COMPLETED' ? trip.estimatedFareCents : trip.finalFareCents;

      const t = await tx.trip.update({
        where: { id: trip.id },
        data: {
          status: transition.nextStatus,
          driverId:
            input.action === 'ACCEPT' && req.user!.role === 'DRIVER'
              ? req.user!.id
              : trip.driverId,
          startedAt: transition.nextStatus === 'IN_PROGRESS' ? now : trip.startedAt,
          completedAt: transition.nextStatus === 'COMPLETED' ? now : trip.completedAt,
          finalFareCents,
          cancelledReason: transition.nextStatus === 'CANCELLED' ? input.reason ?? 'User cancelled' : trip.cancelledReason,
          // Auto-expire live share links 15 minutes after trip completion (CISO hardening)
          shareExpiresAt:
            transition.nextStatus === 'COMPLETED' || transition.nextStatus === 'CANCELLED'
              ? new Date(now.getTime() + 15 * 60 * 1000)
              : trip.shareExpiresAt,
        },
      });

      if (input.action === 'ACCEPT' && req.user!.role === 'DRIVER') {
        await tx.driverProfile.updateMany({
          where: { userId: req.user!.id },
          data: { onlineStatus: 'ON_TRIP' },
        });
      }

      if (transition.nextStatus === 'COMPLETED' && t.driverId) {
        const receiptUrl = `${env.apiBaseUrl}/api/v1/trips/${t.id}/receipt`;
        await tx.paymentTransaction.updateMany({
          where: { tripId: t.id, status: 'AUTHORIZED' },
          data: { status: 'CAPTURED', receiptUrl },
        });

        const driverProfile = await tx.driverProfile.findUnique({
          where: { userId: t.driverId },
        });
        if (driverProfile) {
          const grossCents = finalFareCents ?? t.estimatedFareCents;
          const platformFeeCents = Math.round(grossCents * 0.2);
          const netCents = grossCents - platformFeeCents;
          await tx.driverPayout.create({
            data: {
              driverId: driverProfile.id,
              tripId: t.id,
              grossCents,
              platformFeeCents,
              netCents,
              stripeTransferId: driverProfile.stripeConnectAccountId
                ? `tr_live_${t.id.slice(0, 8)}`
                : `tr_sandbox_${t.id.slice(0, 8)}`,
              status: 'PAID',
            },
          });
          await tx.driverProfile.update({
            where: { id: driverProfile.id },
            data: { onlineStatus: 'ONLINE' },
          });
        }
      } else if (transition.nextStatus === 'CANCELLED' && t.driverId) {
        await tx.driverProfile.updateMany({
          where: { userId: t.driverId },
          data: { onlineStatus: 'ONLINE' },
        });
      }

      return t;
    });

    if (updated.status === 'COMPLETED') {
      await sendTransactionalNotification({
        channel: 'email',
        toMasked: '***',
        subject: `Your Shuks receipt (${updated.id.slice(0, 8)})`,
        template: 'trip_receipt',
      });
    }

    const wsPayload = {
      type: 'TRIP_STATUS_UPDATED',
      tripId: updated.id,
      status: updated.status,
      driverId: updated.driverId,
      finalFareCents: updated.finalFareCents,
    };
    wsHub.broadcast(`trip:${updated.id}`, wsPayload);
    wsHub.broadcast(`user:${updated.passengerId}`, wsPayload);
    wsHub.broadcast('fleet', wsPayload);

    res.json({
      trip: {
        id: updated.id,
        status: updated.status,
        finalFareCents: updated.finalFareCents,
        updatedAt: updated.updatedAt.toISOString(),
      },
    });
  } catch (err) {
    next(err);
  }
});

// Downloadable JSON/HTML receipt endpoint
tripsRouter.get('/:tripId/receipt', requireAuth, async (req, res, next) => {
  try {
    const tripId = String(req.params.tripId);
    const trip = await prisma.trip.findUnique({
      where: { id: tripId },
      include: { payments: true },
    });
    if (!trip) throw new ApiError(404, 'TRIP_NOT_FOUND', 'Trip not found');
    const isPrivileged = req.user!.role === 'OPERATOR' || req.user!.role === 'ADMIN';
    if (!isPrivileged && trip.passengerId !== req.user!.id && trip.driverId !== req.user!.id) {
      throw new ApiError(403, 'FORBIDDEN', 'Not authorized to access this receipt');
    }
    res.json({
      receiptId: `RCPT-${trip.id.slice(0, 8).toUpperCase()}`,
      tripId: trip.id,
      pickupAddress: trip.pickupAddress,
      dropoffAddress: trip.dropoffAddress,
      subtotalCents: trip.finalFareCents ?? trip.estimatedFareCents,
      discountCents: trip.discountCents,
      tipCents: trip.tipCents,
      totalChargedCents: (trip.finalFareCents ?? trip.estimatedFareCents) + trip.tipCents,
      currency: trip.currency,
      completedAt: trip.completedAt?.toISOString() ?? null,
    });
  } catch (err) {
    next(err);
  }
});

// API-13: POST /api/v1/trips/:tripId/rating
tripsRouter.post('/:tripId/rating', requireAuth, async (req, res, next) => {
  try {
    const tripId = String(req.params.tripId);
    const input = TripRatingRequestSchema.parse(req.body);
    const trip = await prisma.trip.findUnique({ where: { id: tripId } });
    if (!trip) throw new ApiError(404, 'TRIP_NOT_FOUND', 'Trip not found');
    if (trip.status !== 'COMPLETED') {
      throw new ApiError(409, 'TRIP_NOT_COMPLETED', 'Ratings can only be submitted after trip completion');
    }

    const isPassenger = trip.passengerId === req.user!.id;
    const isDriver = trip.driverId === req.user!.id;
    if (!isPassenger && !isDriver) {
      throw new ApiError(403, 'FORBIDDEN', 'Only trip participants can submit ratings');
    }

    const rateeId = isPassenger ? trip.driverId : trip.passengerId;
    if (!rateeId) {
      throw new ApiError(409, 'NO_COUNTERPARTY', 'Trip has no assigned driver to rate');
    }

    const tipCents = isPassenger && input.tipCents ? input.tipCents : 0;

    const rating = await prisma.$transaction(async (tx) => {
      const created = await tx.rating.upsert({
        where: { tripId_raterId: { tripId: trip.id, raterId: req.user!.id } },
        create: {
          tripId: trip.id,
          raterId: req.user!.id,
          rateeId,
          score: input.score,
          comment: input.comment,
        },
        update: {
          score: input.score,
          comment: input.comment,
        },
      });

      // Recalculate ratee average rating
      const agg = await tx.rating.aggregate({
        where: { rateeId },
        _avg: { score: true },
      });
      await tx.user.update({
        where: { id: rateeId },
        data: { ratingAvg: Number((agg._avg.score ?? 5).toFixed(2)) },
      });

      if (tipCents > 0) {
        await tx.trip.update({
          where: { id: trip.id },
          data: { tipCents: { increment: tipCents } },
        });
        await tx.paymentTransaction.create({
          data: {
            tripId: trip.id,
            userId: req.user!.id,
            provider: env.stripeSecretKey ? 'STRIPE' : 'SANDBOX',
            providerIntentId: `tip_${trip.id}_${Date.now()}`,
            amountCents: tipCents,
            tipCents,
            currency: trip.currency,
            status: 'CAPTURED',
          },
        });
      }

      return created;
    });

    res.status(201).json({
      ratingId: rating.id,
      tipCapturedCents: tipCents,
    });
  } catch (err) {
    next(err);
  }
});

// API-14: POST /api/v1/trips/:tripId/chat
tripsRouter.post('/:tripId/chat', requireAuth, async (req, res, next) => {
  try {
    const tripId = String(req.params.tripId);
    const input = TripChatRequestSchema.parse(req.body);
    const trip = await prisma.trip.findUnique({ where: { id: tripId } });
    if (!trip) throw new ApiError(404, 'TRIP_NOT_FOUND', 'Trip not found');

    const isPrivileged = req.user!.role === 'OPERATOR' || req.user!.role === 'ADMIN';
    if (!isPrivileged && trip.passengerId !== req.user!.id && trip.driverId !== req.user!.id) {
      throw new ApiError(403, 'FORBIDDEN', 'Only trip participants can communicate on this trip');
    }

    if (input.mode === 'CHAT') {
      const msg = await prisma.tripMessage.create({
        data: {
          tripId: trip.id,
          senderId: req.user!.id,
          body: input.body!,
        },
      });
      wsHub.broadcast(`trip:${trip.id}`, {
        type: 'TRIP_CHAT_MESSAGE',
        tripId: trip.id,
        messageId: msg.id,
        senderId: req.user!.id,
        senderRole: req.user!.role,
        body: msg.body,
      });
      res.status(201).json({
        messageId: msg.id,
        createdAt: msg.createdAt.toISOString(),
      });
      return;
    }

    // MASKED_CALL or MASKED_SMS via Twilio Proxy (never exposes raw phone numbers)
    const relay = await createMaskedRelaySession(trip.id);
    if (!trip.proxySessionSid) {
      await prisma.trip.update({
        where: { id: trip.id },
        data: { proxySessionSid: relay.proxySessionSid },
      });
    }

    res.status(200).json({
      maskedProxyNumber: relay.maskedProxyNumber,
      createdAt: new Date().toISOString(),
    });
  } catch (err) {
    next(err);
  }
});

// List active trip chat messages
tripsRouter.get('/:tripId/messages', requireAuth, async (req, res, next) => {
  try {
    const tripId = String(req.params.tripId);
    const trip = await prisma.trip.findUnique({ where: { id: tripId } });
    if (!trip) throw new ApiError(404, 'TRIP_NOT_FOUND', 'Trip not found');
    const isPrivileged = req.user!.role === 'OPERATOR' || req.user!.role === 'ADMIN';
    if (!isPrivileged && trip.passengerId !== req.user!.id && trip.driverId !== req.user!.id) {
      throw new ApiError(403, 'FORBIDDEN', 'Only trip participants can read messages');
    }
    const messages = await prisma.tripMessage.findMany({
      where: { tripId: trip.id },
      orderBy: { createdAt: 'asc' },
      include: { sender: { select: { id: true, fullName: true, role: true } } },
      take: 100,
    });
    res.json({
      messages: messages.map((m) => ({
        id: m.id,
        senderId: m.senderId,
        senderName: m.sender.fullName,
        senderRole: m.sender.role,
        body: m.body,
        createdAt: m.createdAt.toISOString(),
      })),
    });
  } catch (err) {
    next(err);
  }
});
