import { useRouter } from 'expo-router';
import { useAuth } from '@/lib/auth';
import { AuthForm, AuthPage } from '@/features/auth-form';
import { Button } from '@/ui/controls';

export default function SignUpScreen() {
  const router = useRouter();
  const { signUp } = useAuth();
  return (
    <AuthPage title="계정 만들기" subtitle="이메일과 비밀번호만 있으면 돼요. 웹에서도 같은 계정으로 로그인할 수 있어요.">
      <AuthForm
        mode="signUp"
        submitLabel="계정 만들기"
        onSubmit={({ email, password, displayName }) => signUp(email, password, displayName || undefined)}
        footer={<Button kind="ghost" label="이미 계정이 있어요" onPress={() => router.back()} />}
      />
    </AuthPage>
  );
}
