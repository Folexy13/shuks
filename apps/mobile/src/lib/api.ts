import { loadMobileSession } from './secure-store';

declare const process: { env?: Record<string, string | undefined> } | undefined;
const API_BASE = (process?.env?.EXPO_PUBLIC_API_URL || 'http://localhost:4000').replace(/\/$/, '');

export function formatMoney(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

export async function mobileApiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const session = await loadMobileSession();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((init.headers as Record<string, string>) || {}),
  };
  if (session?.accessToken) {
    headers.Authorization = `Bearer ${session.accessToken}`;
    headers['X-Access-Token'] = session.accessToken;
  }

  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg =
      (data as { error?: { message?: string } }).error?.message || `HTTP ${res.status}`;
    throw new Error(msg);
  }
  return data as T;
}
