<script setup lang="ts">
import type { ThemeMode } from '@/stores/app'
import type { BackdropStyle, GlassPresetKey, SurfaceTheme } from '@/ui/theme-palette'
import { NButton } from 'naive-ui/es/button'
import { NModal } from 'naive-ui/es/modal'
import { computed } from 'vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import { useAppStore } from '@/stores/app'
import { backdropStyles, glassPresets, surfaceThemes, themePalettes } from '@/ui/theme-palette'

const app = useAppStore()
const show = computed({
  get: () => app.appearanceModalOpen,
  set: (val: boolean) => { app.appearanceModalOpen = val },
})
function openModal() {
  show.value = true
}

const modes: Array<{ key: ThemeMode, label: string, icon: string }> = [
  { key: 'light', label: '浅色', icon: 'i-carbon-sun' },
  { key: 'dark', label: '深色', icon: 'i-carbon-moon' },
  { key: 'system', label: '系统', icon: 'i-carbon-screen' },
]

const surfaceList = computed(() =>
  (Object.entries(surfaceThemes) as Array<[SurfaceTheme, typeof surfaceThemes[SurfaceTheme]]>).map(([key, item]) => ({
    key,
    name: item.name,
    desc: item.desc,
    swatch: app.isDark ? item.darkSwatch : item.swatch,
  })),
)

const presetList = (Object.entries(glassPresets) as Array<[GlassPresetKey, typeof glassPresets[GlassPresetKey]]>).map(([key, item]) => ({
  key,
  name: item.name,
}))

const bgList = (Object.entries(backdropStyles) as Array<[BackdropStyle, typeof backdropStyles[BackdropStyle]]>).map(([key, item]) => ({
  key,
  name: item.name,
}))

const alphaPct = computed(() => Math.round(app.glassSettings.alpha * 100))
const meshPct = computed(() => Math.round(app.glassSettings.meshAlpha * 100))
const cursorGlowPct = computed(() => Math.round(app.glassSettings.cursorGlowAlpha * 100))

function onAlphaInput(e: Event) {
  const value = Number((e.target as HTMLInputElement).value)
  app.setGlassSettings({ alpha: value / 100 })
}

function onBlurInput(e: Event) {
  const value = Number((e.target as HTMLInputElement).value)
  app.setGlassSettings({ blur: value })
}

function onSatInput(e: Event) {
  const value = Number((e.target as HTMLInputElement).value)
  app.setGlassSettings({ sat: value })
}

function onMeshInput(e: Event) {
  const value = Number((e.target as HTMLInputElement).value)
  app.setGlassSettings({ meshAlpha: value / 100 })
}

function onCursorGlowInput(e: Event) {
  const value = Number((e.target as HTMLInputElement).value)
  app.setGlassSettings({ cursorGlowAlpha: value / 100 })
}

function onCursorGlowSizeInput(e: Event) {
  const value = Number((e.target as HTMLInputElement).value)
  app.setGlassSettings({ cursorGlowSize: value })
}

function onRefractionInput(e: Event) {
  const value = Number((e.target as HTMLInputElement).value)
  app.setGlassSettings({ refraction: value })
}

function reset() {
  app.resetTheme()
}
</script>

<template>
  <button
    type="button"
    class="appearance-trigger"
    aria-label="外观设置"
    title="外观设置"
    :aria-expanded="show"
    @click="openModal"
  >
    <span class="appearance-trigger__dot" aria-hidden="true" />
    <span class="appearance-trigger__label">外观</span>
    <span class="i-carbon-color-palette appearance-trigger__icon" aria-hidden="true" />
  </button>

  <NModal v-model:show="show" preset="card" title="外观设置" class="theme-dialog">
    <div class="theme-settings">
      <section aria-labelledby="appearance-title">
        <h3 id="appearance-title">
          外观模式
        </h3>
        <div class="appearance-options" role="group" aria-label="外观模式">
          <button
            v-for="mode in modes"
            :key="mode.key"
            type="button"
            :aria-pressed="app.themeMode === mode.key"
            class="appearance-option"
            :class="{ 'is-selected': app.themeMode === mode.key }"
            @click="app.setThemeMode(mode.key)"
          >
            <span :class="mode.icon" aria-hidden="true" />
            <span>{{ mode.label }}</span>
          </button>
        </div>
      </section>

      <section aria-labelledby="surface-title">
        <h3 id="surface-title">
          材质主题
        </h3>
        <div class="surface-options" role="group" aria-label="材质主题">
          <button
            v-for="item in surfaceList"
            :key="item.key"
            type="button"
            class="surface-option"
            :class="{ 'is-selected': app.surfaceTheme === item.key }"
            :aria-pressed="app.surfaceTheme === item.key"
            @click="app.setSurfaceTheme(item.key)"
          >
            <span class="surface-swatches" aria-hidden="true">
              <i v-for="(c, idx) in item.swatch" :key="idx" :style="{ background: c }" />
            </span>
            <span class="surface-name">{{ item.name }}</span>
          </button>
        </div>
      </section>

      <section aria-labelledby="accent-title">
        <h3 id="accent-title">
          强调色
        </h3>
        <div class="accent-options" role="group" aria-label="强调色">
          <button
            v-for="(palette, key) in themePalettes"
            :key="key"
            type="button"
            class="accent-option"
            :aria-pressed="app.themeAccent === key"
            @click="app.setThemeAccent(key)"
          >
            <span class="accent-swatch" :style="{ background: palette.fill }">
              <span v-if="app.themeAccent === key" class="i-carbon-checkmark" aria-hidden="true" />
            </span>
            <span>{{ palette.name }}</span>
          </button>
        </div>
      </section>

      <section aria-labelledby="glass-title" class="glass-studio">
        <div class="glass-studio__head">
          <h3 id="glass-title">
            毛玻璃光学参数
          </h3>
          <NButton text size="tiny" @click="app.resetGlass()">
            还原参数
          </NButton>
        </div>

        <div class="chip-row" role="group" aria-label="毛玻璃预设">
          <button
            v-for="preset in presetList"
            :key="preset.key"
            type="button"
            class="chip-btn"
            :class="{ 'is-selected': app.activeGlassPreset === preset.key }"
            :aria-pressed="app.activeGlassPreset === preset.key"
            @click="app.applyGlassPreset(preset.key)"
          >
            {{ preset.name }}
          </button>
        </div>

        <div class="slider-grid">
          <label class="slider-item">
            <span class="slider-item__head">
              <span>面板不透明度</span>
              <span class="slider-val">{{ alphaPct }}%</span>
            </span>
            <input
              type="range"
              min="0"
              max="100"
              step="1"
              :value="alphaPct"
              @input="onAlphaInput"
            >
          </label>

          <label class="slider-item">
            <span class="slider-item__head">
              <span>毛玻璃模糊度</span>
              <span class="slider-val">{{ app.glassSettings.blur }}px</span>
            </span>
            <input
              type="range"
              min="0"
              max="40"
              step="1"
              :value="app.glassSettings.blur"
              @input="onBlurInput"
            >
          </label>

          <label class="slider-item">
            <span class="slider-item__head">
              <span>光学饱和度</span>
              <span class="slider-val">{{ app.glassSettings.sat }}%</span>
            </span>
            <input
              type="range"
              min="100"
              max="220"
              step="5"
              :value="app.glassSettings.sat"
              @input="onSatInput"
            >
          </label>

          <label class="slider-item">
            <span class="slider-item__head">
              <span>背景氛围强度</span>
              <span class="slider-val">{{ meshPct }}%</span>
            </span>
            <input
              type="range"
              min="0"
              max="140"
              step="5"
              :value="meshPct"
              @input="onMeshInput"
            >
          </label>

          <label class="slider-item">
            <span class="slider-item__head">
              <span>鼠标光晕透明度</span>
              <span class="slider-val">{{ cursorGlowPct }}%</span>
            </span>
            <input
              type="range"
              min="0"
              max="100"
              step="2"
              :value="cursorGlowPct"
              @input="onCursorGlowInput"
            >
          </label>

          <label class="slider-item">
            <span class="slider-item__head">
              <span>鼠标光晕大小</span>
              <span class="slider-val">{{ app.glassSettings.cursorGlowSize }}px</span>
            </span>
            <input
              type="range"
              min="200"
              max="960"
              step="20"
              :value="app.glassSettings.cursorGlowSize"
              @input="onCursorGlowSizeInput"
            >
          </label>

          <label class="slider-item slider-item--wide">
            <span class="slider-item__head">
              <span>边缘折射扭曲</span>
              <span class="slider-val">{{ app.glassSettings.refraction }}</span>
            </span>
            <input
              type="range"
              min="0"
              max="40"
              step="1"
              :value="app.glassSettings.refraction"
              @input="onRefractionInput"
            >
          </label>
        </div>

        <div class="bg-style-row">
          <span class="bg-style-label">背景纹理</span>
          <div class="chip-row chip-row--textures" role="group" aria-label="背景纹理">
            <button
              v-for="item in bgList"
              :key="item.key"
              type="button"
              class="chip-btn"
              :class="{ 'is-selected': app.bgStyle === item.key }"
              :aria-pressed="app.bgStyle === item.key"
              @click="app.setGlassSettings({ bgStyle: item.key })"
            >
              {{ item.name }}
            </button>
          </div>
        </div>
      </section>

      <footer class="theme-settings__footer">
        <p>浅色与深色分别记住强调色，所有参数实时生效并自动保存。</p>
        <BaseButton size="sm" variant="text" @click="reset">
          全部恢复默认
        </BaseButton>
      </footer>
    </div>
  </NModal>
</template>

<style scoped>
.appearance-trigger {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  height: 36px;
  padding: 0 12px;
  border: 1px solid var(--glass-border);
  border-radius: 999px;
  background: var(--ui-surface-strong);
  color: var(--ui-ink);
  font-size: 13px;
  font-weight: var(--fw-500);
  cursor: pointer;
  transition:
    background-color 150ms ease,
    border-color 150ms ease,
    transform 120ms ease;
}

.appearance-trigger:hover {
  border-color: var(--ui-selected-border);
  background: var(--ui-selected-bg);
}

.appearance-trigger:active {
  transform: scale(0.97);
}

.appearance-trigger__dot {
  width: 10px;
  height: 10px;
  border-radius: 999px;
  background: var(--ui-primary-fill);
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--ui-primary) 24%, transparent);
}

.appearance-trigger__icon {
  display: none;
  font-size: 18px;
}

@media (max-width: 639px) {
  .appearance-trigger {
    width: 36px;
    padding: 0;
    justify-content: center;
  }
  .appearance-trigger__dot,
  .appearance-trigger__label {
    display: none;
  }
  .appearance-trigger__icon {
    display: inline-block;
  }
}

.theme-modal-tabs {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  width: 100%;
  margin-bottom: 14px;
}

.theme-modal-tabs > button {
  justify-content: center;
}

.theme-settings {
  display: flex;
  flex-direction: column;
  gap: 13px;
}

.theme-settings h3 {
  margin: 0 0 7px;
  font-size: 12.5px;
  font-weight: var(--fw-600);
  color: var(--ui-ink);
}

.appearance-options {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
}

.surface-options {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 8px;
}

@media (max-width: 460px) {
  .surface-options {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

.appearance-option,
.surface-option {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 5px;
  padding: 8px 6px;
  border: 1px solid var(--ui-border);
  border-radius: 12px;
  background: var(--ui-surface-soft);
  color: var(--ui-muted);
  font-size: 12px;
  cursor: pointer;
  transition:
    background-color 140ms ease,
    border-color 140ms ease,
    color 140ms ease;
}

.appearance-option > span:first-child {
  font-size: 20px;
}

.surface-swatches {
  display: inline-flex;
  align-items: center;
}

.surface-swatches i {
  display: block;
  width: 14px;
  height: 14px;
  border-radius: 999px;
  border: 1px solid rgba(120, 120, 120, 0.28);
  margin-left: -4px;
}

.surface-swatches i:first-child {
  margin-left: 0;
}

.surface-name {
  font-weight: var(--fw-500);
}

.appearance-option.is-selected,
.surface-option.is-selected {
  border-color: var(--ui-selected-border);
  color: var(--ui-selected-ink);
  background: var(--ui-selected-bg);
}

.accent-options {
  display: grid;
  grid-template-columns: repeat(6, minmax(0, 1fr));
  gap: 8px 4px;
}

@media (max-width: 420px) {
  .accent-options {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
}

.accent-option {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  padding: 6px 2px;
  border-radius: 10px;
  color: var(--ui-muted);
  font-size: 11.5px;
  cursor: pointer;
}

.accent-swatch {
  display: grid;
  place-items: center;
  width: 30px;
  height: 30px;
  border-radius: 50%;
  color: #fff;
  font-size: 16px;
}

.accent-option[aria-pressed='true'] {
  color: var(--ui-ink);
  font-weight: var(--fw-600);
}

.accent-option[aria-pressed='true'] .accent-swatch {
  outline: 2px solid var(--ui-primary);
  outline-offset: 2px;
}

.glass-studio {
  display: flex;
  flex-direction: column;
  gap: 9px;
  padding: 11px 12px;
  border: 1px solid var(--ui-border);
  border-radius: 14px;
  background: var(--ui-surface-soft);
}

.glass-studio__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.glass-studio__head h3 {
  margin: 0;
}

.chip-row {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 6px;
}

.bg-style-row {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 8px;
  padding-top: 2px;
}

.chip-row--textures {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 6px;
}

.chip-row--textures .chip-btn {
  padding: 0 6px;
  white-space: nowrap;
}

@media (max-width: 460px) {
  .chip-row--textures {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
}

.slider-item--wide {
  grid-column: 1 / -1;
}

.chip-btn {
  height: 32px;
  padding: 0 8px;
  border: 1px solid var(--ui-border);
  border-radius: 9px;
  background: var(--ui-surface-strong);
  color: var(--ui-muted);
  font-size: 12px;
  font-weight: var(--fw-500);
  cursor: pointer;
  transition:
    background-color 140ms ease,
    border-color 140ms ease,
    color 140ms ease;
}

.chip-btn.is-selected {
  border-color: var(--ui-selected-border);
  background: var(--ui-selected-bg);
  color: var(--ui-selected-ink);
  font-weight: var(--fw-600);
}

.slider-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px 14px;
}

@media (max-width: 440px) {
  .slider-grid {
    grid-template-columns: 1fr;
  }
}

.slider-item {
  display: flex;
  flex-direction: column;
  gap: 5px;
  font-size: 12px;
  color: var(--ui-muted);
}

.slider-item__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.slider-val {
  color: var(--ui-ink);
  font-weight: var(--fw-600);
  font-variant-numeric: tabular-nums;
}

.slider-item input[type='range'] {
  width: 100%;
  accent-color: var(--ui-primary-fill);
  cursor: pointer;
}

.bg-style-label {
  flex: none;
  font-size: 12px;
  color: var(--ui-muted);
}

.appearance-option:focus-visible,
.surface-option:focus-visible,
.accent-option:focus-visible,
.chip-btn:focus-visible,
.appearance-trigger:focus-visible {
  outline: 2px solid var(--ui-primary);
  outline-offset: 2px;
}

.theme-settings__footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
  border-top: 1px solid var(--ui-border);
  padding-top: 12px;
}

.theme-settings__footer p {
  margin: 0;
  font-size: 12px;
  line-height: 1.5;
  color: var(--ui-muted);
}
</style>

<style>
.theme-dialog.n-card {
  width: min(500px, calc(100vw - 24px));
  max-height: calc(100dvh - 36px);
  overflow-y: auto;
  border-radius: 20px;
  background-color: rgba(var(--glass-rgb, 255, 255, 255), var(--glass-popover-alpha, 0.94)) !important;
  backdrop-filter: blur(26px) saturate(160%);
  -webkit-backdrop-filter: blur(26px) saturate(160%);
}
@media (max-width: 639px) {
  .theme-dialog.n-card {
    max-height: 86dvh;
    border-radius: 18px;
  }
}
</style>
