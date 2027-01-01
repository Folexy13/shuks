import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import { env } from './config/env.js';
import { systemRouter } from './routes/system.js';
import { authRouter } from './routes/auth.js';
import { placesRouter } from './routes/places.js';
import { tripsRouter } from './routes/trips.js';
import { safetyRouter } from './routes/safety.js';
import { paymentsRouter, stripeWebhookHandler } from './routes/payments.js';
import { driversRouter } from './routes/drivers.js';
import { operatorRouter } from './routes/operator.js';
import {
  errorHandler,
  rejectRawPciMiddleware,
  requestContextMiddleware,
} from './middleware/security.js';

export function createApp() {
  const app = express();

  app.set('trust proxy', 1);

  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'", "'unsafe-inline'"],
          imgSrc: ["'self'", 'data:', 'https:'],
          connectSrc: ["'self'", ...env.corsAllowedOrigins],
        },
      },
      hsts: env.isProduction ? { maxAge: 31536000, includeSubDomains: true } : false,
    })
  );

  app.use(
    cors({
      origin(origin, callback) {
        if (!origin) {
          callback(null, true);
          return;
        }
        if (env.corsAllowedOrigins.includes(origin) || !env.isProduction) {
          callback(null, true);
          return;
        }
        callback(new Error(`Origin ${origin} not allowed by CORS policy`));
      },
      credentials: true,
      methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization', 'X-Access-Token', 'X-CSRF-Token', 'X-Request-Id'],
    })
  );

  app.use(cookieParser());
  app.use(requestContextMiddleware);

  // API-18 MUST receive raw unparsed Buffer before express.json() for strict Stripe HMAC verification
  app.post(
    '/api/v1/payments/webhook',
    express.raw({ type: 'application/json', limit: '1mb' }),
    stripeWebhookHandler
  );

  // Standard JSON parser (7.5mb ceiling to accommodate 5MB base64 KYC uploads cleanly)
  app.use(express.json({ limit: '8mb' }));
  app.use(rejectRawPciMiddleware);

  app.use('/api/v1', systemRouter);
  app.use('/api/v1/auth', authRouter);
  app.use('/api/v1/places', placesRouter);
  app.use('/api/v1/trips', tripsRouter);
  app.use('/api/v1/safety', safetyRouter);
  app.use('/api/v1/payments', paymentsRouter);
  app.use('/api/v1/drivers', driversRouter);
  app.use('/api/v1/operator', operatorRouter);

  app.use((_req, res) => {
    res.status(404).json({
      error: { code: 'NOT_FOUND', message: 'API endpoint not found' },
    });
  });

  app.use(errorHandler);

  return app;
}
