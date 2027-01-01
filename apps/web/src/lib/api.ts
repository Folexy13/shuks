const API_BASE = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '');

export interface SessionUser {
  id: string;
  role: 'PASSENGER' | 'DRIVER' | 'OPERATOR' | 'ADMIN';
  fullName: string;
}

export interface AuthSession {
  user: SessionUser;
  accessToken: string;
  refreshToken?: string;
  csrfToken?: string;
}

const SESSION_KEY = 'shuks_session_v1';

export function getStoredSession(): AuthSession | null {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as AuthSession;
  } catch {
    return null;
  }
}

export function saveStoredSession(session: AuthSession | null): void {
  if (!session) {
    localStorage.removeItem(SESSION_KEY);
    return;
  }
  localStorage.setItem(SESSION_KEY, JSON.stringify(session));
}

export class ApiClientError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export async function apiFetch<T>(
  path: string,
  options: RequestInit & { tokenOverride?: string } = {}
): Promise<T> {
  const session = getStoredSession();
  const token = options.tokenOverride ?? session?.accessToken;
  const headers = new Headers(options.headers);
  if (!headers.has('Content-Type') && options.body && !(options.body instanceof FormData)) {
    headers.set('Content-Type', 'application/json');
  }
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
    headers.set('X-Access-Token', token);
  }
  if (session?.csrfToken) {
    headers.set('X-CSRF-Token', session.csrfToken);
  }

  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers,
    credentials: 'include',
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const errObj = (data as { error?: { code?: string; message?: string } }).error;
    throw new ApiClientError(
      res.status,
      errObj?.code || 'REQUEST_FAILED',
      errObj?.message || `Request failed with HTTP ${res.status}`
    );
  }
  return data as T;
}

export function openShuksWebSocket(
  onEvent: (event: Record<string, unknown>) => void,
  channels: string[] = []
): () => void {
  const session = getStoredSession();
  if (!session?.accessToken) return () => {};

  const wsBase =
    import.meta.env.VITE_WS_URL ||
    `${window.location.protocol === 'https:' ? 'wss' : 'ws'}://${window.location.host}/ws`;

  let closed = false;
  let ws: WebSocket | null = null;
  let reconnectTimer: number | undefined;

  const connect = () => {
    if (closed) return;
    ws = new WebSocket(`${wsBase}?token=${encodeURIComponent(session.accessToken)}`);
    ws.onopen = () => {
      for (const ch of channels) {
        ws?.send(JSON.stringify({ type: 'SUBSCRIBE', channel: ch }));
      }
    };
    ws.onmessage = (msg) => {
      try {
        const parsed = JSON.parse(String(msg.data)) as Record<string, unknown>;
        onEvent(parsed);
      } catch {
        // ignore malformed frames
      }
    };
    ws.onclose = () => {
      if (!closed) {
        reconnectTimer = window.setTimeout(connect, 2500);
      }
    };
  };

  connect();

  return () => {
    closed = true;
    if (reconnectTimer) window.clearTimeout(reconnectTimer);
    ws?.close();
  };
}
