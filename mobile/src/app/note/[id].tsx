import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { StickyNote, Trash2 } from 'lucide-react-native';
import { useState } from 'react';
import { KeyboardAvoidingView, Pressable, StyleSheet, TextInput, View } from 'react-native';
import { isNoteColor, NOTE_COLOR_NAMES, NOTE_COLOR_ORDER, noteDateLabel } from '@/features/notes/board';
import { useNoteMutations, useNotes } from '@/lib/data';
import type { Note } from '@/lib/types';
import { confirm, EmptyState, ErrorState, LoadingState, useToast } from '@/ui/feedback';
import { Icon } from '@/ui/icon';
import { FONT_FAMILY, Text } from '@/ui/text';
import { NOTE_COLORS, NOTE_INK, space, type as typeScale, type NoteColor } from '@/ui/theme';

/** Readable on every paper color (≥ 4.5:1), unlike the theme's red which is tuned for graphite. */
const PAPER_ERR = '#b42318';
const INK_SOFT = 'rgba(31,35,40,0.68)';
const INK_HAIRLINE = 'rgba(31,35,40,0.22)';

const errorText = (err: unknown, fallback: string) => (err instanceof Error && err.message ? err.message : fallback);

export default function NoteEditorScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const notes = useNotes();
  const found = id === 'new' ? undefined : notes.data?.find((n) => n.id === id);
  // Keep the note the editor opened with, so deleting it (the cache drops it at once) does not flash "not found".
  const [opened, setOpened] = useState<Note | undefined>(found);
  if (!opened && found) setOpened(found);

  if (id === 'new') return <NoteEditor note={null} />;
  if (opened) return <NoteEditor key={opened.id} note={opened} />;
  if (notes.isPending) return <LoadingState />;
  if (notes.isError) return <ErrorState error={notes.error} onRetry={() => notes.refetch()} />;
  return (
    <EmptyState
      icon={StickyNote}
      title="메모를 찾을 수 없어요"
      body="다른 기기에서 삭제했을 수 있어요. 포스트잇 목록을 확인해 주세요."
      action={{ label: '닫기', onPress: () => router.back() }}
    />
  );
}

function NoteEditor({ note }: { note: Note | null }) {
  const router = useRouter();
  const toast = useToast();
  const { create, update, remove, newId } = useNoteMutations();
  const initialColor: NoteColor = note && isNoteColor(note.color) ? note.color : 'yellow';
  const [text, setText] = useState(note?.text ?? '');
  const [color, setColor] = useState<NoteColor>(initialColor);
  const [emptyHint, setEmptyHint] = useState(false);
  const paper = NOTE_COLORS[color];

  const save = () => {
    const body = text.trim();
    if (!body) {
      setEmptyHint(true);
      return;
    }
    const fail = (err: unknown) => toast(errorText(err, '메모를 저장하지 못했어요. 연결을 확인하고 다시 시도해 주세요.'), 'err');
    if (note) {
      const changedColor = color !== initialColor;
      if (body !== note.text || changedColor) {
        update.mutateAsync({ id: note.id, text: body, ...(changedColor ? { color } : {}) }).catch(fail);
      }
    } else {
      create.mutateAsync({ id: newId(), text: body, color }).catch(fail);
    }
    router.back();
  };

  const askDelete = async () => {
    if (!note) return;
    const ok = await confirm({ title: '메모를 삭제할까요?', message: '삭제한 메모는 되돌릴 수 없어요.', confirmLabel: '삭제', destructive: true });
    if (!ok) return;
    router.back();
    remove
      .mutateAsync(note.id)
      .then(() => toast('삭제했어요'))
      .catch((err) => toast(errorText(err, '메모를 삭제하지 못했어요. 다시 시도해 주세요.'), 'err'));
  };

  const date = note ? noteDateLabel(note.createdAt) : '';

  return (
    <KeyboardAvoidingView behavior="height" style={{ flex: 1, backgroundColor: paper }}>
      <StatusBar style="dark" />
      <Stack.Screen
        options={{
          title: note ? '포스트잇' : '새 메모',
          headerStyle: { backgroundColor: paper },
          headerTintColor: NOTE_INK,
          contentStyle: { backgroundColor: paper },
          headerRight: () => (
            <Pressable
              onPress={save}
              accessibilityRole="button"
              accessibilityLabel="저장"
              hitSlop={8}
              style={({ pressed }) => [styles.headerButton, { opacity: pressed ? 0.6 : 1 }]}
            >
              <Text variant="body" weight="semibold" style={{ color: NOTE_INK }}>
                저장
              </Text>
            </Pressable>
          ),
        }}
      />

      <View accessibilityRole="radiogroup" accessibilityLabel="메모 색" style={styles.swatches}>
        {NOTE_COLOR_ORDER.map((c) => {
          const selected = c === color;
          return (
            <Pressable
              key={c}
              onPress={() => setColor(c)}
              accessibilityRole="radio"
              accessibilityLabel={NOTE_COLOR_NAMES[c]}
              accessibilityState={{ checked: selected }}
              style={styles.swatchHit}
            >
              <View style={[styles.swatchRing, { borderColor: selected ? NOTE_INK : 'transparent' }]}>
                <View style={[styles.swatch, { backgroundColor: NOTE_COLORS[c] }]} />
              </View>
            </Pressable>
          );
        })}
      </View>

      <TextInput
        value={text}
        onChangeText={(value) => {
          setText(value);
          if (emptyHint && value.trim()) setEmptyHint(false);
        }}
        multiline
        autoFocus={!note}
        placeholder="무엇이든 적어 두세요"
        placeholderTextColor={INK_SOFT}
        selectionColor="rgba(31,35,40,0.25)"
        cursorColor={NOTE_INK}
        accessibilityLabel="메모 내용"
        textAlignVertical="top"
        style={[styles.input, typeScale.bodyLg, { fontFamily: FONT_FAMILY }]}
      />

      {emptyHint && (
        <Text variant="small" accessibilityLiveRegion="polite" style={{ color: PAPER_ERR, paddingHorizontal: space.xl, paddingBottom: space.sm }}>
          내용을 적어야 저장할 수 있어요.
        </Text>
      )}

      {note && (
        <View style={styles.footer}>
          <Text variant="small" style={{ color: INK_SOFT, flex: 1 }}>
            {date ? `${date}에 만듦` : ''}
          </Text>
          <Pressable
            onPress={askDelete}
            accessibilityRole="button"
            accessibilityLabel="메모 삭제"
            style={({ pressed }) => [styles.deleteButton, { opacity: pressed ? 0.6 : 1 }]}
          >
            <Icon icon={Trash2} color={PAPER_ERR} size={18} />
            <Text variant="body" weight="medium" style={{ color: PAPER_ERR }}>
              삭제
            </Text>
          </Pressable>
        </View>
      )}
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  headerButton: { minHeight: 44, minWidth: 44, paddingHorizontal: space.sm, alignItems: 'center', justifyContent: 'center' },
  swatches: { flexDirection: 'row', flexWrap: 'wrap', paddingHorizontal: space.md, paddingTop: space.xs },
  swatchHit: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  swatchRing: { width: 36, height: 36, borderRadius: 18, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  swatch: { width: 26, height: 26, borderRadius: 13, borderWidth: StyleSheet.hairlineWidth, borderColor: INK_HAIRLINE },
  input: { flex: 1, color: NOTE_INK, paddingHorizontal: space.xl, paddingTop: space.md, paddingBottom: space.xl },
  footer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingLeft: space.xl,
    paddingRight: space.md,
    paddingVertical: space.xs,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderColor: INK_HAIRLINE,
  },
  deleteButton: { flexDirection: 'row', alignItems: 'center', gap: space.xs, minHeight: 44, paddingHorizontal: space.sm },
});
