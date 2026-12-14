import React, { useEffect, useId, useRef, type ComponentRef } from 'react'
import {
  Animated, Platform, StyleSheet, Text, TextInput, TouchableOpacity, View,
  type StyleProp, type TextInputProps, type ViewStyle,
} from 'react-native'
import { useI18n } from '../i18n/I18nContext'
import { useSpeech } from '../context/SpeechContext'

export type VoiceTextInputProps = TextInputProps & {
  speechFieldId?: string
  enableSpeech?: boolean
  containerStyle?: StyleProp<ViewStyle>
}

export function VoiceTextInput({
  speechFieldId,
  enableSpeech = true,
  containerStyle,
  style,
  value,
  onChangeText,
  multiline,
  secureTextEntry,
  editable,
  keyboardType,
  autoCapitalize,
  ...props
}: VoiceTextInputProps) {
  const { isRTL, t } = useI18n()
  const { isSupported, activeFieldId, isListening, toggleDictation, unregisterField } = useSpeech()
  const generatedId = useId()
  const resolvedFieldId = speechFieldId || `voice-field-${generatedId}`
  const isRecording = isListening && activeFieldId === resolvedFieldId
  const inputRef = useRef<ComponentRef<typeof TextInput>>(null)
  const pulseAnim = useRef(new Animated.Value(1)).current

  useEffect(() => {
    return () => {
      unregisterField(resolvedFieldId)
    }
  }, [resolvedFieldId, unregisterField])

  useEffect(() => {
    if (!isRecording) {
      pulseAnim.setValue(1)
      return
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulseAnim, { toValue: 0.42, duration: 500, useNativeDriver: true }),
        Animated.timing(pulseAnim, { toValue: 1, duration: 500, useNativeDriver: true }),
      ]),
    )
    loop.start()
    return () => loop.stop()
  }, [isRecording, pulseAnim])

  const canUseSpeech =
    enableSpeech
    && !secureTextEntry
    && editable !== false
    && typeof onChangeText === 'function'
    && (Platform.OS !== 'web' || isSupported)

  return (
    <View
      style={[
        styles.wrap,
        multiline ? styles.wrapMultiline : styles.wrapSingle,
        isRecording && styles.wrapRecording,
        containerStyle,
      ]}
    >
      <TextInput
        ref={inputRef}
        value={value}
        onChangeText={onChangeText}
        multiline={multiline}
        secureTextEntry={secureTextEntry}
        editable={editable}
        keyboardType={keyboardType}
        autoCapitalize={autoCapitalize}
        placeholderTextColor="#7b8a9b"
        style={[
          styles.input,
          multiline ? styles.inputMultiline : styles.inputSingle,
          { textAlign: isRTL ? 'right' : 'left' },
          style,
        ]}
        {...props}
      />
      {canUseSpeech ? (
        <TouchableOpacity
          onPress={() => {
            if (!onChangeText) return
            void toggleDictation({
              fieldId: resolvedFieldId,
              currentValue: typeof value === 'string' ? value : '',
              onChangeText,
              keyboardType,
              autoCapitalize,
              onFocusInput: () => inputRef.current?.focus(),
            })
          }}
          activeOpacity={0.7}
          hitSlop={{ top: 8, bottom: 8, left: 6, right: 6 }}
          accessibilityRole="button"
          accessibilityLabel={isRecording ? t('Stop voice input') : t('Voice Input')}
          style={[
            styles.micButton,
            isRecording && styles.micButtonActive,
          ]}
        >
          <Animated.View style={{ opacity: pulseAnim, alignItems: 'center', justifyContent: 'center' }}>
            <Text style={[styles.micIcon, isRecording && { color: '#ffffff' }]}>
              {isRecording ? '■' : '🎤'}
            </Text>
          </Animated.View>
        </TouchableOpacity>
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  wrap: {
    flexDirection: 'row',
    borderWidth: 1,
    borderColor: '#cfd8e3',
    borderRadius: 10,
    backgroundColor: '#fafbfd',
    paddingRight: 6,
  },
  wrapSingle: {
    minHeight: 48,
    alignItems: 'center',
  },
  wrapMultiline: {
    minHeight: 76,
    alignItems: 'flex-end',
    paddingVertical: 4,
  },
  wrapRecording: {
    borderColor: '#b84337',
    backgroundColor: '#fff8f7',
  },
  input: {
    flex: 1,
    paddingHorizontal: 12,
    fontSize: 15,
    color: '#1e2e42',
  },
  inputSingle: {
    minHeight: 46,
    paddingVertical: 10,
  },
  inputMultiline: {
    minHeight: 68,
    paddingVertical: 8,
    textAlignVertical: 'top',
  },
  micButton: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: '#eaf2ff',
    borderWidth: 1,
    borderColor: '#c9defc',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 2,
  },
  micButtonActive: {
    backgroundColor: '#b84337',
    borderColor: '#b84337',
  },
  micIcon: {
    fontSize: 16,
    color: '#2e6ec8',
    fontWeight: '800',
  },
})
