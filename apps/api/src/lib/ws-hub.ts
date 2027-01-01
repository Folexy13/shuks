import type { Server as HttpServer } from 'node:http';
import { WebSocketServer, WebSocket } from 'ws';
import type { IncomingMessage } from 'node:http';
import { verifyAccessToken, type AccessTokenPayload } from './auth-tokens.js';
import { geoCache } from './redis.js';
import { prisma } from './prisma.js';
import { logger } from './logger.js';

interface AuthedSocket {
  ws: WebSocket;
  user: AccessTokenPayload;
  channels: Set<string>;
}

class RealtimeWsHub {
  private wss: WebSocketServer | null = null;
  private clients = new Set<AuthedSocket>();

  attach(server: HttpServer): void {
    this.wss = new WebSocketServer({ server, path: '/ws' });

    this.wss.on('connection', async (ws: WebSocket, req: IncomingMessage) => {
      const token = this.extractToken(req);
      if (!token) {
        ws.close(4401, 'Authentication required');
        return;
      }

      const payload = verifyAccessToken(token);
      if (!payload) {
        ws.close(4401, 'Invalid or expired token');
        return;
      }

      if (await geoCache.isTokenJtiRevoked(payload.jti)) {
        ws.close(4401, 'Session revoked');
        return;
      }

      const client: AuthedSocket = {
        ws,
        user: payload,
        channels: new Set([`user:${payload.sub}`]),
      };

      // Passengers automatically receive anonymized nearby vehicle swarm stream
      if (payload.role === 'PASSENGER') {
        client.channels.add('nearby');
      }
      // Operators & Admins automatically receive fleet & SOS priority streams
      if (payload.role === 'OPERATOR' || payload.role === 'ADMIN') {
        client.channels.add('fleet');
        client.channels.add('sos');
      }

      this.clients.add(client);
      this.sendJson(ws, {
        type: 'CONNECTED',
        role: payload.role,
        channels: Array.from(client.channels),
        timestamp: new Date().toISOString(),
      });

      ws.on('message', async (raw) => {
        try {
          const msg = JSON.parse(raw.toString()) as { type?: string; channel?: string };
          if (msg.type === 'SUBSCRIBE' && typeof msg.channel === 'string') {
            const allowed = await this.canSubscribe(client.user, msg.channel);
            if (!allowed) {
              this.sendJson(ws, {
                type: 'ERROR',
                code: 'FORBIDDEN_CHANNEL',
                message: `Access denied to channel ${msg.channel}`,
              });
              return;
            }
            client.channels.add(msg.channel);
            this.sendJson(ws, { type: 'SUBSCRIBED', channel: msg.channel });
          } else if (msg.type === 'PING') {
            this.sendJson(ws, { type: 'PONG', timestamp: new Date().toISOString() });
          }
        } catch {
          this.sendJson(ws, { type: 'ERROR', code: 'BAD_MESSAGE', message: 'Invalid JSON message' });
        }
      });

      ws.on('close', () => {
        this.clients.delete(client);
      });
    });

    logger.info('WebSocket hub attached on /ws');
  }

  private extractToken(req: IncomingMessage): string | null {
    const authHeader = req.headers.authorization;
    if (authHeader?.startsWith('Bearer ')) {
      return authHeader.slice(7).trim();
    }
    const xToken = req.headers['x-access-token'];
    if (typeof xToken === 'string' && xToken.length > 0) {
      return xToken.trim();
    }
    const cookieHeader = req.headers.cookie;
    if (cookieHeader) {
      const match = cookieHeader.match(/(?:^|;\s*)shuks_access=([^;]+)/);
      if (match?.[1]) return decodeURIComponent(match[1]);
    }
    try {
      const parsed = new URL(req.url || '/ws', 'http://localhost');
      const queryToken = parsed.searchParams.get('token');
      if (queryToken) return queryToken;
    } catch {
      // ignore
    }
    return null;
  }

  async canSubscribe(user: AccessTokenPayload, channel: string): Promise<boolean> {
    if (channel === 'fleet' || channel === 'sos') {
      return user.role === 'OPERATOR' || user.role === 'ADMIN';
    }
    if (channel === 'nearby') {
      return true;
    }
    if (channel.startsWith('trip:')) {
      if (user.role === 'OPERATOR' || user.role === 'ADMIN') return true;
      const tripId = channel.slice('trip:'.length);
      const trip = await prisma.trip.findUnique({
        where: { id: tripId },
        select: { passengerId: true, driverId: true },
      });
      if (!trip) return false;
      return trip.passengerId === user.sub || trip.driverId === user.sub;
    }
    if (channel.startsWith('user:')) {
      return channel === `user:${user.sub}`;
    }
    return false;
  }

  broadcast(channel: string, event: Record<string, unknown>): void {
    const payload = JSON.stringify({ ...event, channel, timestamp: new Date().toISOString() });
    for (const client of this.clients) {
      if (client.ws.readyState === WebSocket.OPEN && client.channels.has(channel)) {
        client.ws.send(payload);
      }
    }
  }

  disconnectUser(userId: string): void {
    for (const client of this.clients) {
      if (client.user.sub === userId) {
        client.ws.close(4401, 'Session revoked');
        this.clients.delete(client);
      }
    }
  }

  private sendJson(ws: WebSocket, data: Record<string, unknown>): void {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(data));
    }
  }
}

export const wsHub = new RealtimeWsHub();
