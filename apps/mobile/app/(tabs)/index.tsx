import React, { useEffect, useState } from 'react';
import {
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AnimatedRideMap } from '../../src/components/AnimatedRideMap';
import { formatMoney, mobileApiFetch } from '../../src/lib/api';

interface TierOption {
  tier: 'SHUKS_GO' | 'SHUKS_COMFORT' | 'SHUKS_XL';
  etaMinutes: number;
  capacity: number;
  totalCents: number;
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

const DEFAULT_PICKUP = {
  address: 'Civic Center Plaza, San Francisco, CA',
  lat: 37.7749,
  lng: -122.4194,
};

const QUICK_DESTINATIONS = [
  { label: 'Home', address: '742 Valencia St, San Francisco, CA', lat: 37.7614, lng: -122.4216 },
  { label: 'Work', address: '425 Mission St, San Francisco, CA', lat: 37.7897, lng: -122.3968 },
  { label: 'SFO Airport', address: 'San Francisco International Airport', lat: 37.6213, lng: -122.379 },
];

export default function PassengerHomeScreen() {
  const [query, setQuery] = useState('');
  const [selectedDest, setSelectedDest] = useState<(typeof QUICK_DESTINATIONS)[0] | null>(null);
  const [promoCode, setPromoCode] = useState('');
  const [tiers, setTiers] = useState<TierOption[]>([]);
  const [selectedTier, setSelectedTier] = useState<TierOption['tier']>('SHUKS_COMFORT');
  const [showBreakdown, setShowBreakdown] = useState(false);
  const [activeTripId, setActiveTripId] = useState<string | null>(null);
  const [activeStatus, setActiveStatus] = useState<string | null>(null);
  const [maskedNumber, setMaskedNumber] = useState<string | null>(null);
  const [shareUrl, setShareUrl] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const sheetLift = useSharedValue(0);

  useEffect(() => {
    sheetLift.value = withSpring(selectedDest || activeTripId ? -8 : 0, {
      damping: 16,
      stiffness: 180,
    });
  }, [selectedDest, activeTripId, sheetLift]);

  const sheetStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: sheetLift.value }],
  }));

  const requestEstimate = async (dest: (typeof QUICK_DESTINATIONS)[0]) => {
    setSelectedDest(dest);
    setStatusMsg(null);
    try {
      const res = await mobileApiFetch<{ tiers: TierOption[] }>('/api/v1/trips/estimate', {
        method: 'POST',
        body: JSON.stringify({
          pickup: DEFAULT_PICKUP,
          dropoff: { address: dest.address, lat: dest.lat, lng: dest.lng },
          waypoints: [],
          promoCode: promoCode.trim() || undefined,
        }),
      });
      setTiers(res.tiers);
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Sign in on Account tab to estimate fares');
    }
  };

  const confirmBooking = async () => {
    if (!selectedDest) return;
    try {
      const res = await mobileApiFetch<{ trip: { id: string; status: string } }>('/api/v1/trips', {
        method: 'POST',
        body: JSON.stringify({
          vehicleTier: selectedTier,
          pickup: DEFAULT_PICKUP,
          dropoff: { address: selectedDest.address, lat: selectedDest.lat, lng: selectedDest.lng },
          waypoints: [],
          promoCode: promoCode.trim() || undefined,
          paymentMethod: 'STRIPE',
          paymentMethodId: 'pm_card_visa',
        }),
      });
      setActiveTripId(res.trip.id);
      setActiveStatus(res.trip.status);
      setStatusMsg(`Ride requested (${res.trip.id.slice(0, 8)}) — matching nearby driver!`);
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Booking failed');
    }
  };

  const triggerSos = async () => {
    if (!activeTripId) return;
    try {
      const res = await mobileApiFetch<{ alertId: string }>('/api/v1/safety/sos', {
        method: 'POST',
        body: JSON.stringify({
          tripId: activeTripId,
          lat: DEFAULT_PICKUP.lat,
          lng: DEFAULT_PICKUP.lng,
          notes: 'Mobile Safety Shield SOS triggered',
        }),
      });
      setStatusMsg(`SOS Alert ${res.alertId.slice(0, 8)} sent to Operations Command Center.`);
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'SOS request failed');
    }
  };

  const shareLiveLink = async () => {
    if (!activeTripId) return;
    try {
      const res = await mobileApiFetch<{ shareUrl: string }>('/api/v1/safety/share', {
        method: 'POST',
        body: JSON.stringify({ tripId: activeTripId, expiresInMinutes: 120 }),
      });
      setShareUrl(res.shareUrl);
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Unable to generate share link');
    }
  };

  const requestMaskedCall = async () => {
    if (!activeTripId) return;
    try {
      const res = await mobileApiFetch<{ maskedProxyNumber: string }>(
        `/api/v1/trips/${activeTripId}/chat`,
        { method: 'POST', body: JSON.stringify({ mode: 'MASKED_CALL' }) }
      );
      setMaskedNumber(res.maskedProxyNumber);
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Unable to create masked call');
    }
  };

  const chosenQuote = tiers.find((t) => t.tier === selectedTier);

  return (
    <SafeAreaView style={styles.screen} edges={['bottom']}>
      <ScrollView contentContainerStyle={styles.scroll}>
        <AnimatedRideMap hasRoute={Boolean(selectedDest || activeTripId)} />

        <Animated.View style={[styles.sheet, sheetStyle]}>
          <View style={styles.handle} />
          <Text style={styles.heading}>Where to?</Text>
          <Text style={styles.sub}>Tap a saved place or search for upfront pricing</Text>

          {statusMsg && <Text style={styles.notice}>{statusMsg}</Text>}

          {activeTripId ? (
            <View style={styles.section}>
              <Text style={styles.badgeText}>ACTIVE TRIP • {activeStatus}</Text>
              <View style={styles.row}>
                <Pressable style={styles.secondaryBtn} onPress={requestMaskedCall}>
                  <Text style={styles.secondaryBtnText}>Masked Call</Text>
                </Pressable>
                <Pressable style={styles.secondaryBtn} onPress={shareLiveLink}>
                  <Text style={styles.secondaryBtnText}>Share Live</Text>
                </Pressable>
                <Pressable style={styles.sosBtn} onPress={triggerSos}>
                  <Text style={styles.sosBtnText}>SOS</Text>
                </Pressable>
              </View>
              {maskedNumber && (
                <Pressable onPress={() => void Linking.openURL(`tel:${maskedNumber}`)}>
                  <Text style={styles.metaText}>Proxy Relay: {maskedNumber} (Tap to dial)</Text>
                </Pressable>
              )}
              {shareUrl && <Text style={styles.metaText}>Live Share: {shareUrl}</Text>}
              <Pressable
                style={styles.secondaryBtn}
                onPress={() => {
                  setActiveTripId(null);
                  setSelectedDest(null);
                  setTiers([]);
                }}
              >
                <Text style={styles.secondaryBtnText}>Start New Booking</Text>
              </Pressable>
            </View>
          ) : (
            <>
              <TextInput
                value={query}
                onChangeText={setQuery}
                placeholder="Search airport, street, or landmark..."
                style={styles.input}
                placeholderTextColor="#737373"
              />

              <View style={styles.row}>
                {QUICK_DESTINATIONS.map((dest) => (
                  <Pressable
                    key={dest.label}
                    style={[
                      styles.chip,
                      selectedDest?.label === dest.label && styles.chipActive,
                    ]}
                    onPress={() => void requestEstimate(dest)}
                  >
                    <Text style={styles.chipText}>{dest.label}</Text>
                  </Pressable>
                ))}
              </View>

              {tiers.length > 0 && (
                <View style={styles.section}>
                  <View style={styles.row}>
                    {tiers.map((t) => (
                      <Pressable
                        key={t.tier}
                        style={[
                          styles.tierCard,
                          selectedTier === t.tier && styles.tierCardActive,
                        ]}
                        onPress={() => setSelectedTier(t.tier)}
                      >
                        <Text style={styles.tierName}>{t.tier.replace('SHUKS_', 'Shuks ')}</Text>
                        <Text style={styles.tierMeta}>
                          {t.etaMinutes}m • {t.capacity} seats
                        </Text>
                        <Text style={styles.tierPrice}>{formatMoney(t.totalCents)}</Text>
                      </Pressable>
                    ))}
                  </View>

                  {chosenQuote && (
                    <Pressable
                      style={styles.breakdownToggle}
                      onPress={() => setShowBreakdown((v) => !v)}
                    >
                      <Text style={styles.breakdownTitle}>
                        {showBreakdown ? 'Hide Fare Breakdown ▲' : 'View Upfront Fare Breakdown ▼'}
                      </Text>
                      {showBreakdown && (
                        <Text style={styles.metaText}>
                          Base {formatMoney(chosenQuote.breakdown.baseCents)} • Dist/Time{' '}
                          {formatMoney(
                            chosenQuote.breakdown.distanceCents + chosenQuote.breakdown.timeCents
                          )}{' '}
                          • Surge {chosenQuote.breakdown.surgeMultiplier}x • Tax{' '}
                          {formatMoney(chosenQuote.breakdown.taxCents)}
                        </Text>
                      )}
                    </Pressable>
                  )}

                  <TextInput
                    value={promoCode}
                    onChangeText={setPromoCode}
                    placeholder="Promo code (e.g. SHUKS20)"
                    autoCapitalize="characters"
                    style={styles.input}
                  />

                  <Pressable style={styles.primaryBtn} onPress={confirmBooking}>
                    <Text style={styles.primaryBtnText}>
                      Confirm {selectedTier.replace('SHUKS_', 'Shuks ')} •{' '}
                      {formatMoney(chosenQuote?.totalCents ?? 0)}
                    </Text>
                  </Pressable>
                </View>
              )}
            </>
          )}
        </Animated.View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#F7F6F2' },
  scroll: { padding: 16, gap: 16 },
  sheet: {
    backgroundColor: '#FFFFFF',
    borderRadius: 24,
    padding: 18,
    borderWidth: 1,
    borderColor: '#E6E3DC',
    gap: 12,
  },
  handle: {
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: '#D6D3CB',
    alignSelf: 'center',
  },
  heading: { fontSize: 22, fontWeight: '800', color: '#111217' },
  sub: { fontSize: 13, color: '#525252' },
  notice: {
    backgroundColor: '#FEF3C7',
    color: '#78350F',
    padding: 10,
    borderRadius: 12,
    fontSize: 12,
    fontWeight: '700',
  },
  input: {
    minHeight: 48,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#E6E3DC',
    backgroundColor: '#F7F6F2',
    paddingHorizontal: 14,
    fontSize: 14,
    color: '#111217',
  },
  row: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  chip: {
    minHeight: 48,
    paddingHorizontal: 14,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#E6E3DC',
    backgroundColor: '#FFFFFF',
    justifyContent: 'center',
  },
  chipActive: { backgroundColor: '#F5C518', borderColor: '#111217' },
  chipText: { fontSize: 13, fontWeight: '700', color: '#111217' },
  section: { gap: 10, marginTop: 4 },
  tierCard: {
    flex: 1,
    minWidth: 96,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E6E3DC',
    padding: 10,
    backgroundColor: '#FFFFFF',
  },
  tierCardActive: { borderColor: '#111217', backgroundColor: '#FEF9C3' },
  tierName: { fontSize: 12, fontWeight: '800', color: '#111217' },
  tierMeta: { fontSize: 11, color: '#525252', marginTop: 2 },
  tierPrice: { fontSize: 14, fontWeight: '800', color: '#111217', marginTop: 6 },
  breakdownToggle: {
    padding: 10,
    borderRadius: 12,
    backgroundColor: '#F7F6F2',
    gap: 6,
  },
  breakdownTitle: { fontSize: 12, fontWeight: '700', color: '#111217' },
  metaText: { fontSize: 12, color: '#404040' },
  badgeText: { fontSize: 12, fontWeight: '800', color: '#111217' },
  primaryBtn: {
    minHeight: 50,
    borderRadius: 16,
    backgroundColor: '#111217',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
  },
  primaryBtnText: { color: '#F5C518', fontWeight: '800', fontSize: 14 },
  secondaryBtn: {
    flex: 1,
    minHeight: 48,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#E6E3DC',
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
  },
  secondaryBtnText: { color: '#111217', fontWeight: '700', fontSize: 12 },
  sosBtn: {
    minHeight: 48,
    minWidth: 72,
    borderRadius: 14,
    backgroundColor: '#DC2626',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 14,
  },
  sosBtnText: { color: '#FFFFFF', fontWeight: '800', fontSize: 13 },
});
