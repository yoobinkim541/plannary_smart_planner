import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Button, TextField } from '@/ui/controls';
import { Text } from '@/ui/text';
import { radius, space, useTheme } from '@/ui/theme';
import { PROJECT_COLORS, PROJECT_ICONS } from './palette';

export type ProjectDraft = { name: string; color: string; icon: string };

export const EMPTY_PROJECT: ProjectDraft = { name: '', color: PROJECT_COLORS[0].value, icon: PROJECT_ICONS[0].value };

/** Name, color and icon of a project. Used inline to create a project and to edit one. */
export function ProjectForm({
  initial, title, submitLabel, busy, onSubmit, onCancel,
}: {
  initial: ProjectDraft;
  title: string;
  submitLabel: string;
  busy: boolean;
  onSubmit: (draft: ProjectDraft) => void;
  onCancel: () => void;
}) {
  const { colors } = useTheme();
  const [name, setName] = useState(initial.name);
  const [color, setColor] = useState(initial.color);
  const [icon, setIcon] = useState(initial.icon);
  const [error, setError] = useState<string | null>(null);

  // A project made on the web may use a color or icon outside the short lists; keep it selectable.
  const colorOptions = PROJECT_COLORS.some((c) => c.value === initial.color)
    ? PROJECT_COLORS
    : [{ value: initial.color, name: '지금 색' }, ...PROJECT_COLORS];
  const iconOptions = PROJECT_ICONS.some((i) => i.value === initial.icon)
    ? PROJECT_ICONS
    : [{ value: initial.icon, name: '지금 아이콘' }, ...PROJECT_ICONS];

  const submit = () => {
    const trimmed = name.trim();
    if (!trimmed) {
      setError('프로젝트 이름을 적어 주세요.');
      return;
    }
    onSubmit({ name: trimmed, color, icon });
  };

  return (
    <View style={styles.form}>
      <Text variant="body" weight="semibold" accessibilityRole="header">
        {title}
      </Text>
      <TextField
        label="이름"
        value={name}
        onChangeText={(v) => {
          setName(v);
          if (error) setError(null);
        }}
        placeholder="예: 데이터베이스 과제"
        autoFocus
        maxLength={60}
        returnKeyType="done"
        onSubmitEditing={submit}
        error={error}
      />

      <View style={{ gap: space.xs }}>
        <Text variant="small" tone="md" weight="medium">
          색
        </Text>
        <View accessibilityRole="radiogroup" accessibilityLabel="프로젝트 색" style={styles.options}>
          {colorOptions.map((c) => {
            const selected = c.value === color;
            return (
              <Pressable
                key={c.value}
                onPress={() => setColor(c.value)}
                accessibilityRole="radio"
                accessibilityLabel={c.name}
                accessibilityState={{ checked: selected }}
                style={styles.hit}
              >
                <View style={[styles.ring, { borderColor: selected ? colors.textHi : 'transparent' }]}>
                  <View style={[styles.swatch, { backgroundColor: c.value }]} />
                </View>
              </Pressable>
            );
          })}
        </View>
      </View>

      <View style={{ gap: space.xs }}>
        <Text variant="small" tone="md" weight="medium">
          아이콘
        </Text>
        <View accessibilityRole="radiogroup" accessibilityLabel="프로젝트 아이콘" style={[styles.options, { gap: space.xs }]}>
          {iconOptions.map((i) => {
            const selected = i.value === icon;
            return (
              <Pressable
                key={i.value}
                onPress={() => setIcon(i.value)}
                accessibilityRole="radio"
                accessibilityLabel={i.name}
                accessibilityState={{ checked: selected }}
                style={[
                  styles.iconOption,
                  {
                    backgroundColor: selected ? colors.accentSoft : colors.surface2,
                    borderColor: selected ? colors.accentInk : colors.border,
                  },
                ]}
              >
                <Text variant="bodyLg">{i.value}</Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      <View style={styles.actions}>
        <Button kind="secondary" label="취소" onPress={onCancel} disabled={busy} style={{ flex: 1 }} />
        <Button label={submitLabel} onPress={submit} loading={busy} style={{ flex: 1 }} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  form: { paddingHorizontal: space.xl, gap: space.lg },
  options: { flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -space.xs },
  hit: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  ring: { width: 36, height: 36, borderRadius: 18, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  swatch: { width: 26, height: 26, borderRadius: 13 },
  iconOption: { width: 44, height: 44, borderRadius: radius.md, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  actions: { flexDirection: 'row', gap: space.sm },
});
