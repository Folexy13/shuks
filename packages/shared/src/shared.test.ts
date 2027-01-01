import { describe, expect, it } from 'vitest';
import {
  calculateFareQuote,
  calculateRouteMetrics,
  computeGeoCellId,
  containsRawPciFields,
  evaluateTripTransition,
  haversineDistanceKm,
  OperatorPricingRulesSchema,
  OtpRequestSchema,
} from './index.js';

describe('@shuks/shared', () => {
  it('enforces valid trip state transitions and role boundaries', () => {
    expect(evaluateTripTransition('REQUESTED', 'ACCEPT', 'DRIVER')).toEqual({
      allowed: true,
      nextStatus: 'ACCEPTED',
    });
    expect(evaluateTripTransition('REQUESTED', 'ACCEPT', 'PASSENGER').allowed).toBe(false);
    expect(evaluateTripTransition('ACCEPTED', 'COMPLETE', 'DRIVER').allowed).toBe(false);
    expect(evaluateTripTransition('IN_PROGRESS', 'COMPLETE', 'DRIVER')).toEqual({
      allowed: true,
      nextStatus: 'COMPLETED',
    });
    expect(evaluateTripTransition('COMPLETED', 'CANCEL', 'OPERATOR').allowed).toBe(false);
  });

  it('calculates transparent integer-cent fare quotes with surge, tax, and promo caps', () => {
    const metrics = calculateRouteMetrics(
      { lat: 37.7749, lng: -122.4194, address: 'Civic Center' },
      { lat: 37.6213, lng: -122.379, address: 'SFO Airport' }
    );
    expect(metrics.distanceKm).toBeGreaterThan(15);
    expect(metrics.durationMin).toBeGreaterThan(20);

    const quote = calculateFareQuote(
      {
        vehicleTier: 'SHUKS_COMFORT',
        baseFareCents: 450,
        perKmCents: 180,
        perMinCents: 45,
        minimumFareCents: 1200,
        surgeMultiplier: 1.25,
        taxRateBps: 850,
      },
      10,
      20,
      {
        code: 'WELCOME20',
        discountType: 'PERCENT',
        discountValue: 20,
        maxDiscountCents: 500,
      }
    );

    expect(quote.discountCents).toBe(500);
    expect(Number.isInteger(quote.totalCents)).toBe(true);
    expect(quote.totalCents).toBeGreaterThan(3000);
  });

  it('computes deterministic geo cells and Haversine distances', () => {
    const dist = haversineDistanceKm({ lat: 37.7749, lng: -122.4194 }, { lat: 37.7897, lng: -122.4014 });
    expect(dist).toBeGreaterThan(1.5);
    expect(dist).toBeLessThan(3.5);
    expect(computeGeoCellId(37.7749, -122.4194)).toBe('cell_37.77_-122.42');
  });

  it('detects raw PCI card fields and rejects elevated roles on OTP request', () => {
    expect(containsRawPciFields({ amountCents: 1000, cardNumber: '4111111111111111' })).toBe(true);
    expect(containsRawPciFields({ amountCents: 1000, nested: { cvv: '123' } })).toBe(true);
    expect(containsRawPciFields({ amountCents: 1000, paymentMethodId: 'pm_card_visa' })).toBe(false);

    expect(
      OtpRequestSchema.safeParse({ channel: 'email', identifier: 'admin@shuks.app', role: 'ADMIN' })
        .success
    ).toBe(false);

    expect(
      OperatorPricingRulesSchema.safeParse({
        rule: {
          name: 'Downtown Peak',
          vehicleTier: 'SHUKS_GO',
          geofenceName: 'Downtown',
          baseFareCents: 300,
          perKmCents: 130,
          perMinCents: 30,
          minimumFareCents: 800,
          surgeMultiplier: 1.5,
          taxRateBps: 825,
        },
      }).success
    ).toBe(true);
  });
});
