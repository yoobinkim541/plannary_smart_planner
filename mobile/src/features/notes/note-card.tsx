import { useRouter } from 'expo-router';
import { memo } from 'react';
import { Pressable, StyleSheet } from 'react-native';
import type { Note } from '@/lib/types';
import { Text } from '@/ui/text';
import { NOTE_INK } from '@/ui/theme';
import { NOTE_MAX_LINES, NOTE_PADDING, noteDateLabel, notePaper, noteTilt } from './board';

/** One sticky note on the board: flat paper, dark ink, a tilt fixed by its id, a soft shadow underneath. */
export const NoteCard = memo(function NoteCard({ note }: { note: Note }) {
  const router = useRouter();
  const date = noteDateLabel(note.createdAt);
  return (
    <Pressable
      onPress={() => router.push({ pathname: '/note/[id]', params: { id: note.id } })}
      accessibilityRole="button"
      accessibilityLabel={`${note.text}${date ? `, ${date}` : ''}`}
      accessibilityHint="메모를 열어 고쳐요"
      style={({ pressed }) => [
        styles.paper,
        { backgroundColor: notePaper(note.color), opacity: pressed ? 0.75 : 1, transform: [{ rotate: `${noteTilt(note.id)}deg` }] },
      ]}
    >
      <Text variant="body" numberOfLines={NOTE_MAX_LINES} style={styles.ink}>
        {note.text}
      </Text>
      {date ? (
        <Text variant="caption" style={styles.date}>
          {date}
        </Text>
      ) : null}
    </Pressable>
  );
});

const styles = StyleSheet.create({
  paper: {
    borderRadius: 4,
    padding: NOTE_PADDING,
    gap: 8,
    elevation: 2,
    shadowColor: '#000',
    shadowOpacity: 0.12,
    shadowRadius: 3,
    shadowOffset: { width: 0, height: 1 },
  },
  ink: { color: NOTE_INK },
  // Ink at reduced strength stays ≥ 4.5:1 on every paper color.
  date: { color: 'rgba(31,35,40,0.68)' },
});
