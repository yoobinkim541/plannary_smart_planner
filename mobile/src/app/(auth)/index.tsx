import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { AuthForm, AuthPage } from '@/features/auth-form';
import { Button } from '@/ui/controls';
import { Text } from '@/ui/text';
import { space, useTheme } from '@/ui/theme';

export default function SignInScreen() {
  const router = useRouter();
  const { signIn, continueAsGuest, signInWithGoogle } = useAuth();
  const { colors } = useTheme();
  const authConfig = useQuery({ queryKey: ['auth-config'], queryFn: api.config, staleTime: Infinity });
  const [busy, setBusy] = useState<'guest' | 'google' | null>(null);
  const [error, setError] = useState<string | null>(null);

  const run = async (kind: 'guest' | 'google', action: () => Promise<unknown>) => {
    setError(null);
    setBusy(kind);
    try {
      await action();
    } catch (err) {
      setError(err instanceof Error ? err.message : '요청을 처리하지 못했어요.');
    } finally {
      setBusy(null);
    }
  };

  return (
    <AuthPage title="로그인" subtitle="할 일, 프로젝트, 노트를 웹과 같은 계정으로 이어서 써요.">
      <AuthForm
        mode="signIn"
        submitLabel="로그인"
        onSubmit={({ email, password }) => signIn(email, password)}
        footer={
          <Button kind="ghost" label="새 계정 만들기" onPress={() => router.push('/(auth)/signup')} />
        }
      />
      <View style={{ gap: space.md }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
          <View style={{ flex: 1, height: 1, backgroundColor: colors.border }} />
          <Text variant="small" tone="mute">
            또는
          </Text>
          <View style={{ flex: 1, height: 1, backgroundColor: colors.border }} />
        </View>
        {authConfig.data?.googleClientId && (
          <Button kind="secondary" label="Google로 계속하기" loading={busy === 'google'} onPress={() => run('google', signInWithGoogle)} />
        )}
        <Button kind="secondary" label="로그인 없이 둘러보기" loading={busy === 'guest'} onPress={() => run('guest', continueAsGuest)} />
        <Text variant="small" tone="mute">
          둘러보기는 예시 데이터가 채워진 개인 공간에서 시작해요. 가입하면 그 공간이 그대로 내 계정이 되고, 가입하지 않으면 3일 뒤 지워져요.
        </Text>
        {error && (
          <Text variant="small" tone="err" accessibilityLiveRegion="polite">
            {error}
          </Text>
        )}
      </View>
    </AuthPage>
  );
}
