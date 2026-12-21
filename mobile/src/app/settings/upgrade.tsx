import { useRouter } from 'expo-router';
import { ScrollView, View } from 'react-native';
import { useAuth } from '@/lib/auth';
import { AuthForm } from '@/features/auth-form';
import { useToast } from '@/ui/feedback';
import { Text } from '@/ui/text';
import { space, useTheme } from '@/ui/theme';

/** Guest → member. The server converts the guest account in place, so everything made while browsing stays. */
export default function UpgradeScreen() {
  const router = useRouter();
  const toast = useToast();
  const { colors } = useTheme();
  const { signUp } = useAuth();
  return (
    <ScrollView keyboardShouldPersistTaps="handled" style={{ backgroundColor: colors.bg }} contentContainerStyle={{ padding: space.xl, gap: space.xl }}>
      <View style={{ gap: space.sm }}>
        <Text tone="lo">지금까지 만든 작업, 노트, 포스트잇이 그대로 새 계정으로 옮겨져요.</Text>
      </View>
      <AuthForm
        mode="signUp"
        submitLabel="계정 만들기"
        onSubmit={async ({ email, password, displayName }) => {
          await signUp(email, password, displayName || undefined);
          toast('계정을 만들었어요');
          router.back();
        }}
      />
    </ScrollView>
  );
}
