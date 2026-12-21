import { Tabs } from 'expo-router';
import { BookOpen, Ellipsis, House, ListTodo, StickyNote, type LucideIcon } from 'lucide-react-native';
import { StyleSheet, View, type ColorValue } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { FONT_FAMILY } from '@/ui/text';
import { iconStroke, useTheme } from '@/ui/theme';

const tabIcon = (Glyph: LucideIcon) =>
  function TabIcon({ color }: { color: ColorValue }) {
    return <Glyph size={22} strokeWidth={iconStroke} color={typeof color === 'string' ? color : undefined} />;
  };

export default function TabsLayout() {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <View style={{ flex: 1 }}>
      <Tabs
        screenOptions={{
          headerShown: false,
          tabBarActiveTintColor: colors.accentInk,
          tabBarInactiveTintColor: colors.textMute,
          tabBarStyle: { backgroundColor: colors.bg, borderTopColor: colors.border, borderTopWidth: StyleSheet.hairlineWidth },
          tabBarLabelStyle: { fontFamily: FONT_FAMILY, fontSize: 12, fontWeight: '500' },
          sceneStyle: { backgroundColor: colors.bg },
        }}
      >
        <Tabs.Screen name="index" options={{ title: '홈', tabBarIcon: tabIcon(House) }} />
        <Tabs.Screen name="tasks" options={{ title: '작업', tabBarIcon: tabIcon(ListTodo) }} />
        <Tabs.Screen name="notes" options={{ title: '포스트잇', tabBarIcon: tabIcon(StickyNote) }} />
        <Tabs.Screen name="wiki" options={{ title: '노트', tabBarIcon: tabIcon(BookOpen) }} />
        <Tabs.Screen name="more" options={{ title: '더보기', tabBarIcon: tabIcon(Ellipsis) }} />
      </Tabs>
      {/* The app draws edge to edge, so tab lists scroll under the status bar; this strip keeps the clock readable. */}
      <View style={{ position: 'absolute', top: 0, left: 0, right: 0, height: insets.top, backgroundColor: colors.bg, pointerEvents: 'none' }} />
    </View>
  );
}
