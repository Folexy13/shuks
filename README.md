# Shuks — Full-Scope Ride-Hailing Platform & Operations Command Center

Shuks is an end-to-end ride-hailing monorepo uniting:

- **`apps/mobile`** — Expo Router + React Native + NativeWind + Reanimated mobile app (Passenger animated GPS home screen, 3-tap/multi-stop/scheduled booking, upfront fare transparency, active trip tracking, masked calling, Safety Shield, Wallet, and Driver Companion mode with encrypted KYC upload).
- **`apps/web`** — React 19 + Vite + Tailwind + Recharts web portal featuring the public landing page (`/`), split-screen OTP/OAuth auth (`/auth`), Passenger Web App (`/ride`), Driver Companion (`/driver`), Real-Time Operations Command Center (`/ops`), and Public Read-Only Live Trip Share viewer (`/share/:token`).
- **`apps/api`** — Node.js 22 + Express + WebSocket Hub (`ws`) + Prisma/PostgreSQL + Redis GEO backend implementing all 26 frozen API contracts, RBAC/IDOR guards, AES-256-GCM KYC encryption, SSRF-hardened SOS webhooks, PCI-DSS SAQ-A checkout, and sandbox-to-live provider adapters.
- **`packages/shared`** — Frozen Zod schemas, trip state machine, geospatial grid cell helper, and integer-cent upfront fare calculation engine.

## Quick Start (Sandbox Mode — Zero Paid API Keys Needed)

1. Copy `.env.example` to `.env`:
   ```bash
   cp .env.example .env
   ```
2. Install dependencies, push database schema, and seed demo accounts & pricing rules:
   ```bash
   pnpm install
   pnpm db:generate
   pnpm db:push
   pnpm db:seed
   ```
3. Start the API and Web Command Center:
   ```bash
   pnpm dev:api
   pnpm dev:web
   ```
4. Launch the Expo mobile client:
   ```bash
   pnpm dev:mobile
   ```

## Environment Variables (Sandbox → Live Production)

See **[`docs/ENV_VARIABLES.md`](./docs/ENV_VARIABLES.md)** and **[`.env.example`](./.env.example)** for the complete CEO Action Inventory covering Mapbox/Google Maps, Places, PostgreSQL, Redis, JWT/Encryption keys, Google/Apple OAuth, Stripe/Connect, Twilio Proxy, FCM/APNs, SendGrid/SMTP, SOS Dispatch Webhook, S3, and Sentry.

The Operations Command Center (`/ops` → **ENV & Providers**) reports real-time Live vs Sandbox readiness via `GET /api/v1/system/integrations` without ever exposing secret values.

## Verification

```bash
pnpm build
pnpm typecheck
pnpm test
```
