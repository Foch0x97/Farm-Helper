<script setup lang="ts">
import type { DecorComboEvaluation, DecorOptimizerEntry } from '@/utils/decor-optimizer'
import { NButton } from 'naive-ui/es/button'
import { storeToRefs } from 'pinia'
import { computed, ref, shallowRef } from 'vue'
import ConfirmModal from '@/components/ConfirmModal.vue'
import { useRanchActions, useRanchLoader } from '@/components/ranch/ranch-shared'
import RanchGate from '@/components/ranch/RanchGate.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import RefreshButton from '@/components/ui/RefreshButton.vue'
import { useRanchStore } from '@/stores/ranch'
import { useToastStore } from '@/stores/toast'
import {
  comboSignature,
  currentDecorRank,
  DECOR_AURA_COLORS,
  DECOR_WEIGHT_PRESETS,
  decorAuraColor,
  decorEntryLabel,
  formatDecorPct,
  formatDecorScore,
  planDecorReplacement,
  rankDecorCombos,
} from '@/utils/decor-optimizer'

interface Animal {
  slot: number
  uid: string
  itemId?: number
  name: string
  image: string
  color: number
  tier: number
  score: number
  canPlace?: boolean
  locked?: boolean
  pendingGifts: number
  nextDropAt: number
}
interface Color { color: number, name: string, effect: string, count: number | null, percent: number | null }
interface Shine { limit: number, placed: Animal[], available: Animal[], colors: Color[] }

const { state, loading } = storeToRefs(useRanchStore())
const { refresh } = useRanchLoader('shine')
const { request, disabled } = useRanchActions()
const toast = useToastStore()

const shine = computed<Shine | null>(() => state.value?.shine ?? null)
const tiers = ['微光', '流光', '耀光', '璀璨', '极曜']
const dateFormat = new Intl.DateTimeFormat('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })

const groups = computed(() => {
  const current = shine.value
  if (!current)
    return []
  return [
    { id: 'placed', title: `已放置 ${current.placed.length} / ${current.limit}`, animals: current.placed },
    { id: 'available', title: '待放置', animals: current.available },
  ]
})

// 光环搭配建议
const optimizerOpen = shallowRef(false)
const presetName = shallowRef(DECOR_WEIGHT_PRESETS[0]!.name)
const flatMode = shallowRef(false)
const replacing = shallowRef(false)
const pendingReplace = ref<{
  target: DecorComboEvaluation
  toRecall: DecorOptimizerEntry[]
  toPlace: DecorOptimizerEntry[]
} | null>(null)

const activeWeights = computed(() => {
  return DECOR_WEIGHT_PRESETS.find(p => p.name === presetName.value)?.weights ?? DECOR_WEIGHT_PRESETS[0]!.weights
})

function toOptimizerEntry(animal: Animal, placed: boolean): DecorOptimizerEntry {
  return {
    uid: animal.uid,
    itemId: animal.itemId,
    slot: animal.slot || null,
    name: animal.name,
    colorId: animal.color,
    tierName: animal.tier ? tiers[animal.tier - 1] : '',
    score: animal.score,
    placed,
    canPlace: placed ? true : animal.canPlace !== false,
    pendingGifts: animal.pendingGifts,
  }
}

const optimizerPlaced = computed<DecorOptimizerEntry[]>(() => (shine.value?.placed || []).map(a => toOptimizerEntry(a, true)))
const optimizerPool = computed<DecorOptimizerEntry[]>(() => {
  const current = shine.value
  if (!current)
    return []
  const placedEntries = current.placed.map(a => toOptimizerEntry(a, true))
  const availEntries = current.available.filter(a => a.canPlace !== false).map(a => toOptimizerEntry(a, false))
  return [...placedEntries, ...availEntries]
})

const topCombos = computed(() => rankDecorCombos(optimizerPool.value, activeWeights.value, {
  flatMode: flatMode.value,
  slots: shine.value?.limit || 3,
  topN: 5,
}))

const currentRankInfo = computed(() => currentDecorRank(optimizerPlaced.value, optimizerPool.value, activeWeights.value, {
  flatMode: flatMode.value,
  slots: shine.value?.limit || 3,
}))

const currentSig = computed(() => comboSignature(optimizerPlaced.value))

function comboPctList(row: DecorComboEvaluation) {
  return DECOR_AURA_COLORS
    .filter(color => (row.pct[color.key] || 0) > 0)
    .map(color => ({ key: color.key, name: color.name, attr: color.attr, pct: row.pct[color.key] || 0 }))
}

function requestReplace(row: DecorComboEvaluation) {
  const plan = planDecorReplacement(optimizerPlaced.value, row.combo)
  if (plan.blockedByGifts.length > 0) {
    toast.warning(`请先领取已放置动物（${plan.blockedByGifts.map(a => a.name).join('、')}）的待领礼包后再替换`)
    return
  }
  if (plan.toRecall.length === 0 && plan.toPlace.length === 0) {
    toast.info('当前已使用该方案')
    return
  }
  pendingReplace.value = { target: row, toRecall: plan.toRecall, toPlace: plan.toPlace }
}

const replaceMessage = computed(() => {
  const plan = pendingReplace.value
  if (!plan)
    return ''
  const parts: string[] = []
  if (plan.toRecall.length)
    parts.push(`将先收回：${plan.toRecall.map(decorEntryLabel).join('、')}`)
  if (plan.toPlace.length)
    parts.push(`随后放置：${plan.toPlace.map(decorEntryLabel).join('、')}`)
  parts.push('最终加成以服务端回包为准，确认一键替换？')
  return parts.join('\n')
})

async function confirmReplace() {
  const plan = pendingReplace.value
  if (!plan || replacing.value)
    return
  replacing.value = true
  try {
    for (const item of plan.toRecall) {
      if (item.slot)
        await request('shine-recall', { slot: item.slot })
    }
    for (const item of plan.toPlace) {
      if (item.uid)
        await request('shine-place', { uid: String(item.uid) })
    }
    pendingReplace.value = null
    await refresh()
  }
  finally {
    replacing.value = false
  }
}
</script>

<template>
  <RanchGate @retry="refresh">
    <EmptyState v-if="!shine" title="闪耀装扮尚未开放" icon="i-carbon-locked" />
    <div v-else class="personal-panel">
      <section class="shine-section">
        <header class="shine-header">
          <h2>闪耀光环</h2>
          <div class="shine-actions">
            <NButton
              v-if="optimizerPool.length > 1"
              size="small"
              secondary
              :aria-expanded="optimizerOpen"
              @click="optimizerOpen = !optimizerOpen"
            >
              {{ optimizerOpen ? '收起搭配建议' : '搭配建议' }}
            </NButton>
            <RefreshButton title="刷新闪耀装扮" :loading="loading" :disabled="disabled || replacing" @click="refresh" />
          </div>
        </header>

        <div class="shine-colors">
          <div
            v-for="color in shine.colors"
            :key="color.color"
            class="shine-color"
            :class="{ 'is-active': (color.count || 0) > 0 || (color.percent || 0) > 0 }"
          >
            <div class="shine-color__head">
              <b class="shine-tag" :class="`shine-tag--${decorAuraColor(color.color)?.key || 'gold'}`">{{ color.name }}</b>
              <small v-if="color.count" class="shine-color__count">{{ color.count }}/{{ shine.limit }}</small>
            </div>
            <span class="shine-color__effect">{{ color.effect }} <em>{{ color.percent === null ? '—' : `+${color.percent}%` }}</em></span>
          </div>
        </div>

        <div v-if="optimizerOpen && optimizerPool.length > 1" class="decor-optimizer">
          <div class="decor-optimizer__toolbar">
            <div class="decor-optimizer__presets" role="group" aria-label="光环搭配侧重预设">
              <button
                v-for="preset in DECOR_WEIGHT_PRESETS"
                :key="preset.name"
                type="button"
                class="opt-preset-btn"
                :class="{ 'is-active': presetName === preset.name }"
                @click="presetName = preset.name"
              >
                {{ preset.name }}
              </button>
            </div>
            <label class="decor-optimizer__flat">
              <input v-model="flatMode" type="checkbox">
              <span>只数模式（按同色只数均权，不按成色加权）</span>
            </label>
          </div>

          <div v-if="currentRankInfo.rank" class="decor-optimizer__current">
            当前装扮排第 <strong>{{ currentRankInfo.rank }}</strong> / {{ currentRankInfo.total }} 名（综合估算分 {{ formatDecorScore(currentRankInfo.current?.score || 0) }}）
          </div>

          <ul class="opt-list">
            <li
              v-for="(row, idx) in topCombos"
              :key="comboSignature(row.combo)"
              class="opt-row"
              :class="{ 'is-current': comboSignature(row.combo) === currentSig }"
            >
              <div class="opt-row__main">
                <div class="opt-row__rank">
                  <span class="opt-rank-badge">#{{ idx + 1 }}</span>
                  <span class="opt-score tabular-nums">估算分 {{ formatDecorScore(row.score) }}</span>
                </div>
                <div class="opt-row__chips">
                  <span v-for="entry in row.combo" :key="String(entry.uid || entry.slot || entry.name)" class="opt-chip">
                    <b class="shine-tag" :class="`shine-tag--${decorAuraColor(entry.colorId)?.key || 'gold'}`">
                      {{ decorAuraColor(entry.colorId)?.name || '未知' }}
                    </b>
                    <span class="opt-chip__text">{{ entry.name }}<template v-if="entry.tierName">·{{ entry.tierName }}</template>({{ entry.score }})</span>
                  </span>
                </div>
                <div class="opt-row__pct">
                  <span v-for="item in comboPctList(row)" :key="item.key" class="opt-pct">
                    <b class="shine-tag" :class="`shine-tag--${item.key}`">{{ item.name }}</b>
                    <span class="opt-pct__text">{{ item.attr }} {{ formatDecorPct(item.pct) }}</span>
                  </span>
                </div>
              </div>
              <div class="opt-row__action">
                <span v-if="comboSignature(row.combo) === currentSig" class="opt-current-pill">当前方案</span>
                <NButton
                  v-else
                  size="small"
                  type="primary"
                  :disabled="disabled || replacing"
                  :loading="replacing && pendingReplace?.target === row"
                  @click="requestReplace(row)"
                >
                  一键替换
                </NButton>
              </div>
            </li>
          </ul>
          <p class="shine-meta">
            搭配估算仅用于挑选方向，最终光环加成以放置后服务端回包为准。
          </p>
        </div>
      </section>

      <section v-for="group in groups" :key="group.id" class="shine-section">
        <header class="shine-header">
          <h2>{{ group.title }}</h2>
        </header>
        <p v-if="!group.animals.length" class="shine-meta">
          暂无闪耀动物
        </p>
        <ul v-else class="shine-grid" :class="group.id === 'placed' ? 'shine-grid--placed' : 'shine-grid--available'">
          <li v-for="animal in group.animals" :key="animal.slot ? `slot-${animal.slot}` : animal.uid" class="shine-card">
            <div class="shine-card__top">
              <div class="shine-card__icon">
                <img v-if="animal.image" :src="animal.image" alt="" width="40" height="40">
                <span v-else class="shine-placeholder i-carbon-gem" aria-hidden="true" />
              </div>
              <div class="shine-card__info">
                <div class="shine-animal__title">
                  <strong>{{ animal.name }}</strong>
                  <b class="shine-tag" :class="`shine-tag--${decorAuraColor(animal.color)?.key || 'gold'}`">
                    {{ shine.colors.find(color => color.color === animal.color)?.name || '未知' }}
                  </b>
                </div>
                <p class="shine-meta">
                  <template v-if="animal.tier">
                    {{ tiers[animal.tier - 1] }} · 成色 {{ animal.score }}
                  </template>
                  <template v-else>
                    成色 {{ animal.score }}
                  </template>
                </p>
                <p v-if="animal.slot" class="shine-meta">
                  {{ animal.pendingGifts ? `待领取 ${animal.pendingGifts} 份` : animal.nextDropAt ? `下次掉落 ${dateFormat.format(animal.nextDropAt)}` : '暂无待领礼包' }}
                </p>
              </div>
            </div>
            <div class="shine-card__foot">
              <template v-if="animal.slot">
                <NButton size="small" type="primary" :disabled="disabled || replacing || !animal.pendingGifts" @click="request('shine-claim', { slot: animal.slot })">
                  领取
                </NButton>
                <NButton size="small" secondary :disabled="disabled || replacing || animal.pendingGifts > 0" @click="request('shine-recall', { slot: animal.slot })">
                  收回
                </NButton>
              </template>
              <template v-else>
                <span v-if="animal.locked" class="shine-lock-badge" title="已锁定防误卖，支持直接放置与收回">
                  <span class="i-carbon-locked" aria-hidden="true" />已锁保护
                </span>
                <NButton
                  size="small"
                  type="primary"
                  :disabled="disabled || replacing || !animal.canPlace || shine.placed.length >= shine.limit"
                  :title="shine.placed.length >= shine.limit ? '装扮位已满' : !animal.canPlace ? '当前不可放置' : ''"
                  @click="request('shine-place', { uid: animal.uid })"
                >
                  放置
                </NButton>
              </template>
            </div>
          </li>
        </ul>
      </section>
    </div>
    <ConfirmModal
      :show="!!pendingReplace"
      title="一键替换闪耀装扮"
      :message="replaceMessage"
      confirm-text="确认替换"
      :loading="replacing"
      @cancel="pendingReplace = null"
      @confirm="confirmReplace"
    />
  </RanchGate>
</template>

<style scoped>
.shine-section {
  padding: var(--ui-card-padding, 20px);
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius-card);
  background: var(--ui-surface);
  box-shadow:
    inset 0 1px 0 var(--glass-highlight),
    var(--ui-shadow-sm);
}
.shine-header,
.shine-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.shine-header h2 {
  margin: 0;
  font-size: 16px;
}
.shine-meta {
  margin: 4px 0 0;
  color: var(--ui-muted);
  font-size: 13px;
}
.shine-lock-badge {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 8px;
  border-radius: 999px;
  border: 1px solid color-mix(in srgb, var(--ui-primary) 28%, var(--ui-border));
  background: var(--ui-primary-soft);
  color: var(--ui-primary);
  font-size: 12px;
  font-weight: var(--fw-600, 600);
}
.shine-colors {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
  margin-top: 12px;
}
@media (min-width: 720px) {
  .shine-colors {
    grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
  }
}
@media (min-width: 1100px) {
  .shine-colors {
    grid-template-columns: repeat(5, minmax(0, 1fr));
  }
}
.shine-color {
  display: grid;
  gap: 6px;
  padding: 10px 12px;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius-control);
  background: var(--ui-surface-soft);
}
.shine-color.is-active {
  border-color: color-mix(in srgb, var(--ui-primary) 36%, var(--ui-border));
}
.shine-color__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}
.shine-color__count {
  font-size: 11px;
  color: var(--ui-muted);
  font-variant-numeric: tabular-nums;
}
.shine-color__effect {
  color: var(--ui-muted);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}
.shine-color__effect em {
  font-style: normal;
  font-weight: 700;
  color: var(--ui-ink);
}
.shine-tag {
  display: inline-flex;
  align-items: center;
  flex: none;
  padding: 1px 8px;
  border-radius: 999px;
  color: #fff;
  font-size: 11px;
  font-weight: 600;
  line-height: 1.6;
}
.shine-tag--gold {
  background: #c58b32;
}
.shine-tag--purple {
  background: #8a68b5;
}
.shine-tag--blue {
  background: #4b83c4;
}
.shine-tag--white {
  background: #8c857b;
}
.shine-tag--black {
  background: #4b4640;
}

.decor-optimizer {
  margin-top: 16px;
  padding-top: 14px;
  border-top: 1px solid var(--ui-border);
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.decor-optimizer__toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px 14px;
}
.decor-optimizer__presets {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.opt-preset-btn {
  padding: 5px 12px;
  border: 1px solid var(--ui-border);
  border-radius: 999px;
  background: var(--ui-surface);
  color: var(--ui-muted);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  touch-action: manipulation;
  transition:
    background-color 150ms ease,
    border-color 150ms ease,
    color 150ms ease;
}
.opt-preset-btn.is-active {
  color: var(--ui-primary);
  border-color: color-mix(in srgb, var(--ui-primary) 42%, var(--ui-border));
  background: var(--ui-primary-soft);
}
.opt-preset-btn:focus-visible {
  outline: 2px solid var(--ui-primary);
  outline-offset: 2px;
}
.decor-optimizer__flat {
  display: inline-flex;
  align-items: flex-start;
  gap: 6px;
  color: var(--ui-muted);
  font-size: 12px;
  line-height: 1.5;
  cursor: pointer;
}
.decor-optimizer__flat input {
  flex: none;
  margin-top: 3px;
}
.decor-optimizer__current {
  font-size: 13px;
  color: var(--ui-ink);
  padding: 8px 12px;
  border-radius: 10px;
  background: var(--ui-surface-soft);
}
.opt-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 10px;
}
@media (min-width: 1280px) {
  .opt-list {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
.opt-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px 14px;
  padding: 12px 14px;
  border: 1px solid var(--ui-border);
  border-radius: 12px;
  background: var(--ui-surface-soft);
}
.opt-row.is-current {
  border-color: color-mix(in srgb, var(--ui-primary) 42%, var(--ui-border));
  background: color-mix(in srgb, var(--ui-primary) 6%, var(--ui-surface));
}
.opt-row__main {
  min-width: 0;
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.opt-row__rank {
  display: flex;
  align-items: center;
  gap: 8px;
}
.opt-rank-badge {
  font-size: 11px;
  font-weight: 700;
  padding: 1px 7px;
  border-radius: 999px;
  color: var(--ui-primary);
  background: var(--ui-primary-soft);
}
.opt-score {
  font-size: 12px;
  color: var(--ui-muted);
}
.opt-row__chips,
.opt-row__pct {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 10px;
}
.opt-chip,
.opt-pct {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 12px;
  color: var(--ui-ink);
}
.opt-pct__text {
  color: var(--ui-muted);
  font-variant-numeric: tabular-nums;
}
.opt-row__action {
  flex: none;
}
.opt-current-pill {
  display: inline-flex;
  align-items: center;
  padding: 4px 10px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 600;
  color: var(--ui-primary);
  background: var(--ui-primary-soft);
}

.shine-grid {
  display: grid;
  margin: 12px 0 0;
  padding: 0;
  list-style: none;
  gap: 12px;
}
.shine-grid--placed {
  grid-template-columns: minmax(0, 1fr);
}
.shine-grid--available {
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 280px), 1fr));
}
@media (min-width: 640px) {
  .shine-grid--placed {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
@media (min-width: 1024px) {
  .shine-grid--placed {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
}
.shine-card {
  display: flex;
  min-width: 0;
  flex-direction: column;
  justify-content: space-between;
  gap: 12px;
  padding: 14px 16px;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius-control);
  background: var(--ui-surface-soft);
  transition: border-color 150ms ease, background-color 150ms ease;
}
.shine-card:hover {
  border-color: var(--ui-border-strong);
  background: color-mix(in srgb, var(--ui-surface) 78%, var(--ui-surface-soft));
}
.shine-card__top {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
}
.shine-card__icon {
  display: grid;
  width: 44px;
  height: 44px;
  flex: none;
  place-items: center;
  border-radius: 12px;
  border: 1px solid var(--ui-border);
  background: var(--ui-surface-strong);
}
.shine-card__icon img {
  width: 34px;
  height: 34px;
  object-fit: contain;
}
.shine-card__info {
  min-width: 0;
  flex: 1;
}
.shine-animal__title {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}
.shine-animal__title strong {
  color: var(--ui-ink);
  font-size: 14px;
  font-weight: var(--fw-650, 650);
}
.shine-card__foot {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  padding-top: 10px;
  border-top: 1px solid var(--ui-border);
}
.shine-placeholder {
  width: 24px;
  height: 24px;
  color: var(--ui-muted);
}
</style>
