import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import * as SecureStore from 'expo-secure-store'
import languagesMeta from './languages.json'
import enLocale from './locales/en.json'
import hiLocale from './locales/hi.json'
import mrLocale from './locales/mr.json'
import guLocale from './locales/gu.json'
import arLocale from './locales/ar.json'
import paLocale from './locales/pa.json'
import taLocale from './locales/ta.json'
import teLocale from './locales/te.json'
import knLocale from './locales/kn.json'
import mlLocale from './locales/ml.json'
import mwrLocale from './locales/mwr.json'
import bnLocale from './locales/bn.json'

export interface LanguageOption {
  code: string
  name: string
  nativeName: string
  shortCode: string
  dir: 'ltr' | 'rtl' | string
  bcp47: string
}

const STORAGE_KEY = 'sarmaudit_mobile_language'
const LANGUAGES: LanguageOption[] = languagesMeta as LanguageOption[]
const VALID_CODES = new Set(LANGUAGES.map((l) => l.code))

const LOCALE_BUNDLES: Record<string, Record<string, string>> = {
  en: enLocale as Record<string, string>,
  hi: hiLocale as Record<string, string>,
  mr: mrLocale as Record<string, string>,
  gu: guLocale as Record<string, string>,
  ar: arLocale as Record<string, string>,
  pa: paLocale as Record<string, string>,
  ta: taLocale as Record<string, string>,
  te: teLocale as Record<string, string>,
  kn: knLocale as Record<string, string>,
  ml: mlLocale as Record<string, string>,
  mwr: mwrLocale as Record<string, string>,
  bn: bnLocale as Record<string, string>,
}

function normalizeKey(str: unknown): string {
  return String(str ?? '').replace(/\s+/g, ' ').trim()
}

function applyVars(str: string, vars?: Record<string, unknown>): string {
  if (!vars) return str
  return str.replace(/\{\{?(\w+)\}?\}/g, (full, name) =>
    Object.prototype.hasOwnProperty.call(vars, name) ? String(vars[name] ?? '') : full,
  )
}

function buildLowerMap(dict: Record<string, string>): Map<string, string> {
  const map = new Map<string, string>()
  for (const [k, v] of Object.entries(dict)) {
    if (typeof v === 'string' && v.trim()) {
      const lower = k.toLowerCase()
      if (!map.has(lower)) map.set(lower, v)
    }
  }
  return map
}

export function normalizeLangCode(code?: string | null): string {
  const clean = String(code || '').trim().toLowerCase()
  return VALID_CODES.has(clean) ? clean : 'en'
}

interface I18nContextValue {
  language: string
  languageInfo: LanguageOption
  languages: LanguageOption[]
  dir: 'ltr' | 'rtl'
  isRTL: boolean
  setLanguage: (code: string) => Promise<void>
  t: (rawInput: unknown, vars?: Record<string, unknown>) => string
}

const I18nContext = createContext<I18nContextValue>({
  language: 'en',
  languageInfo: LANGUAGES[0],
  languages: LANGUAGES,
  dir: 'ltr',
  isRTL: false,
  setLanguage: async () => {},
  t: (raw, vars) => applyVars(normalizeKey(raw), vars),
})

export const useI18n = () => useContext(I18nContext)

export const I18nProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [language, setLanguageState] = useState<string>('en')

  useEffect(() => {
    let alive = true
    SecureStore.getItemAsync(STORAGE_KEY)
      .then((saved) => {
        if (alive && saved) {
          setLanguageState(normalizeLangCode(saved))
        }
      })
      .catch(() => {})
    return () => { alive = false }
  }, [])

  const languageInfo = useMemo(
    () => LANGUAGES.find((l) => l.code === language) || LANGUAGES[0],
    [language],
  )

  const dict = useMemo(() => LOCALE_BUNDLES[language] || LOCALE_BUNDLES.en, [language])
  const lowerMap = useMemo(() => buildLowerMap(dict), [dict])

  const setLanguage = useCallback(async (nextCode: string) => {
    const clean = normalizeLangCode(nextCode)
    setLanguageState(clean)
    try {
      await SecureStore.setItemAsync(STORAGE_KEY, clean)
    } catch {
      // ignore storage errors in restricted environments
    }
  }, [])

  const t = useCallback(
    (rawInput: unknown, vars?: Record<string, unknown>) => {
      if (rawInput === null || rawInput === undefined) return ''
      const normalized = normalizeKey(rawInput)
      if (!normalized) return ''
      if (language === 'en') return applyVars(normalized, vars)
      let translated: string | undefined = dict[normalized]
      if (!translated) {
        const match = normalized.match(/^(.*?)(\s*(?:\.\.\.|[:*•→←.!?]+))$/)
        if (match && match[1]) {
          const core = match[1].trim()
          let suffix = match[2]
          if (language === 'ar') suffix = suffix.replace(/→/g, '←')
          const coreHit = dict[core] || lowerMap.get(core.toLowerCase())
          if (coreHit) translated = `${coreHit}${suffix}`
        }
      }
      if (!translated) {
        translated = lowerMap.get(normalized.toLowerCase())
      }
      return applyVars(translated || normalized, vars)
    },
    [language, dict, lowerMap],
  )

  const value = useMemo<I18nContextValue>(
    () => ({
      language,
      languageInfo,
      languages: LANGUAGES,
      dir: languageInfo.dir === 'rtl' ? 'rtl' : 'ltr',
      isRTL: languageInfo.dir === 'rtl',
      setLanguage,
      t,
    }),
    [language, languageInfo, setLanguage, t],
  )

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>
}
