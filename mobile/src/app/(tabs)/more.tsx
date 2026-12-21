import { useRouter } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { Bell, Bookmark, ChevronRight, FolderKanban, Globe, Info, KeyRound, LogOut, Trash2, UserRound } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { Linking, Switch, View } from 'react-native';
import { useAuth } from '@/lib/auth';
import { WEB_URL } from '@/lib/config';
import { remindersEnabled, setRemindersEnabled } from '@/lib/reminders';
import { Button, ListRow, ListSection } from '@/ui/controls';
import { confirm, useToast } from '@/ui/feedback';
import { Icon } from '@/ui/icon';
import { LargeTitle, TabScreen } from '@/ui/screen';
import { Text } from '@/ui/text';
import { space, useTheme } from '@/ui/theme';

const chevron = <Icon icon={ChevronRight} tone="mute" size={18} />;

export default function MoreScreen() {
  const router = useRouter();
  const toast = useToast();
  const { colors } = useTheme();
  const { me, signOut, deleteAccount } = useAuth();
  const [reminders, setReminders] = useState<boolean | null>(null);

  useEffect(() => {
    remindersEnabled().then(setReminders).catch(() => setReminders(true));
  }, []);

  const toggleReminders = async (next: boolean) => {
    setReminders(next);
    const granted = await setRemindersEnabled(next);
    if (next && !granted) {
      toast('알림 권한이 꺼져 있어요. 휴대폰 설정에서 Planary 알림을 켜 주세요.', 'err');
      Linking.openSettings().catch(() => undefined);
    }
  };

  const askSignOut = async () => {
    const guestWarning = me?.isGuest ? ' 둘러보기 공간은 로그아웃하면 다시 열 수 없어요.' : '';
    if (await confirm({ title: '로그아웃할까요?', message: `이 기기에 저장된 목록도 지워요.${guestWarning}`, confirmLabel: '로그아웃' })) {
      await signOut();
    }
  };

  const askDelete = async () => {
    const ok = await confirm({
      title: '계정을 삭제할까요?',
      message: '작업, 프로젝트, 노트, 포스트잇, 북마크가 모두 바로 지워지고 되돌릴 수 없어요.',
      confirmLabel: '삭제',
      destructive: true,
    });
    if (!ok) return;
    try {
      await deleteAccount();
    } catch (err) {
      toast(err instanceof Error ? err.message : '계정을 삭제하지 못했어요.', 'err');
    }
  };

  return (
    <TabScreen>
      <LargeTitle title="더보기" />
      <View style={{ gap: space.xxl }}>
        <View style={{ paddingHorizontal: space.xl, gap: 2 }}>
          <Text variant="bodyLg" weight="semibold">
            {me?.displayName ?? ' '}
          </Text>
          <Text variant="small" tone="lo">
            {me?.isGuest ? '로그인 없이 둘러보는 중이에요. 가입하면 지금 공간이 그대로 내 계정이 돼요.' : me?.email ?? ' '}
          </Text>
          {me?.isGuest && (
            <Button label="이 공간으로 가입하기" onPress={() => router.push('/settings/upgrade')} style={{ marginTop: space.md }} />
          )}
        </View>

        <ListSection title="작업 공간">
          <ListRow first icon={FolderKanban} title="프로젝트" trailing={chevron} onPress={() => router.push('/projects')} />
          <ListRow icon={Bookmark} title="북마크" trailing={chevron} onPress={() => router.push('/bookmarks')} />
        </ListSection>

        <ListSection title="설정" footer="마감 전에 이 기기에서 알려 줘요. 알림 시각은 작업마다 정할 수 있어요.">
          <ListRow
            first
            icon={Bell}
            title="작업 리마인더"
            accessibilityLabel="작업 리마인더"
            trailing={
              <Switch
                value={reminders ?? true}
                disabled={reminders === null}
                onValueChange={toggleReminders}
                trackColor={{ true: colors.accent, false: colors.surface3 }}
                thumbColor={colors.surface}
                accessibilityLabel="작업 리마인더"
              />
            }
          />
        </ListSection>

        <ListSection title="계정">
          {!me?.isGuest && (
            <>
              <ListRow first icon={UserRound} title="프로필" trailing={chevron} onPress={() => router.push('/settings/profile')} />
              <ListRow icon={KeyRound} title="비밀번호 변경" trailing={chevron} onPress={() => router.push('/settings/password')} />
            </>
          )}
          <ListRow first={!!me?.isGuest} icon={LogOut} title="로그아웃" onPress={askSignOut} />
        </ListSection>

        <ListSection>
          <ListRow first icon={Info} title="앱 정보" trailing={chevron} onPress={() => router.push('/settings/about')} />
          <ListRow
            icon={Globe}
            title="웹에서 열기"
            subtitle="planary.ybkim.pe.kr"
            onPress={() => WebBrowser.openBrowserAsync(WEB_URL)}
          />
        </ListSection>

        <ListSection>
          <ListRow first icon={Trash2} title="계정 삭제" destructive onPress={askDelete} />
        </ListSection>
      </View>
    </TabScreen>
  );
}
