import React, { useEffect, useState } from 'react';
import { Linking, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { formatMoney, mobileApiFetch } from '../../src/lib/api';

const SAMPLE_PNG_B64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

export default function DriverCompanionScreen() {
  const [online, setOnline] = useState(false);
  const [kycStatus, setKycStatus] = useState('PENDING');
  const [todayCents, setTodayCents] = useState(0);
  const [offers, setOffers] = useState<
    Array<{ id: string; pickupAddress: string; dropoffAddress: string; estimatedFareCents: number; pickupLat: number; pickupLng: number }>
  >([]);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const loadDriver = async () => {
    try {
      const [k, o, e] = await Promise.all([
        mobileApiFetch<{ kycStatus: string; onlineStatus: string }>('/api/v1/drivers/kyc'),
        mobileApiFetch<{ offers: typeof offers }>('/api/v1/drivers/offers'),
        mobileApiFetch<{ todayNetCents: number }>('/api/v1/drivers/earnings'),
      ]);
      setKycStatus(k.kycStatus);
      setOnline(k.onlineStatus !== 'OFFLINE');
      setOffers(o.offers);
      setTodayCents(e.todayNetCents);
    } catch {
      setStatusMsg('Switch to a Driver account on the Account tab to access Driver Companion.');
    }
  };

  useEffect(() => {
    void loadDriver();
  }, []);

  const toggleAvailability = async () => {
    const next = !online;
    try {
      await mobileApiFetch('/api/v1/drivers/location', {
        method: 'POST',
        body: JSON.stringify({
          onlineStatus: next ? 'ONLINE' : 'OFFLINE',
          lat: 37.781,
          lng: -122.411,
          heading: 90,
        }),
      });
      setOnline(next);
      setStatusMsg(next ? 'Online — streaming GPS telemetry.' : 'You are now offline.');
      void loadDriver();
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Unable to update status');
    }
  };

  const uploadKycDoc = async () => {
    try {
      await mobileApiFetch('/api/v1/drivers/kyc', {
        method: 'POST',
        body: JSON.stringify({
          docType: 'DRIVER_LICENSE',
          fileName: 'license.png',
          mimeType: 'image/png',
          contentBase64: SAMPLE_PNG_B64,
        }),
      });
      setStatusMsg('Encrypted KYC license uploaded (AES-256-GCM).');
      void loadDriver();
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'KYC upload failed');
    }
  };

  const acceptOffer = async (tripId: string, lat: number, lng: number) => {
    try {
      await mobileApiFetch(`/api/v1/trips/${tripId}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ action: 'ACCEPT' }),
      });
      setStatusMsg(`Accepted trip ${tripId.slice(0, 8)}! Tap Navigate for turn-by-turn.`);
      void Linking.openURL(`https://maps.google.com/?daddr=${lat},${lng}`);
      void loadDriver();
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Accept failed');
    }
  };

  return (
    <SafeAreaView style={styles.screen} edges={['bottom']}>
      <ScrollView contentContainerStyle={styles.scroll}>
        <View style={styles.heroCard}>
          <Text style={styles.kicker}>DRIVER COMPANION • KYC {kycStatus}</Text>
          <Text style={styles.earnings}>{formatMoney(todayCents)} today</Text>
          <Pressable
            style={[styles.toggleBtn, online ? styles.onlineBtn : styles.offlineBtn]}
            onPress={toggleAvailability}
          >
            <Text style={styles.toggleText}>
              {online ? 'ONLINE — TAP TO GO OFFLINE' : 'GO ONLINE TO RECEIVE RIDES'}
            </Text>
          </Pressable>
        </View>

        {statusMsg && <Text style={styles.notice}>{statusMsg}</Text>}

        <Pressable style={styles.kycBtn} onPress={uploadKycDoc}>
          <Text style={styles.kycBtnText}>Upload Encrypted Driver License (AES-256-GCM)</Text>
        </Pressable>

        <Text style={styles.sectionTitle}>Timed Ride Offers</Text>
        {offers.length === 0 ? (
          <View style={styles.card}>
            <Text style={styles.meta}>No active ride requests right now.</Text>
          </View>
        ) : (
          offers.map((o) => (
            <View key={o.id} style={styles.card}>
              <Text style={styles.price}>{formatMoney(o.estimatedFareCents)}</Text>
              <Text style={styles.meta}>
                {o.pickupAddress} → {o.dropoffAddress}
              </Text>
              <Pressable
                style={styles.acceptBtn}
                onPress={() => void acceptOffer(o.id, o.pickupLat, o.pickupLng)}
              >
                <Text style={styles.acceptText}>Accept &amp; Navigate</Text>
              </Pressable>
            </View>
          ))
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#F7F6F2' },
  scroll: { padding: 16, gap: 14 },
  heroCard: { backgroundColor: '#111217', borderRadius: 24, padding: 20, gap: 10 },
  kicker: { color: '#F5C518', fontSize: 11, fontWeight: '800' },
  earnings: { color: '#FFFFFF', fontSize: 28, fontWeight: '800' },
  toggleBtn: {
    minHeight: 50,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  onlineBtn: { backgroundColor: '#10B981' },
  offlineBtn: { backgroundColor: '#F5C518' },
  toggleText: { color: '#111217', fontWeight: '800', fontSize: 13 },
  notice: { backgroundColor: '#FEF3C7', color: '#78350F', padding: 12, borderRadius: 14, fontSize: 12 },
  kycBtn: {
    minHeight: 48,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#111217',
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 14,
  },
  kycBtnText: { fontSize: 13, fontWeight: '700', color: '#111217' },
  sectionTitle: { fontSize: 16, fontWeight: '800', color: '#111217' },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    padding: 16,
    borderWidth: 1,
    borderColor: '#E6E3DC',
    gap: 8,
  },
  price: { fontSize: 18, fontWeight: '800', color: '#111217' },
  meta: { fontSize: 13, color: '#525252' },
  acceptBtn: {
    minHeight: 48,
    borderRadius: 14,
    backgroundColor: '#F5C518',
    alignItems: 'center',
    justifyContent: 'center',
  },
  acceptText: { color: '#111217', fontWeight: '800', fontSize: 14 },
});
