import 'dotenv/config';

export interface ProviderReadiness {
  name: 'maps' | 'stripe' | 'twilio' | 's3' | 'push' | 'email' | 'sos' | 'oauth' | 'sentry';
  status: 'live' | 'sandbox';
  requiredEnvVars: string[];
  missingEnvVars: string[];
}

export interface AppEnv {
  nodeEnv: 'development' | 'test' | 'production';
  isProduction: boolean;
  port: number;
  appBaseUrl: string;
  apiBaseUrl: string;
  corsAllowedOrigins: string[];
  databaseUrl: string;
  redisUrl?: string;

  jwtSecret: string;
  jwtRefreshSecret: string;
  encryptionKeyHex: string;
  phoneHmacSecret: string;
  sosWebhookSigningSecret: string;

  mapsProvider: 'mapbox' | 'google' | 'sandbox';
  mapboxToken?: string;
  googleMapsKey?: string;
  googlePlacesKey?: string;

  oauthGoogleClientId?: string;
  oauthGoogleClientSecret?: string;
  oauthAppleClientId?: string;
  oauthApplePrivateKey?: string;

  stripeSecretKey?: string;
  stripePublishableKey?: string;
  stripeWebhookSecret?: string;
  stripeConnectClientId?: string;

  twilioAccountSid?: string;
  twilioAuthToken?: string;
  twilioProxyServiceSid?: string;
  twilioFromNumber?: string;

  fcmProjectId?: string;
  fcmClientEmail?: string;
  fcmPrivateKey?: string;
  apnsKeyId?: string;
  apnsTeamId?: string;
  apnsPrivateKey?: string;

  sendgridApiKey?: string;
  smtpUrl?: string;
  emailFrom: string;

  sosDispatchWebhookUrl?: string;
  sosApiKey?: string;
  sosAllowedHosts: string[];

  s3BucketName?: string;
  s3Region: string;
  s3AccessKeyId?: string;
  s3SecretAccessKey?: string;
  s3Endpoint?: string;

  sentryDsn?: string;
}

const DEV_DEFAULT_JWT = 'shuks-dev-jwt-secret-min-32-chars-change-me-in-prod!';
const DEV_DEFAULT_REFRESH = 'shuks-dev-refresh-secret-min-32-chars-change-in-prod!';
const DEV_DEFAULT_ENC_HEX = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
const DEV_DEFAULT_HMAC = 'shuks-dev-phone-hmac-secret-min-32-chars-change-prod!';
const DEV_DEFAULT_SOS_HMAC = 'shuks-dev-sos-webhook-hmac-secret-min-32-chars-prod!';

function isHex256Bit(val: string | undefined): boolean {
  return Boolean(val && /^[0-9a-fA-F]{64}$/.test(val));
}

function hasMinEntropy(val: string | undefined): boolean {
  return Boolean(val && val.trim().length >= 32);
}

export function loadEnv(raw: NodeJS.ProcessEnv = process.env): AppEnv {
  const nodeEnvRaw = raw.NODE_ENV ?? 'development';
  const nodeEnv: AppEnv['nodeEnv'] =
    nodeEnvRaw === 'production' || nodeEnvRaw === 'test' ? nodeEnvRaw : 'development';
  const isProduction = nodeEnv === 'production';

  // Fail-closed CISO guard in production
  if (isProduction) {
    const errors: string[] = [];
    if (!hasMinEntropy(raw.JWT_SECRET)) {
      errors.push('JWT_SECRET must be set and >= 32 characters (256-bit entropy) in production');
    }
    if (!hasMinEntropy(raw.JWT_REFRESH_SECRET)) {
      errors.push('JWT_REFRESH_SECRET must be set and >= 32 characters in production');
    }
    if (!isHex256Bit(raw.ENCRYPTION_KEY)) {
      errors.push('ENCRYPTION_KEY must be set to a 64-character hex string (256-bit AES key) in production');
    }
    if (!raw.DATABASE_URL) {
      errors.push('DATABASE_URL must be set in production');
    }
    if (errors.length > 0) {
      throw new Error(`Startup aborted (fail-closed production guard): ${errors.join('; ')}`);
    }
  }

  const encryptionKeyHex = isHex256Bit(raw.ENCRYPTION_KEY)
    ? (raw.ENCRYPTION_KEY as string)
    : DEV_DEFAULT_ENC_HEX;

  const corsAllowedOrigins = (
    raw.CORS_ALLOWED_ORIGINS || 'http://localhost:5173,http://localhost:8081,http://localhost:19006'
  )
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  const sosAllowedHosts = (raw.SOS_ALLOWED_HOSTS || '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);

  const mapsProviderRaw = (raw.MAPS_PROVIDER || 'sandbox').toLowerCase();
  const mapsProvider: AppEnv['mapsProvider'] =
    mapsProviderRaw === 'mapbox' || mapsProviderRaw === 'google' ? mapsProviderRaw : 'sandbox';

  return {
    nodeEnv,
    isProduction,
    port: Number(raw.PORT || 4000),
    appBaseUrl: (raw.APP_BASE_URL || 'http://localhost:5173').replace(/\/$/, ''),
    apiBaseUrl: (raw.API_BASE_URL || `http://localhost:${raw.PORT || 4000}`).replace(/\/$/, ''),
    corsAllowedOrigins,
    databaseUrl: raw.DATABASE_URL || 'postgresql://postgres:postgres@localhost:5432/shuks?schema=public',
    redisUrl: raw.REDIS_URL || undefined,

    jwtSecret: hasMinEntropy(raw.JWT_SECRET) ? (raw.JWT_SECRET as string) : DEV_DEFAULT_JWT,
    jwtRefreshSecret: hasMinEntropy(raw.JWT_REFRESH_SECRET)
      ? (raw.JWT_REFRESH_SECRET as string)
      : DEV_DEFAULT_REFRESH,
    encryptionKeyHex,
    phoneHmacSecret: hasMinEntropy(raw.PHONE_HMAC_SECRET)
      ? (raw.PHONE_HMAC_SECRET as string)
      : DEV_DEFAULT_HMAC,
    sosWebhookSigningSecret: hasMinEntropy(raw.SOS_WEBHOOK_SIGNING_SECRET)
      ? (raw.SOS_WEBHOOK_SIGNING_SECRET as string)
      : DEV_DEFAULT_SOS_HMAC,

    mapsProvider,
    mapboxToken: raw.NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN || raw.VITE_MAPBOX_ACCESS_TOKEN || undefined,
    googleMapsKey: raw.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY || raw.VITE_GOOGLE_MAPS_API_KEY || undefined,
    googlePlacesKey: raw.GOOGLE_PLACES_API_KEY || undefined,

    oauthGoogleClientId: raw.OAUTH_GOOGLE_CLIENT_ID || undefined,
    oauthGoogleClientSecret: raw.OAUTH_GOOGLE_CLIENT_SECRET || undefined,
    oauthAppleClientId: raw.OAUTH_APPLE_CLIENT_ID || undefined,
    oauthApplePrivateKey: raw.OAUTH_APPLE_PRIVATE_KEY || undefined,

    stripeSecretKey: raw.STRIPE_SECRET_KEY || undefined,
    stripePublishableKey: raw.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY || undefined,
    stripeWebhookSecret: raw.STRIPE_WEBHOOK_SECRET || undefined,
    stripeConnectClientId: raw.STRIPE_CONNECT_CLIENT_ID || undefined,

    twilioAccountSid: raw.TWILIO_ACCOUNT_SID || undefined,
    twilioAuthToken: raw.TWILIO_AUTH_TOKEN || undefined,
    twilioProxyServiceSid: raw.TWILIO_PROXY_SERVICE_SID || undefined,
    twilioFromNumber: raw.TWILIO_FROM_NUMBER || undefined,

    fcmProjectId: raw.FCM_PROJECT_ID || undefined,
    fcmClientEmail: raw.FCM_CLIENT_EMAIL || undefined,
    fcmPrivateKey: raw.FCM_PRIVATE_KEY || undefined,
    apnsKeyId: raw.APNS_KEY_ID || undefined,
    apnsTeamId: raw.APNS_TEAM_ID || undefined,
    apnsPrivateKey: raw.APNS_PRIVATE_KEY || undefined,

    sendgridApiKey: raw.SENDGRID_API_KEY || undefined,
    smtpUrl: raw.SMTP_URL || undefined,
    emailFrom: raw.EMAIL_FROM || 'receipts@shuks.app',

    sosDispatchWebhookUrl: raw.SOS_DISPATCH_WEBHOOK_URL || undefined,
    sosApiKey: raw.SOS_API_KEY || undefined,
    sosAllowedHosts,

    s3BucketName: raw.S3_BUCKET_NAME || undefined,
    s3Region: raw.S3_REGION || 'us-east-1',
    s3AccessKeyId: raw.S3_ACCESS_KEY_ID || undefined,
    s3SecretAccessKey: raw.S3_SECRET_ACCESS_KEY || undefined,
    s3Endpoint: raw.S3_ENDPOINT || undefined,

    sentryDsn: raw.SENTRY_DSN || undefined,
  };
}

export function getIntegrationsInventory(cfg: AppEnv): {
  mode: 'live' | 'hybrid' | 'sandbox';
  providers: ProviderReadiness[];
} {
  const check = (
    name: ProviderReadiness['name'],
    entries: Array<[string, string | undefined]>,
    anyOf = false
  ): ProviderReadiness => {
    const requiredEnvVars = entries.map(([k]) => k);
    const missingEnvVars = entries.filter(([, v]) => !v || v.trim() === '').map(([k]) => k);
    const isLive = anyOf ? missingEnvVars.length < requiredEnvVars.length : missingEnvVars.length === 0;
    return {
      name,
      status: isLive ? 'live' : 'sandbox',
      requiredEnvVars,
      missingEnvVars,
    };
  };

  const providers: ProviderReadiness[] = [
    check(
      'maps',
      [
        ['MAPS_PROVIDER', cfg.mapsProvider === 'sandbox' ? undefined : cfg.mapsProvider],
        ['NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN', cfg.mapboxToken],
        ['GOOGLE_PLACES_API_KEY', cfg.googlePlacesKey],
      ],
      false
    ),
    check('stripe', [
      ['STRIPE_SECRET_KEY', cfg.stripeSecretKey],
      ['NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY', cfg.stripePublishableKey],
      ['STRIPE_WEBHOOK_SECRET', cfg.stripeWebhookSecret],
      ['STRIPE_CONNECT_CLIENT_ID', cfg.stripeConnectClientId],
    ]),
    check('twilio', [
      ['TWILIO_ACCOUNT_SID', cfg.twilioAccountSid],
      ['TWILIO_AUTH_TOKEN', cfg.twilioAuthToken],
      ['TWILIO_PROXY_SERVICE_SID', cfg.twilioProxyServiceSid],
      ['TWILIO_FROM_NUMBER', cfg.twilioFromNumber],
    ]),
    check('s3', [
      ['S3_BUCKET_NAME', cfg.s3BucketName],
      ['S3_ACCESS_KEY_ID', cfg.s3AccessKeyId],
      ['S3_SECRET_ACCESS_KEY', cfg.s3SecretAccessKey],
    ]),
    check(
      'push',
      [
        ['FCM_PROJECT_ID', cfg.fcmProjectId],
        ['FCM_CLIENT_EMAIL', cfg.fcmClientEmail],
        ['FCM_PRIVATE_KEY', cfg.fcmPrivateKey],
        ['APNS_KEY_ID', cfg.apnsKeyId],
        ['APNS_TEAM_ID', cfg.apnsTeamId],
        ['APNS_PRIVATE_KEY', cfg.apnsPrivateKey],
      ],
      true
    ),
    check(
      'email',
      [
        ['SENDGRID_API_KEY', cfg.sendgridApiKey],
        ['SMTP_URL', cfg.smtpUrl],
      ],
      true
    ),
    check('sos', [
      ['SOS_DISPATCH_WEBHOOK_URL', cfg.sosDispatchWebhookUrl],
      ['SOS_API_KEY', cfg.sosApiKey],
    ]),
    check(
      'oauth',
      [
        ['OAUTH_GOOGLE_CLIENT_ID', cfg.oauthGoogleClientId],
        ['OAUTH_GOOGLE_CLIENT_SECRET', cfg.oauthGoogleClientSecret],
        ['OAUTH_APPLE_CLIENT_ID', cfg.oauthAppleClientId],
        ['OAUTH_APPLE_PRIVATE_KEY', cfg.oauthApplePrivateKey],
      ],
      true
    ),
    check('sentry', [['SENTRY_DSN', cfg.sentryDsn]]),
  ];

  const liveCount = providers.filter((p) => p.status === 'live').length;
  const mode = liveCount === 0 ? 'sandbox' : liveCount === providers.length ? 'live' : 'hybrid';

  return { mode, providers };
}

export const env = loadEnv();
