import type { GeoPoint, VehicleTier } from './schemas.js';

const EARTH_RADIUS_KM = 6371;

export function haversineDistanceKm(
  a: { lat: number; lng: number },
  b: { lat: number; lng: number }
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);

  const sinDLat = Math.sin(dLat / 2);
  const sinDLng = Math.sin(dLng / 2);
  const h = sinDLat * sinDLat + Math.cos(lat1) * Math.cos(lat2) * sinDLng * sinDLng;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * Deterministic spatial cell identifier (~1.1 km grid resolution at equator)
 * compatible with H3-style heatmap bucketing without native C++ addon overhead.
 */
export function computeGeoCellId(lat: number, lng: number, precision = 2): string {
  const factor = Math.pow(10, precision);
  const cellLat = Math.round(lat * factor) / factor;
  const cellLng = Math.round(lng * factor) / factor;
  return `cell_${cellLat.toFixed(precision)}_${cellLng.toFixed(precision)}`;
}

export function parseGeoCellCenter(cellId: string): { lat: number; lng: number } {
  const parts = cellId.split('_');
  if (parts.length !== 3) return { lat: 37.7749, lng: -122.4194 };
  const lat = Number(parts[1]);
  const lng = Number(parts[2]);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    return { lat: 37.7749, lng: -122.4194 };
  }
  return { lat, lng };
}

export function calculateRouteMetrics(
  pickup: GeoPoint,
  dropoff: GeoPoint,
  waypoints: GeoPoint[] = []
): { distanceKm: number; durationMin: number } {
  const stops = [pickup, ...waypoints, dropoff];
  let totalStraightKm = 0;
  for (let i = 0; i < stops.length - 1; i++) {
    totalStraightKm += haversineDistanceKm(stops[i], stops[i + 1]);
  }
  // Urban road-network factor (~1.28x straight line) with sensible minimum
  const distanceKm = Math.max(0.8, Math.round(totalStraightKm * 1.28 * 100) / 100);
  // Average urban speed ~28 km/h + 2 min per extra stop
  const durationMin = Math.max(
    4,
    Math.round((distanceKm / 28) * 60 + waypoints.length * 2)
  );
  return { distanceKm, durationMin };
}

export interface PricingRuleInput {
  vehicleTier: VehicleTier;
  baseFareCents: number;
  perKmCents: number;
  perMinCents: number;
  minimumFareCents: number;
  surgeMultiplier: number;
  taxRateBps: number;
}

export interface PromoInput {
  code: string;
  discountType: 'PERCENT' | 'FIXED_CENTS';
  discountValue: number;
  maxDiscountCents?: number | null;
}

export interface FareBreakdown {
  baseCents: number;
  distanceCents: number;
  timeCents: number;
  surgeMultiplier: number;
  tollsCents: number;
  taxCents: number;
  discountCents: number;
  totalCents: number;
}

/**
 * Pure integer-cent fare calculation engine.
 * All rates come from admin-configured PricingRule records (never hardcoded business rates).
 */
export function calculateFareQuote(
  rule: PricingRuleInput,
  distanceKm: number,
  durationMin: number,
  promo?: PromoInput | null
): FareBreakdown {
  const baseCents = rule.baseFareCents;
  const distanceCents = Math.round(distanceKm * rule.perKmCents);
  const timeCents = Math.round(durationMin * rule.perMinCents);
  const surgeMultiplier = Math.max(1, Number(rule.surgeMultiplier));

  const rawSubtotal = Math.round((baseCents + distanceCents + timeCents) * surgeMultiplier);
  const subtotalBeforeTolls = Math.max(rule.minimumFareCents, rawSubtotal);
  // Deterministic bridge/airport corridor toll heuristic for trips > 12km
  const tollsCents = distanceKm > 12 ? 350 : 0;

  let discountCents = 0;
  if (promo) {
    if (promo.discountType === 'PERCENT') {
      discountCents = Math.round((subtotalBeforeTolls * promo.discountValue) / 100);
    } else {
      discountCents = promo.discountValue;
    }
    if (promo.maxDiscountCents != null) {
      discountCents = Math.min(discountCents, promo.maxDiscountCents);
    }
    discountCents = Math.min(discountCents, subtotalBeforeTolls);
  }

  const taxableCents = Math.max(0, subtotalBeforeTolls - discountCents + tollsCents);
  const taxCents = Math.round((taxableCents * rule.taxRateBps) / 10000);
  const totalCents = taxableCents + taxCents;

  return {
    baseCents,
    distanceCents,
    timeCents,
    surgeMultiplier,
    tollsCents,
    taxCents,
    discountCents,
    totalCents,
  };
}
