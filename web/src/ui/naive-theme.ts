import type { GlobalThemeOverrides } from 'naive-ui'
import type { SurfaceTheme, ThemeAccent } from './theme-palette'
import { surfaceThemes, themePalettes } from './theme-palette'

/** 深色模式下的通用色，与 style.css 中 .dark 的 --ui-* 变量保持一致。 */
const DARK_COMMON = {
  // 深色下字重统一减 40，避免浅色字在深底上发胖。
  fontWeight: '360',
  fontWeightStrong: '560',
  primaryColor: '#287a50',
  primaryColorHover: '#32875b',
  primaryColorPressed: '#206340',
  primaryColorSuppl: '#83d2a1',
  infoColor: '#82b6d6',
  successColor: '#287a50',
  warningColor: '#e2ab5f',
  errorColor: '#ee858b',
  bodyColor: '#101513',
  cardColor: 'rgba(24, 30, 27, 0.92)',
  modalColor: 'rgba(24, 30, 27, 0.96)',
  popoverColor: 'rgba(28, 35, 31, 0.96)',
  inputColor: 'rgba(255, 255, 255, 0.05)',
  tableColor: 'transparent',
  tableHeaderColor: 'rgba(255, 255, 255, 0.05)',
  textColorBase: '#eef1ed',
  textColor1: '#eef1ed',
  textColor2: '#b6bdb6',
  textColor3: '#9aa39b',
  placeholderColor: '#9aa39b',
  borderColor: 'rgba(255, 255, 255, 0.11)',
  dividerColor: 'rgba(255, 255, 255, 0.08)',
  hoverColor: 'rgba(255, 255, 255, 0.07)',
  boxShadow1: '0 2px 8px rgba(0, 0, 0, 0.28)',
  boxShadow2: '0 10px 28px rgba(0, 0, 0, 0.36)',
  boxShadow3: '0 22px 60px rgba(0, 0, 0, 0.5)',
}

export function createNaiveThemeOverrides(dark = false, accent: ThemeAccent = 'green', surface: SurfaceTheme = 'frost'): GlobalThemeOverrides {
  const safeSurface = surfaceThemes[surface] ? surface : 'frost'
  const s = surfaceThemes[safeSurface]
  const light = createLightOverrides(s.lightBg)
  const palette = themePalettes[accent]
  const primary = { primaryColor: palette.fill, primaryColorHover: palette.hover, primaryColorPressed: palette.pressed, primaryColorSuppl: dark ? palette.text : palette.fill }
  light.common = { ...light.common, ...primary, successColor: '#287a50' }
  light.Switch = { ...light.Switch, railColorActive: palette.fill }
  if (!dark)
    return light
  return {
    ...light,
    common: {
      ...light.common,
      ...DARK_COMMON,
      ...primary,
      bodyColor: s.darkBg,
      cardColor: `rgba(${s.darkGlassRgb}, 0.92)`,
      modalColor: `rgba(${s.darkGlassRgb}, 0.96)`,
      popoverColor: `rgba(${s.darkGlassRgb}, 0.97)`,
      successColor: '#65c477',
    },
    Tabs: { ...light.Tabs, tabColorSegment: 'var(--ui-segment-selected)' },
    DataTable: {
      borderColor: 'rgba(255, 255, 255, 0.08)',
      thColor: 'rgba(255, 255, 255, 0.05)',
      thColorHover: 'rgba(255, 255, 255, 0.08)',
      tdColorHover: 'rgba(255, 255, 255, 0.04)',
    },
    // Naive 深色主题的实心按钮默认用深色字；填充色已调深，统一用白字，与浅色模式一致。
    Button: {
      ...light.Button,
      fontWeight: '560',
      colorWarning: '#b9813a',
      colorHoverWarning: '#c58d45',
      colorPressedWarning: '#a67331',
      colorFocusWarning: '#c58d45',
      borderWarning: '1px solid #b9813a',
      borderHoverWarning: '1px solid #c58d45',
      borderPressedWarning: '1px solid #a67331',
      borderFocusWarning: '1px solid #c58d45',
      colorError: '#c4545c',
      colorHoverError: '#cf626a',
      colorPressedError: '#b04850',
      colorFocusError: '#cf626a',
      borderError: '1px solid #c4545c',
      borderHoverError: '1px solid #cf626a',
      borderPressedError: '1px solid #b04850',
      borderFocusError: '1px solid #cf626a',
      textColorPrimary: '#ffffff',
      textColorHoverPrimary: '#ffffff',
      textColorPressedPrimary: '#ffffff',
      textColorFocusPrimary: '#ffffff',
      textColorSuccess: '#ffffff',
      textColorHoverSuccess: '#ffffff',
      textColorPressedSuccess: '#ffffff',
      textColorFocusSuccess: '#ffffff',
      textColorWarning: '#ffffff',
      textColorHoverWarning: '#ffffff',
      textColorPressedWarning: '#ffffff',
      textColorFocusWarning: '#ffffff',
      textColorError: '#ffffff',
      textColorHoverError: '#ffffff',
      textColorPressedError: '#ffffff',
      textColorFocusError: '#ffffff',
      textColorInfo: '#ffffff',
      textColorHoverInfo: '#ffffff',
      textColorPressedInfo: '#ffffff',
      textColorFocusInfo: '#ffffff',
    },
    Switch: { ...light.Switch, railColorActive: palette.fill },
    Modal: { boxShadow: '0 24px 64px rgba(0, 0, 0, 0.48)' },
  }
}

function createLightOverrides(bodyBg: string): GlobalThemeOverrides {
  return {
    common: {
      primaryColor: '#287a50',
      primaryColorHover: '#32875b',
      primaryColorPressed: '#206340',
      primaryColorSuppl: '#287a50',
      infoColor: '#0066cc',
      successColor: '#287a50',
      warningColor: '#b57618',
      errorColor: '#c94a52',
      bodyColor: bodyBg,
      cardColor: 'rgba(255, 255, 255, 0.94)',
      modalColor: 'rgba(255, 255, 255, 0.97)',
      popoverColor: 'rgba(255, 255, 255, 0.97)',
      inputColor: 'rgba(255, 255, 255, 0.85)',
      tableColor: 'transparent',
      tableHeaderColor: 'rgba(20, 32, 26, 0.04)',
      textColorBase: '#1f2924',
      textColor1: '#1f2924',
      textColor2: '#55635c',
      textColor3: '#687870',
      borderColor: '#dfe6e2',
      dividerColor: '#e6ece9',
      borderRadius: '10px',
      borderRadiusSmall: '8px',
      heightSmall: '36px',
      heightMedium: '40px',
      heightLarge: '44px',
      fontFamily: '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif',
      fontFamilyMono: '"Cascadia Mono", "SFMono-Regular", Consolas, monospace',
      fontWeight: '400',
      fontWeightStrong: '600',
      boxShadow1: '0 2px 10px rgba(38, 37, 34, 0.05)',
      boxShadow2: '0 12px 32px rgba(38, 37, 34, 0.09)',
      boxShadow3: '0 24px 64px rgba(38, 37, 34, 0.14)',
    },
    Button: {
      heightSmall: '36px',
      heightMedium: '40px',
      heightLarge: '44px',
      borderRadiusSmall: '9px',
      borderRadiusMedium: '10px',
      borderRadiusLarge: '12px',
      fontSizeSmall: '13px',
      fontSizeMedium: '14px',
      fontSizeLarge: '15px',
      fontWeight: '600',
    },
    Input: {
      heightSmall: '36px',
      heightMedium: '40px',
      heightLarge: '44px',
      borderRadius: '10px',
    },
    Select: {
      peers: {
        InternalSelection: {
          borderRadius: '10px',
        },
      },
    },
    Card: {
      borderRadius: '16px',
      titleFontWeight: '600',
      boxShadow: '0 10px 30px rgba(38, 37, 34, 0.07)',
    },
    Tabs: {
      tabColorSegment: 'var(--ui-segment-selected)',
      tabBorderRadius: '10px',
      tabFontWeightActive: '600',
    },
    DataTable: {
      borderColor: 'rgba(38, 37, 34, 0.08)',
      thColor: 'rgba(38, 37, 34, 0.035)',
      thColorHover: 'rgba(38, 37, 34, 0.06)',
      tdColorHover: 'rgba(38, 37, 34, 0.03)',
    },
    Dialog: {
      borderRadius: '16px',
    },
    Modal: {
      boxShadow: '0 24px 64px rgba(38, 37, 34, 0.16)',
    },
    Switch: {
      railColorActive: '#287a50',
      boxShadowFocus: '0 0 0 3px rgba(40, 122, 80, 0.18)',
    },
  }
}
