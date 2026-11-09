import { Image } from 'expo-image';
import { useState } from 'react';
import { ActivityIndicator, Pressable, View, useWindowDimensions } from 'react-native';
import { Copy } from '@/components/unsaid/ui';
import { useUnsaidTheme } from '@/theme';
import { messageTime, voiceTime } from './data';
import type { VoicePlaybackState } from './voice-types';

export type MessageBubbleProps = {
  id: string;
  own: boolean;
  partnerName: string;
  createdAt: string;
  pending?: boolean;
  originNote?: boolean;
} & ({ kind: 'TEXT'; content: string } | { kind: 'VOICE'; durationMs: number;
  playback?: VoicePlaybackState | null; onPlay: () => void; onStop: () => void; onSeek: (positionMs: number) => void });

// Exact bar geometry from Figma303:2365, a decorative waveform, not a claim
// that the amplitude of a stored recording has been analysed.
const bars = [8, 18, 28, 12, 24, 32, 16, 26, 10, 20, 28, 12, 24, 16, 8];
export function MessageBubble(props: MessageBubbleProps) {
  const { colors } = useUnsaidTheme();
  const { fontScale } = useWindowDimensions();
  const [waveWidth, setWaveWidth] = useState(118);
  const label = props.originNote ? 'Note partagée' : props.own ? 'Toi' : props.partnerName;
  const meta = <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
    <Copy variant="caption" muted style={{ flexShrink: 1 }}>{label} · {messageTime(props.createdAt)}</Copy>
    {props.pending && <Image testID={`pending-message-${props.id}`} source={require('../../../assets/icons/lucide/rotate-cw-fading-clock.svg')} contentFit="contain" tintColor={colors.muted}
      accessible accessibilityRole="image" accessibilityLabel="En attente de connexion" style={{ width: 14, height: 14, flexShrink: 0 }} />}
  </View>;
  return <View testID={`message-${props.id}`} style={{ alignSelf: props.own ? 'flex-end' : 'flex-start', width: props.kind === 'VOICE' ? fontScale > 1.2 ? '100%' : '78.36%' : '86%', borderRadius: 24, padding: 16, gap: 8, backgroundColor: props.own ? colors.blush : colors.surface }}>
    {props.kind === 'TEXT' ? <>{meta}<Copy testID={props.originNote ? 'shared-note-content' : `message-text-${props.id}`} selectable>{props.content}</Copy></> : <>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, flexWrap: fontScale > 1.2 ? 'wrap' : 'nowrap' }}>
        <Pressable testID={`voice-play-${props.id}`} accessibilityRole="button" accessibilityLabel={props.playback?.phase === 'playing' ? 'Arrêter la lecture du vocal' : 'Écouter le vocal'}
          accessibilityState={{ busy: props.playback?.phase === 'loading' || props.playback?.phase === 'buffering' }}
          onPress={props.playback?.phase === 'playing' || props.playback?.phase === 'buffering' ? props.onStop : props.onPlay}
          style={({ pressed }) => ({ width: 48, height: 48, borderRadius: 24, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.8 : 1 })}>
          {props.playback?.phase === 'loading' || props.playback?.phase === 'buffering' ? <ActivityIndicator color={colors.primary} /> : <Image source={props.playback?.phase === 'playing' ? require('../../../assets/icons/icon-chat-stop.svg') : require('../../../assets/icons/icon-chat-play.svg')} contentFit="contain" tintColor={colors.text} style={{ width: props.playback?.phase === 'playing' ? 21.8333 : 14.6667, height: props.playback?.phase === 'playing' ? 21.8333 : 14.6667 }} />}
        </Pressable>
        <Pressable testID={`voice-seek-${props.id}`} accessibilityRole="adjustable" accessibilityLabel="Position de lecture du vocal" style={{ height: 48, flex: 1, minWidth: 64, maxWidth: 118, justifyContent: 'center' }}
          accessibilityValue={{ min: 0, max: props.durationMs, now: Math.min(props.durationMs, props.playback?.positionMs ?? 0), text: `${voiceTime(props.playback?.positionMs ?? 0)} sur ${voiceTime(props.durationMs)}` }}
          accessibilityActions={[{ name: 'increment', label: 'Avancer de dix secondes' }, { name: 'decrement', label: 'Reculer de dix secondes' }]}
          onAccessibilityAction={({ nativeEvent }) => props.onSeek(Math.min(props.durationMs, Math.max(0, (props.playback?.positionMs ?? 0) + (nativeEvent.actionName === 'increment' ? 10_000 : -10_000))))}
          onLayout={({ nativeEvent }) => setWaveWidth(Math.max(1, nativeEvent.layout.width))}
          onPress={({ nativeEvent }) => props.onSeek(Math.min(props.durationMs, Math.max(0, nativeEvent.locationX / waveWidth * props.durationMs)))}>
          <View accessible={false} pointerEvents="none" style={{ height: 32, flexDirection: 'row', alignItems: 'center', gap: 3, overflow: 'hidden' }}>{bars.map((height, index) => <View key={index} style={{ width: 4, flexShrink: 1, height, borderRadius: 2, backgroundColor: colors.primary, opacity: props.playback && props.playback.positionMs / props.durationMs < index / bars.length ? 0.45 : 1 }} />)}</View>
        </Pressable>
        <Copy testID={`voice-position-${props.id}`} variant="small" muted>{voiceTime(props.playback?.phase === 'playing' ? props.playback.positionMs : props.durationMs)}</Copy>
      </View>
      {meta}
    </>}
  </View>;
}
