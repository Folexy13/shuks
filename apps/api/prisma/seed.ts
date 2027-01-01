import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { encryptTextPii, hmacPhoneOrIdentifier } from '../src/lib/crypto.js';

const prisma = new PrismaClient();

async function seed() {
  if (process.env.NODE_ENV === 'production') {
    console.log('Skipping demo seed in production environment.');
    return;
  }

  // 1. Seed Operator / Admin account
  const operator = await prisma.user.upsert({
    where: { email: 'ops@shuks.app' },
    create: {
      email: 'ops@shuks.app',
      phoneEncrypted: encryptTextPii('+14155550100'),
      phoneHash: hmacPhoneOrIdentifier('ops@shuks.app'),
      fullName: 'Maya Lin (Ops Lead)',
      role: 'OPERATOR',
      status: 'ACTIVE',
      ratingAvg: 5.0,
    },
    update: { fullName: 'Maya Lin (Ops Lead)', role: 'OPERATOR', status: 'ACTIVE' },
  });

  // 2. Seed Demo Passenger
  const passenger = await prisma.user.upsert({
    where: { email: 'martin@shuks.app' },
    create: {
      email: 'martin@shuks.app',
      phoneEncrypted: encryptTextPii('+14155550101'),
      phoneHash: hmacPhoneOrIdentifier('martin@shuks.app'),
      fullName: 'Martin Rivera',
      role: 'PASSENGER',
      status: 'ACTIVE',
      ratingAvg: 4.94,
    },
    update: { fullName: 'Martin Rivera', status: 'ACTIVE' },
  });

  // Saved Home & Work shortcuts for Martin
  const existingPlaces = await prisma.savedPlace.count({ where: { userId: passenger.id } });
  if (existingPlaces === 0) {
    await prisma.savedPlace.createMany({
      data: [
        {
          userId: passenger.id,
          label: 'HOME',
          address: '742 Valencia St, San Francisco, CA',
          lat: 37.7614,
          lng: -122.4216,
        },
        {
          userId: passenger.id,
          label: 'WORK',
          address: '425 Mission St, San Francisco, CA',
          lat: 37.7897,
          lng: -122.3968,
        },
      ],
    });
  }

  // Seed initial wallet balance for Martin ($85.00)
  const existingWallet = await prisma.walletLedger.count({ where: { userId: passenger.id } });
  if (existingWallet === 0) {
    await prisma.walletLedger.create({
      data: {
        userId: passenger.id,
        deltaCents: 8500,
        balanceAfterCents: 8500,
        reason: 'DEMO_WELCOME_CREDIT',
      },
    });
  }

  // 3. Seed Approved Online Drivers across all 3 tiers
  const driverSeeds = [
    {
      email: 'driver.go@shuks.app',
      name: 'Elena Vance',
      tier: 'SHUKS_GO' as const,
      lat: 37.7775,
      lng: -122.4162,
      heading: 42,
      vehicle: { make: 'Toyota', model: 'Prius Prime', year: 2024, color: 'Solar Yellow', plate: '8SHK412', capacity: 4 },
    },
    {
      email: 'driver.comfort@shuks.app',
      name: 'Marcus Cole',
      tier: 'SHUKS_COMFORT' as const,
      lat: 37.7852,
      lng: -122.4041,
      heading: 128,
      vehicle: { make: 'Nissan', model: 'Altima Executive', year: 2025, color: 'Amber Gold', plate: '9SHK884', capacity: 4 },
    },
    {
      email: 'driver.xl@shuks.app',
      name: 'Priya Nair',
      tier: 'SHUKS_XL' as const,
      lat: 37.7691,
      lng: -122.4085,
      heading: 215,
      vehicle: { make: 'Rivian', model: 'R1S', year: 2025, color: 'Obsidian Black', plate: '7SHK909', capacity: 6 },
    },
  ];

  const seededDriverUsers: string[] = [];
  for (const d of driverSeeds) {
    const user = await prisma.user.upsert({
      where: { email: d.email },
      create: {
        email: d.email,
        phoneEncrypted: encryptTextPii('+14155550199'),
        phoneHash: hmacPhoneOrIdentifier(d.email),
        fullName: d.name,
        role: 'DRIVER',
        status: 'ACTIVE',
        ratingAvg: 4.92,
      },
      update: { fullName: d.name, role: 'DRIVER', status: 'ACTIVE' },
    });
    seededDriverUsers.push(user.id);

    const profile = await prisma.driverProfile.upsert({
      where: { userId: user.id },
      create: {
        userId: user.id,
        kycStatus: 'APPROVED',
        onlineStatus: 'ONLINE',
        vehicleTier: d.tier,
        currentLat: d.lat,
        currentLng: d.lng,
        heading: d.heading,
        lastSeenAt: new Date(),
      },
      update: {
        kycStatus: 'APPROVED',
        onlineStatus: 'ONLINE',
        vehicleTier: d.tier,
        currentLat: d.lat,
        currentLng: d.lng,
        heading: d.heading,
        lastSeenAt: new Date(),
      },
    });

    await prisma.vehicle.upsert({
      where: { plateNumber: d.vehicle.plate },
      create: {
        driverId: profile.id,
        make: d.vehicle.make,
        model: d.vehicle.model,
        year: d.vehicle.year,
        color: d.vehicle.color,
        plateNumber: d.vehicle.plate,
        capacity: d.vehicle.capacity,
        tier: d.tier,
        verified: true,
      },
      update: { verified: true },
    });
  }

  // 4. Seed Admin-Configurable Pricing Rules (no hardcoded app rates)
  const rules = [
    {
      name: 'SF Metro ShuksGo',
      vehicleTier: 'SHUKS_GO' as const,
      geofenceName: 'San Francisco Metro',
      baseFareCents: 300,
      perKmCents: 135,
      perMinCents: 32,
      minimumFareCents: 850,
      surgeMultiplier: 1.0,
      taxRateBps: 850,
    },
    {
      name: 'SF Metro ShuksComfort',
      vehicleTier: 'SHUKS_COMFORT' as const,
      geofenceName: 'San Francisco Metro',
      baseFareCents: 475,
      perKmCents: 195,
      perMinCents: 48,
      minimumFareCents: 1300,
      surgeMultiplier: 1.15,
      taxRateBps: 850,
    },
    {
      name: 'SF Metro ShuksXL',
      vehicleTier: 'SHUKS_XL' as const,
      geofenceName: 'San Francisco Metro',
      baseFareCents: 650,
      perKmCents: 245,
      perMinCents: 60,
      minimumFareCents: 1750,
      surgeMultiplier: 1.1,
      taxRateBps: 850,
    },
  ];

  for (const r of rules) {
    await prisma.pricingRule.upsert({
      where: {
        vehicleTier_geofenceName: {
          vehicleTier: r.vehicleTier,
          geofenceName: r.geofenceName,
        },
      },
      create: { ...r, active: true, updatedById: operator.id },
      update: { ...r, active: true, updatedById: operator.id },
    });
  }

  // 5. Seed Promo Codes
  await prisma.promoCode.upsert({
    where: { code: 'SHUKS20' },
    create: {
      code: 'SHUKS20',
      discountType: 'PERCENT',
      discountValue: 20,
      maxDiscountCents: 1200,
      active: true,
    },
    update: { active: true },
  });

  await prisma.promoCode.upsert({
    where: { code: 'RIDE5' },
    create: {
      code: 'RIDE5',
      discountType: 'FIXED_CENTS',
      discountValue: 500,
      active: true,
    },
    update: { active: true },
  });

  // 6. Seed an active trip + pending KYC document for rich initial Command Center demo
  const existingTrips = await prisma.trip.count();
  if (existingTrips === 0 && seededDriverUsers[1]) {
    await prisma.trip.create({
      data: {
        passengerId: passenger.id,
        driverId: seededDriverUsers[1],
        vehicleTier: 'SHUKS_COMFORT',
        status: 'IN_PROGRESS',
        pickupAddress: '1 Ferry Building, San Francisco, CA',
        pickupLat: 37.7955,
        pickupLng: -122.3937,
        dropoffAddress: 'San Francisco International Airport (SFO)',
        dropoffLat: 37.6213,
        dropoffLng: -122.379,
        estimatedFareCents: 4680,
        surgeMultiplier: 1.15,
        currency: 'USD',
        startedAt: new Date(Date.now() - 8 * 60 * 1000),
      },
    });
  }

  console.log('Shuks database seeded cleanly (idempotent).');
}

seed()
  .catch((err) => {
    console.error('Seed failed:', err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
