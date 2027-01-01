import { z } from 'zod';

export const UserRoleSchema = z.enum(['PASSENGER', 'DRIVER', 'OPERATOR', 'ADMIN']);
export type UserRole = z.infer<typeof UserRoleSchema>;

export const SelfRegisterRoleSchema = z.enum(['PASSENGER', 'DRIVER']);
export type SelfRegisterRole = z.infer<typeof SelfRegisterRoleSchema>;

export const UserStatusSchema = z.enum(['ACTIVE', 'SUSPENDED']);
export type UserStatus = z.infer<typeof UserStatusSchema>;

export const KycStatusSchema = z.enum(['PENDING', 'IN_REVIEW', 'APPROVED', 'REJECTED']);
export type KycStatus = z.infer<typeof KycStatusSchema>;

export const OnlineStatusSchema = z.enum(['OFFLINE', 'ONLINE', 'ON_TRIP']);
export type OnlineStatus = z.infer<typeof OnlineStatusSchema>;

export const VehicleTierSchema = z.enum(['SHUKS_GO', 'SHUKS_COMFORT', 'SHUKS_XL']);
export type VehicleTier = z.infer<typeof VehicleTierSchema>;

export const KycDocTypeSchema = z.enum([
  'GOV_ID',
  'DRIVER_LICENSE',
  'VEHICLE_REGISTRATION',
  'INSURANCE',
]);
export type KycDocType = z.infer<typeof KycDocTypeSchema>;

export const SavedPlaceLabelSchema = z.enum(['HOME', 'WORK', 'CUSTOM']);
export type SavedPlaceLabel = z.infer<typeof SavedPlaceLabelSchema>;

export const TripStatusSchema = z.enum([
  'SCHEDULED',
  'REQUESTED',
  'OFFERED',
  'ACCEPTED',
  'DRIVER_ARRIVED',
  'IN_PROGRESS',
  'COMPLETED',
  'CANCELLED',
]);
export type TripStatus = z.infer<typeof TripStatusSchema>;

export const TripActionSchema = z.enum(['ACCEPT', 'ARRIVED', 'START', 'COMPLETE', 'CANCEL']);
export type TripAction = z.infer<typeof TripActionSchema>;

export const PaymentMethodSchema = z.enum(['STRIPE', 'WALLET']);
export type PaymentMethod = z.infer<typeof PaymentMethodSchema>;

export const PaymentProviderSchema = z.enum(['STRIPE', 'WALLET', 'SANDBOX']);
export type PaymentProvider = z.infer<typeof PaymentProviderSchema>;

export const SosStatusSchema = z.enum(['OPEN', 'ACKNOWLEDGED', 'ESCALATED', 'RESOLVED']);
export type SosStatus = z.infer<typeof SosStatusSchema>;

export const GeoPointSchema = z
  .object({
    lat: z.number().min(-90).max(90),
    lng: z.number().min(-180).max(180),
    address: z.string().trim().min(1).max(240),
  })
  .strict();
export type GeoPoint = z.infer<typeof GeoPointSchema>;

// API-3: POST /api/v1/auth/otp/request
export const OtpRequestSchema = z
  .object({
    channel: z.enum(['email', 'phone']),
    identifier: z.string().trim().min(3).max(160),
    role: SelfRegisterRoleSchema.default('PASSENGER'),
  })
  .strict();

// API-4: POST /api/v1/auth/otp/verify
export const OtpVerifySchema = z
  .object({
    challengeId: z.string().uuid(),
    code: z.string().trim().regex(/^\d{6}$/, 'OTP code must be 6 digits'),
    clientType: z.enum(['mobile', 'web']).default('web'),
    fullName: z.string().trim().min(1).max(100).optional(),
  })
  .strict();

// API-5: POST /api/v1/auth/oauth
export const OAuthLoginSchema = z
  .object({
    provider: z.enum(['google', 'apple']),
    idToken: z.string().min(10).max(4096),
    role: SelfRegisterRoleSchema.default('PASSENGER'),
    clientType: z.enum(['mobile', 'web']).default('web'),
  })
  .strict();

// API-6 & API-7: Refresh / Logout
export const RefreshLogoutSchema = z
  .object({
    refreshToken: z.string().min(10).max(2048).optional(),
  })
  .strict();

// API-8: GET /api/v1/places/autocomplete
export const PlacesAutocompleteQuerySchema = z.object({
  q: z.string().trim().max(160).default(''),
  lat: z.coerce.number().min(-90).max(90).optional(),
  lng: z.coerce.number().min(-180).max(180).optional(),
});

// API-9: POST /api/v1/trips/estimate
export const TripEstimateRequestSchema = z
  .object({
    pickup: GeoPointSchema,
    dropoff: GeoPointSchema,
    waypoints: z.array(GeoPointSchema).max(5).default([]),
    promoCode: z.string().trim().min(2).max(40).optional(),
  })
  .strict();

// API-10: POST /api/v1/trips
export const CreateTripRequestSchema = z
  .object({
    vehicleTier: VehicleTierSchema,
    pickup: GeoPointSchema,
    dropoff: GeoPointSchema,
    waypoints: z.array(GeoPointSchema).max(5).default([]),
    scheduledAt: z.string().datetime().optional(),
    promoCode: z.string().trim().min(2).max(40).optional(),
    paymentMethod: PaymentMethodSchema.default('STRIPE'),
    paymentMethodId: z.string().trim().min(3).max(128).optional(),
  })
  .strict();

// API-12: PATCH /api/v1/trips/:tripId/status
export const TripStatusUpdateSchema = z
  .object({
    action: TripActionSchema,
    reason: z.string().trim().max(240).optional(),
  })
  .strict();

// API-13: POST /api/v1/trips/:tripId/rating
export const TripRatingRequestSchema = z
  .object({
    score: z.number().int().min(1).max(5),
    comment: z.string().trim().max(500).optional(),
    tipCents: z.number().int().min(0).max(50000).optional(),
  })
  .strict();

// API-14: POST /api/v1/trips/:tripId/chat
export const TripChatRequestSchema = z
  .object({
    mode: z.enum(['CHAT', 'MASKED_CALL', 'MASKED_SMS']),
    body: z.string().trim().min(1).max(1000).optional(),
  })
  .strict()
  .refine((val) => (val.mode === 'CHAT' ? Boolean(val.body && val.body.length > 0) : true), {
    message: 'body is required when mode is CHAT',
    path: ['body'],
  });

// API-15: POST /api/v1/safety/share
export const SafetyShareRequestSchema = z
  .object({
    tripId: z.string().uuid(),
    expiresInMinutes: z.number().int().min(5).max(360).default(120),
  })
  .strict();

// API-16: POST /api/v1/safety/sos
export const SafetySosRequestSchema = z
  .object({
    tripId: z.string().uuid(),
    lat: z.number().min(-90).max(90),
    lng: z.number().min(-180).max(180),
    notes: z.string().trim().max(500).optional(),
  })
  .strict();

// Forbidden raw PCI card fields (PCI-DSS SAQ-A enforcement)
export const FORBIDDEN_PCI_KEYS = [
  'cardNumber',
  'card_number',
  'pan',
  'cvv',
  'cvc',
  'securityCode',
  'security_code',
  'expiryMonth',
  'expiryYear',
  'exp_month',
  'exp_year',
  'card',
] as const;

export function containsRawPciFields(payload: unknown): boolean {
  if (!payload || typeof payload !== 'object') return false;
  const keys = Object.keys(payload as Record<string, unknown>);
  for (const key of keys) {
    if (
      FORBIDDEN_PCI_KEYS.some((forbidden) => forbidden.toLowerCase() === key.toLowerCase())
    ) {
      return true;
    }
    const val = (payload as Record<string, unknown>)[key];
    if (val && typeof val === 'object' && containsRawPciFields(val)) {
      return true;
    }
  }
  return false;
}

// API-17: POST /api/v1/payments/intent
export const PaymentIntentRequestSchema = z
  .object({
    tripId: z.string().uuid().optional(),
    type: z.enum(['TRIP_AUTH', 'WALLET_TOPUP', 'TIP']),
    amountCents: z.number().int().min(50).max(200000),
    paymentMethodId: z.string().trim().min(3).max(128).optional(),
  })
  .strict();

// API-19: POST /api/v1/drivers/location
export const DriverLocationRequestSchema = z
  .object({
    onlineStatus: z.enum(['ONLINE', 'OFFLINE']),
    lat: z.number().min(-90).max(90),
    lng: z.number().min(-180).max(180),
    heading: z.number().min(0).max(360).optional(),
  })
  .strict();

// API-20: POST /api/v1/drivers/kyc
export const DriverKycUploadSchema = z
  .object({
    docType: KycDocTypeSchema,
    fileName: z.string().trim().min(1).max(180),
    mimeType: z.enum(['image/jpeg', 'image/png', 'application/pdf']),
    contentBase64: z.string().min(16).max(7_000_000), // <= 5 MB decoded
  })
  .strict();

// API-23: POST /api/v1/operator/trips/:tripId/override
export const OperatorTripOverrideSchema = z
  .object({
    action: z.enum(['REASSIGN', 'CANCEL', 'REFUND']),
    newDriverId: z.string().uuid().optional(),
    refundCents: z.number().int().min(1).max(500000).optional(),
    reason: z.string().trim().min(3).max(300),
  })
  .strict()
  .refine((val) => (val.action === 'REASSIGN' ? Boolean(val.newDriverId) : true), {
    message: 'newDriverId is required for REASSIGN',
    path: ['newDriverId'],
  });

// API-24: PATCH /api/v1/operator/sos/:alertId
export const OperatorSosResolveSchema = z
  .object({
    status: z.enum(['ACKNOWLEDGED', 'ESCALATED', 'RESOLVED']),
    resolutionNotes: z.string().trim().min(3).max(500),
  })
  .strict();

// API-25: PATCH /api/v1/operator/kyc/:documentId
export const OperatorKycReviewSchema = z
  .object({
    decision: z.enum(['APPROVED', 'REJECTED']),
    notes: z.string().trim().min(2).max(500),
    suspendUser: z.boolean().optional(),
  })
  .strict();

// API-26: PUT /api/v1/operator/pricing-rules
export const OperatorPricingRulesSchema = z
  .object({
    rule: z
      .object({
        id: z.string().uuid().optional(),
        name: z.string().trim().min(2).max(120),
        vehicleTier: VehicleTierSchema,
        geofenceName: z.string().trim().min(2).max(120),
        baseFareCents: z.number().int().min(0).max(50000),
        perKmCents: z.number().int().min(0).max(20000),
        perMinCents: z.number().int().min(0).max(10000),
        minimumFareCents: z.number().int().min(0).max(100000),
        surgeMultiplier: z.number().min(1.0).max(5.0),
        taxRateBps: z.number().int().min(0).max(3000),
      })
      .strict(),
    promo: z
      .object({
        code: z.string().trim().min(2).max(40),
        discountType: z.enum(['PERCENT', 'FIXED_CENTS']),
        discountValue: z.number().int().min(1).max(100000),
        active: z.boolean(),
      })
      .strict()
      .optional(),
  })
  .strict();

export const VEHICLE_TIER_META: Record<
  VehicleTier,
  { name: string; tagline: string; capacity: number; baseEtaOffsetMin: number }
> = {
  SHUKS_GO: {
    name: 'ShuksGo',
    tagline: 'Everyday affordable rides',
    capacity: 4,
    baseEtaOffsetMin: 2,
  },
  SHUKS_COMFORT: {
    name: 'ShuksComfort',
    tagline: 'Quiet sedans, top-rated drivers',
    capacity: 4,
    baseEtaOffsetMin: 4,
  },
  SHUKS_XL: {
    name: 'ShuksXL',
    tagline: 'Spacious SUVs for groups & luggage',
    capacity: 6,
    baseEtaOffsetMin: 5,
  },
};
