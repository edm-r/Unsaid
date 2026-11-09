import { CHAT_TEXT_MAX_LENGTH } from '@unsaid/contracts';
import { Image } from 'expo-image';
import { ActivityIndicator, Pressable, TextInput, useWindowDimensions, View } from 'react-native';
import { Copy } from '@/components/unsaid/ui';
import { fontFamily, useUnsaidTheme } from '@/theme';
import { voiceTime } from './data';
import type { VoiceCaptureState } from './voice-types';

type Props = {
  text: string;
  onChangeText: (value: string) => void;
  onSendText: () => void;
  onVoicePressIn: () => void;
  onVoiceRelease: () => void;
  onVoiceCancel: () => void;
  capture: VoiceCaptureState;
  disabled: boolean;
  saving: boolean;
  error?: string | null;
};

/** A SQLCipher commit blocks repeated sends without blurring the input; connectivity never disables send. */
export function MessageComposer({ text, onChangeText, onSendText, onVoicePressIn, onVoiceRelease, onVoiceCancel, capture, disabled, saving, error }: Props) {
  const { colors } = useUnsaidTheme();
  const { fontScale } = useWindowDimensions();
  const emptyHeight = Math.max(48, Math.ceil(20 * fontScale) + 24);
  const recording = capture.phase === 'recording';
  const busy = capture.phase === 'starting' || capture.phase === 'committing';
  const captureActive = capture.phase !== 'idle';
  const hasText = text.length > 0;
  const sendable = text.trim().length > 0 && !text.includes('\0');
  return <View style={{ paddingHorizontal: 24, paddingVertical: 8, gap: 8 }}>
    <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 8 }}>
      {captureActive ? <View testID="voice-capture-state" style={{ flex: 1, minHeight: 52, justifyContent: 'center', padding: 4, gap: 2 }}>
        {recording ? <Copy testID="voice-capture-elapsed" variant="h3" accessibilityLiveRegion="none" style={{ color: colors.primary }}>● {voiceTime(capture.durationMs)}</Copy>
          : <ActivityIndicator color={colors.primary} accessibilityLabel={capture.phase === 'starting' ? 'Ouverture du microphone' : 'Enregistrement du vocal sur cet appareil'} />}
        <Copy variant="caption" muted>{recording ? 'Relâche pour envoyer' : capture.phase === 'starting' ? 'Préparation du microphone…' : 'Préparation du vocal…'}</Copy>
      </View> : <TextInput testID="chat-message-input" accessibilityLabel="Ton message" multiline value={text} onChangeText={onChangeText}
        editable={!disabled} maxLength={CHAT_TEXT_MAX_LENGTH} placeholder="Message" placeholderTextColor={colors.muted}
        selectionColor={colors.primary} underlineColorAndroid="transparent" textAlignVertical="center" scrollEnabled
        style={{ flex: 1, minHeight: 48, maxHeight: hasText ? 160 : Math.max(160, emptyHeight), height: hasText ? undefined : emptyHeight, borderRadius: 24, paddingHorizontal: 16, paddingVertical: 12, fontFamily: fontFamily.regular, fontSize: hasText ? 16 : 13, lineHeight: hasText ? 25 : 20, color: colors.text, backgroundColor: colors.surface }} />}
      {hasText && !captureActive ? <Pressable testID="chat-send" accessibilityRole="button" accessibilityLabel="Envoyer le message"
        disabled={disabled || saving || !sendable} accessibilityState={{ disabled: disabled || saving || !sendable, busy: saving }} onPress={onSendText}
        style={({ pressed }) => ({ width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center', backgroundColor: disabled || !sendable ? colors.disabled : colors.primary, opacity: pressed ? 0.8 : 1 })}>
        {saving ? <ActivityIndicator color={colors.onPrimary} /> : <Image source={require('../../../assets/icons/icon-chat-send.svg')} contentFit="contain" tintColor={colors.onPrimary} style={{ width: 15.125, height: 15.125 }} />}
      </Pressable> : <Pressable testID="chat-microphone" accessibilityRole="button" accessibilityLabel={recording ? 'Relâcher pour envoyer le vocal' : 'Maintenir pour enregistrer un vocal'}
        accessibilityHint="15 minutes maximum. Relâche pour envoyer, sans préécoute."
        accessibilityState={{ disabled: disabled || saving, busy }} disabled={disabled || saving}
        onPressIn={onVoicePressIn} onPressOut={onVoiceRelease}
        accessibilityActions={recording ? [{ name: 'send', label: 'Terminer et envoyer le vocal' }, { name: 'cancel', label: 'Abandonner le vocal' }] : [{ name: 'record', label: 'Commencer un vocal' }]}
        onAccessibilityAction={({ nativeEvent }) => { if (nativeEvent.actionName === 'record') onVoicePressIn(); else if (nativeEvent.actionName === 'send') onVoiceRelease(); else if (nativeEvent.actionName === 'cancel') onVoiceCancel(); }}
        style={({ pressed }) => ({ width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center', backgroundColor: disabled ? colors.disabled : colors.primary, opacity: pressed ? 0.8 : 1 })}>
        <Image source={require('../../../assets/icons/icon-chat-mic.svg')} contentFit="contain" tintColor={colors.onPrimary} style={{ width: 14.6667, height: 14.6667 }} />
      </Pressable>}
    </View>
    {!hasText && <Copy variant="caption" muted>15 min maximum par vocal</Copy>}
    {text.length >= CHAT_TEXT_MAX_LENGTH && <Copy variant="caption" muted>La limite de 10 000 caractères est atteinte.</Copy>}
    {text.includes('\0') && <Copy variant="small" accessibilityRole="alert" style={{ color: colors.error }}>Ce texte contient un caractère non pris en charge.</Copy>}
    {!!error && <Copy variant="small" accessibilityRole="alert" accessibilityLiveRegion="polite" style={{ color: colors.error }}>{error}</Copy>}
  </View>;
}
