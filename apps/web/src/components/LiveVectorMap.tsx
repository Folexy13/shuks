import React, { useEffect, useRef, useState } from 'react';
import { Flame, Navigation, ShieldAlert } from 'lucide-react';

export interface MapVehicle {
  id: string;
  label: string;
  tier: 'SHUKS_GO' | 'SHUKS_COMFORT' | 'SHUKS_XL';
  lat: number;
  lng: number;
  heading: number;
  status?: string;
}

export interface HeatmapCell {
  cellId: string;
  lat: number;
  lng: number;
  supply: number;
  demand: number;
  surgeSuggested: number;
}

export interface RouteOverlay {
  pickup: { lat: number; lng: number; label?: string };
  dropoff: { lat: number; lng: number; label?: string };
  driver?: { lat: number; lng: number };
}

interface LiveVectorMapProps {
  center?: { lat: number; lng: number };
  vehicles: MapVehicle[];
  route?: RouteOverlay | null;
  heatmapCells?: HeatmapCell[];
  showHeatmap?: boolean;
  sosPoint?: { lat: number; lng: number } | null;
  heightClass?: string;
  darkTheme?: boolean;
  animateSwarm?: boolean;
}

// San Francisco metro viewport projection bounds
const BOUNDS = {
  minLat: 37.61,
  maxLat: 37.81,
  minLng: -122.49,
  maxLng: -122.36,
};

function project(lat: number, lng: number): { x: number; y: number } {
  const x = ((lng - BOUNDS.minLng) / (BOUNDS.maxLng - BOUNDS.minLng)) * 100;
  const y = (1 - (lat - BOUNDS.minLat) / (BOUNDS.maxLat - BOUNDS.minLat)) * 100;
  return {
    x: Math.max(6, Math.min(94, x)),
    y: Math.max(8, Math.min(92, y)),
  };
}

export function LiveVectorMap({
  center = { lat: 37.7749, lng: -122.4194 },
  vehicles,
  route,
  heatmapCells = [],
  showHeatmap = false,
  sosPoint = null,
  heightClass = 'h-[420px]',
  darkTheme = false,
  animateSwarm = true,
}: LiveVectorMapProps) {
  const [tick, setTick] = useState(0);
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    if (!animateSwarm) return;
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduced) return;

    let last = performance.now();
    const step = (now: number) => {
      if (now - last > 50) {
        setTick((t) => (t + 1) % 3600);
        last = now;
      }
      rafRef.current = requestAnimationFrame(step);
    };
    rafRef.current = requestAnimationFrame(step);
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, [animateSwarm]);

  const origin = project(center.lat, center.lng);
  const pickupPt = route ? project(route.pickup.lat, route.pickup.lng) : null;
  const dropoffPt = route ? project(route.dropoff.lat, route.dropoff.lng) : null;
  const driverPt = route?.driver ? project(route.driver.lat, route.driver.lng) : null;
  const sosPt = sosPoint ? project(sosPoint.lat, sosPoint.lng) : null;

  const bgSurface = darkTheme ? 'bg-[#12141B]' : 'bg-[#EFECE4]';
  const gridStroke = darkTheme ? '#232734' : '#DDD8CC';
  const roadMajor = darkTheme ? '#2D3242' : '#FFFFFF';
  const waterFill = darkTheme ? '#0E1726' : '#DCE8F2';

  return (
    <div
      className={`relative w-full overflow-hidden rounded-2xl border border-shuks-border ${bgSurface} ${heightClass}`}
      aria-label="Interactive Shuks live fleet map"
    >
      {/* Stylized Vector City Grid & Bay Waterfront */}
      <svg
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
        className="absolute inset-0 h-full w-full"
      >
        {/* Bay water contour */}
        <path d="M 76 0 L 100 0 L 100 100 L 82 100 Q 74 62 78 32 Z" fill={waterFill} />
        {/* Urban arterial grid */}
        {[12, 24, 36, 48, 60, 72, 84].map((p) => (
          <g key={p}>
            <line x1={p} y1={0} x2={p} y2={100} stroke={gridStroke} strokeWidth="0.3" />
            <line x1={0} y1={p} x2={100} y2={p} stroke={gridStroke} strokeWidth="0.3" />
          </g>
        ))}
        {/* Major diagonal Market St & Embarcadero corridors */}
        <path
          d="M 10 85 L 74 22 M 66 4 L 78 46 L 82 96 M 18 14 L 72 34"
          stroke={roadMajor}
          strokeWidth="1.4"
          fill="none"
          strokeLinecap="round"
        />
        <path
          d="M 6 44 L 76 44 M 38 6 L 38 94"
          stroke={roadMajor}
          strokeWidth="1.0"
          fill="none"
        />

        {/* Supply/Demand Heatmap Overlay */}
        {showHeatmap &&
          heatmapCells.map((cell) => {
            const pt = project(cell.lat, cell.lng);
            const heatRadius = Math.min(14, 5 + cell.demand * 2.5);
            const fill =
              cell.surgeSuggested >= 1.4
                ? 'rgba(239, 68, 68, 0.34)'
                : cell.demand > 0
                  ? 'rgba(245, 197, 24, 0.36)'
                  : 'rgba(16, 185, 129, 0.22)';
            return (
              <circle
                key={cell.cellId}
                cx={pt.x}
                cy={pt.y}
                r={heatRadius}
                fill={fill}
              />
            );
          })}

        {/* Active Trip Animated Route Polyline */}
        {pickupPt && dropoffPt && (
          <g>
            <path
              d={`M ${pickupPt.x} ${pickupPt.y} Q ${(pickupPt.x + dropoffPt.x) / 2 + 5} ${
                (pickupPt.y + dropoffPt.y) / 2 - 6
              } ${dropoffPt.x} ${dropoffPt.y}`}
              stroke="#111217"
              strokeWidth="1.6"
              fill="none"
              strokeLinecap="round"
            />
            <path
              d={`M ${pickupPt.x} ${pickupPt.y} Q ${(pickupPt.x + dropoffPt.x) / 2 + 5} ${
                (pickupPt.y + dropoffPt.y) / 2 - 6
              } ${dropoffPt.x} ${dropoffPt.y}`}
              stroke="#F5C518"
              strokeWidth="0.9"
              strokeDasharray="2.5 2"
              strokeDashoffset={-tick * 0.25}
              fill="none"
              strokeLinecap="round"
            />
          </g>
        )}
      </svg>

      {/* Breathing GPS Origin Pulse */}
      <div
        className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2"
        style={{ left: `${origin.x}%`, top: `${origin.y}%` }}
      >
        <span className="absolute -inset-4 rounded-full bg-shuks-gold/45 animate-pulse-ring" />
        <span className="relative flex h-4 w-4 items-center justify-center rounded-full border-2 border-white bg-shuks-obsidian shadow-md">
          <span className="h-1.5 w-1.5 rounded-full bg-shuks-gold" />
        </span>
      </div>

      {/* Interpolated Nearby Vehicle Swarm Markers */}
      {vehicles.map((v, idx) => {
        const driftLat = animateSwarm ? Math.sin((tick * 0.04 + idx * 1.4)) * 0.004 : 0;
        const driftLng = animateSwarm ? Math.cos((tick * 0.035 + idx * 1.1)) * 0.004 : 0;
        const pos = project(v.lat + driftLat, v.lng + driftLng);
        const tierBadge =
          v.tier === 'SHUKS_XL'
            ? 'bg-shuks-obsidian text-shuks-gold'
            : v.tier === 'SHUKS_COMFORT'
              ? 'bg-shuks-gold text-shuks-obsidian'
              : 'bg-white text-shuks-obsidian';

        return (
          <div
            key={v.id}
            className="absolute -translate-x-1/2 -translate-y-1/2 transition-all duration-300"
            style={{ left: `${pos.x}%`, top: `${pos.y}%` }}
            title={`${v.label} (${v.tier})`}
          >
            <div
              className={`flex h-7 w-7 items-center justify-center rounded-full border border-black/15 shadow-md ${tierBadge}`}
              style={{ transform: `rotate(${(v.heading + (animateSwarm ? tick % 30 : 0)) % 360}deg)` }}
            >
              <Navigation className="h-3.5 w-3.5 fill-current" />
            </div>
          </div>
        );
      })}

      {/* Pickup & Dropoff Pins */}
      {pickupPt && (
        <div
          className="absolute -translate-x-1/2 -translate-y-1/2"
          style={{ left: `${pickupPt.x}%`, top: `${pickupPt.y}%` }}
        >
          <span className="rounded-lg bg-shuks-obsidian px-2 py-0.5 text-[10px] font-bold text-shuks-gold shadow">
            PICKUP
          </span>
        </div>
      )}
      {dropoffPt && (
        <div
          className="absolute -translate-x-1/2 -translate-y-1/2"
          style={{ left: `${dropoffPt.x}%`, top: `${dropoffPt.y}%` }}
        >
          <span className="rounded-lg bg-shuks-gold px-2 py-0.5 text-[10px] font-bold text-shuks-obsidian shadow">
            DROPOFF
          </span>
        </div>
      )}
      {driverPt && (
        <div
          className="absolute -translate-x-1/2 -translate-y-1/2 transition-all duration-500"
          style={{ left: `${driverPt.x}%`, top: `${driverPt.y}%` }}
        >
          <div className="flex h-8 w-8 items-center justify-center rounded-full border-2 border-white bg-shuks-gold text-shuks-obsidian shadow-lg">
            <Navigation className="h-4 w-4 fill-current" />
          </div>
        </div>
      )}

      {/* Priority SOS Emergency Marker */}
      {sosPt && (
        <div
          className="absolute -translate-x-1/2 -translate-y-1/2"
          style={{ left: `${sosPt.x}%`, top: `${sosPt.y}%` }}
        >
          <span className="absolute -inset-3 rounded-full bg-red-500/40 animate-ping" />
          <div className="relative flex h-8 w-8 items-center justify-center rounded-full bg-red-600 text-white shadow-lg">
            <ShieldAlert className="h-4 w-4" />
          </div>
        </div>
      )}

      {/* Floating Legend */}
      <div className="absolute bottom-3 left-3 flex flex-wrap items-center gap-2 rounded-xl bg-white/90 px-3 py-1.5 text-[11px] font-semibold text-shuks-obsidian shadow-sm backdrop-blur">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-full bg-shuks-gold ring-1 ring-black/20" />
          {vehicles.length} live vehicles
        </span>
        {showHeatmap && (
          <span className="inline-flex items-center gap-1 text-red-600">
            <Flame className="h-3 w-3" />
            Demand heatmap active
          </span>
        )}
      </div>
    </div>
  );
}
