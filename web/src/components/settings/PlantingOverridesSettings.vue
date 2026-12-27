<script setup lang="ts">
import { NCheckbox, NCheckboxGroup } from 'naive-ui/es/checkbox'
import { computed, ref, watch } from 'vue'
import api, { getApiErrorMessage } from '@/api'
import BaseSelect from '@/components/ui/BaseSelect.vue'
import StrategySettingsCard from './StrategySettingsCard.vue'

const props = defineProps<{ accountId: string, connected: boolean, seeds: Array<{ seedId: number, name: string, plantSize?: number }> }>()
const overrides = defineModel<Record<string, number>>('overrides', { default: () => ({}) })
const region = defineModel<number[]>('region', { default: () => [] })
const lands = ref<any[]>([])
const error = ref('')
const types = [{ id: 'normal', name: '普通土地' }, { id: 'red', name: '红土地' }, { id: 'black', name: '黑土地' }, { id: 'gold', name: '金土地' }, { id: 'purple-gold', name: '紫金土地' }, { id: 'blue-crystal', name: '蓝晶土地' }]
const options = computed(() => {
  const seeds = props.seeds.filter(seed => Number(seed.plantSize || 1) === 1).map(seed => ({ label: seed.name, value: seed.seedId }))
  for (const seedId of Object.values(overrides.value)) {
    if (!seeds.some(seed => seed.value === seedId))
      seeds.push({ value: seedId, label: `已保存种子 #${seedId}` })
  }
  return [{ label: '沿用种植策略', value: 0 }, ...seeds]
})
watch([() => props.accountId, () => props.connected], async ([id, connected], _, onCleanup) => {
  lands.value = []
  error.value = ''
  if (!id || !connected)
    return
  const controller = new AbortController()
  onCleanup(() => controller.abort())
  try {
    const { data } = await api.get('/api/lands', { headers: { 'x-account-id': id }, signal: controller.signal, skipErrorToast: true } as any)
    if (!controller.signal.aborted) {
      if (!data.ok)
        throw new Error(getApiErrorMessage(data, '读取土地失败'))
      lands.value = data.data?.lands || []
    }
  }
  catch (cause) {
    if (!controller.signal.aborted)
      error.value = getApiErrorMessage(cause, '读取土地失败')
  }
}, { immediate: true })
function choose(type: string, seed: string | number) {
  const next = { ...overrides.value }
  if (Number(seed) > 0)
    next[type] = Number(seed)
  else delete next[type]
  overrides.value = next
}
</script>

<template>
  <StrategySettingsCard title="土地指定种植" icon="i-carbon-grid">
    <div class="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
      <BaseSelect v-for="type in types" :key="type.id" :model-value="overrides[type.id] || 0" :label="type.name" :options="options" filterable @change="choose(type.id, $event)" />
    </div>
    <p class="feature-muted text-xs">
      土地指定种子优先于成长任务和常规策略，先使用背包库存，再核对商店购买。无法购买时回落到原有策略。
    </p>
  </StrategySettingsCard>
  <StrategySettingsCard title="2×2 种植区域" icon="i-carbon-grid" tone="blue">
    <p v-if="error" class="feature-error" role="alert">
      {{ error }}
    </p>
    <NCheckboxGroup v-if="lands.length" v-model:value="region" aria-label="参与2×2种植的土地">
      <div class="region-grid">
        <label v-for="land in lands" :key="land.id" class="region-cell" :class="{ 'region-cell--selected': region.includes(Number(land.id)) }">
          <NCheckbox :value="Number(land.id)" :disabled="!land.unlocked">#{{ land.id }}<span v-if="!land.unlocked"> · 未解锁</span></NCheckbox>
        </label>
      </div>
    </NCheckboxGroup>
    <p v-else class="feature-muted">
      账号连接后可选择参与区域，已保存的区域继续保留。
    </p>
    <p class="feature-muted text-xs">
      不选择时使用全部可用土地。已指定单格种子的土地不参与多格布局，继续沿用预留与超时释放规则。
    </p>
    <p v-if="region.length && region.length < 4" class="feature-muted text-xs" role="status">
      当前已选 {{ region.length }} 块，需要至少四块相邻土地才能形成 2×2 布局。
    </p>
  </StrategySettingsCard>
</template>

<style scoped>
.region-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(120px, 1fr));
  gap: 8px;
}
.region-cell {
  min-width: 0;
  height: 64px;
  display: flex;
  align-items: center;
  padding: 12px;
  border: 1px solid var(--ui-border);
  border-radius: 10px;
  background: var(--ui-surface-soft);
}
.region-cell--selected {
  border-color: var(--ui-selected-border);
  background: var(--ui-selected-bg);
  color: var(--ui-selected-ink);
}
</style>
