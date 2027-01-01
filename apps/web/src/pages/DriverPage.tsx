import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  CheckCircle2,
  DollarSign,
  FileUp,
  LogOut,
  Navigation,
  Power,
  ShieldCheck,
} from 'lucide-react';
import { apiFetch, saveStoredSession, type AuthSession } from '../lib/api';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorBanner,
  formatCents,
  ShuksLogo,
  Skeleton,
} from '../components/ui';

interface DriverOffer {
  id: string;
  vehicleTier: string;
  pickupAddress: string;
  dropoffAddress: string;
  estimatedFareCents: number;
  surgeMultiplier: number;
}

interface EarningsPayload {
  todayNetCents: number;
  weekNetCents: number;
  connectStatus: string;
  payouts: Array<{
    id: string;
    tripId: string | null;
    grossCents: number;
    platformFeeCents: number;
    netCents: number;
    status: string;
    createdAt: string;
  }>;
}

// Valid minimal 1x1 PNG binary for Sandbox KYC upload demonstration
const SAMPLE_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

export function DriverPage({
  session,
  onLogout,
}: {
  session: AuthSession | null;
  onLogout: () => void;
}) {
  const [online, setOnline] = useState(false);
  const [kycStatus, setKycStatus] = useState('PENDING');
  const [kycDocs, setKycDocs] = useState<
    Array<{ id: string; docType: string; status: string; createdAt: string }>
  >([]);
  const [offers, setOffers] = useState<DriverOffer[]>([]);
  const [activeTrip, setActiveTrip] = useState<{
    id: string;
    status: string;
    pickupAddress: string;
    dropoffAddress: string;
    estimatedFareCents: number;
  } | null>(null);
  const [earnings, setEarnings] = useState<EarningsPayload | null>(null);
  const [docType, setDocType] = useState<'GOV_ID' | 'DRIVER_LICENSE' | 'VEHICLE_REGISTRATION' | 'INSURANCE'>('DRIVER_LICENSE');
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadDriverState = async () => {
    if (!session) return;
    setLoading(true);
    setError(null);
    try {
      const [kycRes, offersRes, earnRes, tripsRes] = await Promise.all([
        apiFetch<{
          kycStatus: string;
          onlineStatus: string;
          documents: Array<{ id: string; docType: string; status: string; createdAt: string }>;
        }>('/api/v1/drivers/kyc'),
        apiFetch<{ eligible: boolean; offers: DriverOffer[] }>('/api/v1/drivers/offers'),
        apiFetch<EarningsPayload>('/api/v1/drivers/earnings'),
        apiFetch<{
          trips: Array<{
            id: string;
            status: string;
            pickupAddress: string;
            dropoffAddress: string;
            estimatedFareCents: number;
          }>;
        }>('/api/v1/trips?limit=5'),
      ]);
      setKycStatus(kycRes.kycStatus);
      setOnline(kycRes.onlineStatus !== 'OFFLINE');
      setKycDocs(kycRes.documents);
      setOffers(offersRes.offers);
      setEarnings(earnRes);
      const current = tripsRes.trips.find((t) =>
        ['ACCEPTED', 'DRIVER_ARRIVED', 'IN_PROGRESS'].includes(t.status)
      );
      setActiveTrip(current ?? null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load Driver Companion');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadDriverState();
  }, [session?.accessToken]);

  const toggleOnline = async () => {
    setError(null);
    const next = !online;
    try {
      const res = await apiFetch<{ acknowledged: boolean; h3Cell: string }>(
        '/api/v1/drivers/location',
        {
          method: 'POST',
          body: JSON.stringify({
            onlineStatus: next ? 'ONLINE' : 'OFFLINE',
            lat: 37.779 + Math.random() * 0.008,
            lng: -122.416 + Math.random() * 0.008,
            heading: Math.floor(Math.random() * 360),
          }),
        }
      );
      setOnline(next);
      setNotice(
        next ? `You are ONLINE and streaming telemetry in ${res.h3Cell}.` : 'You are now OFFLINE.'
      );
      void loadDriverState();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to toggle status');
    }
  };

  const handleUploadKyc = async () => {
    setError(null);
    try {
      const res = await apiFetch<{ documentId: string; kycStatus: string }>('/api/v1/drivers/kyc', {
        method: 'POST',
        body: JSON.stringify({
          docType,
          fileName: `${docType.toLowerCase()}.png`,
          mimeType: 'image/png',
          contentBase64: SAMPLE_PNG_BASE64,
        }),
      });
      setKycStatus(res.kycStatus);
      setNotice(`Encrypted ${docType} uploaded with AES-256-GCM (Doc ${res.documentId.slice(0, 8)}).`);
      void loadDriverState();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'KYC upload failed');
    }
  };

  const handleTripAction = async (
    tripId: string,
    action: 'ACCEPT' | 'ARRIVED' | 'START' | 'COMPLETE'
  ) => {
    setError(null);
    try {
      await apiFetch(`/api/v1/trips/${tripId}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ action }),
      });
      setNotice(`Trip ${tripId.slice(0, 8)} updated via ${action}.`);
      void loadDriverState();
    } catch (err) {
      setError(err instanceof Error ? err.message : `Action ${action} failed`);
    }
  };

  if (!session || (session.user.role !== 'DRIVER' && session.user.role !== 'ADMIN')) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-shuks-parchment px-4">
        <Card className="max-w-md space-y-4 p-8 text-center">
          <div className="flex justify-center">
            <ShuksLogo />
          </div>
          <h1 className="text-xl font-extrabold">Driver Companion Access</h1>
          <p className="text-sm text-neutral-600">
            Sign in with a Driver account (or use the instant Driver demo button) to accept trips,
            stream GPS telemetry, and upload encrypted KYC documents.
          </p>
          <Link to="/auth" className="block">
            <Button variant="gold" className="w-full">
              Sign In as Driver
            </Button>
          </Link>
        </Card>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-shuks-parchment">
      <header className="sticky top-0 z-30 border-b border-shuks-border bg-shuks-obsidian text-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            <Link to="/">
              <ShuksLogo light />
            </Link>
            <Badge tone="gold">Driver Companion</Badge>
          </div>
          <div className="flex items-center gap-3">
            <Button variant={online ? 'gold' : 'secondary'} size="sm" onClick={toggleOnline}>
              <Power className="h-3.5 w-3.5" />
              {online ? 'Online • Streaming GPS' : 'Go Online'}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              className="text-neutral-300 hover:bg-white/10 hover:text-white"
              onClick={() => {
                saveStoredSession(null);
                onLogout();
              }}
            >
              <LogOut className="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-6">
        {error && <ErrorBanner message={error} onRetry={loadDriverState} />}
        {notice && (
          <div className="rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-bold text-emerald-900">
            {notice}
          </div>
        )}

        {/* Earnings KPI Row */}
        <div className="grid gap-4 sm:grid-cols-3">
          <Card className="p-5">
            <p className="text-xs font-bold uppercase tracking-wider text-neutral-500">
              Today Net Earnings
            </p>
            <p className="mt-2 font-mono text-2xl font-extrabold tabular-nums">
              {formatCents(earnings?.todayNetCents ?? 0)}
            </p>
          </Card>
          <Card className="p-5">
            <p className="text-xs font-bold uppercase tracking-wider text-neutral-500">
              7-Day Payouts
            </p>
            <p className="mt-2 font-mono text-2xl font-extrabold tabular-nums">
              {formatCents(earnings?.weekNetCents ?? 0)}
            </p>
          </Card>
          <Card className="p-5">
            <p className="text-xs font-bold uppercase tracking-wider text-neutral-500">
              KYC &amp; Stripe Connect
            </p>
            <div className="mt-2.5 flex items-center gap-2">
              <Badge tone={kycStatus === 'APPROVED' ? 'green' : 'gold'}>KYC: {kycStatus}</Badge>
              <Badge tone="obsidian">{earnings?.connectStatus ?? 'SANDBOX'}</Badge>
            </div>
          </Card>
        </div>

        <div className="grid gap-6 lg:grid-cols-12">
          {/* Active Trip Lifecycle & Ride Offers */}
          <div className="space-y-6 lg:col-span-7">
            {activeTrip && (
              <Card className="border-2 border-shuks-obsidian p-5">
                <div className="flex items-center justify-between">
                  <h2 className="text-base font-extrabold">Active Assigned Trip</h2>
                  <Badge tone="gold">{activeTrip.status}</Badge>
                </div>
                <div className="mt-3 space-y-1.5 text-sm">
                  <p>
                    <span className="font-bold">Pickup:</span> {activeTrip.pickupAddress}
                  </p>
                  <p>
                    <span className="font-bold">Dropoff:</span> {activeTrip.dropoffAddress}
                  </p>
                  <p className="font-mono font-bold">
                    Est. Fare: {formatCents(activeTrip.estimatedFareCents)}
                  </p>
                </div>
                <div className="mt-4 flex flex-wrap gap-2">
                  {activeTrip.status === 'ACCEPTED' && (
                    <Button variant="gold" onClick={() => void handleTripAction(activeTrip.id, 'ARRIVED')}>
                      <Navigation className="h-4 w-4" />
                      Mark Arrived
                    </Button>
                  )}
                  {(activeTrip.status === 'ACCEPTED' || activeTrip.status === 'DRIVER_ARRIVED') && (
                    <Button variant="primary" onClick={() => void handleTripAction(activeTrip.id, 'START')}>
                      Start Trip
                    </Button>
                  )}
                  {activeTrip.status === 'IN_PROGRESS' && (
                    <Button variant="gold" onClick={() => void handleTripAction(activeTrip.id, 'COMPLETE')}>
                      <CheckCircle2 className="h-4 w-4" />
                      Complete &amp; Capture Payout
                    </Button>
                  )}
                </div>
              </Card>
            )}

            <Card className="p-5">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-extrabold">Incoming Ride Offers</h2>
                <Button variant="secondary" size="sm" onClick={loadDriverState}>
                  Refresh
                </Button>
              </div>
              {loading ? (
                <div className="mt-4 space-y-2">
                  <Skeleton className="h-16" />
                  <Skeleton className="h-16" />
                </div>
              ) : offers.length === 0 ? (
                <div className="mt-4">
                  <EmptyState
                    icon={<Navigation className="h-5 w-5" />}
                    title="No open ride requests right now"
                    description={
                      kycStatus !== 'APPROVED'
                        ? 'Upload your KYC documents and await Operator approval to receive ride dispatches.'
                        : 'Stay Online to automatically receive timed ride offers from nearby riders.'
                    }
                  />
                </div>
              ) : (
                <div className="mt-4 space-y-3">
                  {offers.map((offer) => (
                    <div
                      key={offer.id}
                      className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-shuks-border bg-shuks-parchment/60 p-4"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex items-center gap-2">
                          <Badge tone="obsidian">{offer.vehicleTier}</Badge>
                          <span className="font-mono text-sm font-extrabold">
                            {formatCents(offer.estimatedFareCents)}
                          </span>
                          {offer.surgeMultiplier > 1 && (
                            <Badge tone="gold">{offer.surgeMultiplier}x surge</Badge>
                          )}
                        </div>
                        <p className="truncate text-xs font-semibold text-neutral-700">
                          {offer.pickupAddress} → {offer.dropoffAddress}
                        </p>
                      </div>
                      <Button
                        variant="gold"
                        size="sm"
                        onClick={() => void handleTripAction(offer.id, 'ACCEPT')}
                      >
                        Accept Ride
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          </div>

          {/* Encrypted KYC Onboarding Vault & Payout Ledger */}
          <div className="space-y-6 lg:col-span-5">
            <Card className="space-y-4 p-5">
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-emerald-700" />
                <h2 className="text-base font-extrabold">Encrypted KYC Vault</h2>
              </div>
              <p className="text-xs text-neutral-600">
                Documents are verified via magic-byte inspection and encrypted with AES-256-GCM
                before entering private object storage.
              </p>
              <div className="flex gap-2">
                <select
                  value={docType}
                  onChange={(e) => setDocType(e.target.value as typeof docType)}
                  className="flex-1 rounded-xl border border-shuks-border bg-white px-3 py-2 text-xs font-bold"
                >
                  <option value="GOV_ID">Government ID</option>
                  <option value="DRIVER_LICENSE">Driver License</option>
                  <option value="VEHICLE_REGISTRATION">Vehicle Registration</option>
                  <option value="INSURANCE">Auto Insurance</option>
                </select>
                <Button variant="primary" size="sm" onClick={handleUploadKyc}>
                  <FileUp className="h-3.5 w-3.5" />
                  Upload
                </Button>
              </div>
              {kycDocs.length > 0 && (
                <ul className="divide-y divide-shuks-border text-xs">
                  {kycDocs.map((d) => (
                    <li key={d.id} className="flex items-center justify-between py-2">
                      <span className="font-semibold">{d.docType}</span>
                      <Badge
                        tone={
                          d.status === 'APPROVED'
                            ? 'green'
                            : d.status === 'REJECTED'
                              ? 'red'
                              : 'gold'
                        }
                      >
                        {d.status}
                      </Badge>
                    </li>
                  ))}
                </ul>
              )}
            </Card>

            <Card className="p-5">
              <div className="flex items-center gap-2">
                <DollarSign className="h-4 w-4 text-amber-700" />
                <h2 className="text-base font-extrabold">Payout Ledger</h2>
              </div>
              {!earnings || earnings.payouts.length === 0 ? (
                <p className="mt-3 text-xs text-neutral-500">
                  Completed trips automatically credit your Stripe Connect payout ledger (80% net).
                </p>
              ) : (
                <ul className="mt-3 divide-y divide-shuks-border text-xs">
                  {earnings.payouts.slice(0, 6).map((p) => (
                    <li key={p.id} className="flex items-center justify-between py-2">
                      <div>
                        <p className="font-mono font-bold text-shuks-obsidian">
                          +{formatCents(p.netCents)}
                        </p>
                        <p className="text-[11px] text-neutral-500">
                          Gross {formatCents(p.grossCents)} • Fee {formatCents(p.platformFeeCents)}
                        </p>
                      </div>
                      <Badge tone="green">{p.status}</Badge>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>
        </div>
      </main>
    </div>
  );
}
