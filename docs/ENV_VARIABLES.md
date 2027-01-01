# Shuks Environment Variables & Sandbox-to-Live Guide (CEO Action Inventory)

Shuks boots cleanly out of the box in **Sandbox / Hybrid Mode** when third-party credentials are not yet configured, and transitions seamlessly to **Live Production Mode** as soon as you supply the corresponding environment variables.

The Command Center displays live integration readiness via `GET /api/v1/system/integrations` (reporting provider status and missing variable names—never secret values).

## 1. Core Security & Infrastructure (Required for Production)

| Variable | Purpose | Production Requirement |
|---|---|---|
| `NODE_ENV` | `development` \| `test` \| `production` | Fail-closed guards activate in `production` (disables OTP hints, OAuth sandbox bypass, unsigned Stripe webhooks). |
| `PORT` | API server port (default `4000`) | Required |
| `APP_BASE_URL` | Public web URL for live share links | Required (`https://...`) |
| `CORS_ALLOWED_ORIGINS` | Comma-separated explicit origin allowlist | Required |
| `DATABASE_URL` | PostgreSQL connection string | Required |
| `REDIS_URL` | Redis connection string for GEO & PubSub | Recommended (falls back to in-memory GEO/PubSub in non-prod) |
| `JWT_SECRET` | Access token signing secret | **Mandatory >= 256-bit (32+ chars)** in production |
| `JWT_REFRESH_SECRET` | Refresh token signing secret | **Mandatory >= 256-bit (32+ chars)** in production |
| `ENCRYPTION_KEY` | 32-byte hex key (64 hex chars) for AES-256-GCM PII & KYC vault | **Mandatory 64 hex chars** in production |
| `PHONE_HMAC_SECRET` | Keyed HMAC secret for phone lookup hashes | **Mandatory >= 32 chars** in production |

## 2. Third-Party Providers (Sandbox Fallback When Omitted)

| Provider | Required ENV Variables | Sandbox Fallback Behavior |
|---|---|---|
| **Maps & Places** | `MAPS_PROVIDER`, `NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN` (or `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY`), `GOOGLE_PLACES_API_KEY` | Renders interactive Canvas/SVG vector map & deterministic city landmarks/geocoder. |
| **OAuth (Google / Apple)** | `OAUTH_GOOGLE_CLIENT_ID`, `OAUTH_GOOGLE_CLIENT_SECRET`, `OAUTH_APPLE_CLIENT_ID`, `OAUTH_APPLE_PRIVATE_KEY` | Accepts structured dev tokens in non-prod; hard-blocked in `NODE_ENV=production`. |
| **Stripe Payments & Connect** | `STRIPE_SECRET_KEY`, `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_CONNECT_CLIENT_ID` | Simulates tokenized PaymentIntents, captures, refunds, and Connect payouts (raw PAN/CVV always rejected). |
| **Twilio Masked Voice/SMS** | `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_PROXY_SERVICE_SID`, `TWILIO_FROM_NUMBER` | Issues deterministic masked relay numbers (`+1-555-01xx`) and logs SMS/OTP delivery safely in dev. |
| **Push Notifications (FCM/APNs)** | `FCM_PROJECT_ID`, `FCM_CLIENT_EMAIL`, `FCM_PRIVATE_KEY`, `APNS_KEY_ID`, `APNS_TEAM_ID`, `APNS_PRIVATE_KEY` | Records push notifications into structured audit/dev queue. |
| **Transactional Email / Receipts** | `SENDGRID_API_KEY` (or `SMTP_URL`), `EMAIL_FROM` | Generates downloadable HTML/PDF-style trip receipt URLs and records dev delivery events. |
| **Safety Shield SOS Webhook** | `SOS_DISPATCH_WEBHOOK_URL`, `SOS_API_KEY`, `SOS_ALLOWED_HOSTS`, `SOS_WEBHOOK_SIGNING_SECRET` | Persists SOS alert, writes immutable `AuditLog`, and broadcasts priority WebSocket alert to Command Center. Live dispatch enforces HTTPS-only, DNS private-IP SSRF blocking, and HMAC-SHA256 signatures. |
| **S3 Encrypted KYC Storage** | `S3_BUCKET_NAME`, `S3_REGION`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_ENDPOINT` | Encrypts KYC uploads with AES-256-GCM (random IV + auth tag) and stores in local `sandbox-storage/` directory. |
| **Observability (Sentry)** | `SENTRY_DSN` | Uses structured Pino JSON logging with automatic PII, GPS, and header redaction. |

## 3. Client Bundle Key Hygiene

Only publishable/domain-restricted tokens (`NEXT_PUBLIC_*`, `VITE_*`, `EXPO_PUBLIC_*`) may be exposed to web or mobile clients. Never place secret keys (`STRIPE_SECRET_KEY`, `TWILIO_AUTH_TOKEN`, `ENCRYPTION_KEY`, etc.) in any client-prefixed environment variable.
