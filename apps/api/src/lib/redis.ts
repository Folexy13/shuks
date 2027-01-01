import { Redis } from 'ioredis';
import { env } from '../config/env.js';
import { logger } from './logger.js';

export interface DriverGeoRecord {
  driverId: string;
  userId: string;
  lat: number;
  lng: number;
  heading: number;
  vehicleTier: string;
  onlineStatus: 'ONLINE' | 'OFFLINE' | 'ON_TRIP';
  updatedAt: number;
}

class GeoAndCacheService {
  private client: Redis | null = null;
  private connected = false;
  private memDrivers = new Map<string, DriverGeoRecord>();
  private memRevokedJti = new Map<string, number>();

  async init(): Promise<void> {
    if (!env.redisUrl || env.nodeEnv === 'test') {
      this.connected = false;
      return;
    }
    try {
      this.client = new Redis(env.redisUrl, {
        maxRetriesPerRequest: 1,
        connectTimeout: 2000,
        lazyConnect: true,
      });
      this.client.on('error', () => {
        this.connected = false;
      });
      await this.client.connect();
      await this.client.ping();
      this.connected = true;
    } catch {
      this.connected = false;
      this.client?.disconnect();
      this.client = null;
      logger.warn('Redis unavailable; using in-memory geospatial and revocation store');
    }
  }

  async status(): Promise<'up' | 'sandbox'> {
    if (!this.client || !this.connected) return 'sandbox';
    try {
      const pong = await this.client.ping();
      return pong === 'PONG' ? 'up' : 'sandbox';
    } catch {
      return 'sandbox';
    }
  }

  async upsertDriverLocation(record: DriverGeoRecord): Promise<void> {
    if (record.onlineStatus === 'OFFLINE') {
      this.memDrivers.delete(record.driverId);
      if (this.client && this.connected) {
        await this.client.zrem('shuks:drivers:geo', record.driverId).catch(() => {});
        await this.client.hdel('shuks:drivers:meta', record.driverId).catch(() => {});
      }
      return;
    }

    this.memDrivers.set(record.driverId, record);
    if (this.client && this.connected) {
      await this.client
        .geoadd('shuks:drivers:geo', record.lng, record.lat, record.driverId)
        .catch(() => {});
      await this.client
        .hset('shuks:drivers:meta', record.driverId, JSON.stringify(record))
        .catch(() => {});
    }
  }

  async getOnlineDrivers(): Promise<DriverGeoRecord[]> {
    if (this.client && this.connected) {
      try {
        const raw = await this.client.hvals('shuks:drivers:meta');
        if (raw.length > 0) {
          return raw.map((r) => JSON.parse(r) as DriverGeoRecord);
        }
      } catch {
        // fall back to in-memory
      }
    }
    return Array.from(this.memDrivers.values());
  }

  async revokeTokenJti(jti: string, ttlSeconds = 3600): Promise<void> {
    const expiresAt = Date.now() + ttlSeconds * 1000;
    this.memRevokedJti.set(jti, expiresAt);
    if (this.client && this.connected) {
      await this.client.set(`shuks:revoked:${jti}`, '1', 'EX', ttlSeconds).catch(() => {});
    }
  }

  async isTokenJtiRevoked(jti: string): Promise<boolean> {
    const memExp = this.memRevokedJti.get(jti);
    if (memExp && memExp > Date.now()) return true;
    if (this.client && this.connected) {
      try {
        const val = await this.client.get(`shuks:revoked:${jti}`);
        if (val === '1') return true;
      } catch {
        // fall through
      }
    }
    return false;
  }

  async close(): Promise<void> {
    if (this.client) {
      await this.client.quit().catch(() => {});
      this.client = null;
      this.connected = false;
    }
  }
}

export const geoCache = new GeoAndCacheService();
