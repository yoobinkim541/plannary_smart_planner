import * as Linking from 'expo-linking';
import { View } from 'react-native';
import { Button } from '@/ui/controls';
import { Text } from '@/ui/text';
import { space, useTheme } from '@/ui/theme';

/** Shown when the server says this build is older than the oldest one it still supports (/api/mobile/config). */
export function UpdateRequired({ storeUrl }: { storeUrl: string | null }) {
  const { colors } = useTheme();
  return (
    <View style={{ flex: 1, backgroundColor: colors.bg, justifyContent: 'center', padding: space.xxl, gap: space.md }}>
      <Text variant="title" weight="semibold" accessibilityRole="header">
        새 버전으로 업데이트해 주세요
      </Text>
      <Text tone="lo">이 버전은 더 이상 서버와 맞지 않아요. Google Play에서 Planary를 업데이트하면 계속 쓸 수 있어요.</Text>
      {storeUrl && <Button label="Google Play에서 업데이트" onPress={() => Linking.openURL(storeUrl)} style={{ marginTop: space.sm }} />}
    </View>
  );
}
