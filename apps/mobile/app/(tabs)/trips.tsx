import React, { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { formatMoney, mobileApiFetch } from '../../src/lib/api';

interface TripRow {
  id: string;
  status: string;
  dropoffAddress: string;
  estimatedFareCents: number;
  createdAt: string;
}

export default function TripsWalletScreen() {
  const [balanceCents, setBalanceCents] = useState(0);
  const [trips, setTrips] = useState<TripRow[]>([]);
  const [notice, setNotice] = useState<string | null>(null);

  const loadData = async () => {
    try {
      const [w, t] = await Promise.all([
        mobileApiFetch<{ balanceCents: number }>('/api/v1/payments/wallet'),
        mobileApiFetch<{ trips: TripRow[] }>('/api/v1/trips?limit=15'),
      ]);
      setBalanceCents(w.balanceCents);
      setTrips(t.trips);
    } catch {
      setNotice('Sign in on the Account tab to view your Shuks Wallet & trip receipts.');
    }
  };

  useEffect(() => {
    void loadData();
  }, []);

  const topUpWallet = async () => {
    try {
      await mobileApiFetch('/api/v1/payments/intent', {
        method: 'POST',
        body: JSON.stringify({
          type: 'WALLET_TOPUP',
          amountCents: 2500,
          paymentMethodId: 'pm_card_visa',
        }),
      });
      setNotice('Added $25.00 to Shuks Wallet (tokenized Stripe checkout).');
      void loadData();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Top-up failed');
    }
  };

  return (
    <SafeAreaView style={styles.screen} edges={['bottom']}>
      <ScrollView contentContainerStyle={styles.scroll}>
        <View style={styles.walletCard}>
          <Text style={styles.walletLabel}>SHUKS WALLET BALANCE</Text>
          <Text style={styles.walletAmount}>{formatMoney(balanceCents)}</Text>
          <Pressable style={styles.goldBtn} onPress={topUpWallet}>
            <Text style={styles.goldBtnText}>+ Top Up $25.00</Text>
          </Pressable>
        </View>

        {notice && <Text style={styles.notice}>{notice}</Text>}

        <Text style={styles.sectionTitle}>Trip History &amp; Receipts</Text>
        {trips.length === 0 ? (
          <View style={styles.empty}>
            <Text style={styles.emptyText}>No trips yet. Book your first ride on the Ride tab.</Text>
          </View>
        ) : (
          trips.map((trip) => (
            <View key={trip.id} style={styles.tripRow}>
              <View style={{ flex: 1 }}>
                <Text style={styles.tripDest} numberOfLines={1}>
                  {trip.dropoffAddress}
                </Text>
                <Text style={styles.tripDate}>{new Date(trip.createdAt).toLocaleString()}</Text>
              </View>
              <View style={{ alignItems: 'flex-end' }}>
                <Text style={styles.tripPrice}>{formatMoney(trip.estimatedFareCents)}</Text>
                <Text style={styles.tripStatus}>{trip.status}</Text>
              </View>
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
  walletCard: {
    backgroundColor: '#111217',
    borderRadius: 24,
    padding: 20,
    gap: 10,
  },
  walletLabel: { color: '#A3A3A3', fontSize: 11, fontWeight: '700', letterSpacing: 1 },
  walletAmount: { color: '#FFFFFF', fontSize: 32, fontWeight: '800' },
  goldBtn: {
    minHeight: 48,
    borderRadius: 14,
    backgroundColor: '#F5C518',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 4,
  },
  goldBtnText: { color: '#111217', fontWeight: '800', fontSize: 14 },
  notice: { backgroundColor: '#FEF3C7', color: '#78350F', padding: 12, borderRadius: 14, fontSize: 12 },
  sectionTitle: { fontSize: 16, fontWeight: '800', color: '#111217' },
  empty: { padding: 20, borderRadius: 18, backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#E6E3DC' },
  emptyText: { fontSize: 13, color: '#525252' },
  tripRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 14,
    borderRadius: 18,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E6E3DC',
  },
  tripDest: { fontSize: 14, fontWeight: '700', color: '#111217' },
  tripDate: { fontSize: 11, color: '#737373', marginTop: 2 },
  tripPrice: { fontSize: 14, fontWeight: '800', color: '#111217' },
  tripStatus: { fontSize: 11, fontWeight: '700', color: '#525252', marginTop: 2 },
});
