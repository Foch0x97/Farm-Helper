import type { BackdropStyle, GlassPresetKey, GlassSettings, SurfaceTheme } from '@/ui/theme-palette'
import type { OverviewSpan } from '@/composables/useOverviewLayout'
import { usePreferredDark, useStorage } from '@vueuse/core'
import { defineStore } from 'pinia'
import { computed, ref, shallowRef, watch } from 'vue'
import {
  clampGlassSettings,
  computeGlassVariables,
  DEFAULT_GLASS_SETTINGS,
  glassPresets,
  paletteVariables,
  resolveBackdropStyle,
  resolveSurfaceTheme,
  resolveThemeAccent,
  surfaceThemes,
} from '@/ui/theme-palette'

export type ThemeMode = 'system' | 'light' | 'dark'

export interface OverviewLayoutHostItem {
  id: string
  label: string
  desc: string
  icon: string
  iconImg?: string
  span: OverviewSpan
  height?: number | null
  visible: boolean
}

export interface OverviewLayoutHost {
  title: string
  items: () => OverviewLayoutHostItem[]
  isEditing: () => boolean
  toggleVisible: (id: string, visible: boolean) => void
  resize: (id: string, span: OverviewSpan) => void
  resizeHeight?: (id: string, height: number | null) => void
  move: (id: string, delta: -1 | 1) => void
  startDragMode: () => void
  stopDragMode: () => void
  reset: () => void
}

export const useAppStore = defineStore('app', () => {
  const sidebarOpen = ref(false)
  const notificationsOpen = ref(false)
  const voucherRedeemOpen = ref(false)
  // 活动详情有自己的标题栏，打开时布局隐藏通用页头并让活动外壳撑满内容区。
  const activityDetailOpen = ref(false)
  const spaceSwitching = ref(false)
  const appearanceModalOpen = ref(false)
  const overviewLayoutHost = shallowRef<OverviewLayoutHost | null>(null)
  const sidebarCollapsed = useStorage('sidebar_collapsed', false)
  // 首次使用默认浅色；已保存的选择继续生效。首屏脚本读取同一个键，避免闪烁。
  const themeMode = useStorage<ThemeMode>('theme_mode', 'light')
  const storedAccent = useStorage('theme_accent', 'green')
  const storedLightAccent = useStorage('theme_accent_light', storedAccent.value)
  const storedDarkAccent = useStorage('theme_accent_dark', storedAccent.value)
  const storedSurface = useStorage<string>('theme_surface', 'frost')
  const storedGlassAlpha = useStorage<number>('theme_glass_alpha', DEFAULT_GLASS_SETTINGS.alpha)
  const storedGlassBlur = useStorage<number>('theme_glass_blur', DEFAULT_GLASS_SETTINGS.blur)
  const storedGlassSat = useStorage<number>('theme_glass_sat', DEFAULT_GLASS_SETTINGS.sat)
  const storedMeshAlpha = useStorage<number>('theme_mesh_alpha', DEFAULT_GLASS_SETTINGS.meshAlpha)
  const storedCursorGlowAlpha = useStorage<number>('theme_cursor_glow_alpha', DEFAULT_GLASS_SETTINGS.cursorGlowAlpha)
  const storedCursorGlowSize = useStorage<number>('theme_cursor_glow_size', DEFAULT_GLASS_SETTINGS.cursorGlowSize)
  const storedGlassRefraction = useStorage<number>('theme_glass_refraction', DEFAULT_GLASS_SETTINGS.refraction)
  const storedBgStyle = useStorage<string>('theme_bg_style', DEFAULT_GLASS_SETTINGS.bgStyle)
  const storedGlassDefaultsVer = useStorage<string>('theme_glass_defaults_v', '')
  const storedGlassUserTuned = useStorage<string>('theme_glass_user_tuned', '')

  // 一次性迁移：将尚未应用新版默认值的旧默认参数（含普通用户窗口）同步至最新标准光学参数
  if (storedGlassDefaultsVer.value !== '20261227h') {
    const isLegacyV1 = Math.abs(storedGlassAlpha.value - 0.78) < 0.02
      && Math.abs(storedGlassBlur.value - 18) <= 1
      && Math.abs(storedGlassSat.value - 155) <= 2
      && Math.abs(storedMeshAlpha.value - 0.85) < 0.03
    const isLegacyV2 = Math.abs(storedGlassAlpha.value - 0.5) < 0.02
      && Math.abs(storedGlassBlur.value - 4) <= 1
      && Math.abs(storedGlassSat.value - 150) <= 2
      && Math.abs(storedMeshAlpha.value - 1) < 0.03
    if (storedGlassUserTuned.value !== '1' || isLegacyV1 || isLegacyV2) {
      storedGlassAlpha.value = DEFAULT_GLASS_SETTINGS.alpha
      storedGlassBlur.value = DEFAULT_GLASS_SETTINGS.blur
      storedGlassSat.value = DEFAULT_GLASS_SETTINGS.sat
      storedMeshAlpha.value = DEFAULT_GLASS_SETTINGS.meshAlpha
      storedCursorGlowAlpha.value = DEFAULT_GLASS_SETTINGS.cursorGlowAlpha
      storedCursorGlowSize.value = DEFAULT_GLASS_SETTINGS.cursorGlowSize
      storedGlassRefraction.value = DEFAULT_GLASS_SETTINGS.refraction
      storedBgStyle.value = DEFAULT_GLASS_SETTINGS.bgStyle
    }
    storedGlassDefaultsVer.value = '20261227h'
  }

  const preferredDark = usePreferredDark()
  const isDark = computed(() => themeMode.value === 'dark' || (themeMode.value === 'system' && preferredDark.value))
  const themeAccent = computed(() => resolveThemeAccent(isDark.value ? storedDarkAccent.value : storedLightAccent.value))
  const surfaceTheme = computed<SurfaceTheme>(() => resolveSurfaceTheme(storedSurface.value))
  const bgStyle = computed<BackdropStyle>(() => resolveBackdropStyle(storedBgStyle.value))
  const glassSettings = computed<GlassSettings>(() => clampGlassSettings({
    alpha: storedGlassAlpha.value,
    blur: storedGlassBlur.value,
    sat: storedGlassSat.value,
    meshAlpha: storedMeshAlpha.value,
    cursorGlowAlpha: storedCursorGlowAlpha.value,
    cursorGlowSize: storedCursorGlowSize.value,
    refraction: storedGlassRefraction.value,
    bgStyle: bgStyle.value,
  }))

  const activeGlassPreset = computed<GlassPresetKey | null>(() => {
    const g = glassSettings.value
    for (const [key, preset] of Object.entries(glassPresets) as Array<[GlassPresetKey, typeof glassPresets[GlassPresetKey]]>) {
      if (
        Math.abs(g.alpha - preset.alpha) < 0.015
        && Math.abs(g.blur - preset.blur) <= 1
        && Math.abs(g.sat - preset.sat) <= 2
        && Math.abs(g.meshAlpha - preset.meshAlpha) < 0.03
        && Math.abs(g.refraction - preset.refraction) <= 1
      ) {
        return key
      }
    }
    return null
  })

  function setThemeAccent(value: unknown) {
    const resolved = resolveThemeAccent(value)
    storedAccent.value = resolved
    if (isDark.value)
      storedDarkAccent.value = resolved
    else
      storedLightAccent.value = resolved
  }

  function setSurfaceTheme(value: unknown) {
    storedSurface.value = resolveSurfaceTheme(value)
  }

  function setGlassSettings(patch: Partial<GlassSettings>, markTuned = true) {
    const next = clampGlassSettings({
      alpha: patch.alpha ?? storedGlassAlpha.value,
      blur: patch.blur ?? storedGlassBlur.value,
      sat: patch.sat ?? storedGlassSat.value,
      meshAlpha: patch.meshAlpha ?? storedMeshAlpha.value,
      cursorGlowAlpha: patch.cursorGlowAlpha ?? storedCursorGlowAlpha.value,
      cursorGlowSize: patch.cursorGlowSize ?? storedCursorGlowSize.value,
      refraction: patch.refraction ?? storedGlassRefraction.value,
      bgStyle: patch.bgStyle ?? bgStyle.value,
    })
    storedGlassAlpha.value = next.alpha
    storedGlassBlur.value = next.blur
    storedGlassSat.value = next.sat
    storedMeshAlpha.value = next.meshAlpha
    storedCursorGlowAlpha.value = next.cursorGlowAlpha
    storedCursorGlowSize.value = next.cursorGlowSize
    storedGlassRefraction.value = next.refraction
    storedBgStyle.value = next.bgStyle
    if (markTuned)
      storedGlassUserTuned.value = '1'
  }

  function applyGlassPreset(key: GlassPresetKey) {
    const preset = glassPresets[key]
    if (!preset)
      return
    setGlassSettings({
      alpha: preset.alpha,
      blur: preset.blur,
      sat: preset.sat,
      meshAlpha: preset.meshAlpha,
      refraction: preset.refraction,
    })
  }

  function resetGlass() {
    setGlassSettings(DEFAULT_GLASS_SETTINGS, false)
    storedGlassUserTuned.value = ''
  }

  function resetTheme() {
    themeMode.value = 'light'
    storedAccent.value = 'green'
    storedLightAccent.value = 'green'
    storedDarkAccent.value = 'green'
    storedSurface.value = 'frost'
    resetGlass()
  }

  watch(isDark, (dark) => {
    const root = document.documentElement
    root.classList.toggle('dark', dark)
    root.style.colorScheme = dark ? 'dark' : 'light'
    const favicon = document.querySelector<HTMLLinkElement>('#app-favicon')
    if (favicon)
      favicon.href = dark ? '/favicon-dark.png?v=radish-20261212' : '/favicon.png?v=radish-20261212'
    const metaTheme = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')
    if (metaTheme) {
      const s = surfaceThemes[surfaceTheme.value]
      metaTheme.content = dark ? s.darkBg : s.lightBg
    }
  }, { immediate: true })

  watch([themeAccent, isDark], ([accent, dark]) => {
    for (const [name, value] of Object.entries(paletteVariables(accent, dark)))
      document.documentElement.style.setProperty(name, value)
  }, { immediate: true })

  watch([surfaceTheme, glassSettings, isDark], ([surface, glass, dark]) => {
    const root = document.documentElement
    root.dataset.surfaceTheme = surface
    root.dataset.bgstyle = glass.bgStyle
    const vars = computeGlassVariables(surface, glass, dark)
    for (const [name, value] of Object.entries(vars))
      root.style.setProperty(name, value)
    const metaTheme = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')
    if (metaTheme) {
      const s = surfaceThemes[surface]
      metaTheme.content = dark ? s.darkBg : s.lightBg
    }
  }, { immediate: true, deep: true })

  function setThemeMode(mode: ThemeMode) {
    themeMode.value = mode
  }

  function toggleSidebar() {
    sidebarOpen.value = !sidebarOpen.value
  }

  function closeSidebar() {
    sidebarOpen.value = false
  }

  function openSidebar() {
    sidebarOpen.value = true
  }

  function toggleSidebarCollapsed() {
    sidebarCollapsed.value = !sidebarCollapsed.value
  }

  return {
    themeMode,
    themeAccent,
    surfaceTheme,
    bgStyle,
    glassSettings,
    activeGlassPreset,
    setThemeAccent,
    setSurfaceTheme,
    setGlassSettings,
    applyGlassPreset,
    resetGlass,
    resetTheme,
    isDark,
    setThemeMode,
    sidebarOpen,
    notificationsOpen,
    voucherRedeemOpen,
    sidebarCollapsed,
    activityDetailOpen,
    spaceSwitching,
    appearanceModalOpen,
    overviewLayoutHost,
    toggleSidebar,
    closeSidebar,
    openSidebar,
    toggleSidebarCollapsed,
  }
})
