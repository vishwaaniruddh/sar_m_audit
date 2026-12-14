import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import { Alert, Linking, Platform, type TextInputProps } from 'react-native'
import Constants from 'expo-constants'
import { useI18n } from '../i18n/I18nContext'

export interface StartDictationParams {
  fieldId: string
  currentValue?: string
  onChangeText: (nextText: string) => void
  keyboardType?: TextInputProps['keyboardType']
  autoCapitalize?: TextInputProps['autoCapitalize']
  onFocusInput?: () => void
}

interface SpeechContextValue {
  isSupported: boolean
  isExpoGo: boolean
  activeFieldId: string | null
  isListening: boolean
  toggleDictation: (params: StartDictationParams) => Promise<void>
  stopDictation: () => void
  unregisterField: (fieldId: string) => void
}

const SpeechContext = createContext<SpeechContextValue>({
  isSupported: false,
  isExpoGo: false,
  activeFieldId: null,
  isListening: false,
  toggleDictation: async () => {},
  stopDictation: () => {},
  unregisterField: () => {},
})

export const useSpeech = () => useContext(SpeechContext)

const SPEECH_LOCALE_MAP: Record<string, string> = {
  en: 'en-IN',
  hi: 'hi-IN',
  mr: 'mr-IN',
  gu: 'gu-IN',
  ar: 'ar-SA',
  pa: 'pa-IN',
  ta: 'ta-IN',
  te: 'te-IN',
  kn: 'kn-IN',
  ml: 'ml-IN',
  mwr: 'hi-IN',
  bn: 'bn-IN',
}

function loadNativeSpeechModule(): any | null {
  if (Platform.OS === 'web') return null
  try {
    // Load dynamically inside try/catch so Expo Go never crashes if the native module is absent
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const pkg = require('expo-speech-recognition')
    return pkg?.ExpoSpeechRecognitionModule || null
  } catch {
    return null
  }
}

function normalizeSpokenTranscript(
  rawTranscript: string,
  keyboardType?: TextInputProps['keyboardType'],
  autoCapitalize?: TextInputProps['autoCapitalize'],
): string {
  let text = String(rawTranscript || '').trim()
  if (!text) return ''

  if (keyboardType === 'email-address') {
    text = text
      .toLowerCase()
      .replace(/\s+at\s+/gi, '@')
      .replace(/\s+dot\s+/gi, '.')
      .replace(/\s+underscore\s+/gi, '_')
      .replace(/\s+dash\s+|\s+hyphen\s+/gi, '-')
      .replace(/\s+/g, '')
  } else if (keyboardType === 'phone-pad' || keyboardType === 'number-pad' || keyboardType === 'numeric') {
    const plus = keyboardType === 'phone-pad' && text.startsWith('+') ? '+' : ''
    const digits = text.replace(/[^0-9]/g, '')
    text = digits ? `${plus}${digits}` : text.replace(/\s+/g, '')
  } else if (keyboardType === 'decimal-pad') {
    const cleaned = text.replace(/[^0-9.]/g, '')
    if (cleaned) text = cleaned
  } else if (autoCapitalize === 'characters') {
    text = text.toUpperCase()
  }

  return text
}

function mergeWithBaseText(
  baseText: string,
  spokenText: string,
  keyboardType?: TextInputProps['keyboardType'],
): string {
  if (!spokenText) return baseText
  const base = String(baseText || '')
  if (!base.trim()) return spokenText

  if (
    keyboardType === 'email-address'
    || keyboardType === 'phone-pad'
    || keyboardType === 'number-pad'
    || keyboardType === 'numeric'
    || keyboardType === 'decimal-pad'
  ) {
    return `${base.trim()}${spokenText}`
  }

  return `${base.replace(/\s+$/, '')} ${spokenText}`
}

export const SpeechProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { language, t } = useI18n()
  const isExpoGo = Platform.OS !== 'web' && Constants.appOwnership === 'expo'

  const nativeSpeechRef = useRef<any | null>(null)
  if (nativeSpeechRef.current === null && Platform.OS !== 'web' && !isExpoGo) {
    nativeSpeechRef.current = loadNativeSpeechModule()
  }

  const webSpeechSupport =
    Platform.OS === 'web'
    && typeof window !== 'undefined'
    && Boolean((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition)

  const isSupported = Platform.OS === 'web' ? webSpeechSupport : Boolean(nativeSpeechRef.current)

  const [activeFieldId, setActiveFieldId] = useState<string | null>(null)
  const [isListening, setIsListening] = useState(false)

  const sessionRef = useRef<{
    fieldId: string
    baseValue: string
    onChangeText: (txt: string) => void
    keyboardType?: TextInputProps['keyboardType']
    autoCapitalize?: TextInputProps['autoCapitalize']
    localeTriedFallback?: boolean
  } | null>(null)

  const webRecRef = useRef<any | null>(null)

  const clearSessionState = useCallback(() => {
    sessionRef.current = null
    setActiveFieldId(null)
    setIsListening(false)
  }, [])

  const stopDictation = useCallback(() => {
    if (Platform.OS === 'web') {
      try {
        webRecRef.current?.stop?.()
      } catch {
        // ignore
      }
      webRecRef.current = null
      clearSessionState()
      return
    }

    const mod = nativeSpeechRef.current
    if (mod) {
      try {
        mod.stop()
      } catch {
        try {
          mod.abort()
        } catch {
          // ignore
        }
      }
    }
    clearSessionState()
  }, [clearSessionState])

  const unregisterField = useCallback(
    (fieldId: string) => {
      if (sessionRef.current?.fieldId === fieldId) {
        stopDictation()
      }
    },
    [stopDictation],
  )

  useEffect(() => {
    const mod = nativeSpeechRef.current
    if (!mod || typeof mod.addListener !== 'function') return

    const subResult = mod.addListener('result', (event: any) => {
      const active = sessionRef.current
      if (!active) return
      const raw = event?.results?.[0]?.transcript || ''
      const normalized = normalizeSpokenTranscript(raw, active.keyboardType, active.autoCapitalize)
      if (!normalized) return

      const combined = mergeWithBaseText(active.baseValue, normalized, active.keyboardType)
      active.onChangeText(combined)

      if (event?.isFinal) {
        active.baseValue = combined
      }
    })

    const subEnd = mod.addListener('end', () => {
      clearSessionState()
    })

    const subError = mod.addListener('error', (err: any) => {
      const active = sessionRef.current
      const code = String(err?.error || '')

      if (active && code === 'language-not-supported' && !active.localeTriedFallback) {
        active.localeTriedFallback = true
        try {
          mod.start({
            lang: 'en-US',
            interimResults: true,
            continuous: false,
            addsPunctuation: true,
          })
          return
        } catch {
          // fall through
        }
      }

      clearSessionState()
      if (code === 'aborted' || code === 'no-speech' || code === 'speech-timeout') {
        return
      }
      if (code === 'not-allowed' || code === 'service-not-allowed') {
        Alert.alert(
          t('Microphone Access Needed'),
          t('Enable Microphone & Speech Recognition permission in device Settings.'),
        )
      } else if (err?.message) {
        Alert.alert(t('Voice Input'), String(err.message))
      }
    })

    return () => {
      subResult?.remove?.()
      subEnd?.remove?.()
      subError?.remove?.()
    }
  }, [clearSessionState, t])

  const toggleDictation = useCallback(
    async (params: StartDictationParams) => {
      const { fieldId, currentValue = '', onChangeText, keyboardType, autoCapitalize, onFocusInput } = params

      if (sessionRef.current?.fieldId === fieldId && isListening) {
        stopDictation()
        return
      }

      if (isListening) {
        stopDictation()
      }

      const targetLang = SPEECH_LOCALE_MAP[language] || 'en-IN'

      if (Platform.OS === 'web') {
        if (!webSpeechSupport) {
          Alert.alert(t('Voice Input'), t('Speech recognition is not supported in this browser.'))
          return
        }
        const Ctor = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition
        const rec = new Ctor()
        rec.lang = targetLang
        rec.interimResults = true
        rec.continuous = false

        sessionRef.current = {
          fieldId,
          baseValue: String(currentValue || ''),
          onChangeText,
          keyboardType,
          autoCapitalize,
        }
        setActiveFieldId(fieldId)
        setIsListening(true)
        webRecRef.current = rec

        rec.onresult = (e: any) => {
          const active = sessionRef.current
          if (!active) return
          const res = e?.results?.[0]
          const raw = res?.[0]?.transcript || ''
          const norm = normalizeSpokenTranscript(raw, active.keyboardType, active.autoCapitalize)
          if (!norm) return
          const combined = mergeWithBaseText(active.baseValue, norm, active.keyboardType)
          active.onChangeText(combined)
          if (res?.isFinal) active.baseValue = combined
        }
        rec.onerror = () => clearSessionState()
        rec.onend = () => clearSessionState()
        try {
          rec.start()
        } catch {
          clearSessionState()
        }
        return
      }

      const mod = nativeSpeechRef.current
      if (!mod) {
        if (isExpoGo) {
          onFocusInput?.()
          Alert.alert(
            t('Voice Input Ready'),
            t('Tap the microphone key on your device keyboard to dictate now. Direct in-field streaming mic runs in the compiled app build.'),
            [
              {
                text: t('OK'),
                onPress: () => {
                  setTimeout(() => onFocusInput?.(), 120)
                },
              },
            ],
          )
        } else {
          Alert.alert(
            t('Voice Input Unavailable'),
            t('Speech recognition service is not available on this device.'),
          )
        }
        return
      }

      try {
        const perm = await mod.requestPermissionsAsync()
        if (!perm?.granted) {
          if (perm && !perm.canAskAgain) {
            Alert.alert(
              t('Microphone Permission Required'),
              t('Please allow Microphone and Speech Recognition permissions in App Settings to dictate text.'),
              [
                { text: t('Cancel'), style: 'cancel' },
                { text: t('Open Settings'), onPress: () => { Linking.openSettings().catch(() => {}) } },
              ],
            )
          } else {
            Alert.alert(t('Permission Denied'), t('Microphone access is needed for voice typing.'))
          }
          return
        }

        if (typeof mod.isRecognitionAvailable === 'function' && !mod.isRecognitionAvailable()) {
          Alert.alert(
            t('Voice Input Unavailable'),
            t('Please enable Google Speech / Voice Typing service in Android device settings.'),
          )
          return
        }

        sessionRef.current = {
          fieldId,
          baseValue: String(currentValue || ''),
          onChangeText,
          keyboardType,
          autoCapitalize,
          localeTriedFallback: targetLang === 'en-US',
        }
        setActiveFieldId(fieldId)
        setIsListening(true)

        mod.start({
          lang: targetLang,
          interimResults: true,
          continuous: false,
          addsPunctuation: true,
          maxAlternatives: 1,
        })
      } catch (err: any) {
        clearSessionState()
        Alert.alert(t('Voice Input'), err?.message || t('Could not start speech recognition.'))
      }
    },
    [language, isListening, isExpoGo, webSpeechSupport, stopDictation, clearSessionState, t],
  )

  return (
    <SpeechContext.Provider
      value={{
        isSupported,
        isExpoGo,
        activeFieldId,
        isListening,
        toggleDictation,
        stopDictation,
        unregisterField,
      }}
    >
      {children}
    </SpeechContext.Provider>
  )
}
