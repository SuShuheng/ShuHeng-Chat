import { SettingsDisclosure } from './SettingsDisclosure.js'
import {SettingsSwitch} from './SettingsControls.js'
import {ChatSyncSettings} from './ChatSyncSettings.js'
import { SettingsSelect } from './SettingsSelect.js'
import clsx from 'clsx'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  IconChevronRightOutline14,
  IconDarkOutline16,
  IconNewChatOutline20,
  IconDataOutline16,
  IconDownloadOutline16,
  IconFollowsystemOutline16,
  IconLightOutline16,
  IconLoadingOutline16,
  IconSettingsOutline16,
  IconUploadOutline14,
} from '../base/icons.js'
import {
  BackupError,
  clearHistory,
  exportHistory,
  importHistory,
} from '../../services/chat/backup.js'
import { useIsMobile } from '../../app/viewport.js'
import { useChatStore } from '../../services/chat/store.js'
import { isNative } from '../../services/api/nativeBridge.js'
import { autofillLocation, useLocationAutofill } from '../../services/locationAutofill.js'
import { regionCodes, getAreaName, getRegionName, provinces } from '../../services/location.js'
import {
  isChineseBrowser,
  setLocale,
  setShareLocation,
  setLocation,
  setThemePreference,
  setTextSize,
  setPageZoom,
  minPageZoom,
  maxPageZoom,
  textSizes,
  setTtsVoice,
  useSettings,
  type ThemePreference,
  type LocalePreference,
} from '../../services/settings.js'
import { useTranslate, type TranslationKey, type TranslationMessage } from '../../i18n/index.js'
import { Button } from '../base/Button.js'
import { Modal } from '../base/Modal.js'
import { Select } from '../base/Select.js'
import { showToast } from '../base/toastState.js'
import { BillingSettings } from './BillingSettings.js'
import { billingStrings } from './billingStrings.js'
import { AppUpdateSetting } from './AppUpdateSetting.js'
import { DeveloperSettings } from './DeveloperSettings.js'
import { DocumentParsingSettings } from './DocumentParsingSettings.js'
import { ToolSettings } from './ToolSettings.js'
import { ModelSettings } from './ModelSettings.js'
import { ConversationSettings } from './ConversationSettings.js'
import { useModelText } from './modelStrings.js'
import { startModelCatalog, useModelCatalog } from '../../services/models/catalog.js'
import { ApiKeyConfirm, ApiKeyField, useApiKeyEditor } from './ApiKeyField.js'
import { closeSettings, useSettingsDialog, type SettingsSection } from './settingsDialogState.js'
import styles from './Settings.module.css'

/** iPhone opens the category chooser; iPad and desktop keep both panes. */
export const SettingsDialog = () => {
  const open = useSettingsDialog((state) => state.open)
  const section = useSettingsDialog((state) => state.section)
  const requestId = useSettingsDialog((state) => state.requestId)
  const historyImport = useHistoryImport()
  useEffect(() => { void startModelCatalog() }, [])
  return open ? <SettingsContent key={requestId} initialSection={section} historyImport={historyImport} /> : null
}

const ToolsCategoryIcon = () => <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round"><path d="M2 5h4m4 0h4M2 11h1m4 0h7"/><circle cx="8" cy="5" r="2"/><circle cx="5" cy="11" r="2"/></svg>
const AboutCategoryIcon = () => <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round"><circle cx="8" cy="8" r="5.8" /><path d="M8 7.3v3.4" /><circle cx="8" cy="5.2" r=".7" fill="currentColor" stroke="none" /></svg>

const sections: { value: SettingsSection; label?: TranslationKey; icon: ReactNode }[] = [
  { value: 'general', label: 'settingDialogAsideGeneralOptionLabel', icon: <IconSettingsOutline16 /> },
  { value: 'data', label: 'settingDialogAsideDataOptionLabel', icon: <IconDataOutline16 /> },
  ...(isNative ? [
    { value: 'conversation', icon: <IconNewChatOutline20 /> } as const,
    { value: 'provider', label: 'providerTab', icon: <IconSettingsOutline16 /> } as const,
    { value: 'tools', icon: <ToolsCategoryIcon /> } as const,
    { value: 'documents', label: 'settingsDocumentParsing', icon: <IconDataOutline16 /> } as const,
    { value: 'billing', icon: <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round"><path d="M3 13h10M4 10V8m4 2V3m4 7V6"/></svg> } as const,
    { value: 'about', icon: <AboutCategoryIcon /> } as const,
    { value: 'developer', label: 'developerTab', icon: <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round"><path d="M5.3 4.6 2 8l3.3 3.4m5.4-6.8L14 8l-3.3 3.4M9.2 3.5l-2.4 9"/></svg> } as const,
  ] : []),
]

const SettingsContent = ({
  initialSection,
  historyImport,
}: {
  initialSection: SettingsSection | null
  historyImport: ReturnType<typeof useHistoryImport>
}) => {
  const t = useTranslate()
  const tm = useModelText()
  const catalogReady = useModelCatalog(state => state.ready)
  const isMobile = useIsMobile()
  const locale = useSettings(state => state.locale)
  const mobileCopy = locale === 'en-US' ? { tools: 'Tools', about: 'About the app', back: 'Back to settings' } :
    locale === 'zh-TW' ? { tools: '工具', about: '關於應用程式', back: '返回設定' } :
      { tools: '工具', about: '关于应用', back: '返回设置' }
  const target = initialSection === 'image' || initialSection === 'search' ? initialSection : null
  const [section, setSection] = useState<SettingsSection | null>(target ? 'tools' : initialSection ?? (isMobile ? null : 'general'))
  useEffect(() => {
    if (!isMobile && !section) setSection('general')
  }, [isMobile,section])
  const navigation = useRef<HTMLDivElement>(null)
  const backButton = useRef<HTMLButtonElement>(null)
  const lastCategory = useRef<SettingsSection | null>(section)
  const restoreCategoryFocus = useRef(false)
  useEffect(() => {
    if (!isMobile) return
    if (section) backButton.current?.focus({ preventScroll: true })
    else if (restoreCategoryFocus.current) {
      const previous = navigation.current?.querySelector<HTMLButtonElement>(
        'button[data-section="' + lastCategory.current + '"]',
      )
      previous?.focus({ preventScroll: true })
    }
  }, [section,isMobile])
  const openCategory = (value: SettingsSection) => {
    lastCategory.current = value
    setSection(value)
  }
  const sectionLabel = (item: typeof sections[number]) =>
    item.value === 'billing' ? billingStrings[locale].tab :
    item.value === 'conversation' ? tm('conversation') :
      item.value === 'provider' && catalogReady ? tm('models') :
        item.value === 'tools' || item.value === 'about' ? mobileCopy[item.value] :
          item.label ? t(item.label) : t('settings')
  const selectedCategory = sections.find(item => item.value === section)
  // 切换分组不丢失正在输入的 API Key
  const apiKeyEditor = useApiKeyEditor()
  const historyDelete = useHistoryDelete()
  const replacingHistory = useChatStore((state) => state.importingHistory)
  const historyBusy = historyImport.busy || historyDelete.busy || replacingHistory
  const back = () => {
    if (historyDelete.busy) return
    if (isMobile && section) {
      restoreCategoryFocus.current = true
      setSection(null)
    } else {
      historyImport.dismiss()
      closeSettings()
    }
  }
  useEffect(() => {
    const handle = (event:Event) => {
      if (event.defaultPrevented || (event instanceof KeyboardEvent && event.key!=='Escape') ||
          document.querySelector('dialog[open],[aria-modal="true"],[role="listbox"],[role="menu"]')) return
      event.preventDefault()
      back()
    }
    document.addEventListener('keydown',handle)
    document.addEventListener('seekdeck:android-back',handle)
    return () => {
      document.removeEventListener('keydown',handle)
      document.removeEventListener('seekdeck:android-back',handle)
    }
  })
  return (
    <>
      <section className="glass-page glass-settings" aria-label={t('settings')} data-layout-pane="settings" data-compact={isMobile}>
        {(!isMobile || !section) && <div
          ref={navigation}
          role={isMobile ? 'navigation' : 'tablist'}
          aria-label={t('settings')}
          className={clsx(styles.navigation, isMobile && styles.chooser)}
        >
          <h1>{t('settings')}</h1>
          {sections.map((item) => (
            <button
              key={item.value}
              type="button"
              role={isMobile ? undefined : 'tab'}
              aria-selected={isMobile ? undefined : section === item.value}
              className={clsx(styles.navItem, section === item.value && styles.navItemActive)}
              data-section={item.value}
              onClick={() => openCategory(item.value)}
            >
              <span className={styles.categoryIcon} aria-hidden="true">{item.icon}</span>
              {sectionLabel(item)}
              {isMobile && <span className={styles.categoryChevron} aria-hidden="true"><IconChevronRightOutline14 /></span>}
            </button>
          ))}
        </div>}
        {section && <div className="glass-detail" key={section}>
          <header className="glass-crumb">
            {isMobile ? <button type="button" ref={backButton} data-settings-category-back
              aria-label={mobileCopy.back} className={styles.settingsBack} onClick={back}>
              <IconChevronRightOutline14 />
            </button> : <><span>{t('settings')}</span><IconChevronRightOutline14 /></>}
            <strong>{selectedCategory && sectionLabel(selectedCategory)}</strong>
          </header>
          <div role={isMobile ? undefined : 'tabpanel'} className={styles.content} data-glass-controls>
          {section === 'general' ? (
            <>
              <SettingsDisclosure heading={tm('appearanceSection')} data-testid="general-appearance">
                <ThemeSetting />
                <PageZoomSetting />
                <TextSizeSetting />
                <LocaleSetting />
              </SettingsDisclosure>
              <SettingsDisclosure heading={tm('deviceSection')} data-testid="general-voice-location">
                <TtsVoiceSetting />
                <LocationSetting />
              </SettingsDisclosure>
            </>
          ) : section === 'provider' ? <ModelSettings focusOfficialKey={initialSection === 'provider'} /> :
            section === 'conversation' ? <ConversationSettings showModels={() => openCategory('provider')} /> :
              section === 'tools' ? <ToolSettings target={target} showModels={() => openCategory('provider')} /> :
              section === 'documents' ? <DocumentParsingSettings /> :
              section === 'developer' ? <DeveloperSettings /> :
              section === 'billing' ? <BillingSettings /> :
              section === 'about' ? <AppUpdateSetting direct={initialSection==='about'} /> : (
            <>
              {!isNative && <SettingsDisclosure heading={tm('dataAccessSection')} open={initialSection==='data'} data-testid="data-access-key">
                <ApiKeyField editor={apiKeyEditor} />
                {isMobile ? <ApiKeyConfirm editor={apiKeyEditor} /> : null}
              </SettingsDisclosure>}
              <SettingsDisclosure heading={tm('historySection')} data-testid="data-chat-history">
                <ImportHistory historyImport={historyImport} disabled={historyBusy} />
                <ExportHistory disabled={historyBusy} />
              </SettingsDisclosure>
              <ChatSyncSettings />
              <SettingsDisclosure heading={tm('cleanupSection')} data-testid="data-cleanup">
              <SettingCell
                label={t('deleteAllSessions')}
                status={null}
                action={
                  <Button
                    variant="dangerOutlined"
                    size="m"
                    className={styles.cellButton}
                    disabled={historyBusy}
                    onClick={historyDelete.open}
                  >
                    {t('delete')}
                  </Button>
                }
              />
              </SettingsDisclosure>
            </>
          )}
          </div>
        </div>}
      </section>
      {historyImport.file ? <ImportConfirm historyImport={historyImport} /> : null}
      {historyDelete.opened ? <DeleteAllConfirm historyDelete={historyDelete} /> : null}
    </>
  )
}

/** 删除确认保留在设置之上；失败可重试，成功只关闭确认弹窗。 */
const DeleteAllConfirm = ({
  historyDelete,
}: {
  historyDelete: ReturnType<typeof useHistoryDelete>
}) => {
  const t = useTranslate()
  return (
    <Modal
      title={t('deleteAllSessionsModalTitle')}
      className={styles.deleteConfirm}
      onClose={historyDelete.cancel}
      footer={
        <div className={styles.deleteActions} aria-busy={historyDelete.busy}>
          <Button
            variant="outlined"
            autoFocus
            disabled={historyDelete.busy}
            onClick={historyDelete.cancel}
          >
            {t('cancel')}
          </Button>
          <Button
            variant="danger"
            disabled={historyDelete.busy}
            onClick={() => void historyDelete.confirm()}
          >
            {t(historyDelete.busy ? 'historyDeleting' : 'deleteAllSessions')}
          </Button>
        </div>
      }
    >
      {t('deleteAllSessionsModalDescription')}
    </Modal>
  )
}

const useHistoryDelete = () => {
  const [opened, setOpened] = useState(false)
  const [busy, setBusy] = useState(false)
  const deleting = useRef(false)

  const confirm = async () => {
    if (deleting.current) {
      return
    }
    deleting.current = true
    setBusy(true)
    try {
      await clearHistory()
      setOpened(false)
      showToast({ key: 'historyDeleted' })
    } catch {
      showToast({ key: 'historyDeleteFailed', type: 'error' })
    } finally {
      deleting.current = false
      setBusy(false)
    }
  }

  return {
    opened,
    busy,
    open: () => setOpened(true),
    cancel: () => {
      if (!deleting.current) {
        setOpened(false)
      }
    },
    confirm,
  }
}

const LocationSetting = () => {
  const t = useTranslate()
  const locale = useSettings((state) => state.locale)
  const location = useSettings((state) => state.location)
  const shareLocation = useSettings((state) => state.shareLocation)
  const autoState = useLocationAutofill((state) => state.status)
  const province =
    location?.region === 'CN'
      ? provinces.find((item) => item.code === location.province)
      : undefined

  return (
    <>
    <SettingCell
      label={t('settingsLocation')}
      status={null}
      className={styles.locationCell}
      action={
        <div className={styles.locationSelectors}>
          {(isNative ? location?.region === 'CN' || (!location && isChineseBrowser()) : isChineseBrowser()) ? (
            <>
              <Select
                ariaLabel={t('settingsLocationProvince')}
                className={styles.provinceSelect}
                value={province?.code ?? ''}
                placeholder={t('settingsLocationProvince')}
                options={provinces.map((item) => ({ value: item.code, label: getAreaName(item, locale) }))}
                onChange={(value) => {
                  if (value !== province?.code) {
                    setLocation({ region: 'CN', province: value })
                  }
                }}
              />
              <Select
                ariaLabel={t('settingsLocationCity')}
                className={styles.citySelect}
                value={province ? (location?.city ?? '') : ''}
                disabled={!province?.cities.length}
                placeholder={t('settingsLocationCity')}
                options={
                  province?.cities.map((item) => ({ value: item.code, label: getAreaName(item, locale) })) ?? []
                }
                onChange={(value) => {
                  if (province) {
                    setLocation({ region: 'CN', province: province.code, city: value })
                  }
                }}
              />
            </>
          ) : (
            <Select
              ariaLabel={t('settingsLocationRegion')}
              className={styles.regionSelect}
              value={location?.region ?? ''}
              placeholder={t('settingsLocationRegion')}
              options={regionCodes
                .map((code) => ({ value: code, label: getRegionName(code, locale) }))
                .sort((a, b) => a.label.localeCompare(b.label, locale))}
              onChange={(value) => setLocation({ region: value })}
            />
          )}
        </div>
      }
    />
    {isNative && (
      <div className={styles.cell}>
        <div className={styles.row}>
          <Button variant="outlined" size="m" disabled={autoState === 'locating'} onClick={() => void autofillLocation(true)}>
            {t(autoState === 'locating' ? 'locationFinding' : 'locationRefresh')}
          </Button>
          {location && <Button variant="outlined" size="m" onClick={() => setLocation(null)}>{t('locationClear')}</Button>}
        </div>
        {location?.region === 'CN' || (!location && isChineseBrowser()) ? (
          <div style={{ marginTop: 10 }}>
            <Select
              ariaLabel={t('settingsLocationRegion')}
              value={location?.region ?? ''}
              placeholder={t('settingsLocationRegion')}
              options={regionCodes.map((code) => ({ value: code, label: getRegionName(code, locale) })).sort((a, b) => a.label.localeCompare(b.label, locale))}
              onChange={(value) => { if (value !== location?.region) setLocation({ region: value }) }}
            />
          </div>
        ) : null}
        <label style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 12 }}>
          <SettingsSwitch checked={shareLocation} onChange={(event) => setShareLocation(event.target.checked)} />
          {t('locationShare')}
        </label>
        <p className={styles.description} role="status">
          {t(autoState === 'denied' ? 'locationDenied' : autoState === 'unavailable' ? 'locationUnavailable' : 'locationPrivacy')}
        </p>
      </div>
    )}
    </>
  )
}

const LocaleSetting = () => {
  const t = useTranslate()
  const preference = useSettings((state) => state.localePreference)
  return (
    <SettingCell
      label={t('settingsLocalePreference')}
      status={null}
      action={
        <Select
          ariaLabel={t('settingsLocalePreference')}
          value={preference}
          options={[
            { value: 'auto', label: t('settingsLocaleAuto') },
            { value: 'zh-CN', label: '简体中文', lang: 'zh-CN' },
            { value: 'zh-TW', label: '繁體中文', lang: 'zh-TW' },
            { value: 'en-US', label: 'English', lang: 'en-US' },
          ]}
          onChange={(value) => setLocale(value as LocalePreference)}
        />
      }
    />
  )
}

/** 朗读音色：stella（海星，女声）/ tide（暗潮，男声） */
const TtsVoiceSetting = () => {
  const t = useTranslate()
  const ttsVoice = useSettings((state) => state.ttsVoice)
  return (
    <SettingCell
      label={t('settingsTtsVoice')}
      status={null}
      action={
        <Select
          ariaLabel={t('settingsTtsVoice')}
          value={ttsVoice}
          options={[
            { value: 'stella', label: t('settingsTtsVoiceStella') },
            { value: 'tide', label: t('settingsTtsVoiceTide') },
          ]}
          onChange={setTtsVoice}
        />
      }
    />
  )
}

/** 覆盖导入的二次确认，叠在设置弹窗上 */
const ImportConfirm = ({
  historyImport,
}: {
  historyImport: ReturnType<typeof useHistoryImport>
}) => {
  const t = useTranslate()
  return (
    <Modal
      title={t('historyImportConfirmTitle')}
      className={styles.importConfirm}
      onClose={historyImport.cancel}
      footer={
        <>
          <Button variant="outlined" size="m" autoFocus onClick={historyImport.cancel}>
            {t('cancel')}
          </Button>
          <Button variant="dangerOutlined" size="m" onClick={() => void historyImport.confirm()}>
            {t('historyImportConfirm')}
          </Button>
        </>
      }
    >
      <div className={styles.importConfirmText}>{t('historyImportConfirmDescription')}</div>
    </Modal>
  )
}

const PageZoomSetting = () => {
  const tm = useModelText()
  const zoom = useSettings(state => state.pageZoom)
  const percent = Number(zoom.toFixed(1)) + '%'
  return (
    <div className={styles.cell} data-page-zoom-setting>
      <div className="page-zoom-heading">
        <label htmlFor="app-page-zoom">{tm('pageZoom')}</label>
        <output htmlFor="app-page-zoom">{percent}</output>
        <button type="button" disabled={zoom === 100} onClick={() => setPageZoom(100)}>
          {tm('resetPageZoom')}
        </button>
      </div>
      <div className="page-zoom-track">
        <span aria-hidden="true">{minPageZoom}%</span>
        <input id="app-page-zoom" type="range" min={minPageZoom} max={maxPageZoom} step="any"
          value={zoom} aria-valuetext={percent}
          onChange={event => setPageZoom(event.currentTarget.valueAsNumber)} />
        <span aria-hidden="true">{maxPageZoom}%</span>
      </div>
    </div>
  )
}

const TextSizeSetting = () => {
  const t = useTranslate()
  const textSize = useSettings(state => state.textSize)
  return (
    <div className={styles.cell} data-text-size-setting>
      <label className={styles.textSizeLabel} htmlFor="app-text-size">{t('settingsTextSize')}</label>
      <SettingsSelect
        id="app-text-size"
        className={styles.textSizeSelect}
        value={textSize}
        aria-describedby="app-text-size-hint"
        onValueChange={picked => setTextSize(Number(picked))}
      >
        {textSizes.map(size => (
          <option key={size} value={size}>{size === 100 ? t('settingsTextSizeDefault') : size + '%'}</option>
        ))}
      </SettingsSelect>
      <div id="app-text-size-hint" className={styles.description}>{t('settingsTextSizeHint')}</div>
    </div>
  )
}

const themeOptions: { value: ThemePreference; label: TranslationKey; icon: ReactNode }[] = [
  {
    value: 'light',
    label: 'avatarMenuSettingsDialogThemeSelectLightOption',
    icon: <IconLightOutline16 />,
  },
  {
    value: 'dark',
    label: 'avatarMenuSettingsDialogThemeSelectDarkOption',
    icon: <IconDarkOutline16 />,
  },
  {
    value: 'system',
    label: 'avatarMenuSettingsDialogThemeSelectSystemOption',
    icon: <IconFollowsystemOutline16 />,
  },
]

/**
 * 主题项：标题下方浅色 / 深色 / 跟随系统三个选块。
 * 与下方语言选项连续排列。
 */
const ThemeSetting = () => {
  const t = useTranslate()
  const themePreference = useSettings((state) => state.themePreference)
  const label = t('avatarMenuSettingsDialogThemeItemLabel')
  return (
    <div className={styles.theme}>
      {label}
      <div role="radiogroup" aria-label={label} className={styles.themeOptions}>
        {themeOptions.map((option) => (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={themePreference === option.value}
            className={clsx(
              styles.themeOption,
              themePreference === option.value && styles.themeOptionSelected
            )}
            onClick={() => setThemePreference(option.value)}
          >
            {option.icon}
            {t(option.label)}
          </button>
        ))}
      </div>
    </div>
  )
}

/** `reason` 为失败原因的文案 key，展示时按当前语言翻译后填入 `message` 参数。 */
type Status = (TranslationMessage & { error?: boolean; reason?: TranslationKey }) | null

/** 导出失败附带原因：预期的错误用对应文案作原因，其他错误用错误信息。 */
const errorStatus = (key: TranslationKey, error: unknown): Status => ({
  key,
  ...(error instanceof BackupError
    ? { reason: error.key }
    : { params: { message: error instanceof Error ? error.message : String(error) } }),
  error: true,
})

const SettingCell = ({
  label,
  description,
  status,
  action,
  className,
}: {
  label: string
  description?: string
  status: Status
  action: ReactNode
  className?: string
}) => {
  const t = useTranslate()
  return (
    <div className={clsx(styles.cell, styles.row, className)}>
      <div className={styles.text}>
        <div className={styles.label}>{label}</div>
        {status || description ? (
          <div className={clsx(styles.description, status?.error && styles.error)}>
            {status
              ? t(status.key, status.reason ? { message: t(status.reason) } : status.params)
              : description}
          </div>
        ) : null}
      </div>
      {action}
    </div>
  )
}

/** 选文件后先提示覆盖；确认后才检查文件并执行导入，任何错误都提示导入失败。 */
const useHistoryImport = () => {
  const [file, setFile] = useState<File | null>(null)
  const [progress, setProgress] = useState<{ processed: number; total?: number } | null>(null)
  const [status, setStatus] = useState<Status>(null)
  const importing = useRef(false)

  const confirm = async () => {
    if (!file || importing.current) {
      return
    }
    importing.current = true
    setFile(null)
    setProgress({ processed: 0 })
    setStatus(null)
    try {
      const count = await importHistory(file, (processed, total) =>
        setProgress({ processed, total })
      )
      setStatus({ key: count === 1 ? 'historyImportedOne' : 'historyImported', params: { count } })
    } catch {
      setStatus({ key: 'historyImportFailed', error: true })
    } finally {
      importing.current = false
      setProgress(null)
    }
  }

  return {
    file,
    busy: progress !== null,
    progress,
    status,
    select: setFile,
    cancel: () => setFile(null),
    dismiss: () => {
      setFile(null)
      setStatus(null)
    },
    confirm,
  }
}

/** 导入 = 覆盖：用选中文件替换本地全部会话与附件。 */
const ImportHistory = ({
  historyImport,
  disabled,
}: {
  historyImport: ReturnType<typeof useHistoryImport>
  disabled: boolean
}) => {
  const t = useTranslate()
  const inputRef = useRef<HTMLInputElement>(null)
  const { progress } = historyImport

  return (
    <SettingCell
      className={progress ? styles.importing : undefined}
      label={t('historyImport')}
      description={t('historyImportDescription')}
      status={historyImport.status}
      action={
        <>
          <Button
            variant="outlined"
            size="m"
            className={clsx(styles.cellButton, styles.uploadButton)}
            aria-busy={historyImport.busy}
            aria-label={historyImport.busy ? t('historyImport') : undefined}
            disabled={disabled}
            onClick={() => inputRef.current?.click()}
          >
            {progress ? (
              <IconLoadingOutline16 />
            ) : (
              <>
                <IconUploadOutline14 />
                {t('upload')}
              </>
            )}
          </Button>
          <input
            ref={inputRef}
            type="file"
            accept=".zip,application/zip,application/x-zip-compressed"
            hidden
            onChange={(event) => {
              const file = event.target.files?.[0]
              event.target.value = ''
              if (file) {
                historyImport.select(file)
              }
            }}
          />
          {progress?.total !== undefined && (
            <div className={styles.importProgress}>
              <div
                className={styles.importTrack}
                role="progressbar"
                aria-label={t('historyImport')}
                aria-valuemin={0}
                aria-valuemax={progress.total}
                aria-valuenow={progress.processed}
              >
                <span
                  style={{
                    width: `${progress.total ? (progress.processed / progress.total) * 100 : 0}%`,
                  }}
                />
              </div>
              <span>
                {progress.processed} / {progress.total}
              </span>
            </div>
          )}
        </>
      }
    />
  )
}

/** 将全部会话及图片导出为 ZIP 文件并下载 */
const ExportHistory = ({ disabled }: { disabled: boolean }) => {
  const t = useTranslate()
  const empty = useChatStore((state) => state.sessions.length === 0)
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState<Status>(null)

  const onExport = async () => {
    setBusy(true)
    setStatus(null)
    try {
      const { name, blob } = await exportHistory()
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = name
      link.click()
      setTimeout(() => URL.revokeObjectURL(url), 10_000)
    } catch (error) {
      setStatus(errorStatus('historyExportFailed', error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <SettingCell
      label={t('exportAllLabel')}
      description={t('historyExportDescription')}
      status={status}
      action={
        <Button
          variant="outlined"
          size="m"
          className={styles.cellButton}
          disabled={disabled || busy || empty}
          onClick={() => void onExport()}
        >
          <IconDownloadOutline16 />
          {t('exportAllDownload')}
        </Button>
      }
    />
  )
}
