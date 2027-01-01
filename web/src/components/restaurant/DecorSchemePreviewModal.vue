<script setup lang="ts">
import { NTooltip } from 'naive-ui/es/tooltip'
import { computed, ref, watch } from 'vue'
import RestaurantSchemeCanvas, { type SchemeRenderItem } from '@/components/restaurant/RestaurantSchemeCanvas.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseModal from '@/components/ui/BaseModal.vue'

export interface PreviewSchemeData {
  id: string
  source: 'mine' | 'curated' | 'plaza'
  title: string
  note?: string
  summary?: string
  authorName?: string
  stageLabel?: string
  styleCategory?: string
  tags?: string[]
  width: number
  height: number
  tableCount: number
  stoveCount: number
  decorScore: number
  avgWaiterSteps?: number
  favoriteCount?: number
  usageCount?: number
  favorited?: boolean
  isMine?: boolean
  previewSvg?: string
  items?: SchemeRenderItem[]
  renderTiles?: Array<[number, number, number, number, number]>
}

const props = defineProps<{
  show: boolean
  scheme: PreviewSchemeData | null
  busy?: boolean
  isCurrent?: boolean
  canReport?: boolean
}>()

const emit = defineEmits<{
  (e: 'close'): void
  (e: 'select', scheme: PreviewSchemeData): void
  (e: 'toggle-favorite', scheme: PreviewSchemeData): void
  (e: 'report', scheme: PreviewSchemeData): void
}>()

const layerMode = ref<'full' | 'rugs' | 'pathing'>('full')

watch(() => props.show, (v) => {
  if (v)
    layerMode.value = 'full'
})

const styleLabel = computed(() => {
  const s = props.scheme?.styleCategory
  if (s === 'score')
    return '冲分'
  if (s === 'aesthetic')
    return '颜值'
  if (s === 'starter')
    return '新手'
  if (s === 'custom')
    return '自建'
  return '效率'
})

const effectiveItems = computed<SchemeRenderItem[]>(() => {
  const sc = props.scheme
  if (!sc)
    return []
  if (sc.items?.length)
    return sc.items
  if (sc.renderTiles?.length) {
    return sc.renderTiles.map(t => ({
      itemId: Number(t[0] || 0),
      zoneId: Number(t[1] || 102),
      x: Number(t[2] || 3),
      y: Number(t[3] || 3),
      direction: Math.max(1, Math.min(4, Number(t[4] || 1))),
    })).filter(i => i.itemId > 0)
  }
  return []
})

const hasSpriteData = computed(() => effectiveItems.value.length > 0)
</script>

<template>
  <BaseModal
    :show="show"
    :title="scheme?.title || '方案预览'"
    max-width="860px"
    @close="emit('close')"
  >
    <div v-if="scheme" class="dp-body">
      <div class="dp-toolbar">
        <div class="dp-badges">
          <span class="dp-chip is-accent">{{ styleLabel }}</span>
          <span class="dp-chip">{{ scheme.width }}×{{ scheme.height }}</span>
          <span class="dp-chip">{{ scheme.tableCount }} 桌 / {{ scheme.stoveCount }} 灶</span>
          <span class="dp-chip tabular-nums">{{ Number(scheme.decorScore || 0).toLocaleString('zh-CN') }} 分</span>
          <span v-if="scheme.avgWaiterSteps" class="dp-chip tabular-nums">均 {{ scheme.avgWaiterSteps }} 步</span>
          <span v-if="scheme.authorName" class="dp-chip">{{ scheme.authorName }}</span>
        </div>
        <div v-if="hasSpriteData" v-liquid-pill="'999px'" class="segmented-pill dp-layers" role="group" aria-label="预览图层">
          <button type="button" :class="{ 'is-active': layerMode === 'full' }" @click="layerMode = 'full'">
            完整视图
          </button>
          <button type="button" :class="{ 'is-active': layerMode === 'rugs' }" @click="layerMode = 'rugs'">
            看地毯
          </button>
          <button type="button" :class="{ 'is-active': layerMode === 'pathing' }" @click="layerMode = 'pathing'">
            动线
          </button>
        </div>
      </div>

      <div class="dp-canvas">
        <RestaurantSchemeCanvas
          :width="scheme.width"
          :height="scheme.height"
          :items="scheme.items"
          :render-tiles="scheme.renderTiles"
          :preview-svg="scheme.previewSvg"
          :layer-mode="layerMode"
        />
        <div v-if="layerMode === 'pathing' && hasSpriteData" class="dp-legend">
          <span><i class="is-waiter" />服务员可达</span>
          <span><i class="is-guest" />客人外廊</span>
          <span><i class="is-door" />门口</span>
          <span><i class="is-pickup" />取餐</span>
        </div>
      </div>

      <p v-if="scheme.note || scheme.summary" class="dp-summary">
        {{ scheme.note || scheme.summary }}
      </p>

      <div v-if="scheme.tags?.length" class="flex flex-wrap gap-1.5">
        <span v-for="t in scheme.tags" :key="t" class="dp-tag">#{{ t }}</span>
      </div>

      <footer class="dp-foot">
        <div class="dp-stats">
          <span v-if="scheme.source === 'plaza'" class="tabular-nums">收藏 {{ scheme.favoriteCount || 0 }} · 采用 {{ scheme.usageCount || 0 }}</span>
        </div>
        <div class="flex flex-wrap items-center gap-2">
          <NTooltip v-if="scheme.source === 'plaza' && canReport && !scheme.isMine">
            <template #trigger>
              <BaseButton
                variant="ghost"
                size="sm"
                :disabled="busy"
                aria-label="举报"
                @click="emit('report', scheme)"
              >
                <span class="i-carbon-flag text-sm" />
              </BaseButton>
            </template>
            举报含推广引流或异常布局的工坊方案，多人举报后将自动隐藏
          </NTooltip>
          <BaseButton
            v-if="scheme.source === 'plaza'"
            variant="secondary"
            size="sm"
            :disabled="busy"
            @click="emit('toggle-favorite', scheme)"
          >
            {{ scheme.favorited ? '取消收藏' : '收藏方案' }}
          </BaseButton>
          <BaseButton
            variant="primary"
            size="sm"
            :loading="busy"
            :disabled="isCurrent"
            @click="emit('select', scheme)"
          >
            {{ isCurrent ? '当前使用中' : '设为当前方案' }}
          </BaseButton>
        </div>
      </footer>
    </div>
  </BaseModal>
</template>

<style scoped>
.dp-body {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.dp-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.dp-badges {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.dp-chip {
  padding: 3px 9px;
  border-radius: 999px;
  border: 1px solid var(--ui-border);
  background: var(--ui-bg-soft);
  color: var(--ui-ink);
  font-size: 12px;
}

.dp-chip.is-accent {
  border-color: var(--ui-selected-border);
  background: var(--ui-selected-bg);
  font-weight: 600;
}

.dp-layers > button {
  height: 28px;
  padding: 0 11px;
  font-size: 12px;
}

.dp-canvas {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 6px;
  border-radius: 14px;
  border: 1px solid var(--ui-border);
  background: radial-gradient(circle at 50% 35%, color-mix(in srgb, var(--ui-surface) 92%, #f5e6c8 8%), var(--ui-bg-soft));
}

.dp-legend {
  position: absolute;
  right: 12px;
  bottom: 10px;
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  padding: 4px 10px;
  border-radius: 999px;
  background: var(--ui-surface);
  border: 1px solid var(--ui-border);
  font-size: 11px;
  color: var(--ui-muted);
}

.dp-legend i {
  display: inline-block;
  width: 8px;
  height: 8px;
  margin-right: 4px;
  border-radius: 999px;
  vertical-align: middle;
}

.dp-legend i.is-waiter { background: #34d399; }
.dp-legend i.is-guest { background: #60a5fa; }
.dp-legend i.is-door { background: #f59e0b; }
.dp-legend i.is-pickup { background: #10b981; }

.dp-summary {
  margin: 0;
  font-size: 13px;
  color: var(--ui-muted);
  line-height: 1.5;
}

.dp-tag {
  padding: 2px 8px;
  border-radius: 6px;
  background: var(--ui-bg-soft);
  color: var(--ui-muted);
  font-size: 11px;
}

.dp-foot {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding-top: 10px;
  border-top: 1px solid var(--ui-border);
}

.dp-stats {
  font-size: 12px;
  color: var(--ui-muted);
}
</style>
