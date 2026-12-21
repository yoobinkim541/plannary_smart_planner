import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { KeyboardAvoidingView, ScrollView } from 'react-native';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { queryKeys } from '@/lib/query';
import { Button, TextField } from '@/ui/controls';
import { useToast } from '@/ui/feedback';
import { space, useTheme } from '@/ui/theme';

export default function ProfileScreen() {
  const { me } = useAuth();
  const router = useRouter();
  const toast = useToast();
  const qc = useQueryClient();
  const { colors } = useTheme();
  const [name, setName] = useState(me?.displayName ?? '');
  const [school, setSchool] = useState(me?.school ?? '');
  const [studentId, setStudentId] = useState(me?.studentId ?? '');
  const [bio, setBio] = useState(me?.bio ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    if (!name.trim()) {
      setError('이름을 입력해 주세요.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const updated = await api.updateProfile({
        name: name.trim(),
        photoURL: me?.photoURL ?? null,
        school: school.trim() || null,
        studentId: studentId.trim() || null,
        bio: bio.trim() || null,
      });
      qc.setQueryData(queryKeys.me, updated);
      toast('프로필을 저장했어요');
      router.back();
    } catch (err) {
      setError(err instanceof Error ? err.message : '저장하지 못했어요.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <KeyboardAvoidingView behavior="height" style={{ flex: 1, backgroundColor: colors.bg }}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: space.xl, gap: space.lg }}>
        <TextField label="이름" value={name} onChangeText={setName} maxLength={40} error={error} />
        <TextField label="이메일" value={me?.email ?? ''} editable={false} hint="이메일은 바꿀 수 없어요." />
        <TextField label="학교" value={school} onChangeText={setSchool} maxLength={60} />
        <TextField label="학번" value={studentId} onChangeText={setStudentId} maxLength={30} />
        <TextField label="소개" value={bio} onChangeText={setBio} multiline maxLength={300} />
        <Button label="저장" onPress={save} loading={saving} />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
