import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowLeft, Car, KeyRound, Mail, Phone, Radar, ShieldCheck, User } from 'lucide-react';
import { apiFetch, saveStoredSession, type AuthSession } from '../lib/api';
import { Badge, Button, Card, ErrorBanner, Input, ShuksLogo } from '../components/ui';

export function AuthPage({ onAuthChange }: { onAuthChange: (s: AuthSession | null) => void }) {
  const navigate = useNavigate();
  const [channel, setChannel] = useState<'email' | 'phone'>('email');
  const [identifier, setIdentifier] = useState('martin@shuks.app');
  const [role, setRole] = useState<'PASSENGER' | 'DRIVER'>('PASSENGER');
  const [challengeId, setChallengeId] = useState<string | null>(null);
  const [sandboxHint, setSandboxHint] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const routeForRole = (userRole: AuthSession['user']['role']) => {
    if (userRole === 'OPERATOR' || userRole === 'ADMIN') return '/ops';
    if (userRole === 'DRIVER') return '/driver';
    return '/ride';
  };

  const handleRequestOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await apiFetch<{
        challengeId: string;
        expiresInSeconds: number;
        sandboxHint?: string;
      }>('/api/v1/auth/otp/request', {
        method: 'POST',
        body: JSON.stringify({ channel, identifier, role }),
      });
      setChallengeId(res.challengeId);
      setSandboxHint(res.sandboxHint ?? null);
      if (res.sandboxHint) setCode(res.sandboxHint);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to send verification code');
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!challengeId) return;
    setError(null);
    setLoading(true);
    try {
      const session = await apiFetch<AuthSession>('/api/v1/auth/otp/verify', {
        method: 'POST',
        body: JSON.stringify({ challengeId, code, clientType: 'web' }),
      });
      saveStoredSession(session);
      onAuthChange(session);
      navigate(routeForRole(session.user.role));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Verification failed');
    } finally {
      setLoading(false);
    }
  };

  const handleSandboxDemoLogin = async (email: string, loginRole: 'PASSENGER' | 'DRIVER') => {
    setError(null);
    setLoading(true);
    try {
      const req = await apiFetch<{ challengeId: string; sandboxHint?: string }>(
        '/api/v1/auth/otp/request',
        {
          method: 'POST',
          body: JSON.stringify({ channel: 'email', identifier: email, role: loginRole }),
        }
      );
      if (!req.sandboxHint) {
        setChallengeId(req.challengeId);
        setIdentifier(email);
        setError('Production mode active: check your email for the 6-digit verification code.');
        return;
      }
      const session = await apiFetch<AuthSession>('/api/v1/auth/otp/verify', {
        method: 'POST',
        body: JSON.stringify({
          challengeId: req.challengeId,
          code: req.sandboxHint,
          clientType: 'web',
        }),
      });
      saveStoredSession(session);
      onAuthChange(session);
      navigate(routeForRole(session.user.role));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Demo sign-in failed');
    } finally {
      setLoading(false);
    }
  };

  const handleOAuth = async (provider: 'google' | 'apple') => {
    setError(null);
    setLoading(true);
    try {
      const session = await apiFetch<AuthSession>('/api/v1/auth/oauth', {
        method: 'POST',
        body: JSON.stringify({
          provider,
          idToken: `sandbox_${identifier || 'rider@shuks.app'}`,
          role,
          clientType: 'web',
        }),
      });
      saveStoredSession(session);
      onAuthChange(session);
      navigate(routeForRole(session.user.role));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'OAuth login failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="grid min-h-screen lg:grid-cols-12">
      {/* Left Brand Showcase Panel */}
      <aside className="relative hidden flex-col justify-between bg-shuks-obsidian p-10 text-white lg:col-span-5 lg:flex">
        <div>
          <Link to="/">
            <ShuksLogo light />
          </Link>
          <div className="mt-14 space-y-4">
            <Badge tone="gold">Enterprise Mobility Security</Badge>
            <h1 className="text-3xl font-extrabold leading-tight tracking-tight">
              Zero-friction sign-in for riders, drivers, and dispatch leads.
            </h1>
            <p className="text-sm leading-relaxed text-neutral-300">
              Protected by rotating HttpOnly refresh tokens, double-submit CSRF validation, strict
              4-role RBAC isolation, and PCI-DSS SAQ-A tokenized checkout.
            </p>
          </div>
        </div>

        <div className="space-y-4 rounded-2xl border border-white/10 bg-white/5 p-5">
          <div className="flex items-center gap-2.5 text-sm font-bold text-shuks-gold">
            <ShieldCheck className="h-4 w-4" />
            Security-by-Design Guarantees
          </div>
          <ul className="space-y-2 text-xs text-neutral-300">
            <li>• AES-256-GCM encrypted KYC vault &amp; PII redaction</li>
            <li>• Masked Twilio Proxy phone relay (zero exposed numbers)</li>
            <li>• Immutable audit trail for every operator override &amp; SOS event</li>
          </ul>
        </div>
      </aside>

      {/* Right Interactive Auth Form */}
      <main className="flex flex-col justify-center bg-shuks-parchment px-4 py-10 sm:px-8 lg:col-span-7">
        <div className="mx-auto w-full max-w-md space-y-6">
          <div className="flex items-center justify-between">
            <Link
              to="/"
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-neutral-600 hover:text-shuks-obsidian"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Back to Shuks
            </Link>
            <div className="lg:hidden">
              <ShuksLogo />
            </div>
          </div>

          <Card className="p-6 sm:p-8">
            <h2 className="text-2xl font-extrabold tracking-tight text-shuks-obsidian">
              Sign in to Shuks
            </h2>
            <p className="mt-1 text-sm text-neutral-600">
              Enter your email or phone to receive a one-time verification code.
            </p>

            {error && (
              <div className="mt-4">
                <ErrorBanner message={error} />
              </div>
            )}

            {/* Quick Role Sandbox Launchers */}
            <div className="mt-5 rounded-2xl border border-amber-200/80 bg-amber-50/70 p-3.5">
              <p className="text-xs font-bold text-amber-950">
                Instant Sandbox Role Access (Seeded Demo Accounts)
              </p>
              <div className="mt-2.5 grid grid-cols-3 gap-2">
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => handleSandboxDemoLogin('martin@shuks.app', 'PASSENGER')}
                  className="flex flex-col items-center gap-1 rounded-xl border border-amber-200 bg-white px-2 py-2.5 text-xs font-bold text-shuks-obsidian hover:bg-shuks-gold/20"
                >
                  <User className="h-4 w-4 text-amber-700" />
                  Passenger
                </button>
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => handleSandboxDemoLogin('driver.comfort@shuks.app', 'DRIVER')}
                  className="flex flex-col items-center gap-1 rounded-xl border border-amber-200 bg-white px-2 py-2.5 text-xs font-bold text-shuks-obsidian hover:bg-shuks-gold/20"
                >
                  <Car className="h-4 w-4 text-amber-700" />
                  Driver
                </button>
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => handleSandboxDemoLogin('ops@shuks.app', 'PASSENGER')}
                  className="flex flex-col items-center gap-1 rounded-xl border border-amber-200 bg-shuks-obsidian px-2 py-2.5 text-xs font-bold text-shuks-gold hover:bg-neutral-800"
                >
                  <Radar className="h-4 w-4" />
                  Ops Lead
                </button>
              </div>
            </div>

            {!challengeId ? (
              <form onSubmit={handleRequestOtp} className="mt-6 space-y-4">
                <div className="grid grid-cols-2 gap-2 rounded-xl bg-shuks-parchment p-1">
                  <button
                    type="button"
                    onClick={() => setChannel('email')}
                    className={`inline-flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-bold ${
                      channel === 'email' ? 'bg-white text-shuks-obsidian shadow-sm' : 'text-neutral-600'
                    }`}
                  >
                    <Mail className="h-3.5 w-3.5" />
                    Email OTP
                  </button>
                  <button
                    type="button"
                    onClick={() => setChannel('phone')}
                    className={`inline-flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-bold ${
                      channel === 'phone' ? 'bg-white text-shuks-obsidian shadow-sm' : 'text-neutral-600'
                    }`}
                  >
                    <Phone className="h-3.5 w-3.5" />
                    Phone SMS
                  </button>
                </div>

                <Input
                  label={channel === 'email' ? 'Email address' : 'Mobile number'}
                  type={channel === 'email' ? 'email' : 'tel'}
                  required
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  placeholder={channel === 'email' ? 'you@example.com' : '+1 415 555 0142'}
                />

                <div className="space-y-1.5">
                  <span className="block text-xs font-semibold text-neutral-700">
                    Account mode (for new accounts)
                  </span>
                  <div className="grid grid-cols-2 gap-2">
                    {(['PASSENGER', 'DRIVER'] as const).map((r) => (
                      <button
                        key={r}
                        type="button"
                        onClick={() => setRole(r)}
                        className={`rounded-xl border px-3 py-2 text-xs font-bold ${
                          role === r
                            ? 'border-shuks-obsidian bg-shuks-gold/25 text-shuks-obsidian'
                            : 'border-shuks-border bg-white text-neutral-600'
                        }`}
                      >
                        {r === 'PASSENGER' ? 'Passenger' : 'Driver Partner'}
                      </button>
                    ))}
                  </div>
                </div>

                <Button type="submit" variant="primary" className="w-full" disabled={loading}>
                  <KeyRound className="h-4 w-4" />
                  {loading ? 'Sending code...' : 'Send 6-Digit Code'}
                </Button>

                <div className="relative py-2">
                  <div className="absolute inset-0 flex items-center">
                    <span className="w-full border-t border-shuks-border" />
                  </div>
                  <div className="relative flex justify-center text-xs">
                    <span className="bg-white px-2.5 text-neutral-500">or continue with</span>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={loading}
                    onClick={() => handleOAuth('google')}
                  >
                    Google
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={loading}
                    onClick={() => handleOAuth('apple')}
                  >
                    Apple
                  </Button>
                </div>
              </form>
            ) : (
              <form onSubmit={handleVerifyOtp} className="mt-6 space-y-4">
                {sandboxHint && (
                  <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-900">
                    Sandbox OTP code:{' '}
                    <span className="font-mono font-bold tracking-widest">{sandboxHint}</span>
                  </div>
                )}
                <Input
                  label="6-Digit Verification Code"
                  inputMode="numeric"
                  maxLength={6}
                  required
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  placeholder="123456"
                  className="font-mono tracking-widest"
                />
                <div className="flex gap-2">
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => {
                      setChallengeId(null);
                      setSandboxHint(null);
                      setCode('');
                    }}
                  >
                    Back
                  </Button>
                  <Button type="submit" variant="gold" className="flex-1" disabled={loading}>
                    {loading ? 'Verifying...' : 'Verify & Continue'}
                  </Button>
                </div>
              </form>
            )}
          </Card>
        </div>
      </main>
    </div>
  );
}
