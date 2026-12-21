import { useRouter } from 'expo-router';
import { useState } from 'react';
import { KeyboardAvoidingView, ScrollView } from 'react-native';
import { api } from '@/lib/api';
import { Button, TextField } from '@/ui/controls';
import { useToast } from '@/ui/feedback';
import { Text } from '@/ui/text';
import { space, useTheme } from '@/ui/theme';

export default function PasswordScreen() {
  const router = useRouter();
  const toast = useToast();
  const { colors } = useTheme();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirmNext, setConfirmNext] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const save = async () => {
    if (next.length < 6) return setError('새 비밀번호는 6자 이상이어야 해요.');
    if (next !== confirmNext) return setError('새 비밀번호가 서로 달라요.');
    setSaving(true);
    setError(null);
    try {
      await api.changePassword(current, next);
      toast('비밀번호를 바꿨어요. 다른 기기는 로그아웃됐어요.');
      router.back();
    } catch (err) {
      setError(err instanceof Error ? err.message : '비밀번호를 바꾸지 못했어요.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <KeyboardAvoidingView behavior="height" style={{ flex: 1, backgroundColor: colors.bg }}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: space.xl, gap: space.lg }}>
        <Text tone="lo" variant="small">
          Google로 가입해 비밀번호가 없다면 현재 비밀번호는 비워 두세요. 바꾸면 이 기기를 뺀 다른 기기는 모두 로그아웃돼요.
        </Text>
        <TextField label="현재 비밀번호" value={current} onChangeText={setCurrent} secureTextEntry autoComplete="current-password" />
        <TextField label="새 비밀번호" value={next} onChangeText={setNext} secureTextEntry autoComplete="new-password" placeholder="6자 이상" />
        <TextField label="새 비밀번호 확인" value={confirmNext} onChangeText={setConfirmNext} secureTextEntry autoComplete="new-password" error={error} />
        <Button label="비밀번호 변경" onPress={save} loading={saving} />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
