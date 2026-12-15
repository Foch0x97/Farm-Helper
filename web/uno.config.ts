import { defineConfig, presetAttributify, presetIcons, presetUno } from 'unocss'

const FONT_WEIGHTS = { light: 300, normal: 400, medium: 500, semibold: 600, bold: 700, extrabold: 800, black: 900 }

export default defineConfig({
  theme: {
    fontFamily: {
      sans: 'ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
      serif: 'Georgia, "Times New Roman", serif',
      mono: '"Cascadia Mono", "SFMono-Regular", Consolas, monospace',
      display: '"Microsoft YaHei", "PingFang SC", ui-sans-serif, system-ui, sans-serif',
    },
  },
  // 字重类走 style.css 的 --fw-* 令牌，深色主题统一减 40。
  rules: [
    [/^font-(light|normal|medium|semibold|bold|extrabold|black)$/, ([, name]) => ({
      'font-weight': `var(--fw-${FONT_WEIGHTS[name as keyof typeof FONT_WEIGHTS]})`,
    })],
  ],
  shortcuts: {
    'cartoon-card': 'rounded-lg border border-[var(--ui-border)] bg-[var(--ui-surface)] transition-colors',
    'farm-gradient': 'bg-[var(--ui-primary)]',
    'farm-gradient-warm': 'bg-[var(--ui-warning)]',
    'soil-bg': 'bg-gradient-to-b from-[#8b6914] to-[#6b4f0e]',
    'grass-bg': 'bg-gradient-to-b from-[#6dbf5b] to-[#4a8c3f]',
    'sky-bg': 'bg-gradient-to-b from-[#b8e4f7] to-[#87ceeb]',
    'farm-card': 'cartoon-card p-4 shadow-sm',
    'farm-panel': 'cartoon-card p-5 shadow-sm',
    'farm-input': 'rounded-md border px-3 py-2 outline-none transition-colors focus:border-[var(--theme-primary)] focus:ring-2 focus:ring-[var(--theme-primary)]/20',
    'farm-badge': 'inline-flex items-center rounded-full border border-gray-200 px-2.5 py-1 text-xs font-medium dark:border-gray-700',
    'farm-title': 'font-display text-xl text-gray-900 dark:text-gray-100',
    'farm-text': 'font-body text-gray-700 dark:text-gray-300',
    'wood-frame': 'rounded-lg border-2 border-[#8b6914] shadow-sm',
    'grass-land': 'rounded-lg border-2 border-[#3a6b2e] bg-[#4a8c3f]',
    'soil-land': 'rounded-lg border-2 border-[#6b4f0e] bg-[#8b6914]',
  },
  content: {
    pipeline: {
      include: [
        /\.(vue|svelte|[jt]sx|mdx?|astro|elm|php|phtml|html)($|\?)/,
        'src/**/*.{js,ts}',
      ],
    },
  },
  presets: [
    presetUno(),
    // Attribute utilities use un-* so Vue expressions are not parsed as icon names.
    presetAttributify({ prefixedOnly: true }),
    presetIcons({
      scale: 1.2,
      warn: true,
      // 行内图标与文字视觉中心对齐；在 flex 容器里该属性不生效，不影响已有布局。
      extraProperties: { 'vertical-align': '-0.125em' },
      collections: {
        'carbon': () => import('@iconify-json/carbon/icons.json').then(i => i.default),
        'fas': () => import('@iconify-json/fa-solid/icons.json').then(i => i.default),
        'svg-spinners': () => import('@iconify-json/svg-spinners/icons.json').then(i => i.default),
        // 与 IBM Carbon 保持一致的 32×32 / 2px 单色线性农牧场专属图标。
        'farm': {
          'barn': '<svg viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 15L8 7l8-4 8 4 4 8"/><path d="M6 14v14h20V14"/><path d="M11 28V17h10v11"/><path d="M16 17v11"/><circle cx="16" cy="11" r="1.5"/></svg>',
          'paw': '<svg viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><ellipse cx="7.5" cy="14" rx="2.3" ry="3.2" transform="rotate(-18 7.5 14)"/><ellipse cx="13" cy="9" rx="2.4" ry="3.4" transform="rotate(-6 13 9)"/><ellipse cx="19" cy="9" rx="2.4" ry="3.4" transform="rotate(6 19 9)"/><ellipse cx="24.5" cy="14" rx="2.3" ry="3.2" transform="rotate(18 24.5 14)"/><path d="M16 15.5c-3.8 0-6.8 3.2-7.3 6.3-.4 2.6 1.5 4.7 4 4.7 1.3 0 2.2-.5 3.3-.5s2 .5 3.3.5c2.5 0 4.4-2.1 4-4.7-.5-3.1-3.5-6.3-7.3-6.3z"/></svg>',
          'egg': '<svg viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 4C11.2 4 7 12.2 7 18.8 7 24.4 11 28 16 28s9-3.6 9-9.2C25 12.2 20.8 4 16 4z"/><path d="M12 18.5c0-2.6 1-5.2 2.4-7"/></svg>',
          'can': '<svg viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><ellipse cx="16" cy="8" rx="9" ry="3.5"/><path d="M7 8v16c0 1.9 4 3.5 9 3.5s9-1.6 9-3.5V8"/><path d="M7 15c0 1.9 4 3.5 9 3.5s9-1.6 9-3.5"/><path d="M14 8h4"/></svg>',
          'can-organic': '<svg viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><ellipse cx="16" cy="8" rx="9" ry="3.5"/><path d="M7 8v16c0 1.9 4 3.5 9 3.5s9-1.6 9-3.5V8"/><path d="M16 22.5v-5"/><path d="M16 19.5c0-2.5 2-4 4.2-4 0 2.5-1.6 4-4.2 4z"/><path d="M16 19.5c0-2.5-2-4-4.2-4 0 2.5 1.6 4 4.2 4z"/></svg>',
        },
      },
    }),
  ],
})
