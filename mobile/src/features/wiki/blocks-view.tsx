// Reader rendering of wiki blocks, following DESIGN.md type: body 17/26, headings 22, 19 and 17 at 600.
import * as WebBrowser from 'expo-web-browser';
import { Globe, Paperclip } from 'lucide-react-native';
import { memo, useEffect, useState } from 'react';
import { Image, Pressable, ScrollView, StyleSheet, View, type TextStyle } from 'react-native';
import { API_URL } from '@/lib/config';
import { stripInlineHtml, type Block } from '@/lib/wiki-blocks';
import { Checkbox } from '@/ui/checkbox';
import { useToast } from '@/ui/feedback';
import { Icon } from '@/ui/icon';
import { Text } from '@/ui/text';
import { radius, space, useTheme } from '@/ui/theme';

export const blockTextStyle: Record<'p' | 'h1' | 'h2' | 'h3' | 'quote', TextStyle> = {
  p: { fontSize: 17, lineHeight: 26 },
  h1: { fontSize: 22, lineHeight: 30, fontWeight: '600' },
  h2: { fontSize: 19, lineHeight: 26, fontWeight: '600' },
  h3: { fontSize: 17, lineHeight: 24, fontWeight: '600' },
  quote: { fontSize: 17, lineHeight: 26 },
};

export const MONO = 'monospace';

/** Uploads saved by the web editor may be site-relative ("/uploads/…"). */
export function absoluteUrl(url: string): string {
  return url.startsWith('/') && !url.startsWith('//') ? `${API_URL}${url}` : url;
}

function useOpenUrl() {
  const toast = useToast();
  return (url: string) => {
    const target = absoluteUrl(url);
    if (!/^https?:\/\//i.test(target)) {
      toast('이 주소는 앱에서 열 수 없어요. 웹에서 열어 주세요.', 'err');
      return;
    }
    WebBrowser.openBrowserAsync(target).catch(() => toast('링크를 열지 못했어요. 잠시 뒤 다시 시도해 주세요.', 'err'));
  };
}

function hostOf(url: string): string {
  const match = /^[a-z]+:\/\/([^/?#]+)/i.exec(url);
  return match ? match[1].replace(/^www\./, '') : url;
}

type Props = {
  block: Block;
  onToggleTodo?: (blockId: string, index: number) => void;
};

/** One block in reading form. Todo boxes stay tappable when `onToggleTodo` is given. */
export const BlockView = memo(function BlockView({ block, onToggleTodo }: Props) {
  const { colors } = useTheme();
  switch (block.type) {
    case 'p':
    case 'h1':
    case 'h2':
    case 'h3':
      return (
        <Text
          variant="bodyLg"
          accessibilityRole={block.type === 'p' ? undefined : 'header'}
          style={block.type === 'p' ? blockTextStyle.p : [blockTextStyle[block.type], styles.heading]}
        >
          {stripInlineHtml(block.content)}
        </Text>
      );
    case 'quote':
      return (
        <View style={[styles.quote, { borderLeftColor: colors.accentInk }]}>
          <Text variant="bodyLg" tone="md" style={blockTextStyle.quote}>
            {stripInlineHtml(block.content)}
          </Text>
        </View>
      );
    case 'ul':
    case 'ol':
      return (
        <View style={styles.list}>
          {block.items.map((item, i) => (
            <View key={i} style={styles.listItem}>
              <View style={styles.marker}>
                {block.type === 'ul' ? (
                  <View style={[styles.bullet, { backgroundColor: colors.textMd }]} />
                ) : (
                  <Text variant="bodyLg" tone="lo" style={[blockTextStyle.p, styles.number]}>
                    {`${i + 1}.`}
                  </Text>
                )}
              </View>
              <Text variant="bodyLg" style={[blockTextStyle.p, styles.flex]}>
                {stripInlineHtml(item)}
              </Text>
            </View>
          ))}
        </View>
      );
    case 'todo':
      return (
        <View style={styles.list}>
          {block.items.map((item, i) => {
            const text = stripInlineHtml(item.text);
            return (
              <View key={i} style={styles.todoItem}>
                <Checkbox
                  checked={item.checked}
                  label={text || '빈 항목'}
                  onToggle={() => onToggleTodo?.(block.id, i)}
                />
                <Text
                  variant="bodyLg"
                  tone={item.checked ? 'mute' : 'hi'}
                  style={item.checked ? [blockTextStyle.p, styles.flex, styles.struck] : [blockTextStyle.p, styles.flex]}
                >
                  {text}
                </Text>
              </View>
            );
          })}
        </View>
      );
    case 'code':
      return <CodeBox source={block.content} caption={block.language !== 'plain' ? block.language : null} />;
    case 'math':
      return <CodeBox source={block.content} caption="수식" />;
    case 'table':
      return <TableView rows={block.rows} withHeadings={block.raw?.data?.withHeadings === true} />;
    case 'image':
      return <ImageView url={block.url} caption={stripInlineHtml(block.caption)} />;
    case 'attach':
      return <LinkRow icon="file" url={block.url} title={block.name || '첨부 파일'} detail="파일 열기" />;
    case 'link':
      return (
        <LinkRow
          icon="link"
          url={block.url}
          title={block.title || hostOf(block.url) || '링크'}
          detail={block.description ? `${block.description}\n${hostOf(block.url)}` : hostOf(block.url)}
        />
      );
    case 'divider':
      return <View style={[styles.divider, { backgroundColor: colors.borderStrong }]} accessibilityRole="none" />;
    case 'callout':
      return (
        <View style={[styles.box, { backgroundColor: colors.surface2, borderColor: colors.border }]}>
          <Text variant="body" weight="semibold">
            {stripInlineHtml(block.title)}
          </Text>
          {block.body ? (
            <Text variant="body" tone="md">
              {stripInlineHtml(block.body)}
            </Text>
          ) : null}
        </View>
      );
    case 'unknown':
      return (
        <Text variant="small" tone="mute">
          웹에서 볼 수 있는 블록
        </Text>
      );
  }
});

function CodeBox({ source, caption }: { source: string; caption: string | null }) {
  const { colors } = useTheme();
  return (
    <View style={[styles.box, { backgroundColor: colors.surface2, borderColor: colors.border }]}>
      {caption ? (
        <Text variant="caption" tone="mute">
          {caption}
        </Text>
      ) : null}
      <ScrollView horizontal showsHorizontalScrollIndicator={false}>
        <Text variant="small" tone="hi" selectable style={styles.code}>
          {source}
        </Text>
      </ScrollView>
    </View>
  );
}

const CELL_WIDTH = 160;

function TableView({ rows, withHeadings }: { rows: string[][]; withHeadings: boolean }) {
  const { colors } = useTheme();
  const columns = rows.reduce((n, row) => Math.max(n, row.length), 0);
  if (!columns) return null;
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false}>
      <View style={[styles.table, { borderColor: colors.borderStrong }]}>
        {rows.map((row, r) => {
          const heading = withHeadings && r === 0;
          return (
            <View key={r} style={[styles.tableRow, r > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.borderStrong }, heading && { backgroundColor: colors.surface2 }]}>
              {Array.from({ length: columns }, (_, c) => (
                <View key={c} style={[styles.cell, c > 0 && { borderLeftWidth: StyleSheet.hairlineWidth, borderColor: colors.borderStrong }]}>
                  <Text variant="body" weight={heading ? 'semibold' : 'regular'}>
                    {row[c] ?? ''}
                  </Text>
                </View>
              ))}
            </View>
          );
        })}
      </View>
    </ScrollView>
  );
}

function ImageView({ url, caption }: { url: string; caption: string }) {
  const { colors } = useTheme();
  const open = useOpenUrl();
  const uri = absoluteUrl(url);
  const [ratio, setRatio] = useState(16 / 9);
  useEffect(() => {
    if (!uri) return;
    let live = true;
    Image.getSize(uri)
      .then(({ width, height }) => {
        if (live && width > 0 && height > 0) setRatio(width / height);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [uri]);
  if (!uri) return null;
  return (
    <View style={{ gap: space.sm }}>
      <Pressable onPress={() => open(url)} accessibilityRole="imagebutton" accessibilityLabel={caption || '이미지 크게 보기'}>
        <Image
          source={{ uri }}
          resizeMode="contain"
          style={{ width: '100%', aspectRatio: ratio, borderRadius: radius.md, backgroundColor: colors.surface2 }}
        />
      </Pressable>
      {caption ? (
        <Text variant="small" tone="lo">
          {caption}
        </Text>
      ) : null}
    </View>
  );
}

function LinkRow({ icon, url, title, detail }: { icon: 'file' | 'link'; url: string; title: string; detail: string }) {
  const { colors } = useTheme();
  const open = useOpenUrl();
  return (
    <Pressable
      onPress={() => open(url)}
      accessibilityRole="link"
      accessibilityLabel={title}
      style={({ pressed }) => [styles.linkRow, { borderColor: colors.border, backgroundColor: pressed ? colors.surface2 : 'transparent' }]}
    >
      <Icon icon={icon === 'file' ? Paperclip : Globe} tone="lo" />
      <View style={styles.flex}>
        <Text variant="body" weight="medium" numberOfLines={2}>
          {title}
        </Text>
        <Text variant="small" tone="lo" numberOfLines={3}>
          {detail}
        </Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  heading: { marginTop: space.sm },
  quote: { borderLeftWidth: 3, paddingLeft: space.md },
  list: { gap: space.xs },
  listItem: { flexDirection: 'row', gap: space.sm },
  marker: { minWidth: 20, height: 26, alignItems: 'flex-start', justifyContent: 'center' },
  bullet: { width: 5, height: 5, borderRadius: 3, marginLeft: 4 },
  number: { fontVariant: ['tabular-nums'] },
  todoItem: { flexDirection: 'row', gap: space.md, alignItems: 'flex-start', paddingVertical: 1 },
  struck: { textDecorationLine: 'line-through' },
  box: { borderRadius: radius.md, borderWidth: StyleSheet.hairlineWidth, padding: space.md, gap: space.xs },
  code: { fontFamily: MONO, fontSize: 13, lineHeight: 20 },
  table: { borderWidth: StyleSheet.hairlineWidth, borderRadius: radius.sm, overflow: 'hidden' },
  tableRow: { flexDirection: 'row' },
  cell: { width: CELL_WIDTH, paddingHorizontal: space.sm, paddingVertical: space.sm },
  divider: { height: StyleSheet.hairlineWidth, marginVertical: space.sm },
  linkRow: {
    minHeight: 52,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingHorizontal: space.md,
    paddingVertical: space.md,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
  },
});
