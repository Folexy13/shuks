import pino from 'pino';
import { env } from '../config/env.js';

export const logger = pino({
  level: env.nodeEnv === 'test' ? 'silent' : 'info',
  base: { service: 'shuks-api', env: env.nodeEnv },
  redact: {
    paths: [
      'req.headers.authorization',
      'req.headers.cookie',
      'req.headers["x-access-token"]',
      'req.headers["x-csrf-token"]',
      'password',
      'token',
      'accessToken',
      'refreshToken',
      'code',
      'phone',
      'email',
      'lat',
      'lng',
      'pickupLat',
      'pickupLng',
      'dropoffLat',
      'dropoffLng',
      'contentBase64',
      '*.authorization',
      '*.phone',
      '*.email',
      '*.token',
      '*.lat',
      '*.lng',
    ],
    censor: '[REDACTED]',
  },
});
