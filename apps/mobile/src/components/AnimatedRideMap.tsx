import React, { useEffect } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Line, Path } from 'react-native-svg';

export interface MobileSwarmMarker {
  id: string;
  tier: 'SHUKS_GO' | 'SHUKS_COMFORT' | 'SHUKS_XL';
  xPct: number;
  yPct: number;
}

const DEFAULT_SWARM: MobileSwarmMarker[] = [
  { id: 'm1', tier: 'SHUKS_GO', xPct: 32, yPct: 38 },
  { id: 'm2', tier: 'SHUKS_COMFORT', xPct: 62, yPct: 44 },
  { id: 'm3', tier: 'SHUKS_XL', xPct: 48, yPct: 66 },
  { id: 'm4', tier: 'SHUKS_GO', xPct: 26, yPct: 62 },
];

export function AnimatedRideMap({
  hasRoute = false,
  swarm = DEFAULT_SWARM,
}: {
  hasRoute?: boolean;
  swarm?: MobileSwarmMarker[];
}) {
  const reducedMotion = useReducedMotion();
  const pulse = useSharedValue(0);
  const drift = useSharedValue(0);

  useEffect(() => {
    if (reducedMotion) return;
    pulse.value = withRepeat(
      withTiming(1, { duration: 2200, easing: Easing.out(Easing.cubic) }),
      -1,
      false
    );
    drift.value = withRepeat(
      withTiming(1, { duration: 4800, easing: Easing.inOut(Easing.sin) }),
      -1,
      true
    );
  }, [reducedMotion, pulse, drift]);

  const pulseStyle = useAnimatedStyle(() => ({
    transform: [{ scale: 0.7 + pulse.value * 1.9 }],
    opacity: 0.75 * (1 - pulse.value),
  }));

  const driftStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: (drift.value - 0.5) * 14 }, { translateY: (drift.value - 0.5) * 10 }],
  }));

  return (
    <View style={styles.container} accessibilityLabel="Animated GPS ride map">
      <Svg width="100%" height="100%" viewBox="0 0 100 100" preserveAspectRatio="none">
        <Path d="M 78 0 L 100 0 L 100 100 L 84 100 Q 76 58 80 28 Z" fill="#DCE8F2" />
        {[20, 40, 60, 80].map((v) => (
          <React.Fragment key={v}>
            <Line x1={v} y1={0} x2={v} y2={100} stroke="#DDD8CC" strokeWidth="0.6" />
            <Line x1={0} y1={v} x2={100} y2={v} stroke="#DDD8CC" strokeWidth="0.6" />
          </React.Fragment>
        ))}
        <Path d="M 12 84 L 74 22 M 8 48 L 78 48" stroke="#FFFFFF" strokeWidth="2.2" fill="none" />
        {hasRoute && (
          <Path
            d="M 48 52 Q 56 32 72 24"
            stroke="#111217"
            strokeWidth="2.4"
            strokeDasharray="4 2"
            fill="none"
          />
        )}
      </Svg>

      {/* Breathing GPS Origin Pulse */}
      <View style={styles.originWrapper}>
        <Animated.View style={[styles.pulseRing, pulseStyle]} />
        <View style={styles.originCore}>
          <View style={styles.originDot} />
        </View>
      </View>

      {/* Smoothly Interpolated Nearby Vehicle Swarm */}
      {swarm.map((m) => (
        <Animated.View
          key={m.id}
          style={[
            styles.vehicleChip,
            driftStyle,
            {
              left: `${m.xPct}%`,
              top: `${m.yPct}%`,
              backgroundColor: m.tier === 'SHUKS_COMFORT' ? '#F5C518' : '#111217',
            },
          ]}
        >
          <Text
            style={{
              fontSize: 9,
              fontWeight: '800',
              color: m.tier === 'SHUKS_COMFORT' ? '#111217' : '#F5C518',
            }}
          >
            {m.tier === 'SHUKS_XL' ? 'XL' : m.tier === 'SHUKS_COMFORT' ? 'CM' : 'GO'}
          </Text>
        </Animated.View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    height: 260,
    width: '100%',
    borderRadius: 24,
    overflow: 'hidden',
    backgroundColor: '#EFECE4',
    borderWidth: 1,
    borderColor: '#E6E3DC',
    position: 'relative',
  },
  originWrapper: {
    position: 'absolute',
    left: '48%',
    top: '52%',
    marginLeft: -10,
    marginTop: -10,
    width: 20,
    height: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pulseRing: {
    position: 'absolute',
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: '#F5C518',
  },
  originCore: {
    width: 16,
    height: 16,
    borderRadius: 8,
    backgroundColor: '#111217',
    borderWidth: 2,
    borderColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  originDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#F5C518',
  },
  vehicleChip: {
    position: 'absolute',
    paddingHorizontal: 6,
    paddingVertical: 4,
    borderRadius: 999,
    borderWidth: 1.5,
    borderColor: '#FFFFFF',
  },
});
