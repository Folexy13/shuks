import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';

export interface MobileSession {
  user: {
    id: string;
    role: 'PASSENGER' | 'DRIVER' | 'OPERATOR' | 'ADMIN';
    fullName: string;
  };
  accessToken: string;
  refreshToken?: string;
}

const KEY = 'shuks_mobile_session_v1';
let memoryFallback: string | null = null;

export async function loadMobileSession(): Promise<MobileSession | null> {
  try {
    const raw =
      Platform.OS === 'web'
        ? (typeof window !== 'undefined' ? window.localStorage.getItem(KEY) : memoryFallback)
        : await SecureStore.getItemAsync(KEY);
    return raw ? (JSON.parse(raw) as MobileSession) : null;
  } catch {
    return null;
  }
}

export async function saveMobileSession(session: MobileSession | null): Promise<void> {
  const serialized = session ? JSON.stringify(session) : null;
  if (Platform.OS === 'web') {
    memoryFallback = serialized;
    if (typeof window !== 'undefined') {
      if (serialized) window.localStorage.setItem(KEY, serialized);
      else window.localStorage.removeItem(KEY);
    }
    return;
  }
  if (serialized) {
    await SecureStore.setItemAsync(KEY, serialized);
  } else {
    await SecureStore.deleteItemAsync(KEY);
  }
}
