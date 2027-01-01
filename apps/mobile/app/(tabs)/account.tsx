import React, { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { mobileApiFetch } from '../../src/lib/api';
import {
  loadMobileSession,
  saveMobileSession,
  type MobileSession,
} from '../../src/lib/secure-store';

export default function AccountScreen() {
  const [session, setSession] = useState<MobileSession | null>(null);
  const [email, setEmail] = useState('martin@shuks.app');
  const [role, setRole] = useState<'PASSENGER' | 'DRIVER'>('PASSENGER');
  const [status, setStatus] = useState<string | null>(null);

  useEffect(() => {
    void loadMobileSession().then(setSession);
  }, []);

  const signInSandbox = async (targetEmail: string, targetRole: 'PASSENGER' | 'DRIVER') => {
    setStatus(null);
    try {
      const otp = await mobileApiFetch<{ challengeId: string; sandboxHint?: string }>(
        '/api/v1/auth/otp/request',
        {
          method: 'POST',
          body: JSON.stringify({ channel: 'email', identifier: targetEmail, role: targetRole }),
        }
      );
      if (!otp.sandboxHint) {
        setStatus('Verification code sent to your email.');
        return;
      }
      const auth = await mobileApiFetch<MobileSession>('/api/v1/auth/otp/verify', {
        method: 'POST',
        body: JSON.stringify({
          challengeId: otp.challengeId,
          code: otp.sandboxHint,
          clientType: 'mobile',
        }),
      });
      await saveMobileSession(auth);
      setSession(auth);
      setStatus(`Signed in securely via native SecureStore as ${auth.user.fullName}.`);
    } catch (err) {
      setStatus(err instanceof Error ? err.message : 'Sign-in failed');
    }
  };

  const handleLogout = async () => {
    try {
      await mobileApiFetch('/api/v1/auth/logout', { method: 'POST', body: JSON.stringify({}) });
    } catch {
      // ignore
    }
    await saveMobileSession(null);
    setSession(null);
    setStatus('Session revoked and tokens cleared from SecureStore.');
  };

  return (
    <SafeAreaView style={styles.screen} edges={['bottom']}>
      <ScrollView contentContainerStyle={styles.scroll}>
        <View style={styles.card}>
          <Text style={styles.title}>Shuks Account &amp; Native SecureStore</Text>
          {status && <Text style={styles.notice}>{status}</Text>}

          {session ? (
            <View style={{ gap: 10 }}>
              <Text style={styles.meta}>Signed in as {session.user.fullName}</Text>
              <Text style={styles.badge}>Role: {session.user.role}</Text>
              <Pressable style={styles.logoutBtn} onPress={handleLogout}>
                <Text style={styles.logoutText}>Revoke Session &amp; Sign Out</Text>
              </Pressable>
            </View>
          ) : (
            <View style={{ gap: 10 }}>
              <TextInput
                value={email}
                onChangeText={setEmail}
                autoCapitalize="none"
                keyboardType="email-address"
                placeholder="you@example.com"
                style={styles.input}
              />
              <View style={styles.row}>
                {(['PASSENGER', 'DRIVER'] as const).map((r) => (
                  <Pressable
                    key={r}
                    style={[styles.roleBtn, role === r && styles.roleBtnActive]}
                    onPress={() => setRole(r)}
                  >
                    <Text style={styles.roleText}>{r}</Text>
                  </Pressable>
                ))}
              </View>
              <Pressable style={styles.primaryBtn} onPress={() => void signInSandbox(email, role)}>
                <Text style={styles.primaryText}>Sign In with Email OTP</Text>
              </Pressable>
              <Pressable
                style={styles.secondaryBtn}
                onPress={() => void signInSandbox('driver.comfort@shuks.app', 'DRIVER')}
              >
                <Text style={styles.secondaryText}>Quick Demo: Approved Driver</Text>
              </Pressable>
            </View>
          )}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#F7F6F2' },
  scroll: { padding: 16 },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 24,
    padding: 20,
    borderWidth: 1,
    borderColor: '#E6E3DC',
    gap: 12,
  },
  title: { fontSize: 18, fontWeight: '800', color: '#111217' },
  notice: { backgroundColor: '#ECFDF5', color: '#065F46', padding: 10, borderRadius: 12, fontSize: 12 },
  meta: { fontSize: 14, fontWeight: '700', color: '#111217' },
  badge: { fontSize: 12, fontWeight: '800', color: '#B45309' },
  input: {
    minHeight: 48,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#E6E3DC',
    backgroundColor: '#F7F6F2',
    paddingHorizontal: 14,
    fontSize: 14,
  },
  row: { flexDirection: 'row', gap: 8 },
  roleBtn: {
    flex: 1,
    minHeight: 48,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#E6E3DC',
    alignItems: 'center',
    justifyContent: 'center',
  },
  roleBtnActive: { backgroundColor: '#F5C518', borderColor: '#111217' },
  roleText: { fontSize: 12, fontWeight: '800', color: '#111217' },
  primaryBtn: {
    minHeight: 50,
    borderRadius: 16,
    backgroundColor: '#111217',
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryText: { color: '#F5C518', fontWeight: '800', fontSize: 14 },
  secondaryBtn: {
    minHeight: 48,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#E6E3DC',
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryText: { color: '#111217', fontWeight: '700', fontSize: 13 },
  logoutBtn: {
    minHeight: 48,
    borderRadius: 14,
    backgroundColor: '#DC2626',
    alignItems: 'center',
    justifyContent: 'center',
  },
  logoutText: { color: '#FFFFFF', fontWeight: '800', fontSize: 13 },
});
