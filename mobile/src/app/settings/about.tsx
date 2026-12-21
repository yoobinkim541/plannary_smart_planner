import * as WebBrowser from 'expo-web-browser';
import { ChevronRight, FileText, Mail, Shield, Trash2 } from 'lucide-react-native';
import { Linking, ScrollView, View } from 'react-native';
import { APP_VERSION, BUILD_NUMBER, PRIVACY_URL, SUPPORT_EMAIL, TERMS_URL, WEB_URL } from '@/lib/config';
import { ListRow, ListSection } from '@/ui/controls';
import { Icon } from '@/ui/icon';
import { Text } from '@/ui/text';
import { space, useTheme } from '@/ui/theme';

const chevron = <Icon icon={ChevronRight} tone="mute" size={18} />;

export default function AboutScreen() {
  const { colors } = useTheme();
  return (
    <ScrollView style={{ backgroundColor: colors.bg }} contentContainerStyle={{ paddingVertical: space.xl, gap: space.xxl }}>
      <View style={{ paddingHorizontal: space.xl, gap: 2 }}>
        <Text variant="bodyLg" weight="semibold">
          Planary
        </Text>
        <Text variant="small" tone="lo">
          버전 {APP_VERSION} ({BUILD_NUMBER})
        </Text>
      </View>
      <ListSection>
        <ListRow first icon={FileText} title="서비스 약관" trailing={chevron} onPress={() => WebBrowser.openBrowserAsync(TERMS_URL)} />
        <ListRow icon={Shield} title="개인정보처리방침" trailing={chevron} onPress={() => WebBrowser.openBrowserAsync(PRIVACY_URL)} />
        <ListRow icon={Trash2} title="계정 삭제 안내" trailing={chevron} onPress={() => WebBrowser.openBrowserAsync(`${WEB_URL}/account/delete`)} />
        <ListRow icon={Mail} title="문의하기" subtitle={SUPPORT_EMAIL} onPress={() => Linking.openURL(`mailto:${SUPPORT_EMAIL}?subject=Planary%20앱%20문의`)} />
      </ListSection>
      <ListSection title="오픈소스">
        <View style={{ paddingHorizontal: space.xl, paddingVertical: space.md, gap: space.sm }}>
          <Text variant="small" tone="lo">
            Pretendard 글꼴은 SIL Open Font License 1.1을 따릅니다. Copyright (c) 2021, Kil Hyung-jin.
          </Text>
          <Text variant="small" tone="lo">
            React Native, Expo, TanStack Query, Lucide 아이콘 등 MIT, ISC 라이선스 오픈소스를 사용합니다.
          </Text>
        </View>
      </ListSection>
    </ScrollView>
  );
}
