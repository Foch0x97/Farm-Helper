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

    <div class="firework-body" :class="{ 'is-dimmed': !auto.firework_auto_enabled }">
      <BaseInput
        :model-value="targets"
        label="指定好友 GID"
        name="firework-friends"
        autocomplete="off"
        :spellcheck="false"
        :disabled="!auto.firework_auto_enabled"
        placeholder="输入好友 GID，逗号或空格分隔…"
        @update:model-value="updateTargets"
      />
      <div class="firework-grid">
        <BaseSelect v-model="auto.firework_auto_item_id" label="使用烟花" :disabled="!auto.firework_auto_enabled" :options="options" />
        <BaseInput v-model.number="auto.firework_auto_daily_limit" type="number" inputmode="numeric" :disabled="!auto.firework_auto_enabled" :min="0" :max="20" label="每日上限（个）" />
        <BaseInput v-model.number="auto.firework_auto_reserve" type="number" inputmode="numeric" :disabled="!auto.firework_auto_enabled" :min="0" label="库存保留（个）" />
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
      <div class="firework-body" :class="{ 'is-dimmed': !auto.firework_auto_enabled }">
        <BaseInput
          :model-value="targets"
          label="指定好友 GID"
          name="firework-friends"
          autocomplete="off"
          :spellcheck="false"
          :disabled="!auto.firework_auto_enabled"
          placeholder="输入好友 GID，逗号或空格分隔…"
          @update:model-value="updateTargets"
        />
        <div class="firework-grid">
          <div class="firework-grid__span">
            <BaseSelect v-model="auto.firework_auto_item_id" label="使用烟花" :disabled="!auto.firework_auto_enabled" :options="options" />
          </div>
          <BaseInput v-model.number="auto.firework_auto_daily_limit" type="number" inputmode="numeric" :disabled="!auto.firework_auto_enabled" :min="0" :max="20" label="每日上限（个）" />
          <BaseInput v-model.number="auto.firework_auto_reserve" type="number" inputmode="numeric" :disabled="!auto.firework_auto_enabled" :min="0" label="库存保留（个）" />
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
  gap: 10px;
  width: 100%;
  min-width: 0;
  container-type: inline-size;
}

.firework-switch {
  display: flex;
  align-items: center;
  width: 100%;
  min-height: 38px;
  padding: 6px 12px;
  border: 1px solid var(--ui-border);
  border-radius: 10px;
  background: var(--ui-surface-soft);
}

.firework-switch :deep(.base-switch) {
  width: 100%;
  flex-direction: row-reverse;
  justify-content: space-between;
  gap: 10px;
}

.firework-switch :deep(.base-switch__label) {
  font-size: 13.5px;
  line-height: 1.38;
  text-align: left;
}

.firework-body {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-width: 0;
  transition: opacity 0.16s ease;
}

.firework-body.is-dimmed {
  opacity: 0.52;
}

.firework-grid {
  display: grid;
  grid-template-columns: minmax(0, 1.35fr) minmax(0, 1fr) minmax(0, 1fr);
  gap: 10px 10px;
  align-items: end;
}

.firework-note {
  margin: 0;
  font-size: 12px;
  line-height: 1.5;
  color: var(--ui-muted);
}

@container (max-width: 430px) {
  .firework-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .firework-grid > :first-child {
    grid-column: 1 / -1;
  }
}

@container (max-width: 300px) {
  .firework-grid {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
