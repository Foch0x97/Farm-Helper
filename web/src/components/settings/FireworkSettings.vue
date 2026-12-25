<script setup lang="ts">
import type { AutomationConfig } from '@/stores/setting'
import { ref, watch } from 'vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import BaseSelect from '@/components/ui/BaseSelect.vue'
import BaseSwitch from '@/components/ui/BaseSwitch.vue'
import StrategySettingsCard from './StrategySettingsCard.vue'

withDefaults(defineProps<{ embedded?: boolean }>(), { embedded: false })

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
const options = [
  { value: 0, label: '优先使用临期烟花' },
  { value: 6001, label: '烟花·玉兔望月' },
  { value: 6002, label: '烟花·花好月圆' },
  { value: 6011, label: '小兔子' },
]
</script>

<template>
  <div v-if="embedded" class="firework-panel">
    <div class="firework-switch">
      <BaseSwitch v-model="auto.firework_auto_enabled" label="自动向指定好友放置烟花" />
    </div>

    <div v-if="auto.firework_auto_enabled" class="firework-body">
      <div class="firework-targets">
        <BaseInput
          :model-value="targets"
          label="指定好友 GID"
          name="firework-friends"
          autocomplete="off"
          :spellcheck="false"
          placeholder="输入好友 GID，逗号或空格分隔…"
          @update:model-value="updateTargets"
        />
      </div>
      <div class="firework-grid">
        <BaseSelect v-model="auto.firework_auto_item_id" label="使用烟花" :options="options" />
        <BaseInput v-model.number="auto.firework_auto_daily_limit" type="number" inputmode="numeric" :min="0" :max="20" label="每日自动放置上限（个）" />
        <BaseInput v-model.number="auto.firework_auto_reserve" type="number" inputmode="numeric" :min="0" label="每种烟花库存保留（个）" />
      </div>
    </div>

    <p class="firework-note">
      只处理指定好友，遵守好友静默时段与黑名单；手动使用入口保留在好友农场互动道具中。
    </p>
  </div>

  <StrategySettingsCard
    v-else
    collapsible
    title="烟花互动"
    icon="i-carbon-star"
    tone="amber"
    :summary="auto.firework_auto_enabled ? `已指定 ${(auto.firework_auto_gids || []).length} 位好友` : '已关闭'"
    :summary-active="!!auto.firework_auto_enabled"
  >
    <div class="firework-panel">
      <div class="firework-switch">
        <BaseSwitch v-model="auto.firework_auto_enabled" label="自动向指定好友放置烟花" />
      </div>
      <div v-if="auto.firework_auto_enabled" class="firework-body">
        <div class="firework-targets">
          <BaseInput
            :model-value="targets"
            label="指定好友 GID"
            name="firework-friends"
            autocomplete="off"
            :spellcheck="false"
            placeholder="输入好友 GID，逗号或空格分隔…"
            @update:model-value="updateTargets"
          />
        </div>
        <div class="firework-grid">
          <BaseSelect v-model="auto.firework_auto_item_id" label="使用烟花" :options="options" />
          <BaseInput v-model.number="auto.firework_auto_daily_limit" type="number" inputmode="numeric" :min="0" :max="20" label="每日自动放置上限（个）" />
          <BaseInput v-model.number="auto.firework_auto_reserve" type="number" inputmode="numeric" :min="0" label="每种烟花库存保留（个）" />
        </div>
      </div>
      <p class="firework-note">
        只处理指定好友，遵守好友静默时段与黑名单；手动使用入口保留在好友农场互动道具中。
      </p>
    </div>
  </StrategySettingsCard>
</template>

<style scoped>
.firework-panel {
  display: flex;
  flex-direction: column;
  gap: 12px;
  width: 100%;
  min-width: 0;
}

.firework-switch {
  display: flex;
  align-items: center;
  min-height: 36px;
}

.firework-switch :deep(.base-switch) {
  width: auto;
  gap: 10px;
}

.firework-switch :deep(.base-switch__label) {
  font-size: 14px;
  font-weight: 600;
}

.firework-body {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding-left: 14px;
  border-left: 2px solid color-mix(in srgb, var(--ui-primary) 35%, var(--ui-border));
}

.firework-targets {
  max-width: 560px;
}

.firework-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 220px));
  gap: 12px 16px;
}

.firework-note {
  margin: 0;
  font-size: 12px;
  line-height: 1.5;
  color: var(--ui-muted);
}

@media (max-width: 760px) {
  .firework-grid {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
