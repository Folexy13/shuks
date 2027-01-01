import React, { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ShieldCheck, Star } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { Badge, Card, ErrorBanner, ShuksLogo, Skeleton } from '../components/ui';
import { LiveVectorMap } from '../components/LiveVectorMap';

interface PublicSharePayload {
  tripId: string;
  status: string;
  vehicleTier: 'SHUKS_GO' | 'SHUKS_COMFORT' | 'SHUKS_XL';
  route: {
    pickup: { lat: number; lng: number; label: string };
    dropoff: { lat: number; lng: number; label: string };
  };
  driver: {
    firstName: string;
    rating: number;
    currentLat: number;
    currentLng: number;
    heading: number;
    vehicle: {
      make: string;
      model: string;
      color: string;
      plateMasked: string;
    } | null;
  } | null;
  expiresAt: string;
}

export function LiveSharePage() {
  const { token } = useParams<{ token: string }>();
  const [data, setData] = useState<PublicSharePayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadShare = async () => {
    if (!token) return;
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<PublicSharePayload>(`/api/v1/safety/share/${token}`, {
        tokenOverride: '',
      });
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load shared trip');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadShare();
    const timer = window.setInterval(() => void loadShare(), 10000);
    return () => window.clearInterval(timer);
  }, [token]);

  return (
    <div className="min-h-screen bg-shuks-parchment px-4 py-8 sm:px-6">
      <div className="mx-auto max-w-3xl space-y-6">
        <header className="flex items-center justify-between">
          <Link to="/">
            <ShuksLogo />
          </Link>
          <Badge tone="green">
            <ShieldCheck className="h-3.5 w-3.5" />
            Safety Shield Live Link
          </Badge>
        </header>

        {loading && (
          <Card className="space-y-4 p-6">
            <Skeleton className="h-8 w-56" />
            <Skeleton className="h-72 w-full" />
          </Card>
        )}

        {!loading && error && <ErrorBanner message={error} onRetry={loadShare} />}

        {!loading && data && (
          <Card className="space-y-5 p-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-xs font-bold uppercase tracking-wider text-neutral-500">
                  Live Route Progress (Read-Only)
                </p>
                <h1 className="text-xl font-extrabold text-shuks-obsidian">
                  Trip <span className="font-mono">{data.tripId.slice(0, 8)}</span>
                </h1>
              </div>
              <Badge tone="obsidian">{data.status}</Badge>
            </div>

            <LiveVectorMap
              vehicles={[]}
              route={{
                pickup: data.route.pickup,
                dropoff: data.route.dropoff,
                driver: data.driver
                  ? { lat: data.driver.currentLat, lng: data.driver.currentLng }
                  : undefined,
              }}
              heightClass="h-[340px]"
            />

            {data.driver && (
              <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-shuks-border bg-shuks-parchment/60 p-4">
                <div>
                  <p className="text-xs font-semibold text-neutral-500">Assigned Driver</p>
                  <p className="text-base font-bold text-shuks-obsidian">
                    {data.driver.firstName}{' '}
                    <span className="ml-1 inline-flex items-center gap-0.5 text-sm text-amber-600">
                      <Star className="h-3.5 w-3.5 fill-current" />
                      {data.driver.rating.toFixed(2)}
                    </span>
                  </p>
                </div>
                {data.driver.vehicle && (
                  <div className="text-right">
                    <p className="text-sm font-bold text-shuks-obsidian">
                      {data.driver.vehicle.color} {data.driver.vehicle.make}{' '}
                      {data.driver.vehicle.model}
                    </p>
                    <p className="font-mono text-xs text-neutral-600">
                      Plate {data.driver.vehicle.plateMasked}
                    </p>
                  </div>
                )}
              </div>
            )}

            <p className="text-xs text-neutral-500">
              Privacy protected: personal phone numbers, email addresses, and saved locations are
              never exposed on shared links. Link expires{' '}
              <span className="font-mono">{new Date(data.expiresAt).toLocaleTimeString()}</span>.
            </p>
          </Card>
        )}
      </div>
    </div>
  );
}
