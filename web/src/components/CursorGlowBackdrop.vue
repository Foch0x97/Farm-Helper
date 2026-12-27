<script setup lang="ts">
import { storeToRefs } from 'pinia'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useAppStore } from '@/stores/app'

const appStore = useAppStore()
const { glassSettings } = storeToRefs(appStore)
const glowEl = ref<HTMLDivElement | null>(null)
const active = ref(false)
const reducedMotion = ref(false)
const coarsePointer = ref(false)

let rafId = 0
let targetX = -999
let targetY = -999
let currentX = -999
let currentY = -999

const enabled = computed(() =>
  glassSettings.value.cursorGlowAlpha > 0.005
  && !reducedMotion.value
  && !coarsePointer.value,
)

function paint(x: number, y: number) {
  const el = glowEl.value
  if (!el)
    return
  el.style.setProperty('--glow-x', `${x.toFixed(1)}px`)
  el.style.setProperty('--glow-y', `${y.toFixed(1)}px`)
}

function tick() {
  rafId = 0
  if (!enabled.value || !active.value)
    return
  const dx = targetX - currentX
  const dy = targetY - currentY
  currentX += dx * 0.14
  currentY += dy * 0.14
  paint(currentX, currentY)
  if (Math.abs(dx) > 0.4 || Math.abs(dy) > 0.4)
    rafId = requestAnimationFrame(tick)
}

function onPointerMove(e: PointerEvent) {
  if (!enabled.value || e.pointerType === 'touch')
    return
  if (!active.value) {
    currentX = e.clientX
    currentY = e.clientY
    active.value = true
  }
  targetX = e.clientX
  targetY = e.clientY
  if (!rafId)
    rafId = requestAnimationFrame(tick)
}

function onPointerLeave() {
  active.value = false
}

let motionMq: MediaQueryList | null = null
let pointerMq: MediaQueryList | null = null

function syncEnv() {
  reducedMotion.value = !!motionMq?.matches
  coarsePointer.value = !!pointerMq?.matches
  if (!enabled.value) {
    active.value = false
    if (rafId) {
      cancelAnimationFrame(rafId)
      rafId = 0
    }
  }
}

watch(enabled, (isOn) => {
  if (!isOn) {
    active.value = false
    if (rafId) {
      cancelAnimationFrame(rafId)
      rafId = 0
    }
  }
})

onMounted(() => {
  motionMq = window.matchMedia('(prefers-reduced-motion: reduce)')
  pointerMq = window.matchMedia('(pointer: coarse)')
  syncEnv()
  motionMq.addEventListener?.('change', syncEnv)
  pointerMq.addEventListener?.('change', syncEnv)
  window.addEventListener('pointermove', onPointerMove, { passive: true })
  document.addEventListener('mouseleave', onPointerLeave)
})

onBeforeUnmount(() => {
  if (rafId)
    cancelAnimationFrame(rafId)
  motionMq?.removeEventListener?.('change', syncEnv)
  pointerMq?.removeEventListener?.('change', syncEnv)
  window.removeEventListener('pointermove', onPointerMove)
  document.removeEventListener('mouseleave', onPointerLeave)
})
</script>

<template>
  <Teleport to="body">
    <div
      ref="glowEl"
      class="cursor-glow-backdrop"
      :class="{ 'is-active': active && enabled }"
      aria-hidden="true"
    />
  </Teleport>
</template>

<style scoped>
.cursor-glow-backdrop {
  position: fixed;
  inset: 0;
  z-index: 0;
  pointer-events: none;
  opacity: 0;
  transition: opacity 280ms ease;
  background: radial-gradient(
    var(--cursor-glow-size, 460px) circle at var(--glow-x, 50%) var(--glow-y, 50%),
    rgba(36, 178, 108, 0.42),
    rgba(42, 166, 114, 0.16) 42%,
    transparent 74%
  );
}

:global(.dark) .cursor-glow-backdrop {
  background: radial-gradient(
    var(--cursor-glow-size, 460px) circle at var(--glow-x, 50%) var(--glow-y, 50%),
    rgba(52, 211, 134, 0.34),
    rgba(28, 140, 92, 0.14) 44%,
    transparent 74%
  );
}

.cursor-glow-backdrop.is-active {
  opacity: var(--cursor-glow-alpha, 0.5);
}
</style>
