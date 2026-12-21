import { useEffect, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, Pressable, StyleSheet, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { useTheme } from './theme';

const AnimatedPath = Animated.createAnimatedComponent(Path);
// The logo's check, scaled into a 24-unit box.
const CHECK = 'M6 12.5L10.2 16.5L18 7.5';
const CHECK_LENGTH = 18;

/**
 * The app's signature: ticking a task fills the box with teal and draws the logo's check stroke (120ms).
 * With reduced motion on, the check appears without the draw.
 */
export function Checkbox({
  checked, onToggle, label, size = 24,
}: {
  checked: boolean;
  onToggle: () => void;
  label: string;
  size?: number;
}) {
  const { colors } = useTheme();
  const [progress] = useState(() => new Animated.Value(checked ? 1 : 0));
  const [reduceMotion, setReduceMotion] = useState(false);

  useEffect(() => {
    AccessibilityInfo.isReduceMotionEnabled().then(setReduceMotion).catch(() => undefined);
  }, []);

  useEffect(() => {
    if (reduceMotion) {
      progress.setValue(checked ? 1 : 0);
      return;
    }
    Animated.timing(progress, {
      toValue: checked ? 1 : 0,
      duration: 140,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: false,
    }).start();
  }, [checked, reduceMotion, progress]);

  return (
    <Pressable
      onPress={onToggle}
      hitSlop={10}
      accessibilityRole="checkbox"
      accessibilityState={{ checked }}
      accessibilityLabel={label}
    >
      <View
        style={[
          styles.box,
          {
            width: size,
            height: size,
            borderColor: checked ? colors.accent : colors.borderStrong,
            backgroundColor: checked ? colors.accent : 'transparent',
          },
        ]}
      >
        <Svg width={size} height={size} viewBox="0 0 24 24">
          <AnimatedPath
            d={CHECK}
            stroke={colors.onAccent}
            strokeWidth={2.4}
            strokeLinecap="round"
            strokeLinejoin="round"
            fill="none"
            strokeDasharray={CHECK_LENGTH}
            strokeDashoffset={progress.interpolate({ inputRange: [0, 1], outputRange: [CHECK_LENGTH, 0] })}
          />
        </Svg>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  box: { borderRadius: 7, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
});
