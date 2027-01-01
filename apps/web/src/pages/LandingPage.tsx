import React from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  Car,
  Clock,
  Lock,
  MapPin,
  Radar,
  ShieldCheck,
  Sparkles,
  Zap,
} from 'lucide-react';
import { Badge, Button, Card, ShuksLogo } from '../components/ui';
import { LiveVectorMap, type MapVehicle } from '../components/LiveVectorMap';

const DEMO_SWARM: MapVehicle[] = [
  { id: 'v1', label: 'ShuksGo #104', tier: 'SHUKS_GO', lat: 37.781, lng: -122.411, heading: 35 },
  { id: 'v2', label: 'ShuksComfort #209', tier: 'SHUKS_COMFORT', lat: 37.771, lng: -122.426, heading: 120 },
  { id: 'v3', label: 'ShuksXL #318', tier: 'SHUKS_XL', lat: 37.789, lng: -122.401, heading: 210 },
  { id: 'v4', label: 'ShuksGo #112', tier: 'SHUKS_GO', lat: 37.764, lng: -122.409, heading: 300 },
  { id: 'v5', label: 'ShuksComfort #221', tier: 'SHUKS_COMFORT', lat: 37.776, lng: -122.395, heading: 85 },
];

export function LandingPage() {
  return (
    <div className="min-h-screen bg-shuks-parchment text-shuks-obsidian">
      {/* Sticky Header */}
      <header className="sticky top-0 z-30 border-b border-shuks-border bg-shuks-parchment/90 backdrop-blur">
        <div className="mx-auto flex max-w-7xl items-center justify-between px-4 py-3.5 sm:px-6">
          <Link to="/" className="focus-visible:outline-none">
            <ShuksLogo />
          </Link>
          <nav className="hidden items-center gap-7 text-sm font-semibold text-neutral-700 md:flex">
            <Link to="/ride" className="hover:text-shuks-obsidian">
              Passenger App
            </Link>
            <Link to="/driver" className="hover:text-shuks-obsidian">
              Driver Companion
            </Link>
            <Link to="/ops" className="hover:text-shuks-obsidian">
              Operations Command
            </Link>
          </nav>
          <div className="flex items-center gap-2.5">
            <Link to="/auth">
              <Button variant="secondary" size="sm">
                Sign In
              </Button>
            </Link>
            <Link to="/auth">
              <Button variant="primary" size="sm">
                Get Started
                <ArrowRight className="h-3.5 w-3.5" />
              </Button>
            </Link>
          </div>
        </div>
      </header>

      {/* Hero Section */}
      <main>
        <section className="mx-auto grid max-w-7xl gap-10 px-4 py-12 sm:px-6 lg:grid-cols-12 lg:items-center lg:py-16">
          <div className="space-y-6 lg:col-span-6">
            <div className="inline-flex items-center gap-2 rounded-full border border-amber-300/70 bg-amber-50 px-3.5 py-1.5 text-xs font-bold text-amber-950">
              <Sparkles className="h-3.5 w-3.5 text-amber-600" />
              Real-time mobility, zero fare surprises
            </div>
            <h1 className="text-4xl font-extrabold tracking-tight text-shuks-obsidian sm:text-5xl lg:leading-[1.08]">
              Book a ride in <span className="underline decoration-shuks-gold decoration-4 underline-offset-4">three taps</span>. Command the entire fleet in real time.
            </h1>
            <p className="max-w-xl text-base leading-relaxed text-neutral-600">
              Shuks unifies a 60fps animated passenger app, a KYC-verified driver companion, and a
              live dispatch command center—complete with upfront itemized fares, masked calling,
              Stripe SAQ-A checkout, and audited Safety Shield SOS workflows.
            </p>
            <div className="flex flex-wrap items-center gap-3 pt-1">
              <Link to="/ride">
                <Button variant="gold" size="lg">
                  <MapPin className="h-4 w-4" />
                  Launch Passenger App
                </Button>
              </Link>
              <Link to="/ops">
                <Button variant="primary" size="lg">
                  <Radar className="h-4 w-4" />
                  Open Command Center
                </Button>
              </Link>
              <Link to="/driver">
                <Button variant="secondary" size="lg">
                  <Car className="h-4 w-4" />
                  Driver Mode
                </Button>
              </Link>
            </div>
            <dl className="grid grid-cols-3 gap-4 border-t border-shuks-border pt-6">
              <div>
                <dt className="text-xs font-semibold uppercase tracking-wider text-neutral-500">
                  Booking Flow
                </dt>
                <dd className="mt-1 font-mono text-2xl font-bold tabular-nums">&le; 3 taps</dd>
              </div>
              <div>
                <dt className="text-xs font-semibold uppercase tracking-wider text-neutral-500">
                  Telemetry p95
                </dt>
                <dd className="mt-1 font-mono text-2xl font-bold tabular-nums">&lt; 500ms</dd>
              </div>
              <div>
                <dt className="text-xs font-semibold uppercase tracking-wider text-neutral-500">
                  Safety Shield
                </dt>
                <dd className="mt-1 font-mono text-2xl font-bold tabular-nums">24/7 SOS</dd>
              </div>
            </dl>
          </div>

          {/* Interactive Animated Map Showcase */}
          <div className="lg:col-span-6">
            <Card className="overflow-hidden p-4 sm:p-5">
              <div className="mb-3 flex items-center justify-between">
                <div>
                  <p className="text-xs font-bold uppercase tracking-wider text-neutral-500">
                    San Francisco Live Swarm
                  </p>
                  <p className="text-sm font-bold text-shuks-obsidian">
                    GPS Pulse &amp; 60fps Tier Interpolation
                  </p>
                </div>
                <Badge tone="gold">5 drivers nearby</Badge>
              </div>

              <LiveVectorMap
                vehicles={DEMO_SWARM}
                route={{
                  pickup: { lat: 37.7749, lng: -122.4194, label: 'Civic Center' },
                  dropoff: { lat: 37.7955, lng: -122.3937, label: 'Ferry Building' },
                }}
                heightClass="h-[320px]"
              />

              {/* Upfront Fare Preview Strip */}
              <div className="mt-4 grid grid-cols-3 gap-2.5">
                {[
                  { name: 'ShuksGo', eta: '3 min', price: '$14.80', active: false },
                  { name: 'ShuksComfort', eta: '4 min', price: '$21.40', active: true },
                  { name: 'ShuksXL', eta: '6 min', price: '$28.90', active: false },
                ].map((tier) => (
                  <div
                    key={tier.name}
                    className={`rounded-xl border p-3 transition-colors ${
                      tier.active
                        ? 'border-shuks-obsidian bg-shuks-gold/25'
                        : 'border-shuks-border bg-shuks-parchment/50'
                    }`}
                  >
                    <p className="text-xs font-bold text-shuks-obsidian">{tier.name}</p>
                    <p className="mt-0.5 text-[11px] text-neutral-600">{tier.eta} away</p>
                    <p className="mt-2 font-mono text-sm font-bold tabular-nums">{tier.price}</p>
                  </div>
                ))}
              </div>
            </Card>
          </div>
        </section>

        {/* Core Platform Capabilities */}
        <section className="border-t border-shuks-border bg-white py-16">
          <div className="mx-auto max-w-7xl px-4 sm:px-6">
            <div className="max-w-2xl">
              <p className="text-xs font-bold uppercase tracking-widest text-amber-700">
                Full-Scope Platform
              </p>
              <h2 className="mt-2 text-2xl font-extrabold tracking-tight sm:text-3xl">
                Built for passengers, drivers, and live dispatch operators
              </h2>
            </div>

            <div className="mt-10 grid gap-6 md:grid-cols-3">
              {[
                {
                  icon: <Zap className="h-5 w-5" />,
                  title: 'Transparent Upfront Pricing',
                  body: 'Compare ShuksGo, ShuksComfort, and ShuksXL side-by-side with expandable base, distance, time, surge, toll, tax, and promo breakdowns—100% admin-configurable.',
                },
                {
                  icon: <ShieldCheck className="h-5 w-5" />,
                  title: 'Safety Shield & Masked Relay',
                  body: 'Share expiring live trip links without leaking personal numbers, chat in-app, place masked Twilio Proxy calls, or trigger priority SOS alerts with webhook escalation.',
                },
                {
                  icon: <Lock className="h-5 w-5" />,
                  title: 'Sandbox-to-Live Readiness',
                  body: 'Zero blockers out of the box. Run locally with deterministic sandbox adapters and flip any provider (Stripe, Mapbox, Twilio, S3, FCM, SOS) to live via ENV variables.',
                },
              ].map((item) => (
                <Card key={item.title} className="p-6">
                  <div className="mb-4 inline-flex h-10 w-10 items-center justify-center rounded-xl bg-shuks-obsidian text-shuks-gold">
                    {item.icon}
                  </div>
                  <h3 className="text-base font-bold text-shuks-obsidian">{item.title}</h3>
                  <p className="mt-2 text-sm leading-relaxed text-neutral-600">{item.body}</p>
                </Card>
              ))}
            </div>
          </div>
        </section>

        {/* Bottom CTA */}
        <section className="mx-auto max-w-7xl px-4 py-14 sm:px-6">
          <div className="flex flex-col items-start justify-between gap-6 rounded-3xl bg-shuks-obsidian p-8 text-white sm:flex-row sm:items-center sm:p-10">
            <div className="space-y-2">
              <div className="inline-flex items-center gap-2 text-xs font-bold uppercase tracking-widest text-shuks-gold">
                <Clock className="h-3.5 w-3.5" />
                Ready in seconds
              </div>
              <h2 className="text-2xl font-extrabold tracking-tight sm:text-3xl">
                Explore every role in Sandbox or Live Mode
              </h2>
              <p className="max-w-xl text-sm text-neutral-300">
                Sign in via OTP or OAuth—or launch directly as a Passenger, KYC-Verified Driver, or
                Operations Command Lead.
              </p>
            </div>
            <Link to="/auth">
              <Button variant="gold" size="lg">
                Sign In to Shuks
                <ArrowRight className="h-4 w-4" />
              </Button>
            </Link>
          </div>
        </section>
      </main>
    </div>
  );
}
