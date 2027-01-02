export const themePalettes = {
  green: { name: '田园绿', fill: '#287a50', hover: '#32875b', pressed: '#206340', text: '#83d2a1', soft: '#eaf4ed', darkSoft: '#203b2b' },
  blue: { name: '晴空蓝', fill: '#0066cc', hover: '#1479df', pressed: '#0054a8', text: '#75baff', soft: '#e8f1fc', darkSoft: '#20364c' },
  teal: { name: '湖水青', fill: '#087e82', hover: '#168d91', pressed: '#08676a', text: '#72d0ce', soft: '#e7f4f3', darkSoft: '#1b393b' },
  violet: { name: '鸢尾紫', fill: '#7653b4', hover: '#8563c1', pressed: '#624395', text: '#c2a4f0', soft: '#f1ecf8', darkSoft: '#342840' },
  amber: { name: '麦穗金', fill: '#946300', hover: '#a57314', pressed: '#7c5200', text: '#e9c478', soft: '#faf2df', darkSoft: '#3d3220' },
  rose: { name: '蔷薇红', fill: '#b34265', hover: '#c15376', pressed: '#983654', text: '#f0a2b9', soft: '#faedf1', darkSoft: '#402630' },
} as const

export type ThemeAccent = keyof typeof themePalettes

export const surfaceThemes = {
  frost: {
    name: '清霜薄荷',
    desc: '净白冷雾与青翠微光',
    lightBg: '#f4f7f5',
    darkBg: '#101513',
    lightGlassRgb: '255, 255, 255',
    darkGlassRgb: '24, 30, 27',
    lightSoftRgb: '234, 241, 237',
    darkSoftRgb: '34, 43, 39',
    swatch: ['#f4f7f5', '#d7ebe0', '#d6e9ea'],
    darkSwatch: ['#101513', '#1c3328', '#173032'],
  },
  sky: {
    name: '晴空琉璃',
    desc: '清透冷蓝日光与玻璃质感',
    lightBg: '#f1f5fa',
    darkBg: '#0f141b',
    lightGlassRgb: '255, 255, 255',
    darkGlassRgb: '22, 30, 41',
    lightSoftRgb: '228, 236, 246',
    darkSoftRgb: '30, 42, 56',
    swatch: ['#f1f5fa', '#cfe3f7', '#d8eef2'],
    darkSwatch: ['#0f141b', '#1b2f47', '#17343a'],
  },
  slate: {
    name: '素雅云灰',
    desc: '中性冷灰与低干扰阅读面',
    lightBg: '#f4f5f7',
    darkBg: '#121316',
    lightGlassRgb: '255, 255, 255',
    darkGlassRgb: '27, 29, 34',
    lightSoftRgb: '232, 235, 240',
    darkSoftRgb: '38, 42, 49',
    swatch: ['#f4f5f7', '#dfe3e8', '#e3e7ed'],
    darkSwatch: ['#121316', '#262a31', '#1f2826'],
  },
  twilight: {
    name: '松影暮夜',
    desc: '静谧青松雾影与柔和层次',
    lightBg: '#eef3f0',
    darkBg: '#0f1514',
    lightGlassRgb: '252, 254, 253',
    darkGlassRgb: '21, 29, 27',
    lightSoftRgb: '227, 235, 231',
    darkSoftRgb: '31, 43, 40',
    swatch: ['#eef3f0', '#c8dfd3', '#d5d9ea'],
    darkSwatch: ['#0f1514', '#1a332b', '#27263d'],
  },
} as const

export type SurfaceTheme = keyof typeof surfaceThemes

export const backdropStyles = {
  mesh: { name: '柔和雾光' },
  bokeh: { name: '清透光斑' },
  grid: { name: '微光网格' },
  aurora: { name: '极光流韵' },
  minimal: { name: '极简纯底' },
} as const

export type BackdropStyle = keyof typeof backdropStyles

export interface GlassSettings {
  alpha: number
  blur: number
  sat: number
  meshAlpha: number
  cursorGlowAlpha: number
  cursorGlowSize: number
  refraction: number
  bgStyle: BackdropStyle
}

export const glassPresets = {
  off: { name: '关闭', alpha: 1, blur: 0, sat: 100, meshAlpha: 0, refraction: 0 },
  soft: { name: '轻砂', alpha: 0.7, blur: 10, sat: 130, meshAlpha: 0.65, refraction: 16 },
  standard: { name: '标准', alpha: 0.25, blur: 5, sat: 140, meshAlpha: 0.9, refraction: 40 },
  crystal: { name: '通透', alpha: 0.12, blur: 8, sat: 165, meshAlpha: 1.1, refraction: 40 },
} as const

export type GlassPresetKey = keyof typeof glassPresets

export const DEFAULT_GLASS_SETTINGS: GlassSettings = {
  alpha: glassPresets.standard.alpha,
  blur: glassPresets.standard.blur,
  sat: glassPresets.standard.sat,
  meshAlpha: glassPresets.standard.meshAlpha,
  cursorGlowAlpha: 0.6,
  cursorGlowSize: 200,
  refraction: glassPresets.standard.refraction,
  bgStyle: 'mesh',
}

export function resolveThemeAccent(value: unknown): ThemeAccent {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(themePalettes, value) ? value as ThemeAccent : 'green'
}

export function resolveSurfaceTheme(value: unknown): SurfaceTheme {
  if (value === 'mist')
    return 'frost'
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(surfaceThemes, value) ? value as SurfaceTheme : 'frost'
}

export function resolveBackdropStyle(value: unknown): BackdropStyle {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(backdropStyles, value) ? value as BackdropStyle : 'mesh'
}

export function clampGlassSettings(input: Partial<GlassSettings>): GlassSettings {
  const clamp = (val: unknown, min: number, max: number, fallback: number) => {
    const n = Number(val)
    if (!Number.isFinite(n))
      return fallback
    return Math.min(max, Math.max(min, n))
  }
  return {
    alpha: Math.round(clamp(input.alpha, 0, 1, DEFAULT_GLASS_SETTINGS.alpha) * 100) / 100,
    blur: Math.round(clamp(input.blur, 0, 40, DEFAULT_GLASS_SETTINGS.blur)),
    sat: Math.round(clamp(input.sat, 100, 220, DEFAULT_GLASS_SETTINGS.sat)),
    meshAlpha: Math.round(clamp(input.meshAlpha, 0, 1.4, DEFAULT_GLASS_SETTINGS.meshAlpha) * 100) / 100,
    cursorGlowAlpha: Math.round(clamp(input.cursorGlowAlpha, 0, 1, DEFAULT_GLASS_SETTINGS.cursorGlowAlpha) * 100) / 100,
    cursorGlowSize: Math.round(clamp(input.cursorGlowSize, 200, 960, DEFAULT_GLASS_SETTINGS.cursorGlowSize)),
    refraction: Math.round(clamp(input.refraction, 0, 40, DEFAULT_GLASS_SETTINGS.refraction)),
    bgStyle: resolveBackdropStyle(input.bgStyle),
  }
}

export function paletteVariables(accent: ThemeAccent, dark: boolean): Record<string, string> {
  const palette = themePalettes[accent]
  const color = dark ? palette.text : palette.fill
  const rgb = [1, 3, 5].map(index => Number.parseInt(color.slice(index, index + 2), 16)).join(', ')
  return {
    '--ui-primary': color,
    '--ui-primary-fill': palette.fill,
    '--ui-primary-soft': `rgba(${rgb}, ${dark ? 0.22 : 0.12})`,
    '--theme-primary-rgb': rgb,
  }
}

export function computeGlassVariables(surface: SurfaceTheme, glass: GlassSettings, dark: boolean): Record<string, string> {
  const safeSurface = resolveSurfaceTheme(surface)
  const theme = surfaceThemes[safeSurface]
  const safe = clampGlassSettings(glass)
  // Strict pure-white (light) / neutral-glass (dark) 4-tier transparency hierarchy from user alpha (0..1):
  // Tier 1: Primary shell & top-level cards (exact user alpha)
  const t1 = safe.alpha
  // Tier 2: Nested subcards & inset containers (clearly lighter opacity than Tier 1 so hierarchy reads cleanly)
  const t2 = Math.round(t1 * 0.45 * 100) / 100
  // Tier 3: Interactive controls & inputs (subtle readable glass even at alpha=0)
  const t3 = Math.round(Math.min(0.94, dark ? (t1 * 0.6 + 0.08) : (t1 * 0.68 + 0.14)) * 100) / 100
  // Tier 4: Floating overlays, modals, dropdowns & toasts (high opacity for crisp legibility over blurred backdrops)
  const t4 = Math.round(Math.max(0.92, Math.min(0.98, t1 * 0.08 + 0.9)) * 100) / 100
  // Unified active/selected surface: pure white at significantly higher opacity so focus pops unmistakably
  const selectedAlpha = Math.round((dark ? (0.18 + t1 * 0.12) : Math.min(1, 0.78 + t1 * 0.22)) * 100) / 100

  const rgb = dark ? theme.darkGlassRgb : theme.lightGlassRgb
  const backdrop = safe.blur > 0
    ? `blur(${safe.blur}px) saturate(${safe.sat}%)`
    : 'none'
  const chromeFilterParts: string[] = []
  if (safe.refraction > 0)
    chromeFilterParts.push('url(#liquid-glass-edge)')
  if (safe.blur > 0)
    chromeFilterParts.push(`blur(${safe.blur}px)`)
  if (safe.blur > 0 || safe.refraction > 0) {
    chromeFilterParts.push(`saturate(${safe.sat}%)`)
    chromeFilterParts.push(dark ? 'brightness(1.06)' : 'brightness(1.02)')
  }
  const chromeFilter = chromeFilterParts.length ? chromeFilterParts.join(' ') : 'none'
  const tier1Bg = `rgba(${rgb}, ${t1})`
  const tier2Bg = `rgba(${rgb}, ${t2})`
  const trackBg = dark ? 'rgba(0, 0, 0, 0.28)' : 'rgba(18, 34, 26, 0.055)'
  const tier3Bg = `rgba(${rgb}, ${t3})`
  const tier4Bg = `rgba(${rgb}, ${t4})`
  const selectedBg = `rgba(255, 255, 255, ${selectedAlpha})`
  const selectedBorder = dark ? 'rgba(255, 255, 255, 0.24)' : 'rgba(18, 36, 28, 0.1)'
  const selectedShadow = dark
    ? '0 4px 14px rgba(0, 0, 0, 0.4), inset 0 1px 0 rgba(255, 255, 255, 0.16)'
    : '0 4px 14px rgba(16, 36, 26, 0.11), 0 1px 3px rgba(16, 36, 26, 0.06), inset 0 1px 0 rgba(255, 255, 255, 0.9)'
  return {
    '--glass-rgb': rgb,
    '--glass-alpha': String(t1),
    '--glass-t1-alpha': String(t1),
    '--glass-t2-alpha': String(t2),
    '--glass-t3-alpha': String(t3),
    '--glass-t4-alpha': String(t4),
    '--glass-alpha-strong': String(t3),
    '--glass-popover-alpha': String(t4),
    '--ui-selected-alpha': String(selectedAlpha),
    '--ui-selected-bg': selectedBg,
    '--ui-selected-border': selectedBorder,
    '--ui-selected-ink': dark ? '#ffffff' : 'var(--ui-ink)',
    '--ui-selected-shadow': selectedShadow,
    '--ui-segment-selected': selectedBg,
    '--ui-segment-shadow': selectedShadow,
    '--lp-goo-color': '#ffffff',
    '--lp-stage-opacity': String(selectedAlpha),
    '--glass-blur': `${safe.blur}px`,
    '--glass-sat': `${safe.sat}%`,
    '--glass-filter': backdrop,
    '--glass-refraction': String(safe.refraction),
    '--glass-chrome-filter': chromeFilter,
    '--mesh-alpha': String(safe.meshAlpha),
    '--cursor-glow-alpha': String(safe.cursorGlowAlpha),
    '--cursor-glow-size': `${safe.cursorGlowSize}px`,
    // Tier 1: Shell + top-level cards share exact pure white (light) / neutral glass (dark) opacity
    '--chrome-bg': tier1Bg,
    '--glass-card': tier1Bg,
    '--glass-panel': tier1Bg,
    '--ui-surface': tier1Bg,
    // Tier 2: Nested subcards (lower opacity white) & recessed segmented tracks (high contrast under white pill)
    '--ui-surface-soft': tier2Bg,
    '--ui-bg-soft': trackBg,
    // Tier 3: Inputs & interactive controls
    '--glass-input': tier3Bg,
    '--ui-surface-strong': tier3Bg,
    '--ui-surface-solid': tier3Bg,
    // Tier 4: Modals, popovers & dropdowns
    '--glass-elevated': tier4Bg,
    '--ui-modal-bg': tier4Bg,
    '--ui-modal-mask': dark ? 'rgba(4, 8, 6, 0.56)' : 'rgba(12, 18, 15, 0.44)',
    '--ui-modal-filter': safe.blur > 0 ? 'blur(26px) saturate(160%)' : 'none',
  }
}
