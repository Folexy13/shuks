import React from 'react';
import { Tabs } from 'expo-router';

export default function TabsLayout() {
  return (
    <Tabs
      screenOptions={{
        headerStyle: { backgroundColor: '#F7F6F2' },
        headerTitleStyle: { fontWeight: '800', color: '#111217' },
        tabBarActiveTintColor: '#111217',
        tabBarInactiveTintColor: '#737373',
        tabBarStyle: {
          backgroundColor: '#FFFFFF',
          borderTopColor: '#E6E3DC',
          height: 64,
          paddingBottom: 8,
          paddingTop: 6,
        },
      }}
    >
      <Tabs.Screen name="index" options={{ title: 'Ride', headerTitle: 'Shuks' }} />
      <Tabs.Screen name="trips" options={{ title: 'Trips & Wallet', headerTitle: 'Trips & Wallet' }} />
      <Tabs.Screen name="driver" options={{ title: 'Driver', headerTitle: 'Driver Companion' }} />
      <Tabs.Screen name="account" options={{ title: 'Account', headerTitle: 'Account & Safety' }} />
    </Tabs>
  );
}
