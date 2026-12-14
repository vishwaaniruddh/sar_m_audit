import React, { useEffect, useMemo, useState } from 'react'
import {
  FlatList, Keyboard, Modal, Platform, Pressable, StyleSheet, Text, View,
} from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { useI18n, type LanguageOption } from '../i18n/I18nContext'
import { VoiceTextInput } from './VoiceTextInput'

export function LanguageSwitcher({
  variant = 'header',
}: {
  variant?: 'header' | 'card'
}) {
  const { language, languageInfo, languages, setLanguage, t } = useI18n()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [kbHeight, setKbHeight] = useState(0)

  useEffect(() => {
    const showEvt = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow'
    const hideEvt = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide'
    const s1 = Keyboard.addListener(showEvt, (e) => setKbHeight(e.endCoordinates?.height || 0))
    const s2 = Keyboard.addListener(hideEvt, () => setKbHeight(0))
    return () => { s1.remove(); s2.remove() }
  }, [])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return languages
    return languages.filter(
      (l) =>
        l.name.toLowerCase().includes(q)
        || l.nativeName.toLowerCase().includes(q)
        || l.code.toLowerCase().includes(q),
    )
  }, [languages, query])

  async function handleSelect(lang: LanguageOption) {
    await setLanguage(lang.code)
    setOpen(false)
    setQuery('')
  }

  return (
    <>
      {variant === 'header' ? (
        <Pressable
          onPress={() => setOpen(true)}
          accessibilityRole="button"
          accessibilityLabel={t('Select Language')}
          style={styles.headerChip}
        >
          <Text style={styles.headerGlobe}>🌐</Text>
          <Text style={styles.headerCode}>{languageInfo.shortCode}</Text>
        </Pressable>
      ) : (
        <Pressable onPress={() => setOpen(true)} style={styles.cardRow}>
          <View style={styles.cardLeft}>
            <View style={styles.cardIcon}>
              <Text style={{ fontSize: 18 }}>🌐</Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.cardTitle}>
                {languageInfo.nativeName} ({languageInfo.name})
              </Text>
              <Text style={styles.cardSub}>{t('Tap to switch among 12 languages')}</Text>
            </View>
          </View>
          <Text style={styles.chevron}>›</Text>
        </Pressable>
      )}

      <Modal visible={open} transparent animationType="slide" onRequestClose={() => setOpen(false)}>
        <SafeAreaView style={styles.backdrop} edges={['top', 'bottom']}>
          <Pressable style={{ flex: 1 }} onPress={() => setOpen(false)} />
          <View style={[styles.sheet, kbHeight > 0 && { marginBottom: kbHeight }]}>
            <View style={styles.sheetHead}>
              <View style={{ flex: 1 }}>
                <Text style={styles.sheetTitle}>🌐  {t('Select Language')}</Text>
                <Text style={styles.sheetSub}>{t('Applies immediately across the app')}</Text>
              </View>
              <Pressable onPress={() => setOpen(false)} style={styles.closeBtn}>
                <Text style={styles.closeBtnText}>✕</Text>
              </Pressable>
            </View>

            <VoiceTextInput
              value={query}
              onChangeText={setQuery}
              placeholder={t('Search language...')}
              speechFieldId="language-search"
            />

            <FlatList
              data={filtered}
              keyExtractor={(item) => item.code}
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={{ gap: 8, paddingBottom: 16 }}
              ListEmptyComponent={
                <Text style={styles.emptyText}>{t('No matching language found.')}</Text>
              }
              renderItem={({ item }) => {
                const selected = item.code === language
                return (
                  <Pressable
                    onPress={() => { void handleSelect(item) }}
                    style={[styles.langItem, selected && styles.langItemSelected]}
                  >
                    <View style={[styles.shortBadge, selected && styles.shortBadgeSelected]}>
                      <Text style={[styles.shortBadgeText, selected && { color: '#ffffff' }]}>
                        {item.shortCode}
                      </Text>
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.langNative}>{item.nativeName}</Text>
                      <Text style={styles.langEnglish}>
                        {item.name} · {item.bcp47}{item.dir === 'rtl' ? ' · RTL' : ''}
                      </Text>
                    </View>
                    {selected ? <Text style={styles.check}>✓</Text> : null}
                  </Pressable>
                )
              }}
            />
          </View>
        </SafeAreaView>
      </Modal>
    </>
  )
}

const styles = StyleSheet.create({
  headerChip: {
    height: 36,
    paddingHorizontal: 10,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#dde3ea',
    backgroundColor: '#f5f8fc',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  headerGlobe: { fontSize: 15 },
  headerCode: { fontSize: 12, fontWeight: '800', color: '#1e2e42' },
  cardRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#ffffff',
    borderColor: '#dde3ea',
    borderWidth: 1,
    borderRadius: 12,
    padding: 14,
    marginBottom: 14,
  },
  cardLeft: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 12 },
  cardIcon: {
    width: 40,
    height: 40,
    borderRadius: 10,
    backgroundColor: '#eaf2ff',
    borderWidth: 1,
    borderColor: '#c9defc',
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardTitle: { fontSize: 15, fontWeight: '800', color: '#1e2e42' },
  cardSub: { fontSize: 13, color: '#5d6c7e', marginTop: 2 },
  chevron: { fontSize: 22, color: '#5d6c7e', fontWeight: '700', paddingLeft: 8 },
  backdrop: { flex: 1, backgroundColor: 'rgba(13, 25, 43, 0.55)', justifyContent: 'flex-end' },
  sheet: {
    backgroundColor: '#ffffff',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    maxHeight: '82%',
    padding: 18,
    gap: 12,
  },
  sheetHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  sheetTitle: { fontSize: 18, fontWeight: '800', color: '#1e2e42' },
  sheetSub: { fontSize: 13, color: '#5d6c7e', marginTop: 2 },
  closeBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#f1f5f9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  closeBtnText: { fontSize: 16, fontWeight: '800', color: '#475569' },
  langItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#dde3ea',
    backgroundColor: '#ffffff',
  },
  langItemSelected: {
    borderColor: '#2e6ec8',
    backgroundColor: '#f0f6ff',
  },
  shortBadge: {
    width: 38,
    height: 38,
    borderRadius: 10,
    backgroundColor: '#eef2f6',
    alignItems: 'center',
    justifyContent: 'center',
  },
  shortBadgeSelected: {
    backgroundColor: '#2e6ec8',
  },
  shortBadgeText: { fontSize: 14, fontWeight: '800', color: '#1e2e42' },
  langNative: { fontSize: 16, fontWeight: '800', color: '#1e2e42' },
  langEnglish: { fontSize: 12, color: '#5d6c7e', marginTop: 2 },
  check: { fontSize: 18, fontWeight: '900', color: '#2e6ec8' },
  emptyText: { textAlign: 'center', paddingVertical: 20, fontSize: 14, color: '#5d6c7e' },
})
