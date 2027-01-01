<script setup lang="ts">
import type { RanchItem } from '@/stores/ranch'
import { NButton } from 'naive-ui/es/button'
import { storeToRefs } from 'pinia'
import { computed } from 'vue'
import RanchGate from '@/components/ranch/RanchGate.vue'
import { formatCount, useRanchActions, useRanchLoader } from '@/components/ranch/ranch-shared'
import EmptyState from '@/components/ui/EmptyState.vue'
import RefreshButton from '@/components/ui/RefreshButton.vue'
import { useRanchStore } from '@/stores/ranch'

interface LabAnimal {
  id: number
  cub: RanchItem
  available: boolean
  requiredLevel: number
  costs: RanchItem[]
}
interface Lab {
  pineconeRemaining: number
  couponRemaining: number
  resetAt: number
  animals: LabAnimal[]
}
const { state, loading } = storeToRefs(useRanchStore())
const { refresh } = useRanchLoader('lab')
const { request, disabled } = useRanchActions()
const lab = computed<Lab | null>(() => state.value?.lab ?? null)
const dateFormat = new Intl.DateTimeFormat('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })
</script>

<template>
  <RanchGate @retry="refresh">
    <EmptyState v-if="!lab" :title="state.labActivation ? '动物培育所可启用' : '动物培育所尚未开放'" icon="i-carbon-locked">
      <NButton v-if="state.labActivation" type="primary" :disabled="disabled" @click="request('activate-lab', { facilityId: state.labActivation })">
        启用培育所
      </NButton>
    </EmptyState>
    <section v-else class="lab-panel">
      <header class="lab-row">
        <div>
          <h2>动物培育</h2>
          <p>松果 {{ lab.pineconeRemaining }} 次 · 点券 {{ lab.couponRemaining }} 次<template v-if="lab.resetAt"> · {{ dateFormat.format(lab.resetAt) }} 重置</template></p>
        </div>
        <RefreshButton :loading="loading" :disabled="disabled" @click="refresh" />
      </header>
      <ul>
        <li v-for="animal in lab.animals" :key="animal.id" class="lab-row">
          <div>
            <strong>{{ animal.cub.name }}</strong>
            <p>{{ animal.available ? animal.costs.map(cost => `${formatCount(cost.count)} ${cost.name}`).join(' + ') : `牧场 ${animal.requiredLevel} 级起 · 当前不可培育` }}</p>
          </div>
          <NButton size="small" type="primary" :disabled="disabled || !animal.available" @click="request('research', { animalId: animal.id })">培育</NButton>
        </li>
      </ul>
    </section>
  </RanchGate>
</template>

<style scoped>
.lab-panel {
  padding: var(--ui-card-padding, 20px);
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius-card);
  background: var(--ui-surface);
  box-shadow:
    inset 0 1px 0 var(--glass-highlight),
    var(--ui-shadow-sm);
}
.lab-panel h2 { margin: 0; font-size: 16px; }
.lab-panel p { margin: 4px 0 0; color: var(--ui-muted); font-size: 13px; }
.lab-panel ul {
  margin: 12px 0 0;
  padding: 0;
  list-style: none;
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 300px), 1fr));
  gap: 12px;
}
.lab-row { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 10px; }
li.lab-row {
  padding: 14px 16px;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius-control);
  background: var(--ui-surface-soft);
}
</style>
