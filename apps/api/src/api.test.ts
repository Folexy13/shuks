import http from 'node:http';
import crypto from 'node:crypto';
import request from 'supertest';
import WebSocket from 'ws';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import { loadEnv } from './config/env.js';
import { decryptBufferAes256Gcm, encryptBufferAes256Gcm, validateKycBinary } from './lib/crypto.js';
import { validateOutboundWebhookUrl } from './lib/ssrf.js';
import { wsHub } from './lib/ws-hub.js';
import { prisma } from './lib/prisma.js';

const app = createApp();
let server: http.Server;
let wsPort: number;

// Minimal valid 1x1 PNG
const VALID_PNG_B64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

async function otpSignIn(identifier: string, role: 'PASSENGER' | 'DRIVER' = 'PASSENGER') {
  const reqRes = await request(app)
    .post('/api/v1/auth/otp/request')
    .send({ channel: 'email', identifier, role })
    .expect(200);
  expect(reqRes.body.challengeId).toBeTruthy();
  expect(reqRes.body.sandboxHint).toMatch(/^\d{6}$/);

  const verRes = await request(app)
    .post('/api/v1/auth/otp/verify')
    .send({
      challengeId: reqRes.body.challengeId,
      code: reqRes.body.sandboxHint,
      clientType: 'mobile',
    })
    .expect(200);

  return verRes.body as {
    user: { id: string; role: string; fullName: string };
    accessToken: string;
    refreshToken: string;
  };
}

describe('Shuks Full-Scope API, Security & Real-Time Suite', () => {
  beforeAll(async () => {
    server = http.createServer(app);
    wsHub.attach(server);
    await new Promise<void>((resolve) => {
      server.listen(0, () => {
        const addr = server.address();
        wsPort = typeof addr === 'object' && addr ? addr.port : 0;
        resolve();
      });
    });
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await prisma.$disconnect();
  });

  it('enforces CISO fail-closed production env guard and AES-256-GCM KYC crypto', () => {
    expect(() =>
      loadEnv({
        NODE_ENV: 'production',
        JWT_SECRET: 'short',
        JWT_REFRESH_SECRET: 'short',
        ENCRYPTION_KEY: 'not-hex',
      })
    ).toThrow(/fail-closed production guard/i);

    const payload = Buffer.from('kyc-secret-driver-license-bytes');
    const enc = encryptBufferAes256Gcm(payload);
    const dec = decryptBufferAes256Gcm(enc.ciphertext, enc.ivHex, enc.authTagHex);
    expect(dec.equals(payload)).toBe(true);

    expect(validateKycBinary(Buffer.from(VALID_PNG_B64, 'base64'), 'image/png').valid).toBe(true);
    expect(validateKycBinary(Buffer.from('not-a-real-png'), 'image/png').valid).toBe(false);
  });

  it('blocks SSRF private/loopback/metadata URLs and non-HTTPS schemes', async () => {
    expect((await validateOutboundWebhookUrl('http://example.com/hook')).allowed).toBe(false);
    expect((await validateOutboundWebhookUrl('https://169.254.169.254/latest/meta-data')).allowed).toBe(false);
    expect((await validateOutboundWebhookUrl('https://127.0.0.1/admin')).allowed).toBe(false);
    expect((await validateOutboundWebhookUrl('https://localhost/sos')).allowed).toBe(false);
    expect(
      (
        await validateOutboundWebhookUrl('https://hooks.emergency.example/sos', [], async () => [
          { address: '10.0.0.5' },
        ])
      ).allowed
    ).toBe(false);
    expect(
      (
        await validateOutboundWebhookUrl('https://hooks.emergency.example/sos', ['hooks.emergency.example'], async () => [
          { address: '93.184.216.34' },
        ])
      ).allowed
    ).toBe(true);
  });

  it('serves API-1 health probe and protects API-2 integrations via RBAC without leaking secrets', async () => {
    const health = await request(app).get('/api/v1/health').expect(200);
    expect(health.body.status).toBe('ok');
    expect(health.body.service).toBe('shuks-api');
    expect(health.body.checks.database).toBe('up');

    // Unauthenticated denied
    await request(app).get('/api/v1/system/integrations').expect(401);

    // Passenger denied (403)
    const passenger = await otpSignIn('martin@shuks.app', 'PASSENGER');
    await request(app)
      .get('/api/v1/system/integrations')
      .set('Authorization', `Bearer ${passenger.accessToken}`)
      .expect(403);

    // Seeded Operator allowed
    const ops = await otpSignIn('ops@shuks.app', 'PASSENGER');
    expect(ops.user.role).toBe('OPERATOR');

    const inv = await request(app)
      .get('/api/v1/system/integrations')
      .set('Authorization', `Bearer ${ops.accessToken}`)
      .expect(200);

    expect(['live', 'hybrid', 'sandbox']).toContain(inv.body.mode);
    expect(inv.body.providers.length).toBe(9);
    // Ensure zero secret values are leaked
    const serialized = JSON.stringify(inv.body);
    expect(serialized).not.toContain('shuks-dev-jwt-secret');
  });

  it('executes full Auth rotation, refresh reuse detection, OAuth sandbox, and logout revocation', async () => {
    const session = await otpSignIn(`rider.${Date.now()}@shuks.app`, 'PASSENGER');

    // Rotate refresh token once
    const rot1 = await request(app)
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: session.refreshToken })
      .expect(200);
    expect(rot1.body.accessToken).toBeTruthy();
    expect(rot1.body.refreshToken).not.toBe(session.refreshToken);

    // Replay old refresh token -> triggers family revocation (401)
    await request(app)
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: session.refreshToken })
      .expect(401);

    // Newer token in same family must now also fail
    await request(app)
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: rot1.body.refreshToken })
      .expect(401);

    // OAuth sandbox login
    const oauth = await request(app)
      .post('/api/v1/auth/oauth')
      .send({
        provider: 'google',
        idToken: `sandbox_oauth.${Date.now()}@shuks.app`,
        role: 'PASSENGER',
        clientType: 'mobile',
      })
      .expect(200);
    expect(oauth.body.accessToken).toBeTruthy();

    // Logout revokes active access token immediately
    await request(app)
      .post('/api/v1/auth/logout')
      .set('Authorization', `Bearer ${oauth.body.accessToken}`)
      .send({ refreshToken: oauth.body.refreshToken })
      .expect(200);

    await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${oauth.body.accessToken}`)
      .expect(401);
  });

  it('runs end-to-end Passenger -> Driver -> Safety Shield -> Payment -> Operator lifecycle', async () => {
    const passenger = await otpSignIn('martin@shuks.app', 'PASSENGER');
    const approvedDriver = await otpSignIn('driver.comfort@shuks.app', 'DRIVER');
    const newDriver = await otpSignIn(`kyc.driver.${Date.now()}@shuks.app`, 'DRIVER');
    const ops = await otpSignIn('ops@shuks.app', 'PASSENGER');

    // API-8 Places autocomplete
    const places = await request(app)
      .get('/api/v1/places/autocomplete?q=airport')
      .set('Authorization', `Bearer ${passenger.accessToken}`)
      .expect(200);
    expect(places.body.suggestions.length).toBeGreaterThan(0);

    // API-9 Upfront fare estimate with promo code
    const pickup = { address: 'Civic Center, SF', lat: 37.7749, lng: -122.4194 };
    const dropoff = { address: 'SFO Airport, CA', lat: 37.6213, lng: -122.379 };
    const estimate = await request(app)
      .post('/api/v1/trips/estimate')
      .set('Authorization', `Bearer ${passenger.accessToken}`)
      .send({ pickup, dropoff, waypoints: [], promoCode: 'SHUKS20' })
      .expect(200);
    expect(estimate.body.tiers.length).toBe(3);
    expect(estimate.body.promoApplied.valid).toBe(true);

    // API-10 Book ride
    const booked = await request(app)
      .post('/api/v1/trips')
      .set('Authorization', `Bearer ${passenger.accessToken}`)
      .send({
        vehicleTier: 'SHUKS_COMFORT',
        pickup,
        dropoff,
        waypoints: [{ address: 'Mission St Stop', lat: 37.76, lng: -122.419 }],
        promoCode: 'SHUKS20',
        paymentMethod: 'STRIPE',
        paymentMethodId: 'pm_card_visa',
      })
      .expect(201);
    const tripId = booked.body.trip.id as string;

    // Unapproved driver CANNOT accept trips (CISO RBAC/KYC gate)
    await request(app)
      .patch(`/api/v1/trips/${tripId}/status`)
      .set('Authorization', `Bearer ${newDriver.accessToken}`)
      .send({ action: 'ACCEPT' })
      .expect(403);

    // API-20 New driver uploads spoofed file -> rejected; valid PNG -> encrypted AES-256-GCM
    await request(app)
      .post('/api/v1/drivers/kyc')
      .set('Authorization', `Bearer ${newDriver.accessToken}`)
      .send({
        docType: 'GOV_ID',
        fileName: 'fake.png',
        mimeType: 'image/png',
        contentBase64: Buffer.from('not-a-png-header-bytes').toString('base64'),
      })
      .expect(400);

    const kycUpload = await request(app)
      .post('/api/v1/drivers/kyc')
      .set('Authorization', `Bearer ${newDriver.accessToken}`)
      .send({
        docType: 'DRIVER_LICENSE',
        fileName: 'license.png',
        mimeType: 'image/png',
        contentBase64: VALID_PNG_B64,
      })
      .expect(201);

    // API-25 Operator approves KYC with AuditLog
    const kycApprove = await request(app)
      .patch(`/api/v1/operator/kyc/${kycUpload.body.documentId}`)
      .set('Authorization', `Bearer ${ops.accessToken}`)
      .send({ decision: 'APPROVED', notes: 'Verified valid license' })
      .expect(200);
    expect(kycApprove.body.driverKycStatus).toBe('APPROVED');
    expect(kycApprove.body.auditLogId).toBeTruthy();

    // API-19 Approved driver streams live location
    const loc = await request(app)
      .post('/api/v1/drivers/location')
      .set('Authorization', `Bearer ${approvedDriver.accessToken}`)
      .send({ onlineStatus: 'ONLINE', lat: 37.78, lng: -122.41, heading: 90 })
      .expect(200);
    expect(loc.body.acknowledged).toBe(true);
    expect(loc.body.h3Cell).toMatch(/^cell_/);

    // API-12 Trip progression: ACCEPT -> ARRIVED -> START -> COMPLETE
    await request(app)
      .patch(`/api/v1/trips/${tripId}/status`)
      .set('Authorization', `Bearer ${approvedDriver.accessToken}`)
      .send({ action: 'ACCEPT' })
      .expect(200);

    // API-11 Trip detail masks driver phone/email
    const detail = await request(app)
      .get(`/api/v1/trips/${tripId}`)
      .set('Authorization', `Bearer ${passenger.accessToken}`)
      .expect(200);
    expect(detail.body.trip.driver.maskedContactAvailable).toBe(true);
    expect(detail.body.trip.driver.phone).toBeUndefined();
    expect(detail.body.trip.driver.phoneEncrypted).toBeUndefined();

    // API-14 In-app chat & masked Twilio Proxy relay
    const chatRes = await request(app)
      .post(`/api/v1/trips/${tripId}/chat`)
      .set('Authorization', `Bearer ${passenger.accessToken}`)
      .send({ mode: 'CHAT', body: 'Outside north entrance' })
      .expect(201);
    expect(chatRes.body.messageId).toBeTruthy();

    const relayRes = await request(app)
      .post(`/api/v1/trips/${tripId}/chat`)
      .set('Authorization', `Bearer ${passenger.accessToken}`)
      .send({ mode: 'MASKED_CALL' })
      .expect(200);
    expect(relayRes.body.maskedProxyNumber).toMatch(/^\+1-555-/);

    // API-15 Safety Shield share link + public read-only route (zero PII)
    const shareRes = await request(app)
      .post('/api/v1/safety/share')
      .set('Authorization', `Bearer ${passenger.accessToken}`)
      .send({ tripId, expiresInMinutes: 60 })
      .expect(201);
    const shareToken = shareRes.body.token as string;
    const publicShare = await request(app)
      .get(`/api/v1/safety/share/${shareToken}`)
      .expect(200);
    expect(publicShare.body.tripId).toBe(tripId);
    expect(publicShare.body.email).toBeUndefined();
    expect(publicShare.body.phone).toBeUndefined();

    // API-16 Safety Shield SOS + API-24 Operator resolution
    const sosRes = await request(app)
      .post('/api/v1/safety/sos')
      .set('Authorization', `Bearer ${passenger.accessToken}`)
      .send({ tripId, lat: 37.775, lng: -122.418, notes: 'Test safety alert' })
      .expect(201);
    expect(sosRes.body.status).toBe('OPEN');

    const sosResolved = await request(app)
      .patch(`/api/v1/operator/sos/${sosRes.body.alertId}`)
      .set('Authorization', `Bearer ${ops.accessToken}`)
      .send({ status: 'RESOLVED', resolutionNotes: 'Confirmed safe with rider' })
      .expect(200);
    expect(sosResolved.body.auditLogId).toBeTruthy();

    // Complete trip
    await request(app)
      .patch(`/api/v1/trips/${tripId}/status`)
      .set('Authorization', `Bearer ${approvedDriver.accessToken}`)
      .send({ action: 'ARRIVED' })
      .expect(200);
    await request(app)
      .patch(`/api/v1/trips/${tripId}/status`)
      .set('Authorization', `Bearer ${approvedDriver.accessToken}`)
      .send({ action: 'START' })
      .expect(200);
    const completed = await request(app)
      .patch(`/api/v1/trips/${tripId}/status`)
      .set('Authorization', `Bearer ${approvedDriver.accessToken}`)
      .send({ action: 'COMPLETE' })
      .expect(200);
    expect(completed.body.trip.status).toBe('COMPLETED');

    // API-13 Two-way rating + tip
    const ratingRes = await request(app)
      .post(`/api/v1/trips/${tripId}/rating`)
      .set('Authorization', `Bearer ${passenger.accessToken}`)
      .send({ score: 5, comment: 'Excellent ride', tipCents: 400 })
      .expect(201);
    expect(ratingRes.body.tipCapturedCents).toBe(400);

    // API-21 Driver earnings include completed trip payout
    const earnings = await request(app)
      .get('/api/v1/drivers/earnings')
      .set('Authorization', `Bearer ${approvedDriver.accessToken}`)
      .expect(200);
    expect(earnings.body.payouts.length).toBeGreaterThan(0);

    // API-22 Fleet snapshot, API-23 Trip override, API-26 Pricing rules
    const fleet = await request(app)
      .get('/api/v1/operator/fleet')
      .set('Authorization', `Bearer ${ops.accessToken}`)
      .expect(200);
    expect(Array.isArray(fleet.body.drivers)).toBe(true);
    expect(Array.isArray(fleet.body.heatmapCells)).toBe(true);

    const overrideRes = await request(app)
      .post(`/api/v1/operator/trips/${tripId}/override`)
      .set('Authorization', `Bearer ${ops.accessToken}`)
      .send({ action: 'REFUND', refundCents: 500, reason: 'Goodwill delay credit' })
      .expect(200);
    expect(overrideRes.body.auditLogId).toBeTruthy();

    const priceRes = await request(app)
      .put('/api/v1/operator/pricing-rules')
      .set('Authorization', `Bearer ${ops.accessToken}`)
      .send({
        rule: {
          name: 'SF Metro ShuksGo',
          vehicleTier: 'SHUKS_GO',
          geofenceName: 'San Francisco Metro',
          baseFareCents: 300,
          perKmCents: 135,
          perMinCents: 32,
          minimumFareCents: 850,
          surgeMultiplier: 1.05,
          taxRateBps: 850,
        },
        promo: {
          code: 'TESTPROMO10',
          discountType: 'PERCENT',
          discountValue: 10,
          active: true,
        },
      })
      .expect(200);
    expect(priceRes.body.ruleId).toBeTruthy();
    expect(priceRes.body.auditLogId).toBeTruthy();
  });

  it('rejects raw PCI PAN/CVV fields (API-17) and validates Stripe raw-body webhook signatures (API-18)', async () => {
    const passenger = await otpSignIn('martin@shuks.app', 'PASSENGER');

    // PCI-DSS SAQ-A rejection
    const pciReject = await request(app)
      .post('/api/v1/payments/intent')
      .set('Authorization', `Bearer ${passenger.accessToken}`)
      .send({
        type: 'WALLET_TOPUP',
        amountCents: 2000,
        cardNumber: '4242424242424242',
        cvv: '123',
      })
      .expect(400);
    expect(pciReject.body.error.code).toBe('PCI_RAW_CARD_REJECTED');

    // Valid tokenized wallet top-up
    const topup = await request(app)
      .post('/api/v1/payments/intent')
      .set('Authorization', `Bearer ${passenger.accessToken}`)
      .send({
        type: 'WALLET_TOPUP',
        amountCents: 2000,
        paymentMethodId: 'pm_card_visa',
      })
      .expect(201);
    expect(topup.body.transactionId).toBeTruthy();

    // Missing Stripe-Signature rejected
    await request(app)
      .post('/api/v1/payments/webhook')
      .set('Content-Type', 'application/json')
      .send(JSON.stringify({ type: 'payment_intent.succeeded' }))
      .expect(400);

    // Valid signed Stripe webhook accepted
    const rawEvent = JSON.stringify({
      type: 'payment_intent.succeeded',
      data: { object: { id: 'pi_sandbox_test' } },
    });
    const ts = Math.floor(Date.now() / 1000);
    const sig = crypto.createHmac('sha256', 'test').update(rawEvent).digest('hex');
    await request(app)
      .post('/api/v1/payments/webhook')
      .set('Content-Type', 'application/json')
      .set('Stripe-Signature', `t=${ts},v1=${sig}`)
      .send(rawEvent)
      .expect(200);
  });

  it('enforces WebSocket authentication and room ACL boundaries', async () => {
    // 1. Unauthenticated WS connection rejected with 4401
    const unauthCode = await new Promise<number>((resolve) => {
      const ws = new WebSocket(`ws://127.0.0.1:${wsPort}/ws`);
      ws.on('close', (code) => resolve(code));
    });
    expect(unauthCode).toBe(4401);

    // 2. Passenger cannot subscribe to operator fleet or sos channels
    const passenger = await otpSignIn('martin@shuks.app', 'PASSENGER');
    const forbiddenMsg = await new Promise<Record<string, unknown>>((resolve, reject) => {
      const ws = new WebSocket(
        `ws://127.0.0.1:${wsPort}/ws?token=${encodeURIComponent(passenger.accessToken)}`
      );
      ws.on('message', (raw) => {
        const parsed = JSON.parse(raw.toString()) as Record<string, unknown>;
        if (parsed.type === 'CONNECTED') {
          ws.send(JSON.stringify({ type: 'SUBSCRIBE', channel: 'fleet' }));
        } else if (parsed.type === 'ERROR') {
          ws.close();
          resolve(parsed);
        }
      });
      ws.on('error', reject);
    });
    expect(forbiddenMsg.code).toBe('FORBIDDEN_CHANNEL');

    // 3. Operator receives fleet and sos channels upon connection
    const ops = await otpSignIn('ops@shuks.app', 'PASSENGER');
    const opsConnect = await new Promise<Record<string, unknown>>((resolve, reject) => {
      const ws = new WebSocket(
        `ws://127.0.0.1:${wsPort}/ws?token=${encodeURIComponent(ops.accessToken)}`
      );
      ws.on('message', (raw) => {
        const parsed = JSON.parse(raw.toString()) as Record<string, unknown>;
        if (parsed.type === 'CONNECTED') {
          ws.close();
          resolve(parsed);
        }
      });
      ws.on('error', reject);
    });
    expect(opsConnect.channels).toContain('fleet');
    expect(opsConnect.channels).toContain('sos');
  });

  it('supports GDPR data export and account erasure/anonymization', async () => {
    const tempUser = await otpSignIn(`gdpr.${Date.now()}@shuks.app`, 'PASSENGER');
    const exported = await request(app)
      .get('/api/v1/privacy/export')
      .set('Authorization', `Bearer ${tempUser.accessToken}`)
      .expect(200);
    expect(exported.body.profile.id).toBe(tempUser.user.id);
    expect(exported.body.auditLogId).toBeTruthy();

    const erased = await request(app)
      .delete('/api/v1/privacy/erasure')
      .set('Authorization', `Bearer ${tempUser.accessToken}`)
      .expect(200);
    expect(erased.body.erased).toBe(true);

    // Subsequent API access with erased user's token is denied
    await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${tempUser.accessToken}`)
      .expect(401);
  });
});
