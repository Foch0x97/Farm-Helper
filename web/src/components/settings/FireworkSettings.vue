<script setup lang="ts">
import type { AutomationConfig } from '@/stores/setting'
import { ref, watch } from 'vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import BaseSelect from '@/components/ui/BaseSelect.vue'
import BaseSwitch from '@/components/ui/BaseSwitch.vue'
import StrategySettingsCard from './StrategySettingsCard.vue'

const auto = defineModel<AutomationConfig>({ required: true })
const targets = ref('')
watch(() => auto.value.firework_auto_gids, (value) => {
  const parsed = targets.value.split(/[\s,，]+/).filter(id => /^[1-9]\d{4,19}$/.test(id))
  if (JSON.stringify(parsed) !== JSON.stringify(value || []))
    targets.value = (value || []).join(', ')
}, { immediate: true })
function updateTargets(value: string | number | undefined) {
  targets.value = String(value || '')
  auto.value.firework_auto_gids = [...new Set(targets.value.split(/[\s,，]+/).filter(id => /^[1-9]\d{4,19}$/.test(id)))]
}
const options = [{ value: 0, label: '优先使用临期烟花' }, { value: 6001, label: '烟花·玉兔望月' }, { value: 6002, label: '烟花·花好月圆' }]
</script>

<template>
  <StrategySettingsCard collapsible title="烟花互动" icon="i-carbon-star" tone="amber">
    <div class="configuration-switch">
      <BaseSwitch v-model="auto.firework_auto_enabled" label="自动向指定好友放置烟花" />
    </div>
    <div class="grid gap-3 md:grid-cols-2">
      <BaseInput :model-value="targets" label="指定好友 GID" name="firework-friends" placeholder="输入好友 GID，逗号或空格分隔…" @update:model-value="updateTargets" />
      <BaseSelect v-model="auto.firework_auto_item_id" label="使用烟花" :options="options" />
      <BaseInput v-model.number="auto.firework_auto_daily_limit" type="number" :min="0" :max="20" label="每日自动放置上限（个）" />
      <BaseInput v-model.number="auto.firework_auto_reserve" type="number" :min="0" label="每种烟花库存保留（个）" />
    </div>
    <p class="feature-muted text-xs">
      只处理指定好友，遵守好友静默时段和黑名单。手动使用入口保留在好友农场的互动道具中。
    </p>
  </StrategySettingsCard>
</template>
