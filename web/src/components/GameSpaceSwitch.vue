<script setup lang="ts">
import type { GameSpace } from '@/components/space-transition'
import { NButton } from 'naive-ui/es/button'
import { computed, nextTick } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { getSpaceMenu } from '@/router/menu'
import { useAppStore } from '@/stores/app'

defineProps<{ compact?: boolean, collapsed?: boolean }>()

const spaces = [
  { id: 'farm', label: '农场', icon: 'i-carbon-sprout', iconImg: '/nav-icons/farm-home.svg' },
  { id: 'ranch', label: '牧场', icon: 'i-farm-barn', iconImg: '/nav-icons/ranch-home.svg' },
] as const

const route = useRoute()
const router = useRouter()
const app = useAppStore()
const inRanch = computed(() => route.meta.gameSpace === 'ranch')
const currentSpace = computed<GameSpace>(() => inRanch.value ? 'ranch' : 'farm')
const otherSpace = computed(() => inRanch.value ? spaces[0] : spaces[1])
const label = computed(() => {
  const destination = inRanch.value ? '去农场' : '去牧场'
  return route.name === 'activity-center' || route.name === 'ranch-activity-center'
    ? `${destination}活动`
    : destination
})

function destinationOf(target: GameSpace) {
  const baseName = String(route.name || 'dashboard').replace(/^ranch-/, '')
  const targetName = `${target === 'ranch' ? 'ranch-' : ''}${baseName}`
  const item = getSpaceMenu(target === 'ranch').find(entry => entry.name === targetName)
  if (item && route.meta.settingsSection)
    return { name: item.name, query: route.query, hash: route.hash }
  return `/${item?.path ?? (target === 'ranch' ? 'ranch' : '')}`
}

async function switchSpace(target: GameSpace) {
  if (app.spaceSwitching || target === currentSpace.value)
    return
  const destination = destinationOf(target)
  app.spaceSwitching = true
  try {
    await router.push(destination).catch(() => undefined)
    await nextTick()
  }
  finally {
    app.spaceSwitching = false
  }
  document.querySelector<HTMLElement>('.page-heading__title')?.focus({ preventScroll: true })
}
</script>

<template>
  <NButton
    v-if="compact || collapsed"
    secondary type="primary"
    class="game-space-switch"
    :class="{ 'game-space-switch--collapsed': collapsed }"
    :disabled="app.spaceSwitching"
    :title="label" :aria-label="label"
    @click="switchSpace(otherSpace.id)"
  >
    <template #icon>
      <img :src="otherSpace.iconImg" alt="" width="18" height="18" class="h-[18px] w-[18px] shrink-0 object-contain" aria-hidden="true">
    </template>
    <span v-if="!collapsed">{{ label }}</span>
  </NButton>
  <div v-else v-liquid-pill="'999px'" class="space-picker" role="group" aria-label="切换农场或牧场">
    <button
      v-for="space in spaces" :key="space.id"
      type="button" class="space-picker__button"
      :aria-pressed="currentSpace === space.id"
      :disabled="app.spaceSwitching"
      @click="switchSpace(space.id)"
    >
      <img :src="space.iconImg" alt="" width="18" height="18" class="h-[18px] w-[18px] shrink-0 object-contain" aria-hidden="true">
      {{ space.label }}
    </button>
  </div>
</template>

<style scoped>
.space-picker {
  display: grid;
  min-width: 144px;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 3px;
  padding: 3px;
  border: 1px solid var(--glass-border);
  border-radius: 999px;
  background: var(--ui-bg-soft);
}

.space-picker__button {
  display: flex;
  min-height: 30px;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 4px 12px;
  border-radius: 999px;
  color: var(--ui-muted);
  font-size: 13px;
  font-weight: var(--fw-600);
  transition:
    background-color 150ms ease,
    color 150ms ease,
    box-shadow 150ms ease;
}

.space-picker__button[aria-pressed='true'] {
  color: var(--ui-selected-ink);
  background: var(--ui-selected-bg);
  box-shadow: inset 0 0 0 1px var(--ui-selected-border), var(--ui-selected-shadow);
}

@media (hover: hover) and (pointer: fine) {
  .space-picker__button:not(:disabled):not([aria-pressed='true']):hover {
    color: var(--ui-ink);
    background: rgba(255, 255, 255, 0.34);
  }
  :global(.dark) .space-picker__button:not(:disabled):not([aria-pressed='true']):hover {
    background: rgba(255, 255, 255, 0.08);
  }
}

.space-picker__button:focus-visible {
  outline: 2px solid var(--theme-primary);
  outline-offset: -2px;
}

.space-picker__button:disabled {
  cursor: not-allowed;
}

.game-space-switch--collapsed {
  width: 100%;
}
@media (prefers-reduced-motion: reduce) {
  .space-picker__button {
    transition: none;
  }
}
</style>
