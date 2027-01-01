import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Calendar,
  Car,
  ChevronDown,
  ChevronUp,
  Home,
  LogOut,
  MapPin,
  MessageSquare,
  PhoneCall,
  Plus,
  Search,
  Share2,
  ShieldAlert,
  Star,
  Wallet,
  Briefcase,
} from 'lucide-react';
import {
  apiFetch,
  openShuksWebSocket,
  saveStoredSession,
  type AuthSession,
} from '../lib/api';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorBanner,
  formatCents,
  Input,
  ShuksLogo,
  Skeleton,
} from '../components/ui';
import { LiveVectorMap, type MapVehicle } from '../components/LiveVectorMap';

interface PlaceSuggestion {
  placeId: string;
  title: string;
  address: string;
  lat: number;
  lng: number;
}

interface SavedPlace {
  id: string;
  label: 'HOME' | 'WORK' | 'CUSTOM';
  address: string;
  lat: number;
  lng: number;
}

interface TierQuote {
  tier: 'SHUKS_GO' | 'SHUKS_COMFORT' | 'SHUKS_XL';
  etaMinutes: number;
  capacity: number;
  totalCents: number;
  currency: string;
  breakdown: {
    baseCents: number;
    distanceCents: number;
    timeCents: number;
    surgeMultiplier: number;
    tollsCents: number;
    taxCents: number;
    discountCents: number;
  };
}

interface TripDetail {
  id: string;
  status: string;
  vehicleTier: 'SHUKS_GO' | 'SHUKS_COMFORT' | 'SHUKS_XL';
  pickup: { address: string; lat: number; lng: number };
  dropoff: { address: string; lat: number; lng: number };
  driver: {
    id: string;
    displayName: string;
    rating: number;
    lat: number | null;
    lng: number | null;
    vehicle: { make: string; model: string; color: string; plate: string };
    maskedContactAvailable: boolean;
  } | null;
  fare: {
    estimatedFareCents: number;
    finalFareCents: number | null;
    discountCents: number;
    tipCents: number;
  };
  receiptUrl: string | null;
}

const DEFAULT_PICKUP = {
  address: 'Civic Center Plaza, San Francisco, CA',
  lat: 37.7749,
  lng: -122.4194,
};

const TIER_LABELS: Record<TierQuote['tier'], string> = {
  SHUKS_GO: 'ShuksGo',
  SHUKS_COMFORT: 'ShuksComfort',
  SHUKS_XL: 'ShuksXL',
};

const INITIAL_SWARM: MapVehicle[] = [
  { id: 'sw1', label: 'ShuksGo', tier: 'SHUKS_GO', lat: 37.779, lng: -122.415, heading: 55 },
  { id: 'sw2', label: 'ShuksComfort', tier: 'SHUKS_COMFORT', lat: 37.772, lng: -122.423, heading: 145 },
  { id: 'sw3', label: 'ShuksXL', tier: 'SHUKS_XL', lat: 37.784, lng: -122.404, heading: 230 },
];

export function PassengerPage({
  session,
  onLogout,
}: {
  session: AuthSession | null;
  onLogout: () => void;
}) {
  const [query, setQuery] = useState('');
  const [suggestions, setSuggestions] = useState<PlaceSuggestion[]>([]);
  const [savedPlaces, setSavedPlaces] = useState<SavedPlace[]>([]);
  const [selectedDropoff, setSelectedDropoff] = useState<{
    address: string;
    lat: number;
    lng: number;
  } | null>(null);
  const [waypoints, setWaypoints] = useState<Array<{ address: string; lat: number; lng: number }>>([]);
  const [scheduledAt, setScheduledAt] = useState('');
  const [promoCode, setPromoCode] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<'STRIPE' | 'WALLET'>('STRIPE');

  const [estimate, setEstimate] = useState<{
    distanceKm: number;
    durationMin: number;
    tiers: TierQuote[];
    promoApplied: { code: string; valid: boolean };
  } | null>(null);
  const [selectedTier, setSelectedTier] = useState<TierQuote['tier']>('SHUKS_COMFORT');
  const [expandedBreakdown, setExpandedBreakdown] = useState(false);

  const [activeTrip, setActiveTrip] = useState<TripDetail | null>(null);
  const [tripHistory, setTripHistory] = useState<
    Array<{ id: string; status: string; dropoffAddress: string; estimatedFareCents: number; createdAt: string }>
  >([]);
  const [walletBalanceCents, setWalletBalanceCents] = useState(0);
  const [swarm, setSwarm] = useState<MapVehicle[]>(INITIAL_SWARM);

  const [chatBody, setChatBody] = useState('');
  const [messages, setMessages] = useState<Array<{ id: string; senderName: string; body: string }>>([]);
  const [maskedNumber, setMaskedNumber] = useState<string | null>(null);
  const [shareUrl, setShareUrl] = useState<string | null>(null);
  const [sosNotice, setSosNotice] = useState<string | null>(null);
  const [ratingScore, setRatingScore] = useState(5);
  const [tipCents, setTipCents] = useState(300);
  const [ratedNotice, setRatedNotice] = useState<string | null>(null);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadInitial = async () => {
    if (!session) return;
    setLoading(true);
    setError(null);
    try {
      const [placesRes, walletRes, tripsRes] = await Promise.all([
        apiFetch<{ suggestions: PlaceSuggestion[]; savedPlaces: SavedPlace[] }>(
          '/api/v1/places/autocomplete?q='
        ),
        apiFetch<{ balanceCents: number }>('/api/v1/payments/wallet'),
        apiFetch<{
          trips: Array<{
            id: string;
            status: string;
            dropoffAddress: string;
            estimatedFareCents: number;
            createdAt: string;
          }>;
        }>('/api/v1/trips?limit=8'),
      ]);
      setSuggestions(placesRes.suggestions);
      setSavedPlaces(placesRes.savedPlaces);
      setWalletBalanceCents(walletRes.balanceCents);
      setTripHistory(tripsRes.trips);

      const running = tripsRes.trips.find((t) =>
        ['REQUESTED', 'OFFERED', 'ACCEPTED', 'DRIVER_ARRIVED', 'IN_PROGRESS', 'SCHEDULED'].includes(
          t.status
        )
      );
      if (running) {
        const detail = await apiFetch<{ trip: TripDetail }>(`/api/v1/trips/${running.id}`);
        setActiveTrip(detail.trip);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load passenger workspace');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadInitial();
  }, [session?.accessToken]);

  useEffect(() => {
    if (!session) return;
    const channels = activeTrip ? [`trip:${activeTrip.id}`] : [];
    const close = openShuksWebSocket((evt) => {
      if (evt.type === 'VEHICLE_SWARM_TICK' && typeof evt.lat === 'number' && typeof evt.lng === 'number') {
        const id = String(evt.markerId);
        setSwarm((prev) => {
          const next = prev.filter((v) => v.id !== id);
          next.push({
            id,
            label: String(evt.tier || 'SHUKS_GO'),
            tier: (evt.tier as MapVehicle['tier']) || 'SHUKS_GO',
            lat: evt.lat as number,
            lng: evt.lng as number,
            heading: Number(evt.heading || 0),
          });
          return next;
        });
      }
      if (evt.type === 'TRIP_STATUS_UPDATED' && activeTrip && evt.tripId === activeTrip.id) {
        void apiFetch<{ trip: TripDetail }>(`/api/v1/trips/${activeTrip.id}`).then((d) =>
          setActiveTrip(d.trip)
        );
      }
      if (evt.type === 'TRIP_CHAT_MESSAGE' && activeTrip && evt.tripId === activeTrip.id) {
        setMessages((prev) => [
          ...prev,
          { id: String(evt.messageId), senderName: String(evt.senderRole), body: String(evt.body) },
        ]);
      }
    }, channels);
    return close;
  }, [session?.accessToken, activeTrip?.id]);

  const handleSearch = async (val: string) => {
    setQuery(val);
    if (!session) return;
    try {
      const res = await apiFetch<{ suggestions: PlaceSuggestion[]; savedPlaces: SavedPlace[] }>(
        `/api/v1/places/autocomplete?q=${encodeURIComponent(val)}&lat=${DEFAULT_PICKUP.lat}&lng=${DEFAULT_PICKUP.lng}`
      );
      setSuggestions(res.suggestions);
    } catch {
      // keep existing suggestions
    }
  };

  const fetchEstimate = async (
    dropoff: { address: string; lat: number; lng: number },
    promoOverride?: string
  ) => {
    setError(null);
    setSelectedDropoff(dropoff);
    try {
      const res = await apiFetch<{
        distanceKm: number;
        durationMin: number;
        tiers: TierQuote[];
        promoApplied: { code: string; valid: boolean };
      }>('/api/v1/trips/estimate', {
        method: 'POST',
        body: JSON.stringify({
          pickup: DEFAULT_PICKUP,
          dropoff,
          waypoints,
          promoCode: (promoOverride ?? promoCode).trim() || undefined,
        }),
      });
      setEstimate(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to estimate fare');
    }
  };

  const handleBookRide = async () => {
    if (!selectedDropoff) return;
    setError(null);
    setLoading(true);
    try {
      const created = await apiFetch<{ trip: { id: string } }>('/api/v1/trips', {
        method: 'POST',
        body: JSON.stringify({
          vehicleTier: selectedTier,
          pickup: DEFAULT_PICKUP,
          dropoff: selectedDropoff,
          waypoints,
          scheduledAt: scheduledAt ? new Date(scheduledAt).toISOString() : undefined,
          promoCode: promoCode.trim() || undefined,
          paymentMethod,
          paymentMethodId: paymentMethod === 'STRIPE' ? 'pm_card_visa' : undefined,
        }),
      });
      const detail = await apiFetch<{ trip: TripDetail }>(`/api/v1/trips/${created.trip.id}`);
      setActiveTrip(detail.trip);
      setEstimate(null);
      setRatedNotice(null);
      void loadInitial();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Booking failed');
    } finally {
      setLoading(false);
    }
  };

  const handleWalletTopUp = async () => {
    setError(null);
    try {
      await apiFetch('/api/v1/payments/intent', {
        method: 'POST',
        body: JSON.stringify({ type: 'WALLET_TOPUP', amountCents: 2500, paymentMethodId: 'pm_card_visa' }),
      });
      const w = await apiFetch<{ balanceCents: number }>('/api/v1/payments/wallet');
      setWalletBalanceCents(w.balanceCents);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Wallet top-up failed');
    }
  };

  const handleSendChat = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeTrip || !chatBody.trim()) return;
    try {
      const res = await apiFetch<{ messageId: string }>(`/api/v1/trips/${activeTrip.id}/chat`, {
        method: 'POST',
        body: JSON.stringify({ mode: 'CHAT', body: chatBody.trim() }),
      });
      setMessages((prev) => [
        ...prev,
        { id: res.messageId, senderName: 'You', body: chatBody.trim() },
      ]);
      setChatBody('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to send chat');
    }
  };

  const handleMaskedCall = async () => {
    if (!activeTrip) return;
    try {
      const res = await apiFetch<{ maskedProxyNumber: string }>(
        `/api/v1/trips/${activeTrip.id}/chat`,
        {
          method: 'POST',
          body: JSON.stringify({ mode: 'MASKED_CALL' }),
        }
      );
      setMaskedNumber(res.maskedProxyNumber);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to provision masked relay');
    }
  };

  const handleShareLive = async () => {
    if (!activeTrip) return;
    try {
      const res = await apiFetch<{ shareUrl: string }>('/api/v1/safety/share', {
        method: 'POST',
        body: JSON.stringify({ tripId: activeTrip.id, expiresInMinutes: 120 }),
      });
      setShareUrl(res.shareUrl);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create live tracking link');
    }
  };

  const handleTriggerSos = async () => {
    if (!activeTrip) return;
    try {
      const res = await apiFetch<{ alertId: string; status: string }>('/api/v1/safety/sos', {
        method: 'POST',
        body: JSON.stringify({
          tripId: activeTrip.id,
          lat: activeTrip.pickup.lat,
          lng: activeTrip.pickup.lng,
          notes: 'Passenger pressed Safety Shield SOS button',
        }),
      });
      setSosNotice(`Priority SOS Alert ${res.alertId.slice(0, 8)} raised with Command Center.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'SOS failed');
    }
  };

  const handleRateTrip = async () => {
    if (!activeTrip) return;
    try {
      const res = await apiFetch<{ ratingId: string; tipCapturedCents: number }>(
        `/api/v1/trips/${activeTrip.id}/rating`,
        {
          method: 'POST',
          body: JSON.stringify({ score: ratingScore, tipCents, comment: 'Smooth Shuks ride!' }),
        }
      );
      setRatedNotice(
        `Thanks for rating ${ratingScore}★! Tip captured: ${formatCents(res.tipCapturedCents)}.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to submit rating');
    }
  };

  const handleCancelTrip = async () => {
    if (!activeTrip) return;
    try {
      await apiFetch(`/api/v1/trips/${activeTrip.id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ action: 'CANCEL', reason: 'Rider cancelled from app' }),
      });
      setActiveTrip(null);
      void loadInitial();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to cancel trip');
    }
  };

  if (!session) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-shuks-parchment px-4">
        <Card className="max-w-md space-y-4 p-8 text-center">
          <div className="flex justify-center">
            <ShuksLogo />
          </div>
          <h1 className="text-xl font-extrabold">Sign in to book a Shuks ride</h1>
          <p className="text-sm text-neutral-600">
            Access live nearby vehicles, 3-tap booking, upfront fare breakdowns, and Safety Shield.
          </p>
          <Link to="/auth" className="block">
            <Button variant="gold" className="w-full">
              Continue to Sign In
            </Button>
          </Link>
        </Card>
      </div>
    );
  }

  const activeTierQuote = estimate?.tiers.find((t) => t.tier === selectedTier);

  return (
    <div className="min-h-screen bg-shuks-parchment">
      <header className="sticky top-0 z-30 border-b border-shuks-border bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-7xl items-center justify-between px-4 py-3 sm:px-6">
          <div className="flex items-center gap-4">
            <Link to="/">
              <ShuksLogo />
            </Link>
            <Badge tone="gold">Passenger App</Badge>
          </div>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={handleWalletTopUp}
              className="inline-flex items-center gap-1.5 rounded-xl border border-shuks-border bg-shuks-parchment px-3 py-1.5 text-xs font-bold text-shuks-obsidian hover:bg-shuks-gold/25"
              title="Click to top up $25 via tokenized Stripe intent"
            >
              <Wallet className="h-3.5 w-3.5 text-amber-700" />
              <span className="font-mono tabular-nums">{formatCents(walletBalanceCents)}</span>
              <Plus className="h-3 w-3" />
            </button>
            <Link to="/driver" className="hidden text-xs font-semibold text-neutral-600 hover:text-shuks-obsidian sm:inline">
              Driver Mode
            </Link>
            {(session.user.role === 'OPERATOR' || session.user.role === 'ADMIN') && (
              <Link to="/ops" className="hidden text-xs font-semibold text-neutral-600 hover:text-shuks-obsidian sm:inline">
                Command Center
              </Link>
            )}
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                saveStoredSession(null);
                onLogout();
              }}
            >
              <LogOut className="h-3.5 w-3.5" />
              Sign out
            </Button>
          </div>
        </div>
      </header>

      <main className="mx-auto grid max-w-7xl gap-6 px-4 py-6 sm:px-6 lg:grid-cols-12">
        {/* Left Column: Booking Sheet or Active Trip Controls */}
        <section className="space-y-5 lg:col-span-5">
          {error && <ErrorBanner message={error} onRetry={loadInitial} />}

          {activeTrip ? (
            <Card className="space-y-4 p-5">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-xs font-bold uppercase tracking-wider text-neutral-500">
                    Active Ride
                  </p>
                  <h2 className="text-lg font-extrabold text-shuks-obsidian">
                    {activeTrip.status.replace('_', ' ')}
                  </h2>
                </div>
                <Badge tone="obsidian">{TIER_LABELS[activeTrip.vehicleTier]}</Badge>
              </div>

              <div className="space-y-2 rounded-xl bg-shuks-parchment p-3.5 text-xs">
                <p className="font-semibold text-neutral-700">
                  <span className="font-bold text-shuks-obsidian">Pickup:</span> {activeTrip.pickup.address}
                </p>
                <p className="font-semibold text-neutral-700">
                  <span className="font-bold text-shuks-obsidian">Dropoff:</span> {activeTrip.dropoff.address}
                </p>
                <p className="font-mono font-bold text-shuks-obsidian">
                  Fare: {formatCents(activeTrip.fare.finalFareCents ?? activeTrip.fare.estimatedFareCents)}
                </p>
              </div>

              {activeTrip.driver ? (
                <div className="flex items-center justify-between rounded-xl border border-shuks-border p-3.5">
                  <div>
                    <p className="text-sm font-bold text-shuks-obsidian">
                      {activeTrip.driver.displayName}
                    </p>
                    <p className="text-xs text-neutral-600">
                      {activeTrip.driver.vehicle.color} {activeTrip.driver.vehicle.make}{' '}
                      {activeTrip.driver.vehicle.model} •{' '}
                      <span className="font-mono font-bold">{activeTrip.driver.vehicle.plate}</span>
                    </p>
                  </div>
                  <Badge tone="gold">
                    <Star className="h-3 w-3 fill-current" />
                    {activeTrip.driver.rating.toFixed(2)}
                  </Badge>
                </div>
              ) : (
                <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs font-semibold text-amber-900">
                  Matching you with the closest KYC-verified Shuks driver...
                </div>
              )}

              {/* Safety Shield & Masked Comms Bar */}
              <div className="grid grid-cols-3 gap-2">
                <Button variant="secondary" size="sm" onClick={handleMaskedCall}>
                  <PhoneCall className="h-3.5 w-3.5" />
                  Masked Call
                </Button>
                <Button variant="secondary" size="sm" onClick={handleShareLive}>
                  <Share2 className="h-3.5 w-3.5" />
                  Share Live
                </Button>
                <Button variant="danger" size="sm" onClick={handleTriggerSos}>
                  <ShieldAlert className="h-3.5 w-3.5" />
                  SOS Shield
                </Button>
              </div>

              {maskedNumber && (
                <div className="rounded-xl bg-neutral-100 p-2.5 text-xs">
                  Twilio Proxy Masked Relay:{' '}
                  <span className="font-mono font-bold">{maskedNumber}</span> (personal phone hidden)
                </div>
              )}
              {shareUrl && (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-2.5 text-xs text-emerald-900">
                  Live Tracking Link:{' '}
                  <a href={shareUrl} className="font-mono underline break-all">
                    {shareUrl}
                  </a>
                </div>
              )}
              {sosNotice && (
                <div className="rounded-xl border border-red-200 bg-red-50 p-2.5 text-xs font-bold text-red-900">
                  {sosNotice}
                </div>
              )}

              {/* In-App Chat */}
              <div className="space-y-2 border-t border-shuks-border pt-3">
                <p className="inline-flex items-center gap-1.5 text-xs font-bold text-neutral-700">
                  <MessageSquare className="h-3.5 w-3.5" />
                  In-App Trip Chat
                </p>
                <div className="max-h-28 space-y-1.5 overflow-y-auto rounded-xl bg-shuks-parchment p-2.5 text-xs">
                  {messages.length === 0 ? (
                    <p className="text-neutral-500">No messages yet. Message your driver securely.</p>
                  ) : (
                    messages.map((m) => (
                      <div key={m.id}>
                        <span className="font-bold">{m.senderName}:</span> {m.body}
                      </div>
                    ))
                  )}
                </div>
                <form onSubmit={handleSendChat} className="flex gap-2">
                  <input
                    value={chatBody}
                    onChange={(e) => setChatBody(e.target.value)}
                    placeholder="I'm waiting by the main entrance..."
                    className="flex-1 rounded-xl border border-shuks-border px-3 py-2 text-xs focus:border-shuks-obsidian focus:outline-none"
                  />
                  <Button type="submit" variant="primary" size="sm">
                    Send
                  </Button>
                </form>
              </div>

              {activeTrip.status === 'COMPLETED' ? (
                <div className="space-y-3 rounded-xl border border-shuks-border bg-shuks-parchment/70 p-4">
                  <p className="text-xs font-bold text-shuks-obsidian">Rate &amp; Tip Your Driver</p>
                  <div className="flex items-center gap-2">
                    {[1, 2, 3, 4, 5].map((s) => (
                      <button
                        key={s}
                        type="button"
                        onClick={() => setRatingScore(s)}
                        className={`rounded-lg px-2.5 py-1 text-xs font-bold ${
                          ratingScore >= s ? 'bg-shuks-gold text-shuks-obsidian' : 'bg-white text-neutral-500'
                        }`}
                      >
                        {s}★
                      </button>
                    ))}
                  </div>
                  <div className="flex items-center gap-2">
                    {[0, 200, 300, 500].map((t) => (
                      <button
                        key={t}
                        type="button"
                        onClick={() => setTipCents(t)}
                        className={`rounded-lg border px-2.5 py-1 font-mono text-xs font-semibold ${
                          tipCents === t
                            ? 'border-shuks-obsidian bg-shuks-obsidian text-white'
                            : 'border-shuks-border bg-white'
                        }`}
                      >
                        {t === 0 ? 'No tip' : formatCents(t)}
                      </button>
                    ))}
                  </div>
                  <Button variant="gold" size="sm" onClick={handleRateTrip}>
                    Submit Rating &amp; Tip
                  </Button>
                  {ratedNotice && <p className="text-xs font-semibold text-emerald-700">{ratedNotice}</p>}
                  <Button variant="secondary" size="sm" onClick={() => setActiveTrip(null)}>
                    Book Another Ride
                  </Button>
                </div>
              ) : (
                <Button variant="ghost" size="sm" onClick={handleCancelTrip} className="w-full text-red-600">
                  Cancel Ride Request
                </Button>
              )}
            </Card>
          ) : (
            <Card className="space-y-4 p-5">
              <div>
                <p className="text-xs font-bold uppercase tracking-wider text-neutral-500">
                  Hello {session.user.fullName.split(' ')[0]}!
                </p>
                <h1 className="text-xl font-extrabold tracking-tight text-shuks-obsidian">
                  Where to?
                </h1>
              </div>

              {/* Search Input */}
              <div className="relative">
                <Search className="pointer-events-none absolute left-3.5 top-3.5 h-4 w-4 text-neutral-400" />
                <input
                  value={query}
                  onChange={(e) => void handleSearch(e.target.value)}
                  placeholder="Search destination, airport, or landmark..."
                  className="w-full rounded-xl border border-shuks-border bg-shuks-parchment/60 py-2.5 pl-10 pr-3.5 text-sm font-medium focus:border-shuks-obsidian focus:bg-white focus:outline-none focus:ring-2 focus:ring-shuks-gold/40"
                />
              </div>

              {/* Saved Home / Work Shortcuts */}
              {savedPlaces.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {savedPlaces.map((sp) => (
                    <button
                      key={sp.id}
                      type="button"
                      onClick={() =>
                        void fetchEstimate({ address: sp.address, lat: sp.lat, lng: sp.lng })
                      }
                      className="inline-flex items-center gap-1.5 rounded-full border border-shuks-border bg-white px-3 py-1.5 text-xs font-bold text-shuks-obsidian hover:border-shuks-obsidian hover:bg-shuks-gold/25"
                    >
                      {sp.label === 'HOME' ? (
                        <Home className="h-3.5 w-3.5 text-amber-700" />
                      ) : (
                        <Briefcase className="h-3.5 w-3.5 text-amber-700" />
                      )}
                      {sp.label}
                    </button>
                  ))}
                </div>
              )}

              {/* Autocomplete Suggestions */}
              {loading && !estimate ? (
                <div className="space-y-2">
                  <Skeleton className="h-12" />
                  <Skeleton className="h-12" />
                </div>
              ) : (
                <div className="divide-y divide-shuks-border rounded-xl border border-shuks-border">
                  {suggestions.slice(0, 4).map((s) => (
                    <div
                      key={s.placeId}
                      className="flex items-center justify-between gap-2 px-3.5 py-2.5 hover:bg-shuks-parchment/70"
                    >
                      <button
                        type="button"
                        onClick={() =>
                          void fetchEstimate({ address: s.address, lat: s.lat, lng: s.lng })
                        }
                        className="min-w-0 flex-1 text-left"
                      >
                        <p className="truncate text-sm font-bold text-shuks-obsidian">{s.title}</p>
                        <p className="truncate text-xs text-neutral-500">{s.address}</p>
                      </button>
                      {selectedDropoff && waypoints.length < 3 && (
                        <button
                          type="button"
                          onClick={() =>
                            setWaypoints((prev) => [
                              ...prev,
                              { address: s.address, lat: s.lat, lng: s.lng },
                            ])
                          }
                          className="shrink-0 rounded-lg border border-shuks-border px-2 py-1 text-[11px] font-bold hover:bg-shuks-gold/30"
                        >
                          + Stop
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {waypoints.length > 0 && (
                <div className="rounded-xl bg-shuks-parchment p-2.5 text-xs">
                  <span className="font-bold">Multi-stop waypoints ({waypoints.length}):</span>{' '}
                  {waypoints.map((w) => w.address.split(',')[0]).join(' → ')}{' '}
                  <button
                    type="button"
                    onClick={() => setWaypoints([])}
                    className="ml-2 font-bold text-red-600 underline"
                  >
                    Clear
                  </button>
                </div>
              )}

              {/* Upfront Fare Transparency & Tier Picker */}
              {estimate && (
                <div className="space-y-3 border-t border-shuks-border pt-4">
                  <div className="flex items-center justify-between text-xs font-semibold text-neutral-600">
                    <span>
                      {estimate.distanceKm} km • ~{estimate.durationMin} min
                    </span>
                    {estimate.promoApplied.valid && (
                      <Badge tone="green">Promo {estimate.promoApplied.code} applied</Badge>
                    )}
                  </div>

                  <div className="grid grid-cols-3 gap-2">
                    {estimate.tiers.map((t) => (
                      <button
                        key={t.tier}
                        type="button"
                        onClick={() => setSelectedTier(t.tier)}
                        className={`rounded-xl border p-3 text-left transition-all ${
                          selectedTier === t.tier
                            ? 'border-shuks-obsidian bg-shuks-gold/25 shadow-sm'
                            : 'border-shuks-border bg-white hover:bg-shuks-parchment/50'
                        }`}
                      >
                        <p className="text-xs font-extrabold text-shuks-obsidian">
                          {TIER_LABELS[t.tier]}
                        </p>
                        <p className="mt-0.5 text-[11px] text-neutral-600">
                          {t.etaMinutes}m • {t.capacity} seats
                        </p>
                        <p className="mt-2 font-mono text-sm font-bold tabular-nums">
                          {formatCents(t.totalCents)}
                        </p>
                      </button>
                    ))}
                  </div>

                  {activeTierQuote && (
                    <div className="rounded-xl border border-shuks-border bg-shuks-parchment/60 p-3 text-xs">
                      <button
                        type="button"
                        onClick={() => setExpandedBreakdown((v) => !v)}
                        className="flex w-full items-center justify-between font-bold text-shuks-obsidian"
                      >
                        <span>Upfront Fare Breakdown</span>
                        {expandedBreakdown ? (
                          <ChevronUp className="h-4 w-4" />
                        ) : (
                          <ChevronDown className="h-4 w-4" />
                        )}
                      </button>
                      {expandedBreakdown && (
                        <dl className="mt-2.5 space-y-1 font-mono text-[11px] text-neutral-700">
                          <div className="flex justify-between">
                            <dt>Base fare</dt>
                            <dd>{formatCents(activeTierQuote.breakdown.baseCents)}</dd>
                          </div>
                          <div className="flex justify-between">
                            <dt>Distance &amp; time</dt>
                            <dd>
                              {formatCents(
                                activeTierQuote.breakdown.distanceCents +
                                  activeTierQuote.breakdown.timeCents
                              )}
                            </dd>
                          </div>
                          <div className="flex justify-between">
                            <dt>Surge multiplier</dt>
                            <dd>{activeTierQuote.breakdown.surgeMultiplier}x</dd>
                          </div>
                          <div className="flex justify-between">
                            <dt>Tolls &amp; taxes</dt>
                            <dd>
                              {formatCents(
                                activeTierQuote.breakdown.tollsCents +
                                  activeTierQuote.breakdown.taxCents
                              )}
                            </dd>
                          </div>
                          {activeTierQuote.breakdown.discountCents > 0 && (
                            <div className="flex justify-between text-emerald-700">
                              <dt>Promo discount</dt>
                              <dd>-{formatCents(activeTierQuote.breakdown.discountCents)}</dd>
                            </div>
                          )}
                        </dl>
                      )}
                    </div>
                  )}

                  {/* Promo & Schedule & Payment Method */}
                  <div className="grid grid-cols-2 gap-2">
                    <div className="flex gap-1.5">
                      <input
                        value={promoCode}
                        onChange={(e) => setPromoCode(e.target.value.toUpperCase())}
                        placeholder="Promo (SHUKS20)"
                        className="w-full rounded-xl border border-shuks-border px-2.5 py-2 font-mono text-xs uppercase"
                      />
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={() => selectedDropoff && void fetchEstimate(selectedDropoff, promoCode)}
                      >
                        Apply
                      </Button>
                    </div>
                    <div className="relative">
                      <Calendar className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-neutral-400" />
                      <input
                        type="datetime-local"
                        value={scheduledAt}
                        onChange={(e) => setScheduledAt(e.target.value)}
                        aria-label="Schedule future ride"
                        className="w-full rounded-xl border border-shuks-border py-2 pl-8 pr-2 text-xs"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    {(['STRIPE', 'WALLET'] as const).map((pm) => (
                      <button
                        key={pm}
                        type="button"
                        onClick={() => setPaymentMethod(pm)}
                        className={`rounded-xl border py-2 text-xs font-bold ${
                          paymentMethod === pm
                            ? 'border-shuks-obsidian bg-shuks-obsidian text-white'
                            : 'border-shuks-border bg-white text-neutral-700'
                        }`}
                      >
                        {pm === 'STRIPE' ? 'Card / Apple Pay' : `Shuks Wallet (${formatCents(walletBalanceCents)})`}
                      </button>
                    ))}
                  </div>

                  <Button
                    variant="gold"
                    className="w-full"
                    disabled={loading}
                    onClick={handleBookRide}
                  >
                    <Car className="h-4 w-4" />
                    {scheduledAt
                      ? `Schedule ${TIER_LABELS[selectedTier]}`
                      : `Confirm ${TIER_LABELS[selectedTier]} • ${formatCents(activeTierQuote?.totalCents ?? 0)}`}
                  </Button>
                </div>
              )}
            </Card>
          )}

          {/* Trip History */}
          <Card className="p-5">
            <h2 className="text-sm font-extrabold text-shuks-obsidian">Recent Rides &amp; Receipts</h2>
            {tripHistory.length === 0 ? (
              <div className="mt-3">
                <EmptyState
                  icon={<MapPin className="h-5 w-5" />}
                  title="No trips yet"
                  description="Pick a destination above to see upfront pricing and take your first Shuks ride."
                />
              </div>
            ) : (
              <ul className="mt-3 divide-y divide-shuks-border text-xs">
                {tripHistory.slice(0, 5).map((t) => (
                  <li key={t.id} className="flex items-center justify-between gap-3 py-2.5">
                    <div className="min-w-0">
                      <p className="truncate font-bold text-shuks-obsidian">{t.dropoffAddress}</p>
                      <p className="text-[11px] text-neutral-500">
                        {new Date(t.createdAt).toLocaleString()}
                      </p>
                    </div>
                    <div className="shrink-0 text-right">
                      <p className="font-mono font-bold tabular-nums">
                        {formatCents(t.estimatedFareCents)}
                      </p>
                      <Badge tone={t.status === 'COMPLETED' ? 'green' : 'neutral'}>
                        {t.status}
                      </Badge>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </section>

        {/* Right Column: Animated Vector Map */}
        <section className="lg:col-span-7">
          <Card className="p-4">
            <div className="mb-3 flex items-center justify-between">
              <div>
                <p className="text-xs font-bold uppercase tracking-wider text-neutral-500">
                  Live Telemetry Map
                </p>
                <p className="text-sm font-bold text-shuks-obsidian">
                  San Francisco Metro • GPS Breathing Pulse &amp; Vehicle Swarm
                </p>
              </div>
              <Badge tone="green">WebSocket Live</Badge>
            </div>
            <LiveVectorMap
              vehicles={swarm}
              route={
                activeTrip
                  ? {
                      pickup: activeTrip.pickup,
                      dropoff: activeTrip.dropoff,
                      driver:
                        activeTrip.driver?.lat && activeTrip.driver?.lng
                          ? { lat: activeTrip.driver.lat, lng: activeTrip.driver.lng }
                          : undefined,
                    }
                  : selectedDropoff
                    ? { pickup: DEFAULT_PICKUP, dropoff: selectedDropoff }
                    : null
              }
              heightClass="h-[580px]"
            />
          </Card>
        </section>
      </main>
    </div>
  );
}
