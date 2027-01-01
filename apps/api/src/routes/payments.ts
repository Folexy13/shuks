import { Router } from 'express';
import { PaymentIntentRequestSchema } from '@shuks/shared';
import { prisma } from '../lib/prisma.js';
import { createStripePaymentIntent, verifyStripeWebhookSignature } from '../lib/providers.js';
import { ApiError, rejectRawPciMiddleware, requireAuth } from '../middleware/security.js';

export const paymentsRouter = Router();

// API-17: POST /api/v1/payments/intent
paymentsRouter.post('/intent', requireAuth, rejectRawPciMiddleware, async (req, res, next) => {
  try {
    const input = PaymentIntentRequestSchema.parse(req.body);

    if (input.tripId) {
      const trip = await prisma.trip.findUnique({ where: { id: input.tripId } });
      if (!trip) throw new ApiError(404, 'TRIP_NOT_FOUND', 'Trip not found');
      if (
        trip.passengerId !== req.user!.id &&
        req.user!.role !== 'OPERATOR' &&
        req.user!.role !== 'ADMIN'
      ) {
        throw new ApiError(403, 'FORBIDDEN', 'Not authorized to pay for this trip');
      }
    }

    const intent = await createStripePaymentIntent({
      amountCents: input.amountCents,
      currency: 'USD',
      paymentMethodId: input.paymentMethodId,
      metadata: {
        userId: req.user!.id,
        type: input.type,
        ...(input.tripId ? { tripId: input.tripId } : {}),
      },
    });

    const finalStatus = input.type === 'WALLET_TOPUP' || input.type === 'TIP' ? 'CAPTURED' : intent.status;

    const txRecord = await prisma.$transaction(async (tx) => {
      const payment = await tx.paymentTransaction.create({
        data: {
          tripId: input.tripId ?? null,
          userId: req.user!.id,
          provider: intent.provider,
          providerIntentId: intent.providerIntentId,
          amountCents: input.amountCents,
          tipCents: input.type === 'TIP' ? input.amountCents : 0,
          currency: 'USD',
          status: finalStatus,
        },
      });

      if (input.type === 'WALLET_TOPUP') {
        const latest = await tx.walletLedger.findFirst({
          where: { userId: req.user!.id },
          orderBy: { createdAt: 'desc' },
        });
        const nextBalance = (latest?.balanceAfterCents ?? 0) + input.amountCents;
        await tx.walletLedger.create({
          data: {
            userId: req.user!.id,
            deltaCents: input.amountCents,
            balanceAfterCents: nextBalance,
            reason: 'WALLET_TOPUP',
          },
        });
      }

      if (input.type === 'TIP' && input.tripId) {
        await tx.trip.update({
          where: { id: input.tripId },
          data: { tipCents: { increment: input.amountCents } },
        });
      }

      return payment;
    });

    res.status(201).json({
      transactionId: txRecord.id,
      clientSecret: intent.clientSecret,
      status: finalStatus,
      provider: intent.provider,
    });
  } catch (err) {
    next(err);
  }
});

// Wallet balance & transaction ledger
paymentsRouter.get('/wallet', requireAuth, async (req, res, next) => {
  try {
    const entries = await prisma.walletLedger.findMany({
      where: { userId: req.user!.id },
      orderBy: { createdAt: 'desc' },
      take: 30,
    });
    res.json({
      balanceCents: entries[0]?.balanceAfterCents ?? 0,
      currency: 'USD',
      ledger: entries.map((e) => ({
        id: e.id,
        deltaCents: e.deltaCents,
        balanceAfterCents: e.balanceAfterCents,
        reason: e.reason,
        tripId: e.tripId,
        createdAt: e.createdAt.toISOString(),
      })),
    });
  } catch (err) {
    next(err);
  }
});

// API-18: POST /api/v1/payments/webhook (raw unparsed Buffer body!)
export async function stripeWebhookHandler(
  req: import('express').Request,
  res: import('express').Response,
  next: import('express').NextFunction
): Promise<void> {
  try {
    const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.from(JSON.stringify(req.body ?? {}));
    const sigHeader = req.headers['stripe-signature'] as string | undefined;

    const check = verifyStripeWebhookSignature(rawBody, sigHeader);
    if (!check.valid) {
      res.status(400).json({
        error: {
          code: 'INVALID_STRIPE_SIGNATURE',
          message: check.reason || 'Webhook signature verification failed',
        },
      });
      return;
    }

    let event: { type?: string; data?: { object?: { id?: string } } };
    try {
      event = JSON.parse(rawBody.toString('utf8'));
    } catch {
      res.status(400).json({
        error: { code: 'INVALID_WEBHOOK_JSON', message: 'Malformed Stripe event payload' },
      });
      return;
    }

    const intentId = event.data?.object?.id;
    if (intentId && event.type === 'payment_intent.succeeded') {
      await prisma.paymentTransaction.updateMany({
        where: { providerIntentId: intentId },
        data: { status: 'CAPTURED' },
      });
    } else if (intentId && event.type === 'charge.refunded') {
      await prisma.paymentTransaction.updateMany({
        where: { providerIntentId: intentId },
        data: { status: 'REFUNDED' },
      });
    }

    res.status(200).json({ received: true });
  } catch (err) {
    next(err);
  }
}
