import * as WebBrowser from 'expo-web-browser';
import { useRef, useState, type ReactNode } from 'react';
import { Image, KeyboardAvoidingView, Pressable, ScrollView, View, type TextInputInstance } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { PRIVACY_URL, TERMS_URL } from '@/lib/config';
import { Button, TextField } from '@/ui/controls';
import { Text } from '@/ui/text';
import { space, useTheme } from '@/ui/theme';

const EMAIL_RE = /^[^\s@]+@[^\s@]+$/;

export type Credentials = { email: string; password: string; displayName: string };

/** Email + password form shared by sign-in, sign-up and the guest upgrade. Field checks match the server's. */
export function AuthForm({
  mode, submitLabel, onSubmit, footer,
}: {
  mode: 'signIn' | 'signUp';
  submitLabel: string;
  onSubmit: (values: Credentials) => Promise<void>;
  footer?: ReactNode;
}) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [errors, setErrors] = useState<{ email?: string; password?: string; form?: string }>({});
  const [busy, setBusy] = useState(false);
  const passwordRef = useRef<TextInputInstance>(null);

  const submit = async () => {
    const next: typeof errors = {};
    if (!EMAIL_RE.test(email.trim())) next.email = '이메일 주소를 확인해 주세요.';
    if (mode === 'signUp' ? password.length < 6 : password.length === 0) {
      next.password = mode === 'signUp' ? '비밀번호는 6자 이상이어야 해요.' : '비밀번호를 입력해 주세요.';
    }
    setErrors(next);
    if (next.email || next.password) return;
    setBusy(true);
    try {
      await onSubmit({ email: email.trim(), password, displayName: displayName.trim() });
    } catch (err) {
      setErrors({ form: err instanceof Error ? err.message : '요청을 처리하지 못했어요.' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={{ gap: space.lg }}>
      {mode === 'signUp' && (
        <TextField
          label="이름"
          value={displayName}
          onChangeText={setDisplayName}
          placeholder="앱에서 부를 이름"
          autoComplete="name"
          textContentType="name"
          returnKeyType="next"
          maxLength={40}
        />
      )}
      <TextField
        label="이메일"
        value={email}
        onChangeText={setEmail}
        placeholder="name@example.com"
        keyboardType="email-address"
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="email"
        textContentType="emailAddress"
        returnKeyType="next"
        onSubmitEditing={() => passwordRef.current?.focus()}
        error={errors.email}
      />
      <TextField
        ref={passwordRef}
        label="비밀번호"
        value={password}
        onChangeText={setPassword}
        placeholder={mode === 'signUp' ? '6자 이상' : undefined}
        secureTextEntry
        autoCapitalize="none"
        autoComplete={mode === 'signUp' ? 'new-password' : 'current-password'}
        textContentType={mode === 'signUp' ? 'newPassword' : 'password'}
        returnKeyType="go"
        onSubmitEditing={submit}
        error={errors.password}
      />
      {errors.form && (
        <Text variant="small" tone="err" accessibilityLiveRegion="polite">
          {errors.form}
        </Text>
      )}
      <Button label={submitLabel} onPress={submit} loading={busy} />
      {footer}
    </View>
  );
}

/** Scrollable, keyboard-aware page with the app mark, used by the signed-out screens. */
export function AuthPage({ title, subtitle, children }: { title: string; subtitle: string; children: ReactNode }) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <KeyboardAvoidingView behavior="height" style={{ flex: 1, backgroundColor: colors.bg }}>
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingTop: insets.top + space.xxxl, paddingBottom: insets.bottom + space.xxxl, paddingHorizontal: space.xxl, gap: space.xxl }}
      >
        <View style={{ gap: space.md }}>
          <Image source={require('../../assets/icon.png')} style={{ width: 48, height: 48, borderRadius: 12 }} accessibilityIgnoresInvertColors />
          <Text variant="display" weight="semibold" accessibilityRole="header">
            {title}
          </Text>
          <Text tone="lo">{subtitle}</Text>
        </View>
        {children}
        <LegalLinks />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function LegalLinks() {
  return (
    <View style={{ flexDirection: 'row', gap: space.lg, justifyContent: 'center' }}>
      <Pressable accessibilityRole="link" hitSlop={8} onPress={() => WebBrowser.openBrowserAsync(TERMS_URL)}>
        <Text variant="small" tone="mute">
          서비스 약관
        </Text>
      </Pressable>
      <Pressable accessibilityRole="link" hitSlop={8} onPress={() => WebBrowser.openBrowserAsync(PRIVACY_URL)}>
        <Text variant="small" tone="mute">
          개인정보처리방침
        </Text>
      </Pressable>
    </View>
  );
}
