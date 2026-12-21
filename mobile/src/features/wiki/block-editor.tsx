// Edit mode of a wiki page: text-like blocks, lists and code are edited in place; blocks the app cannot edit stay
// as they are and say so. The selected block shows a small toolbar (move, delete, change text type).
import { ArrowDown, ArrowUp, Plus, Trash2, X } from 'lucide-react-native';
import { memo, useEffect, useRef, useState, type Ref } from 'react';
import {
  Pressable, ScrollView, StyleSheet, TextInput, View, type TextInputInstance, type TextInputProps, type TextStyle,
} from 'react-native';
import { stripInlineHtml, type Block, type TextBlockType } from '@/lib/wiki-blocks';
import { Checkbox } from '@/ui/checkbox';
import { Button, Chip, IconButton } from '@/ui/controls';
import { confirm } from '@/ui/feedback';
import { FONT_FAMILY, Text } from '@/ui/text';
import { radius, space, useTheme } from '@/ui/theme';
import { BlockView, blockTextStyle, MONO } from './blocks-view';
import {
  insertListItem, isEditableInApp, isTextBlock, moveBlock, NEW_BLOCK_KINDS, newBlock, removeListItem, setListItem,
  setText, setTextType, TEXT_TYPES, toggleTodoItem, type NewBlockKind,
} from './edit';

export type UpdateBlocks = (change: (blocks: Block[]) => Block[]) => void;

const PLACEHOLDER: Record<TextBlockType, string> = {
  p: '내용을 입력하세요',
  h1: '제목 1',
  h2: '제목 2',
  h3: '제목 3',
  quote: '인용할 내용',
};

export function BlockEditor({ blocks, update }: { blocks: Block[]; update: UpdateBlocks }) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  // Block added in this session; its input takes focus when it mounts so typing goes straight into it.
  const [addedId, setAddedId] = useState<string | null>(null);

  const add = (kind: NewBlockKind) => {
    const block = newBlock(kind);
    update((list) => [...list, block]);
    setSelectedId(block.id);
    setAddedId(block.id);
    setAdding(false);
  };

  return (
    <View style={{ gap: space.md }}>
      {blocks.map((block, index) => (
        <View key={block.id} style={{ gap: space.xs }}>
          <EditableBlock block={block} update={update} onSelect={setSelectedId} autoFocus={block.id === addedId} />
          {selectedId === block.id && (
            <BlockToolbar block={block} index={index} count={blocks.length} update={update} onRemoved={() => setSelectedId(null)} />
          )}
        </View>
      ))}
      <View style={{ gap: space.sm, marginTop: space.sm }}>
        <Button kind="secondary" icon={Plus} label="블록 추가" onPress={() => setAdding((v) => !v)} accessibilityHint="추가할 블록 종류를 고릅니다" />
        {adding && (
          <View style={styles.kinds} accessibilityLabel="블록 종류">
            {NEW_BLOCK_KINDS.map((k) => (
              <Chip key={k.kind} label={k.label} onPress={() => add(k.kind)} />
            ))}
          </View>
        )}
      </View>
    </View>
  );
}

type BlockProps = { block: Block; update: UpdateBlocks; onSelect: (id: string) => void; autoFocus: boolean };

const EditableBlock = memo(function EditableBlock({ block, update, onSelect, autoFocus }: BlockProps) {
  const { colors } = useTheme();
  const change = (fn: (b: Block) => Block) => update((list) => list.map((b) => (b.id === block.id ? fn(b) : b)));
  const select = () => onSelect(block.id);

  if (isTextBlock(block)) {
    const input = (
      <EditorInput
        value={stripInlineHtml(block.content)}
        onChangeText={(text) => change((b) => setText(b, text))}
        onFocus={select}
        autoFocus={autoFocus}
        placeholder={PLACEHOLDER[block.type]}
        textStyle={[blockTextStyle[block.type], { color: block.type === 'quote' ? colors.textMd : colors.textHi }]}
        accessibilityLabel={TEXT_TYPES.find((t) => t.type === block.type)?.label}
      />
    );
    return block.type === 'quote' ? <View style={[styles.quote, { borderLeftColor: colors.accentInk }]}>{input}</View> : input;
  }

  switch (block.type) {
    case 'ul':
    case 'ol':
    case 'todo':
      return <ListEditor block={block} change={change} onSelect={select} autoFocus={autoFocus} />;
    case 'code':
      return (
        <View style={[styles.codeBox, { backgroundColor: colors.surface2, borderColor: colors.border }]}>
          <EditorInput
            value={block.content}
            onChangeText={(text) => change((b) => setText(b, text))}
            onFocus={select}
            autoFocus={autoFocus}
            placeholder="코드"
            autoCapitalize="none"
            autoCorrect={false}
            textStyle={[styles.code, { color: colors.textHi }]}
            accessibilityLabel="코드"
          />
        </View>
      );
    case 'divider':
      return (
        <Pressable onPress={select} accessibilityRole="button" accessibilityLabel="구분선 선택" style={styles.dividerHit}>
          <View style={[styles.divider, { backgroundColor: colors.borderStrong }]} />
        </Pressable>
      );
    default:
      return (
        <Pressable onPress={select} accessibilityRole="button" accessibilityHint="블록을 선택합니다" style={{ gap: space.xs }}>
          <View pointerEvents="none">
            <BlockView block={block} />
          </View>
          {block.type !== 'unknown' && (
            <Text variant="caption" tone="mute">
              웹에서 편집할 수 있어요
            </Text>
          )}
        </Pressable>
      );
  }
});

function ListEditor({
  block, change, onSelect, autoFocus,
}: {
  block: Extract<Block, { type: 'ul' | 'ol' | 'todo' }>;
  change: (fn: (b: Block) => Block) => void;
  onSelect: () => void;
  autoFocus: boolean;
}) {
  const { colors } = useTheme();
  const inputs = useRef<(TextInputInstance | null)[]>([]);
  // Item to focus once the add or remove it came from has rendered.
  const pendingFocus = useRef<number | null>(null);
  const texts = block.type === 'todo' ? block.items.map((it) => it.text) : block.items;
  const itemLabel = block.type === 'todo' ? '할 일' : '목록 항목';

  useEffect(() => {
    if (pendingFocus.current === null) return;
    inputs.current[pendingFocus.current]?.focus();
    pendingFocus.current = null;
  }, [texts.length]);

  const addAfter = (index: number) => {
    pendingFocus.current = index + 1;
    change((b) => insertListItem(b, index));
  };
  const remove = (index: number) => {
    pendingFocus.current = index > 0 ? index - 1 : null;
    change((b) => removeListItem(b, index));
  };

  return (
    <View style={{ gap: space.xs }}>
      {texts.map((text, i) => {
        const plainText = stripInlineHtml(text);
        return (
          <View key={i} style={styles.itemRow}>
            <View style={styles.marker}>
              {block.type === 'todo' ? (
                <Checkbox checked={block.items[i].checked} label={plainText || '빈 항목'} onToggle={() => change((b) => toggleTodoItem(b, i))} />
              ) : block.type === 'ul' ? (
                <View style={[styles.bullet, { backgroundColor: colors.textMd }]} />
              ) : (
                <Text variant="bodyLg" tone="lo" style={blockTextStyle.p}>
                  {`${i + 1}.`}
                </Text>
              )}
            </View>
            <EditorInput
              ref={(el) => {
                inputs.current[i] = el;
              }}
              value={plainText}
              onChangeText={(next) => change((b) => setListItem(b, i, next))}
              onFocus={onSelect}
              autoFocus={autoFocus && i === 0}
              multiline={false}
              submitBehavior="submit"
              onSubmitEditing={() => addAfter(i)}
              onKeyPress={({ nativeEvent }) => {
                if (nativeEvent.key === 'Backspace' && plainText === '' && texts.length > 1) remove(i);
              }}
              placeholder={itemLabel}
              textStyle={[blockTextStyle.p, { color: colors.textHi }]}
              accessibilityLabel={`${itemLabel} ${i + 1}`}
              style={styles.flex}
            />
            <IconButton icon={X} label={`${itemLabel} ${i + 1} 삭제`} onPress={() => remove(i)} tone="lo" />
          </View>
        );
      })}
      <Pressable
        onPress={() => addAfter(texts.length - 1)}
        accessibilityRole="button"
        style={({ pressed }) => [styles.addItem, { opacity: pressed ? 0.6 : 1 }]}
      >
        <Text variant="small" weight="medium" tone="accent">
          항목 추가
        </Text>
      </Pressable>
    </View>
  );
}

type EditorInputProps = TextInputProps & { textStyle: TextStyle | TextStyle[]; ref?: Ref<TextInputInstance> };

/** Borderless input that looks like the text it edits. */
function EditorInput({ textStyle, style, multiline = true, ref, ...rest }: EditorInputProps) {
  const { colors } = useTheme();
  return (
    <TextInput
      ref={ref}
      multiline={multiline}
      placeholderTextColor={colors.textMute}
      selectionColor={colors.accentInk}
      cursorColor={colors.accentInk}
      textAlignVertical="top"
      {...rest}
      style={[{ fontFamily: FONT_FAMILY, padding: 0, margin: 0 }, textStyle, style]}
    />
  );
}

function BlockToolbar({
  block, index, count, update, onRemoved,
}: {
  block: Block;
  index: number;
  count: number;
  update: UpdateBlocks;
  onRemoved: () => void;
}) {
  const { colors } = useTheme();

  const remove = async () => {
    if (!isEditableInApp(block)) {
      const ok = await confirm({
        title: '블록을 삭제할까요?',
        message: '이 블록은 웹에서 만든 것이라 앱에서 다시 만들 수 없어요.',
        confirmLabel: '삭제',
        destructive: true,
      });
      if (!ok) return;
    }
    update((list) => list.filter((b) => b.id !== block.id));
    onRemoved();
  };

  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      keyboardShouldPersistTaps="always"
      style={[styles.toolbar, { backgroundColor: colors.surface2, borderColor: colors.border }]}
      contentContainerStyle={styles.toolbarContent}
    >
      <IconButton icon={ArrowUp} label="블록 위로 이동" disabled={index === 0} onPress={() => update((list) => moveBlock(list, index, -1))} />
      <IconButton icon={ArrowDown} label="블록 아래로 이동" disabled={index === count - 1} onPress={() => update((list) => moveBlock(list, index, 1))} />
      <IconButton icon={Trash2} label="블록 삭제" tone="err" onPress={remove} />
      {isTextBlock(block) && (
        <>
          <View style={[styles.toolbarRule, { backgroundColor: colors.borderStrong }]} />
          {TEXT_TYPES.map((t) => (
            <Chip
              key={t.type}
              label={t.label}
              selected={block.type === t.type}
              onPress={() => update((list) => list.map((b) => (b.id === block.id ? setTextType(b, t.type) : b)))}
            />
          ))}
        </>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  quote: { borderLeftWidth: 3, paddingLeft: space.md },
  codeBox: { borderRadius: radius.md, borderWidth: StyleSheet.hairlineWidth, padding: space.md },
  code: { fontFamily: MONO, fontSize: 13, lineHeight: 20 },
  divider: { height: StyleSheet.hairlineWidth },
  dividerHit: { minHeight: 44, justifyContent: 'center' },
  itemRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 44 },
  marker: { minWidth: 24, alignItems: 'flex-start', justifyContent: 'center' },
  bullet: { width: 5, height: 5, borderRadius: 3, marginLeft: 4 },
  addItem: { minHeight: 44, justifyContent: 'center', paddingLeft: 32, alignSelf: 'flex-start', paddingRight: space.md },
  kinds: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  toolbar: { borderRadius: radius.md, borderWidth: StyleSheet.hairlineWidth, flexGrow: 0 },
  toolbarContent: { alignItems: 'center', gap: space.xs, paddingHorizontal: space.xs, paddingVertical: space.xs },
  toolbarRule: { width: StyleSheet.hairlineWidth, height: 24, marginHorizontal: space.xs },
});
