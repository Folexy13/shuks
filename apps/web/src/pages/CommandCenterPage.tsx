import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  BarChart3,
  CheckCircle2,
  ClipboardList,
  FileCheck2,
  Flame,
  KeyRound,
  LogOut,
  Radar,
  RefreshCw,
  Search,
  Settings2,
  ShieldAlert,
  Sliders,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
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
import { LiveVectorMap, type HeatmapCell, type MapVehicle } from '../components/LiveVectorMap';

type TabKey = 'fleet' | 'trips' | 'sos' | 'kyc' | 'pricing' | 'integrations' | 'analytics';

interface FleetPayload {
  drivers: Array<{
    id: string;
    userId: string;
    fullName: string;
    rating: number;
    kycStatus: string;
    onlineStatus: string;
    vehicleTier: 'SHUKS_GO' | 'SHUKS_COMFORT' | 'SHUKS_XL';
    lat: number | null;
    lng: number | null;
    heading: number;
  }>;
  activeTrips: Array<{
    id: string;
    status: string;
    vehicleTier: string;
    passengerName: string;
    driverName: string | null;
    driverId: string | null;
    pickupAddress: string;
    dropoffAddress: string;
    estimatedFareCents: number;
    surgeMultiplier: number;
    createdAt: string;
  }>;
  openSosCount: number;
  heatmapCells: HeatmapCell[];
}

interface IntegrationsPayload {
  mode: 'live' | 'hybrid' | 'sandbox';
  providers: Array<{
    name: string;
    status: 'live' | 'sandbox';
    requiredEnvVars: string[];
    missingEnvVars: string[];
  }>;
}

interface SosAlertItem {
  id: string;
  tripId: string;
  lat: number;
  lng: number;
  status: string;
  webhookDispatched: boolean;
  resolutionNotes: string | null;
  createdAt: string;
  triggeredBy: { fullName: string; role: string };
}

interface KycDocItem {
  id: string;
  driverName: string;
  driverKycStatus: string;
  docType: string;
  mimeType: string;
  status: string;
  keyVersion: string;
  createdAt: string;
}

interface PricingRuleItem {
  id: string;
  name: string;
  vehicleTier: 'SHUKS_GO' | 'SHUKS_COMFORT' | 'SHUKS_XL';
  geofenceName: string;
  baseFareCents: number;
  perKmCents: number;
  perMinCents: number;
  minimumFareCents: number;
  surgeMultiplier: number;
  taxRateBps: number;
}

interface AnalyticsPayload {
  summary: {
    totalTrips: number;
    completedTrips: number;
    cancelledTrips: number;
    completionRatePct: number;
    grossRevenueCents: number;
    pendingKycCount: number;
    openSosCount: number;
  };
  tierBreakdown: Array<{ tier: string; trips: number; grossCents: number }>;
}

export function CommandCenterPage({
  session,
  onLogout,
}: {
  session: AuthSession | null;
  onLogout: () => void;
}) {
  const [tab, setTab] = useState<TabKey>('fleet');
  const [showHeatmap, setShowHeatmap] = useState(true);
  const [searchTrip, setSearchTrip] = useState('');

  const [fleet, setFleet] = useState<FleetPayload | null>(null);
  const [integrations, setIntegrations] = useState<IntegrationsPayload | null>(null);
  const [sosAlerts, setSosAlerts] = useState<SosAlertItem[]>([]);
  const [kycDocs, setKycDocs] = useState<KycDocItem[]>([]);
  const [pricingRules, setPricingRules] = useState<PricingRuleItem[]>([]);
  const [analytics, setAnalytics] = useState<AnalyticsPayload | null>(null);
  const [auditLogs, setAuditLogs] = useState<
    Array<{ id: string; action: string; targetType: string; targetId: string; createdAt: string; actor: { fullName: string } }>
  >([]);

  const [overrideReason, setOverrideReason] = useState('Operator dispatch optimization');
  const [sosNotes, setSosNotes] = useState('Verified passenger safety and dispatched support');
  const [promoCodeInput, setPromoCodeInput] = useState('SHUKS25');
  const [promoDiscountInput, setPromoDiscountInput] = useState(25);
  const [surgeDraft, setSurgeDraft] = useState<Record<string, number>>({});

  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadAll = async () => {
    if (!session) return;
    setLoading(true);
    setError(null);
    try {
      const [fleetRes, intRes, sosRes, kycRes, priceRes, analyticsRes, logsRes] = await Promise.all([
        apiFetch<FleetPayload>('/api/v1/operator/fleet'),
        apiFetch<IntegrationsPayload>('/api/v1/system/integrations'),
        apiFetch<{ alerts: SosAlertItem[] }>('/api/v1/operator/sos'),
        apiFetch<{ documents: KycDocItem[] }>('/api/v1/operator/kyc'),
        apiFetch<{ rules: PricingRuleItem[] }>('/api/v1/operator/pricing-rules'),
        apiFetch<AnalyticsPayload>('/api/v1/operator/analytics'),
        apiFetch<{
          logs: Array<{
            id: string;
            action: string;
            targetType: string;
            targetId: string;
            createdAt: string;
            actor: { fullName: string };
          }>;
        }>('/api/v1/operator/audit-logs?limit=25'),
      ]);
      setFleet(fleetRes);
      setIntegrations(intRes);
      setSosAlerts(sosRes.alerts);
      setKycDocs(kycRes.documents);
      setPricingRules(priceRes.rules);
      setAnalytics(analyticsRes);
      setAuditLogs(logsRes.logs);
      const nextSurge: Record<string, number> = {};
      for (const r of priceRes.rules) nextSurge[r.id] = r.surgeMultiplier;
      setSurgeDraft(nextSurge);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load Operations Command Center');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadAll();
  }, [session?.accessToken]);

  useEffect(() => {
    if (!session || (session.user.role !== 'OPERATOR' && session.user.role !== 'ADMIN')) return;
    return openShuksWebSocket((evt) => {
      if (
        evt.type === 'SOS_ALERT_OPENED' ||
        evt.type === 'TRIP_CREATED' ||
        evt.type === 'TRIP_STATUS_UPDATED' ||
        evt.type === 'KYC_SUBMITTED'
      ) {
        void loadAll();
      }
    }, ['fleet', 'sos']);
  }, [session?.accessToken]);

  const handleOverride = async (
    tripId: string,
    action: 'REASSIGN' | 'CANCEL' | 'REFUND',
    newDriverId?: string
  ) => {
    setError(null);
    try {
      const res = await apiFetch<{ auditLogId: string }>(`/api/v1/operator/trips/${tripId}/override`, {
        method: 'POST',
        body: JSON.stringify({
          action,
          newDriverId,
          reason: overrideReason,
        }),
      });
      setNotice(`Executed ${action} on trip ${tripId.slice(0, 8)} (Audit ${res.auditLogId.slice(0, 8)}).`);
      void loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Override failed');
    }
  };

  const handleResolveSos = async (
    alertId: string,
    status: 'ACKNOWLEDGED' | 'ESCALATED' | 'RESOLVED'
  ) => {
    setError(null);
    try {
      const res = await apiFetch<{ auditLogId: string }>(`/api/v1/operator/sos/${alertId}`, {
        method: 'PATCH',
        body: JSON.stringify({ status, resolutionNotes: sosNotes }),
      });
      setNotice(`SOS ${alertId.slice(0, 8)} -> ${status} (Audit ${res.auditLogId.slice(0, 8)}).`);
      void loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'SOS update failed');
    }
  };

  const handleReviewKyc = async (docId: string, decision: 'APPROVED' | 'REJECTED') => {
    setError(null);
    try {
      const res = await apiFetch<{ auditLogId: string }>(`/api/v1/operator/kyc/${docId}`, {
        method: 'PATCH',
        body: JSON.stringify({
          decision,
          notes: decision === 'APPROVED' ? 'Verified government credentials' : 'Document unreadable',
        }),
      });
      setNotice(`KYC ${docId.slice(0, 8)} ${decision} (Audit ${res.auditLogId.slice(0, 8)}).`);
      void loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'KYC review failed');
    }
  };

  const handleSavePricingRule = async (rule: PricingRuleItem) => {
    setError(null);
    try {
      const res = await apiFetch<{ auditLogId: string }>('/api/v1/operator/pricing-rules', {
        method: 'PUT',
        body: JSON.stringify({
          rule: {
            id: rule.id,
            name: rule.name,
            vehicleTier: rule.vehicleTier,
            geofenceName: rule.geofenceName,
            baseFareCents: rule.baseFareCents,
            perKmCents: rule.perKmCents,
            perMinCents: rule.perMinCents,
            minimumFareCents: rule.minimumFareCents,
            surgeMultiplier: surgeDraft[rule.id] ?? rule.surgeMultiplier,
            taxRateBps: rule.taxRateBps,
          },
          promo: promoCodeInput.trim()
            ? {
                code: promoCodeInput.trim().toUpperCase(),
                discountType: 'PERCENT',
                discountValue: Number(promoDiscountInput) || 15,
                active: true,
              }
            : undefined,
        }),
      });
      setNotice(
        `Updated ${rule.vehicleTier} pricing & promo rule (Audit ${res.auditLogId.slice(0, 8)}).`
      );
      void loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Pricing rule update failed');
    }
  };

  if (!session || (session.user.role !== 'OPERATOR' && session.user.role !== 'ADMIN')) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-shuks-parchment px-4">
        <Card className="max-w-md space-y-4 p-8 text-center">
          <div className="flex justify-center">
            <ShuksLogo />
          </div>
          <h1 className="text-xl font-extrabold">Operations Command Center</h1>
          <p className="text-sm text-neutral-600">
            Restricted to OPERATOR and ADMIN roles. Sign in via the Ops Lead account to monitor
            live fleet telemetry, SOS alerts, KYC reviews, and ENV readiness.
          </p>
          <Link to="/auth" className="block">
            <Button variant="primary" className="w-full">
              Sign In as Operations Lead
            </Button>
          </Link>
        </Card>
      </div>
    );
  }

  const mapVehicles: MapVehicle[] = (fleet?.drivers ?? [])
    .filter((d) => d.lat != null && d.lng != null)
    .map((d) => ({
      id: d.id,
      label: d.fullName,
      tier: d.vehicleTier,
      lat: d.lat!,
      lng: d.lng!,
      heading: d.heading,
      status: d.onlineStatus,
    }));

  const openSos = sosAlerts.find((a) => a.status === 'OPEN' || a.status === 'ESCALATED');
  const filteredTrips = (fleet?.activeTrips ?? []).filter((t) => {
    if (!searchTrip.trim()) return true;
    const q = searchTrip.toLowerCase();
    return (
      t.id.toLowerCase().includes(q) ||
      t.passengerName.toLowerCase().includes(q) ||
      t.pickupAddress.toLowerCase().includes(q) ||
      t.dropoffAddress.toLowerCase().includes(q)
    );
  });

  const navItems: Array<{ key: TabKey; label: string; icon: React.ReactNode; badge?: number }> = [
    { key: 'fleet', label: 'Live Fleet Map', icon: <Radar className="h-4 w-4" /> },
    {
      key: 'trips',
      label: 'Trip Ledger',
      icon: <ClipboardList className="h-4 w-4" />,
      badge: fleet?.activeTrips.length,
    },
    {
      key: 'sos',
      label: 'SOS Queue',
      icon: <ShieldAlert className="h-4 w-4" />,
      badge: fleet?.openSosCount,
    },
    {
      key: 'kyc',
      label: 'Driver KYC',
      icon: <FileCheck2 className="h-4 w-4" />,
      badge: analytics?.summary.pendingKycCount,
    },
    { key: 'pricing', label: 'Surge & Pricing', icon: <Sliders className="h-4 w-4" /> },
    { key: 'integrations', label: 'ENV & Providers', icon: <KeyRound className="h-4 w-4" /> },
    { key: 'analytics', label: 'Analytics & Audit', icon: <BarChart3 className="h-4 w-4" /> },
  ];

  return (
    <div className="flex min-h-screen bg-shuks-parchment">
      {/* Sticky Obsidian Sidebar */}
      <aside className="sticky top-0 hidden h-screen w-64 shrink-0 flex-col justify-between bg-shuks-obsidian p-5 text-white lg:flex">
        <div className="space-y-6">
          <div className="flex items-center justify-between">
            <Link to="/">
              <ShuksLogo light />
            </Link>
            <Badge tone="gold">OPS</Badge>
          </div>
          <nav className="space-y-1">
            {navItems.map((item) => (
              <button
                key={item.key}
                type="button"
                onClick={() => setTab(item.key)}
                className={`flex w-full items-center justify-between rounded-xl px-3.5 py-2.5 text-sm font-semibold transition-colors ${
                  tab === item.key
                    ? 'bg-shuks-gold text-shuks-obsidian'
                    : 'text-neutral-300 hover:bg-white/10 hover:text-white'
                }`}
              >
                <span className="inline-flex items-center gap-2.5">
                  {item.icon}
                  {item.label}
                </span>
                {item.badge != null && item.badge > 0 && (
                  <span
                    className={`rounded-full px-2 py-0.5 font-mono text-[11px] font-bold ${
                      item.key === 'sos'
                        ? 'bg-red-600 text-white'
                        : tab === item.key
                          ? 'bg-shuks-obsidian text-shuks-gold'
                          : 'bg-white/15 text-white'
                    }`}
                  >
                    {item.badge}
                  </span>
                )}
              </button>
            ))}
          </nav>
        </div>

        <div className="space-y-3 border-t border-white/10 pt-4 text-xs text-neutral-400">
          <div>
            <p className="font-bold text-white">{session.user.fullName}</p>
            <p>{session.user.role}</p>
          </div>
          <Button
            variant="ghost"
            size="sm"
            className="w-full justify-start text-neutral-300 hover:bg-white/10 hover:text-white"
            onClick={() => {
              saveStoredSession(null);
              onLogout();
            }}
          >
            <LogOut className="h-3.5 w-3.5" />
            Sign Out
          </Button>
        </div>
      </aside>

      {/* Main Operations Console */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 flex flex-wrap items-center justify-between gap-3 border-b border-shuks-border bg-white/95 px-4 py-3 backdrop-blur sm:px-6">
          <div className="flex items-center gap-3">
            <h1 className="text-lg font-extrabold tracking-tight text-shuks-obsidian">
              Real-Time Operations Command Center
            </h1>
            {integrations && (
              <Badge tone={integrations.mode === 'live' ? 'green' : 'gold'}>
                <Activity className="h-3 w-3" />
                {integrations.mode.toUpperCase()} MODE
              </Badge>
            )}
          </div>
          <div className="flex items-center gap-2">
            <Button variant="secondary" size="sm" onClick={loadAll}>
              <RefreshCw className="h-3.5 w-3.5" />
              Sync Now
            </Button>
          </div>
        </header>

        {/* Mobile Tab Strip */}
        <div className="flex gap-1.5 overflow-x-auto border-b border-shuks-border bg-white px-4 py-2 lg:hidden">
          {navItems.map((item) => (
            <button
              key={item.key}
              type="button"
              onClick={() => setTab(item.key)}
              className={`shrink-0 rounded-lg px-3 py-1.5 text-xs font-bold ${
                tab === item.key ? 'bg-shuks-obsidian text-shuks-gold' : 'bg-neutral-100 text-neutral-700'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        <main className="flex-1 space-y-6 p-4 sm:p-6">
          {/* CEO Sandbox Readiness Status Banner */}
          {integrations && integrations.mode !== 'live' && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-950">
              <div>
                <span className="font-extrabold">Sandbox / Hybrid Fallbacks Active:</span>{' '}
                {integrations.providers
                  .filter((p) => p.status === 'sandbox')
                  .map((p) => p.name.toUpperCase())
                  .join(', ')}{' '}
                are running deterministic sandbox adapters until their ENV variables are provided.
              </div>
              <Button variant="secondary" size="sm" onClick={() => setTab('integrations')}>
                <Settings2 className="h-3.5 w-3.5" />
                View ENV Checklist
              </Button>
            </div>
          )}

          {error && <ErrorBanner message={error} onRetry={loadAll} />}
          {notice && (
            <div className="flex items-center gap-2 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-bold text-emerald-900">
              <CheckCircle2 className="h-4 w-4 text-emerald-600" />
              {notice}
            </div>
          )}

          {/* KPI Strip */}
          {loading && !fleet ? (
            <div className="grid gap-4 sm:grid-cols-4">
              <Skeleton className="h-24" />
              <Skeleton className="h-24" />
              <Skeleton className="h-24" />
              <Skeleton className="h-24" />
            </div>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
              <Card className="p-4">
                <p className="text-xs font-bold uppercase tracking-wider text-neutral-500">
                  Online Fleet
                </p>
                <p className="mt-1 font-mono text-2xl font-extrabold tabular-nums">
                  {fleet?.drivers.length ?? 0}
                </p>
              </Card>
              <Card className="p-4">
                <p className="text-xs font-bold uppercase tracking-wider text-neutral-500">
                  Active Trips
                </p>
                <p className="mt-1 font-mono text-2xl font-extrabold tabular-nums">
                  {fleet?.activeTrips.length ?? 0}
                </p>
              </Card>
              <Card className="p-4">
                <p className="text-xs font-bold uppercase tracking-wider text-neutral-500">
                  Open SOS Alerts
                </p>
                <p
                  className={`mt-1 font-mono text-2xl font-extrabold tabular-nums ${
                    (fleet?.openSosCount ?? 0) > 0 ? 'text-red-600' : 'text-emerald-700'
                  }`}
                >
                  {fleet?.openSosCount ?? 0}
                </p>
              </Card>
              <Card className="p-4">
                <p className="text-xs font-bold uppercase tracking-wider text-neutral-500">
                  Gross Revenue
                </p>
                <p className="mt-1 font-mono text-2xl font-extrabold tabular-nums">
                  {formatCents(analytics?.summary.grossRevenueCents ?? 0)}
                </p>
              </Card>
            </div>
          )}

          {/* TAB 1: Live Fleet Map & Heatmap */}
          {tab === 'fleet' && (
            <Card className="space-y-4 p-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-base font-extrabold">Live Fleet &amp; Supply/Demand Heatmap</h2>
                  <p className="text-xs text-neutral-600">
                    WebSocket telemetry stream for online drivers, active routes, and SOS incidents.
                  </p>
                </div>
                <Button
                  variant={showHeatmap ? 'gold' : 'secondary'}
                  size="sm"
                  onClick={() => setShowHeatmap((v) => !v)}
                >
                  <Flame className="h-3.5 w-3.5" />
                  {showHeatmap ? 'Heatmap On' : 'Heatmap Off'}
                </Button>
              </div>
              <LiveVectorMap
                vehicles={mapVehicles}
                heatmapCells={fleet?.heatmapCells ?? []}
                showHeatmap={showHeatmap}
                sosPoint={openSos ? { lat: openSos.lat, lng: openSos.lng } : null}
                heightClass="h-[460px]"
                darkTheme
              />
            </Card>
          )}

          {/* TAB 2: Searchable Trip Ledger & Audited Overrides */}
          {tab === 'trips' && (
            <Card className="space-y-4 p-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-base font-extrabold">Active Trip Ledger &amp; Manual Overrides</h2>
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-neutral-400" />
                    <input
                      value={searchTrip}
                      onChange={(e) => setSearchTrip(e.target.value)}
                      placeholder="Search passenger, address, ID..."
                      className="rounded-xl border border-shuks-border py-2 pl-8 pr-3 text-xs"
                    />
                  </div>
                  <input
                    value={overrideReason}
                    onChange={(e) => setOverrideReason(e.target.value)}
                    placeholder="Audit reason..."
                    className="rounded-xl border border-shuks-border px-3 py-2 text-xs"
                  />
                </div>
              </div>

              {filteredTrips.length === 0 ? (
                <EmptyState
                  icon={<ClipboardList className="h-5 w-5" />}
                  title="No matching active trips"
                  description="Active trips dispatched by passengers appear here in real time with override controls."
                />
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-shuks-border text-[11px] uppercase tracking-wider text-neutral-500">
                      <tr>
                        <th className="py-2.5 pr-3">Trip</th>
                        <th className="py-2.5 pr-3">Passenger / Driver</th>
                        <th className="py-2.5 pr-3">Route</th>
                        <th className="py-2.5 pr-3">Status</th>
                        <th className="py-2.5 pr-3">Fare</th>
                        <th className="py-2.5 text-right">Audited Override</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-shuks-border">
                      {filteredTrips.map((t) => (
                        <tr key={t.id}>
                          <td className="py-3 pr-3 font-mono font-bold">{t.id.slice(0, 8)}</td>
                          <td className="py-3 pr-3">
                            <p className="font-bold">{t.passengerName}</p>
                            <p className="text-neutral-500">{t.driverName || 'Unassigned'}</p>
                          </td>
                          <td className="max-w-xs py-3 pr-3">
                            <p className="truncate font-medium">{t.pickupAddress}</p>
                            <p className="truncate text-neutral-500">→ {t.dropoffAddress}</p>
                          </td>
                          <td className="py-3 pr-3">
                            <Badge tone="obsidian">{t.status}</Badge>
                          </td>
                          <td className="py-3 pr-3 font-mono font-bold tabular-nums">
                            {formatCents(t.estimatedFareCents)}
                          </td>
                          <td className="py-3 text-right">
                            <div className="inline-flex flex-wrap justify-end gap-1.5">
                              {fleet?.drivers[0] && (
                                <Button
                                  variant="secondary"
                                  size="sm"
                                  onClick={() =>
                                    void handleOverride(t.id, 'REASSIGN', fleet.drivers[0].userId)
                                  }
                                >
                                  Reassign
                                </Button>
                              )}
                              <Button
                                variant="secondary"
                                size="sm"
                                onClick={() => void handleOverride(t.id, 'REFUND')}
                              >
                                Refund
                              </Button>
                              <Button
                                variant="danger"
                                size="sm"
                                onClick={() => void handleOverride(t.id, 'CANCEL')}
                              >
                                Cancel
                              </Button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Card>
          )}

          {/* TAB 3: Priority SOS Incident Queue */}
          {tab === 'sos' && (
            <Card className="space-y-4 p-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-base font-extrabold">Priority Safety Shield SOS Queue</h2>
                <input
                  value={sosNotes}
                  onChange={(e) => setSosNotes(e.target.value)}
                  className="w-full max-w-sm rounded-xl border border-shuks-border px-3 py-2 text-xs"
                  placeholder="Mandatory resolution notes..."
                />
              </div>
              {sosAlerts.length === 0 ? (
                <EmptyState
                  icon={<ShieldAlert className="h-5 w-5" />}
                  title="Zero active SOS incidents"
                  description="Emergency alerts triggered from the Passenger or Driver Safety Shield surface here immediately."
                />
              ) : (
                <div className="space-y-3">
                  {sosAlerts.map((alert) => (
                    <div
                      key={alert.id}
                      className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-red-200 bg-red-50/50 p-4"
                    >
                      <div className="space-y-1 text-xs">
                        <div className="flex items-center gap-2">
                          <Badge tone={alert.status === 'RESOLVED' ? 'green' : 'red'}>
                            {alert.status}
                          </Badge>
                          <span className="font-mono font-bold">Trip {alert.tripId.slice(0, 8)}</span>
                          <span>by {alert.triggeredBy.fullName}</span>
                        </div>
                        <p className="font-mono text-[11px] text-neutral-600">
                          Coords: {alert.lat.toFixed(4)}, {alert.lng.toFixed(4)} • Webhook:{' '}
                          {alert.webhookDispatched ? 'Dispatched' : 'Sandbox Local'}
                        </p>
                      </div>
                      {alert.status !== 'RESOLVED' && (
                        <div className="flex gap-2">
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => void handleResolveSos(alert.id, 'ACKNOWLEDGED')}
                          >
                            Acknowledge
                          </Button>
                          <Button
                            variant="primary"
                            size="sm"
                            onClick={() => void handleResolveSos(alert.id, 'RESOLVED')}
                          >
                            Resolve SOS
                          </Button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </Card>
          )}

          {/* TAB 4: Driver KYC Queue */}
          {tab === 'kyc' && (
            <Card className="space-y-4 p-5">
              <h2 className="text-base font-extrabold">Encrypted Driver KYC Review Queue</h2>
              {kycDocs.length === 0 ? (
                <EmptyState
                  icon={<FileCheck2 className="h-5 w-5" />}
                  title="No pending KYC documents"
                  description="Drivers uploading Government IDs, Licenses, or Insurance appear here for audited approval."
                />
              ) : (
                <div className="space-y-3">
                  {kycDocs.map((doc) => (
                    <div
                      key={doc.id}
                      className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-shuks-border p-4 text-xs"
                    >
                      <div>
                        <p className="font-bold text-shuks-obsidian">
                          {doc.driverName} — {doc.docType}
                        </p>
                        <p className="font-mono text-[11px] text-neutral-500">
                          AES-256-GCM ({doc.keyVersion}) • {doc.mimeType} • Status: {doc.status}
                        </p>
                      </div>
                      <div className="flex gap-2">
                        <Button
                          variant="gold"
                          size="sm"
                          onClick={() => void handleReviewKyc(doc.id, 'APPROVED')}
                        >
                          Approve KYC
                        </Button>
                        <Button
                          variant="danger"
                          size="sm"
                          onClick={() => void handleReviewKyc(doc.id, 'REJECTED')}
                        >
                          Reject
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          )}

          {/* TAB 5: Configurable Pricing & Promo Rules */}
          {tab === 'pricing' && (
            <Card className="space-y-5 p-5">
              <div>
                <h2 className="text-base font-extrabold">
                  Geofenced Surge &amp; Fare Pricing Rules
                </h2>
                <p className="text-xs text-neutral-600">
                  Zero hardcoded business rates—adjust tier surge multipliers and promos live with
                  full audit logging.
                </p>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <Input
                  label="Upsert Promo Code (Optional)"
                  value={promoCodeInput}
                  onChange={(e) => setPromoCodeInput(e.target.value)}
                />
                <Input
                  label="Promo Discount (%)"
                  type="number"
                  min={1}
                  max={75}
                  value={promoDiscountInput}
                  onChange={(e) => setPromoDiscountInput(Number(e.target.value))}
                />
              </div>
              <div className="grid gap-4 md:grid-cols-3">
                {pricingRules.map((rule) => (
                  <div
                    key={rule.id}
                    className="space-y-3 rounded-2xl border border-shuks-border bg-shuks-parchment/50 p-4 text-xs"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-extrabold">{rule.vehicleTier}</span>
                      <Badge tone="gold">{rule.geofenceName}</Badge>
                    </div>
                    <dl className="space-y-1 font-mono text-[11px] text-neutral-700">
                      <div className="flex justify-between">
                        <dt>Base / Min</dt>
                        <dd>
                          {formatCents(rule.baseFareCents)} / {formatCents(rule.minimumFareCents)}
                        </dd>
                      </div>
                      <div className="flex justify-between">
                        <dt>Per km / min</dt>
                        <dd>
                          {formatCents(rule.perKmCents)} / {formatCents(rule.perMinCents)}
                        </dd>
                      </div>
                    </dl>
                    <div>
                      <label className="block text-[11px] font-bold">
                        Surge Multiplier ({(surgeDraft[rule.id] ?? rule.surgeMultiplier).toFixed(2)}x)
                      </label>
                      <input
                        type="range"
                        min={1}
                        max={3}
                        step={0.05}
                        value={surgeDraft[rule.id] ?? rule.surgeMultiplier}
                        onChange={(e) =>
                          setSurgeDraft((prev) => ({
                            ...prev,
                            [rule.id]: Number(e.target.value),
                          }))
                        }
                        className="mt-1 w-full accent-shuks-obsidian"
                      />
                    </div>
                    <Button
                      variant="primary"
                      size="sm"
                      className="w-full"
                      onClick={() => void handleSavePricingRule(rule)}
                    >
                      Save Rule &amp; Audit
                    </Button>
                  </div>
                ))}
              </div>
            </Card>
          )}

          {/* TAB 6: CEO ENV Variables & Third-Party Provider Readiness */}
          {tab === 'integrations' && integrations && (
            <Card className="space-y-4 p-5">
              <div>
                <h2 className="text-base font-extrabold">
                  Environment Variables &amp; Provider Readiness (CEO Action Inventory)
                </h2>
                <p className="text-xs text-neutral-600">
                  Add any provider&apos;s ENV variables to transition seamlessly from Sandbox to
                  Live Production. Secret values are never exposed in this view.
                </p>
              </div>
              <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                {integrations.providers.map((p) => (
                  <div
                    key={p.name}
                    className="space-y-2 rounded-2xl border border-shuks-border p-4 text-xs"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-extrabold uppercase tracking-wider">{p.name}</span>
                      <Badge tone={p.status === 'live' ? 'green' : 'gold'}>
                        {p.status.toUpperCase()}
                      </Badge>
                    </div>
                    {p.missingEnvVars.length === 0 ? (
                      <p className="text-emerald-700 font-semibold">
                        All required environment variables configured.
                      </p>
                    ) : (
                      <div>
                        <p className="font-semibold text-neutral-600">Missing ENV keys:</p>
                        <ul className="mt-1 space-y-0.5 font-mono text-[11px] text-neutral-700">
                          {p.missingEnvVars.map((envName) => (
                            <li key={envName} className="truncate">
                              • {envName}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </Card>
          )}

          {/* TAB 7: Operational Analytics & Immutable Audit Logs */}
          {tab === 'analytics' && (
            <div className="grid gap-6 lg:grid-cols-12">
              <Card className="p-5 lg:col-span-6">
                <h2 className="mb-4 text-base font-extrabold">Trips by Vehicle Tier</h2>
                <div className="h-64 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={analytics?.tierBreakdown ?? []}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#E6E3DC" />
                      <XAxis dataKey="tier" tick={{ fontSize: 11 }} />
                      <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                      <Tooltip />
                      <Bar dataKey="trips" fill="#111217" radius={[8, 8, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </Card>

              <Card className="p-5 lg:col-span-6">
                <h2 className="mb-3 text-base font-extrabold">Immutable Audit Log Stream</h2>
                {auditLogs.length === 0 ? (
                  <p className="text-xs text-neutral-500">
                    Operator overrides, SOS alerts, KYC approvals, and pricing updates are recorded
                    here.
                  </p>
                ) : (
                  <ul className="max-h-64 space-y-2 overflow-y-auto text-xs">
                    {auditLogs.map((log) => (
                      <li
                        key={log.id}
                        className="flex items-center justify-between gap-2 rounded-xl bg-shuks-parchment/70 px-3 py-2"
                      >
                        <div className="min-w-0">
                          <p className="truncate font-mono font-bold text-shuks-obsidian">
                            {log.action}
                          </p>
                          <p className="truncate text-[11px] text-neutral-600">
                            {log.actor.fullName} • {log.targetType} ({log.targetId.slice(0, 8)})
                          </p>
                        </div>
                        <span className="shrink-0 font-mono text-[10px] text-neutral-500">
                          {new Date(log.createdAt).toLocaleTimeString()}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </Card>
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
