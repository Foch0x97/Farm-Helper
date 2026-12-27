<script setup lang="ts">
import { storeToRefs } from 'pinia'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useAppStore } from '@/stores/app'
import { buildSquircleMaps, mountLiquidGlassDefs, updateAllLiquidGlassSettings } from '@/utils/liquid-glass-engine'

const { glassSettings } = storeToRefs(useAppStore())
const defsRef = ref<SVGDefsElement | null>(null)
const fallbackDispUrl = ref('')

const fallbackScale = computed(() => Math.max(0, Math.round(glassSettings.value.refraction * 0.65)))

watch(
  glassSettings,
  (val) => {
    updateAllLiquidGlassSettings({
      refraction: val.refraction,
      blur: val.blur,
      sat: val.sat,
    })
  },
  { deep: true, immediate: true },
)

onMounted(() => {
  mountLiquidGlassDefs(defsRef.value)
  try {
    // Upgrade global fallback edge filter to Convex Squircle Snell profile
    const maps = buildSquircleMaps(256, 64, 18, 16, Math.max(4, glassSettings.value.refraction * 0.8), false)
    fallbackDispUrl.value = maps?.dispUrl || ''
  }
  catch {
    fallbackDispUrl.value = ''
  }
})

onBeforeUnmount(() => {
  mountLiquidGlassDefs(null)
})
</script>

<template>
  <svg
    width="0"
    height="0"
    aria-hidden="true"
    focusable="false"
    style="position: fixed; left: -9999px; top: -9999px; pointer-events: none;"
  >
    <defs ref="defsRef">
      <filter
        id="liquid-glass-edge"
        x="0%"
        y="0%"
        width="100%"
        height="100%"
        color-interpolation-filters="sRGB"
      >
        <feImage
          v-if="fallbackDispUrl"
          :href="fallbackDispUrl"
          preserveAspectRatio="none"
          result="bevelMap"
        />
        <feDisplacementMap
          v-if="fallbackDispUrl"
          in="SourceGraphic"
          in2="bevelMap"
          :scale="fallbackScale"
          xChannelSelector="R"
          yChannelSelector="G"
        />
      </filter>

      <!-- Gooey Metaball surface-tension bridge for standard segmented menus (Scheme B) -->
      <filter
        id="liquid-goo-bridge"
        x="-20%"
        y="-80%"
        width="140%"
        height="260%"
        color-interpolation-filters="sRGB"
      >
        <feGaussianBlur in="SourceGraphic" stdDeviation="8" result="blur" />
        <feColorMatrix
          in="blur"
          mode="matrix"
          values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 24 -10"
          result="goo"
        />
        <feComposite in="SourceGraphic" in2="goo" operator="atop" />
      </filter>

      <!-- Compact Gooey Metaball bridge for mini segmented switches (h <= 30px) -->
      <filter
        id="liquid-goo-bridge-sm"
        x="-20%"
        y="-80%"
        width="140%"
        height="260%"
        color-interpolation-filters="sRGB"
      >
        <feGaussianBlur in="SourceGraphic" stdDeviation="5.5" result="blur" />
        <feColorMatrix
          in="blur"
          mode="matrix"
          values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 22 -9"
          result="goo"
        />
        <feComposite in="SourceGraphic" in2="goo" operator="atop" />
      </filter>

      <!-- Wide-channel Gooey Metaball bridge (PageTabs > 480px): tight horizontal bounds keep 2K/150% DPI GPU textures well under 4096px -->
      <filter
        id="liquid-goo-bridge-wide"
        x="-2%"
        y="-50%"
        width="104%"
        height="200%"
        color-interpolation-filters="sRGB"
      >
        <feGaussianBlur in="SourceGraphic" stdDeviation="8" result="blur" />
        <feColorMatrix
          in="blur"
          mode="matrix"
          values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 24 -10"
          result="goo"
        />
        <feComposite in="SourceGraphic" in2="goo" operator="atop" />
      </filter>
    </defs>
  </svg>
</template>
