import { Router } from 'express';
import {
  computeGeoCellId,
  OperatorKycReviewSchema,
  OperatorPricingRulesSchema,
  OperatorSosResolveSchema,
  OperatorTripOverrideSchema,
  parseGeoCellCenter,
} from '@shuks/shared';
import { prisma } from '../lib/prisma.js';
import { wsHub } from '../lib/ws-hub.js';
import {
  ApiError,
  recordAuditLog,
  requireAuth,
  requireRoles,
} from '../middleware/security.js';

export const operatorRouter = Router();

operatorRouter.use(requireAuth, requireRoles('OPERATOR', 'ADMIN'));

// API-22: GET /api/v1/operator/fleet
operatorRouter.get('/fleet', async (_req, res, next) => {
  try {
    const [drivers, activeTrips, openSosCount] = await Promise.all([
      prisma.driverProfile.findMany({
        where: { onlineStatus: { in: ['ONLINE', 'ON_TRIP'] } },
        include: {
          user: { select: { id: true, fullName: true, ratingAvg: true } },
          vehicles: { take: 1 },
        },
        take: 200,
      }),
      prisma.trip.findMany({
        where: {
          status: { in: ['SCHEDULED', 'REQUESTED', 'OFFERED', 'ACCEPTED', 'DRIVER_ARRIVED', 'IN_PROGRESS'] },
        },
        orderBy: { createdAt: 'desc' },
        take: 100,
        include: {
          passenger: { select: { id: true, fullName: true } },
          driver: { select: { id: true, fullName: true } },
        },
      }),
      prisma.sosAlert.count({ where: { status: { in: ['OPEN', 'ACKNOWLEDGED', 'ESCALATED'] } } }),
    ]);

    // Build geospatial supply/demand heatmap cells
    const cellMap = new Map<string, { supply: number; demand: number }>();
    for (const d of drivers) {
      if (d.currentLat != null && d.currentLng != null) {
        const cellId = computeGeoCellId(d.currentLat, d.currentLng);
        const entry = cellMap.get(cellId) ?? { supply: 0, demand: 0 };
        entry.supply += 1;
        cellMap.set(cellId, entry);
      }
    }
    for (const t of activeTrips) {
      const cellId = computeGeoCellId(t.pickupLat, t.pickupLng);
      const entry = cellMap.get(cellId) ?? { supply: 0, demand: 0 };
      entry.demand += 1;
      cellMap.set(cellId, entry);
    }

    const heatmapCells = Array.from(cellMap.entries()).map(([cellId, counts]) => {
      const center = parseGeoCellCenter(cellId);
      const ratio = counts.demand / Math.max(1, counts.supply);
      const surgeSuggested = Number(Math.min(3.0, Math.max(1.0, 1 + Math.max(0, ratio - 1) * 0.35)).toFixed(2));
      return {
        cellId,
        lat: center.lat,
        lng: center.lng,
        supply: counts.supply,
        demand: counts.demand,
        surgeSuggested,
      };
    });

    res.json({
      drivers: drivers.map((d) => ({
        id: d.id,
        userId: d.userId,
        fullName: d.user.fullName,
        rating: Number(d.user.ratingAvg),
        kycStatus: d.kycStatus,
        onlineStatus: d.onlineStatus,
        vehicleTier: d.vehicleTier,
        lat: d.currentLat,
        lng: d.currentLng,
        heading: d.heading ?? 0,
        vehicle: d.vehicles[0]
          ? {
              make: d.vehicles[0].make,
              model: d.vehicles[0].model,
              color: d.vehicles[0].color,
              plateNumber: d.vehicles[0].plateNumber,
            }
          : null,
        lastSeenAt: d.lastSeenAt?.toISOString() ?? null,
      })),
      activeTrips: activeTrips.map((t) => ({
        id: t.id,
        status: t.status,
        vehicleTier: t.vehicleTier,
        passengerName: t.passenger.fullName,
        driverName: t.driver?.fullName ?? null,
        driverId: t.driverId,
        pickupAddress: t.pickupAddress,
        pickupLat: t.pickupLat,
        pickupLng: t.pickupLng,
        dropoffAddress: t.dropoffAddress,
        dropoffLat: t.dropoffLat,
        dropoffLng: t.dropoffLng,
        estimatedFareCents: t.estimatedFareCents,
        surgeMultiplier: Number(t.surgeMultiplier),
        createdAt: t.createdAt.toISOString(),
      })),
      openSosCount,
      heatmapCells,
    });
  } catch (err) {
    next(err);
  }
});

// API-23: POST /api/v1/operator/trips/:tripId/override
operatorRouter.post('/trips/:tripId/override', async (req, res, next) => {
  try {
    const tripId = String(req.params.tripId);
    const input = OperatorTripOverrideSchema.parse(req.body);
    const trip = await prisma.trip.findUnique({ where: { id: tripId } });
    if (!trip) throw new ApiError(404, 'TRIP_NOT_FOUND', 'Trip not found');

    if (input.action === 'REASSIGN') {
      const targetDriver = await prisma.driverProfile.findFirst({
        where: {
          OR: [{ userId: input.newDriverId }, { id: input.newDriverId }],
          kycStatus: 'APPROVED',
        },
      });
      if (!targetDriver) {
        throw new ApiError(404, 'DRIVER_NOT_ELIGIBLE', 'Target driver not found or not KYC-approved');
      }
      await prisma.trip.update({
        where: { id: trip.id },
        data: { driverId: targetDriver.userId, status: 'ACCEPTED' },
      });
    } else if (input.action === 'CANCEL') {
      await prisma.trip.update({
        where: { id: trip.id },
        data: { status: 'CANCELLED', cancelledReason: `Operator override: ${input.reason}` },
      });
    } else if (input.action === 'REFUND') {
      const refundAmount = input.refundCents ?? trip.finalFareCents ?? trip.estimatedFareCents;
      await prisma.$transaction(async (tx) => {
        await tx.paymentTransaction.updateMany({
          where: { tripId: trip.id },
          data: { status: 'REFUNDED' },
        });
        const latest = await tx.walletLedger.findFirst({
          where: { userId: trip.passengerId },
          orderBy: { createdAt: 'desc' },
        });
        await tx.walletLedger.create({
          data: {
            userId: trip.passengerId,
            tripId: trip.id,
            deltaCents: refundAmount,
            balanceAfterCents: (latest?.balanceAfterCents ?? 0) + refundAmount,
            reason: `OPERATOR_REFUND: ${input.reason}`,
          },
        });
      });
    }

    const auditLogId = await recordAuditLog({
      actorId: req.user!.id,
      actorRole: req.user!.role,
      action: `OPERATOR_TRIP_${input.action}`,
      targetType: 'Trip',
      targetId: trip.id,
      metadata: {
        reason: input.reason,
        newDriverId: input.newDriverId ?? null,
        refundCents: input.refundCents ?? null,
      },
      req,
    });

    wsHub.broadcast('fleet', {
      type: 'TRIP_OPERATOR_OVERRIDE',
      tripId: trip.id,
      action: input.action,
      auditLogId,
    });
    wsHub.broadcast(`trip:${trip.id}`, {
      type: 'TRIP_OPERATOR_OVERRIDE',
      tripId: trip.id,
      action: input.action,
    });

    res.json({ tripId: trip.id, action: input.action, auditLogId });
  } catch (err) {
    next(err);
  }
});

// List SOS alerts for Command Center
operatorRouter.get('/sos', async (_req, res, next) => {
  try {
    const alerts = await prisma.sosAlert.findMany({
      orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
      take: 100,
      include: {
        trip: { select: { id: true, pickupAddress: true, dropoffAddress: true, status: true } },
        triggeredBy: { select: { id: true, fullName: true, role: true } },
        resolvedBy: { select: { id: true, fullName: true } },
      },
    });
    res.json({ alerts });
  } catch (err) {
    next(err);
  }
});

// API-24: PATCH /api/v1/operator/sos/:alertId
operatorRouter.patch('/sos/:alertId', async (req, res, next) => {
  try {
    const alertId = String(req.params.alertId);
    const input = OperatorSosResolveSchema.parse(req.body);
    const existing = await prisma.sosAlert.findUnique({ where: { id: alertId } });
    if (!existing) throw new ApiError(404, 'SOS_NOT_FOUND', 'SOS alert not found');

    const updated = await prisma.sosAlert.update({
      where: { id: alertId },
      data: {
        status: input.status,
        resolutionNotes: input.resolutionNotes,
        resolvedById: req.user!.id,
        resolvedAt: input.status === 'RESOLVED' ? new Date() : null,
      },
    });

    const auditLogId = await recordAuditLog({
      actorId: req.user!.id,
      actorRole: req.user!.role,
      action: `SOS_${input.status}`,
      targetType: 'SosAlert',
      targetId: updated.id,
      metadata: { resolutionNotes: input.resolutionNotes, tripId: updated.tripId },
      req,
    });

    wsHub.broadcast('sos', {
      type: 'SOS_ALERT_UPDATED',
      alertId: updated.id,
      status: updated.status,
      auditLogId,
    });

    res.json({ alertId: updated.id, status: updated.status, auditLogId });
  } catch (err) {
    next(err);
  }
});

// List KYC queue for Command Center
operatorRouter.get('/kyc', async (_req, res, next) => {
  try {
    const docs = await prisma.kycDocument.findMany({
      orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
      take: 100,
      include: {
        driver: {
          include: {
            user: { select: { id: true, fullName: true, status: true } },
            vehicles: { take: 1 },
          },
        },
      },
    });
    res.json({
      documents: docs.map((d) => ({
        id: d.id,
        driverId: d.driverId,
        driverUserId: d.driver.userId,
        driverName: d.driver.user.fullName,
        driverKycStatus: d.driver.kycStatus,
        docType: d.docType,
        mimeType: d.mimeType,
        status: d.status,
        reviewNotes: d.reviewNotes,
        keyVersion: d.keyVersion,
        createdAt: d.createdAt.toISOString(),
        reviewedAt: d.reviewedAt?.toISOString() ?? null,
      })),
    });
  } catch (err) {
    next(err);
  }
});

// Audited operator KYC document inspection (CISO requirement: never public S3 URL; every access audited)
operatorRouter.get('/kyc/:documentId/access', async (req, res, next) => {
  try {
    const documentId = String(req.params.documentId);
    const doc = await prisma.kycDocument.findUnique({ where: { id: documentId } });
    if (!doc) throw new ApiError(404, 'KYC_DOC_NOT_FOUND', 'KYC document not found');

    const auditLogId = await recordAuditLog({
      actorId: req.user!.id,
      actorRole: req.user!.role,
      action: 'OPERATOR_KYC_DOCUMENT_ACCESSED',
      targetType: 'KycDocument',
      targetId: doc.id,
      metadata: { docType: doc.docType, keyVersion: doc.keyVersion },
      req,
    });

    res.json({
      documentId: doc.id,
      docType: doc.docType,
      mimeType: doc.mimeType,
      encryptedAtRest: true,
      cipher: 'AES-256-GCM',
      keyVersion: doc.keyVersion,
      auditLogId,
    });
  } catch (err) {
    next(err);
  }
});

// API-25: PATCH /api/v1/operator/kyc/:documentId
operatorRouter.patch('/kyc/:documentId', async (req, res, next) => {
  try {
    const documentId = String(req.params.documentId);
    const input = OperatorKycReviewSchema.parse(req.body);

    const doc = await prisma.kycDocument.findUnique({
      where: { id: documentId },
      include: { driver: true },
    });
    if (!doc) throw new ApiError(404, 'KYC_DOC_NOT_FOUND', 'KYC document not found');

    const nextDriverKycStatus = input.decision === 'APPROVED' ? 'APPROVED' : 'REJECTED';

    await prisma.$transaction(async (tx) => {
      await tx.kycDocument.update({
        where: { id: doc.id },
        data: {
          status: input.decision,
          reviewNotes: input.notes,
          reviewedById: req.user!.id,
          reviewedAt: new Date(),
        },
      });
      await tx.driverProfile.update({
        where: { id: doc.driverId },
        data: { kycStatus: nextDriverKycStatus },
      });
      if (input.suspendUser !== undefined) {
        await tx.user.update({
          where: { id: doc.driver.userId },
          data: { status: input.suspendUser ? 'SUSPENDED' : 'ACTIVE' },
        });
      }
    });

    const auditLogId = await recordAuditLog({
      actorId: req.user!.id,
      actorRole: req.user!.role,
      action: `KYC_${input.decision}`,
      targetType: 'KycDocument',
      targetId: doc.id,
      metadata: {
        driverId: doc.driverId,
        notes: input.notes,
        suspendUser: Boolean(input.suspendUser),
      },
      req,
    });

    res.json({
      documentId: doc.id,
      driverKycStatus: nextDriverKycStatus,
      auditLogId,
    });
  } catch (err) {
    next(err);
  }
});

// List pricing rules & promos
operatorRouter.get('/pricing-rules', async (_req, res, next) => {
  try {
    const [rules, promos] = await Promise.all([
      prisma.pricingRule.findMany({ orderBy: { vehicleTier: 'asc' } }),
      prisma.promoCode.findMany({ orderBy: { createdAt: 'desc' }, take: 50 }),
    ]);
    res.json({
      rules: rules.map((r) => ({ ...r, surgeMultiplier: Number(r.surgeMultiplier) })),
      promos,
    });
  } catch (err) {
    next(err);
  }
});

// API-26: PUT /api/v1/operator/pricing-rules
operatorRouter.put('/pricing-rules', async (req, res, next) => {
  try {
    const input = OperatorPricingRulesSchema.parse(req.body);
    const { rule, promo } = input;

    const savedRule = rule.id
      ? await prisma.pricingRule.update({
          where: { id: rule.id },
          data: {
            name: rule.name,
            vehicleTier: rule.vehicleTier,
            geofenceName: rule.geofenceName,
            baseFareCents: rule.baseFareCents,
            perKmCents: rule.perKmCents,
            perMinCents: rule.perMinCents,
            minimumFareCents: rule.minimumFareCents,
            surgeMultiplier: rule.surgeMultiplier,
            taxRateBps: rule.taxRateBps,
            active: true,
            updatedById: req.user!.id,
          },
        })
      : await prisma.pricingRule.upsert({
          where: {
            vehicleTier_geofenceName: {
              vehicleTier: rule.vehicleTier,
              geofenceName: rule.geofenceName,
            },
          },
          create: {
            name: rule.name,
            vehicleTier: rule.vehicleTier,
            geofenceName: rule.geofenceName,
            baseFareCents: rule.baseFareCents,
            perKmCents: rule.perKmCents,
            perMinCents: rule.perMinCents,
            minimumFareCents: rule.minimumFareCents,
            surgeMultiplier: rule.surgeMultiplier,
            taxRateBps: rule.taxRateBps,
            active: true,
            updatedById: req.user!.id,
          },
          update: {
            name: rule.name,
            baseFareCents: rule.baseFareCents,
            perKmCents: rule.perKmCents,
            perMinCents: rule.perMinCents,
            minimumFareCents: rule.minimumFareCents,
            surgeMultiplier: rule.surgeMultiplier,
            taxRateBps: rule.taxRateBps,
            active: true,
            updatedById: req.user!.id,
          },
        });

    let savedPromoId: string | undefined;
    if (promo) {
      const normalizedCode = promo.code.trim().toUpperCase();
      const savedPromo = await prisma.promoCode.upsert({
        where: { code: normalizedCode },
        create: {
          code: normalizedCode,
          discountType: promo.discountType,
          discountValue: promo.discountValue,
          active: promo.active,
        },
        update: {
          discountType: promo.discountType,
          discountValue: promo.discountValue,
          active: promo.active,
        },
      });
      savedPromoId = savedPromo.id;
    }

    const auditLogId = await recordAuditLog({
      actorId: req.user!.id,
      actorRole: req.user!.role,
      action: 'PRICING_RULE_UPDATED',
      targetType: 'PricingRule',
      targetId: savedRule.id,
      metadata: {
        vehicleTier: savedRule.vehicleTier,
        geofenceName: savedRule.geofenceName,
        surgeMultiplier: rule.surgeMultiplier,
        promoId: savedPromoId ?? null,
      },
      req,
    });

    res.json({
      ruleId: savedRule.id,
      ...(savedPromoId ? { promoId: savedPromoId } : {}),
      auditLogId,
    });
  } catch (err) {
    next(err);
  }
});

// Audit log ledger & operational analytics
operatorRouter.get('/audit-logs', async (req, res, next) => {
  try {
    const limit = Math.min(100, Math.max(1, Number(req.query.limit || 40)));
    const logs = await prisma.auditLog.findMany({
      orderBy: { createdAt: 'desc' },
      take: limit,
      include: { actor: { select: { fullName: true, role: true } } },
    });
    res.json({ logs });
  } catch (err) {
    next(err);
  }
});

operatorRouter.get('/analytics', async (_req, res, next) => {
  try {
    const [totalTrips, completedTrips, cancelledTrips, totalRevenueAgg, pendingKycCount, openSosCount] =
      await Promise.all([
        prisma.trip.count(),
        prisma.trip.count({ where: { status: 'COMPLETED' } }),
        prisma.trip.count({ where: { status: 'CANCELLED' } }),
        prisma.trip.aggregate({
          where: { status: 'COMPLETED' },
          _sum: { finalFareCents: true, tipCents: true },
        }),
        prisma.kycDocument.count({ where: { status: 'PENDING' } }),
        prisma.sosAlert.count({ where: { status: { in: ['OPEN', 'ACKNOWLEDGED', 'ESCALATED'] } } }),
      ]);

    const byTier = await prisma.trip.groupBy({
      by: ['vehicleTier'],
      _count: { id: true },
      _sum: { estimatedFareCents: true },
    });

    res.json({
      summary: {
        totalTrips,
        completedTrips,
        cancelledTrips,
        completionRatePct:
          totalTrips > 0 ? Number(((completedTrips / totalTrips) * 100).toFixed(1)) : 100,
        grossRevenueCents:
          (totalRevenueAgg._sum.finalFareCents ?? 0) + (totalRevenueAgg._sum.tipCents ?? 0),
        pendingKycCount,
        openSosCount,
      },
      tierBreakdown: byTier.map((row) => ({
        tier: row.vehicleTier,
        trips: row._count.id,
        grossCents: row._sum.estimatedFareCents ?? 0,
      })),
    });
  } catch (err) {
    next(err);
  }
});
