<script setup lang="ts">
import { NButton } from 'naive-ui/es/button'
import { storeToRefs } from 'pinia'
import { computed } from 'vue'
import RanchGate from '@/components/ranch/RanchGate.vue'
import { useRanchActions, useRanchLoader } from '@/components/ranch/ranch-shared'
import EmptyState from '@/components/ui/EmptyState.vue'
import { useRanchStore } from '@/stores/ranch'

interface Animal {
  slot: number
  uid: string
  name: string
  image: string
  color: number
  tier: number
  score: number
  canPlace?: boolean
  pendingGifts: number
  nextDropAt: number
}
interface Color { color: number, name: string, effect: string, count: number | null, percent: number | null }
interface Shine { limit: number, placed: Animal[], available: Animal[], colors: Color[] }

const { state, loading } = storeToRefs(useRanchStore())
const { refresh } = useRanchLoader('shine')
const { request, disabled } = useRanchActions()
const shine = computed<Shine | null>(() => state.value?.shine ?? null)
const groups = computed(() => {
  const current = shine.value
  if (!current)
    return []
  return [{ id: 'placed', title: `已放置 ${current.placed.length} / ${current.limit}`, animals: current.placed },
    { id: 'available', title: '待放置', animals: current.available }]
})
const tiers = ['微光', '流光', '耀光', '璀璨', '极曜']
const dateFormat = new Intl.DateTimeFormat('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })
</script>

<template>
  <RanchGate @retry="refresh">
    <EmptyState v-if="!shine" title="闪耀装扮尚未开放" icon="i-carbon-locked" />
    <div v-else class="personal-panel">
      <section class="shine-section">
        <header class="shine-header">
          <h2>闪耀光环</h2>
          <NButton size="small" secondary :loading="loading" :disabled="disabled" @click="refresh">刷新</NButton>
        </header>
        <div class="shine-colors">
          <div v-for="color in shine.colors" :key="color.color" class="shine-color">
            <strong>{{ color.name }}</strong>
            <span>{{ color.effect }} {{ color.percent === null ? '—' : `${color.percent}%` }}</span>
          </div>
        </div>
      </section>
      <section v-for="group in groups" :key="group.id" class="shine-section">
        <header class="shine-header"><h2>{{ group.title }}</h2></header>
        <p v-if="!group.animals.length" class="shine-meta">暂无闪耀动物</p>
        <ul v-else class="shine-list">
          <li v-for="animal in group.animals" :key="animal.slot ? `slot-${animal.slot}` : animal.uid">
            <div class="shine-animal">
              <img v-if="animal.image" :src="animal.image" alt="" width="36" height="36">
              <span v-else class="i-carbon-gem shine-placeholder" aria-hidden="true" />
              <div>
                <strong>{{ animal.name }}</strong>
                <p class="shine-meta">
                  {{ shine.colors.find(color => color.color === animal.color)?.name || '颜色待确认' }}
                  <template v-if="animal.tier"> · {{ tiers[animal.tier - 1] }} · 成色 {{ animal.score }}</template>
                </p>
                <p v-if="animal.slot" class="shine-meta">
                  {{ animal.pendingGifts ? `待领取 ${animal.pendingGifts} 份` : animal.nextDropAt ? `下次掉落 ${dateFormat.format(animal.nextDropAt)}` : '暂无待领礼包' }}
                </p>
              </div>
            </div>
            <div class="shine-actions">
              <template v-if="animal.slot">
                <NButton size="small" type="primary" :disabled="disabled || !animal.pendingGifts" @click="request('shine-claim', { slot: animal.slot })">领取</NButton>
                <NButton size="small" secondary :disabled="disabled || animal.pendingGifts > 0" @click="request('shine-recall', { slot: animal.slot })">收回</NButton>
              </template>
              <NButton v-else size="small" type="primary" :disabled="disabled || !animal.canPlace || shine.placed.length >= shine.limit" @click="request('shine-place', { uid: animal.uid })">放置</NButton>
            </div>
          </li>
        </ul>
      </section>
    </div>
  </RanchGate>
</template>

<style scoped>
.shine-section {
  padding: var(--ui-card-padding, 20px);
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius-card);
  background: var(--ui-surface);
}
.shine-header, .shine-list li, .shine-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.shine-header h2 { margin: 0; font-size: 16px; }
.shine-meta { margin: 4px 0 0; color: var(--ui-muted); font-size: 13px; }
.shine-colors {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(130px, 100%), 1fr));
  gap: 8px;
  margin-top: 12px;
}
.shine-color { display: grid; gap: 4px; padding: 10px; border-radius: var(--ui-radius-control); background: var(--ui-surface-soft); }
.shine-color span { color: var(--ui-muted); font-size: 13px; }
.shine-list { margin: 8px 0 0; padding: 0; list-style: none; }
.shine-list li { padding: 10px 0; }
.shine-list li + li { border-top: 1px solid var(--ui-border); }
.shine-animal { display: flex; gap: 8px; align-items: center; min-width: 0; }
.shine-animal img { flex: none; object-fit: contain; }
.shine-placeholder { flex: none; width: 36px; height: 24px; color: var(--ui-muted); }
</style>
