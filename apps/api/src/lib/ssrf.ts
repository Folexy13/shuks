import dns from 'node:dns/promises';
import net from 'node:net';
import crypto from 'node:crypto';
import { env } from '../config/env.js';

function isPrivateOrReservedIpv4(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 10) return true; // RFC1918
  if (a === 127) return true; // loopback
  if (a === 0) return true; // current network
  if (a === 169 && b === 254) return true; // link-local / cloud metadata (169.254.169.254)
  if (a === 172 && b >= 16 && b <= 31) return true; // RFC1918
  if (a === 192 && b === 168) return true; // RFC1918
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  if (a >= 224) return true; // multicast/reserved
  return false;
}

function isPrivateOrReservedIpv6(ip: string): boolean {
  const normalized = ip.toLowerCase();
  if (normalized === '::1' || normalized === '::') return true;
  if (normalized.startsWith('fc') || normalized.startsWith('fd')) return true; // ULA
  if (normalized.startsWith('fe80') || normalized.startsWith('fe9') || normalized.startsWith('fea') || normalized.startsWith('feb')) {
    return true; // link-local
  }
  if (normalized.startsWith('::ffff:')) {
    const mappedV4 = normalized.slice('::ffff:'.length);
    if (net.isIPv4(mappedV4)) return isPrivateOrReservedIpv4(mappedV4);
  }
  return false;
}

export function isBlockedIp(ip: string): boolean {
  const version = net.isIP(ip);
  if (version === 4) return isPrivateOrReservedIpv4(ip);
  if (version === 6) return isPrivateOrReservedIpv6(ip);
  return true;
}

export interface SsrfValidationResult {
  allowed: boolean;
  reason?: string;
  url?: URL;
}

export async function validateOutboundWebhookUrl(
  rawUrl: string,
  allowedHosts: string[] = env.sosAllowedHosts,
  resolver: (host: string) => Promise<Array<{ address: string }>> = (host) =>
    dns.lookup(host, { all: true })
): Promise<SsrfValidationResult> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { allowed: false, reason: 'Invalid webhook URL syntax' };
  }

  if (parsed.protocol !== 'https:') {
    return { allowed: false, reason: 'Only HTTPS outbound webhook URLs are permitted' };
  }

  if (parsed.username || parsed.password) {
    return { allowed: false, reason: 'Embedded credentials in webhook URL are forbidden' };
  }

  const hostname = parsed.hostname.toLowerCase();
  if (hostname === 'localhost' || hostname.endsWith('.local') || hostname.endsWith('.internal')) {
    return { allowed: false, reason: 'Internal/localhost hostnames are blocked' };
  }

  if (allowedHosts.length > 0 && !allowedHosts.includes(hostname)) {
    return { allowed: false, reason: `Host ${hostname} is not in SOS_ALLOWED_HOSTS allowlist` };
  }

  if (net.isIP(hostname) !== 0) {
    if (isBlockedIp(hostname)) {
      return { allowed: false, reason: 'Private, loopback, or metadata IP addresses are blocked' };
    }
    return { allowed: true, url: parsed };
  }

  try {
    const records = await resolver(hostname);
    if (records.length === 0) {
      return { allowed: false, reason: 'DNS resolution returned no addresses' };
    }
    for (const rec of records) {
      if (isBlockedIp(rec.address)) {
        return {
          allowed: false,
          reason: `Resolved address for ${hostname} is in a blocked private/reserved range`,
        };
      }
    }
    return { allowed: true, url: parsed };
  } catch {
    return { allowed: false, reason: 'DNS lookup failed for outbound webhook host' };
  }
}

export function signWebhookPayload(body: string, timestampSec: number, secret = env.sosWebhookSigningSecret): string {
  return crypto
    .createHmac('sha256', secret)
    .update(`${timestampSec}.${body}`)
    .digest('hex');
}

export async function dispatchGuardedSosWebhook(payload: Record<string, unknown>): Promise<{
  dispatched: boolean;
  reason?: string;
}> {
  if (!env.sosDispatchWebhookUrl) {
    return { dispatched: false, reason: 'SOS_DISPATCH_WEBHOOK_URL not configured (sandbox mode)' };
  }

  const check = await validateOutboundWebhookUrl(env.sosDispatchWebhookUrl);
  if (!check.allowed || !check.url) {
    return { dispatched: false, reason: check.reason };
  }

  const body = JSON.stringify(payload);
  const timestamp = Math.floor(Date.now() / 1000);
  const signature = signWebhookPayload(body, timestamp);

  try {
    const res = await fetch(check.url.toString(), {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(4000),
      headers: {
        'Content-Type': 'application/json',
        'X-Shuks-Timestamp': String(timestamp),
        'X-Shuks-Signature': `v1=${signature}`,
        ...(env.sosApiKey ? { 'X-API-Key': env.sosApiKey } : {}),
      },
      body,
    });
    return { dispatched: res.ok, reason: res.ok ? undefined : `HTTP ${res.status}` };
  } catch (err) {
    return {
      dispatched: false,
      reason: err instanceof Error ? err.message : 'Outbound SOS webhook request failed',
    };
  }
}
