import { View } from 'react-native';
import { Text } from '@/ui/text';
import { withAlpha } from './palette';

/** The project's own icon (user emoji) on a rounded square tinted with the project color. */
export function ProjectTile({ color, icon, size = 32 }: { color: string; icon: string; size?: number }) {
  return (
    <View
      importantForAccessibility="no-hide-descendants"
      style={{
        width: size,
        height: size,
        borderRadius: size / 4,
        backgroundColor: withAlpha(color, 0.15),
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Text style={{ fontSize: Math.round(size * 0.5), lineHeight: Math.round(size * 0.7) }}>{icon || '📁'}</Text>
    </View>
  );
}
