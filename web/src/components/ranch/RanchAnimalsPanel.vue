<script setup lang="ts">
import { NButton } from 'naive-ui/es/button'
import { NPopover } from 'naive-ui/es/popover'
import { storeToRefs } from 'pinia'
import { computed, ref, watch } from 'vue'
import { BUCKETS, formatCount, formatDuration, formatHours, RANCH_IMAGE, useRanchActions, useRanchClock, useRanchLoader } from '@/components/ranch/ranch-shared'
import RanchAnimalActions from '@/components/ranch/RanchAnimalActions.vue'
import RanchAnimalCard from '@/components/ranch/RanchAnimalCard.vue'
import RanchFeedMenu from '@/components/ranch/RanchFeedMenu.vue'
import RanchGate from '@/components/ranch/RanchGate.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import RefreshButton from '@/components/ui/RefreshButton.vue'
import { useRanchStore } from '@/stores/ranch'

const { state, loading } = storeToRefs(useRanchStore())
const { refresh } = useRanchLoader('animals')
const { disabled, request, requestDirect } = useRanchActions()
const { remainingSeconds } = useRanchClock()

const pens = computed<any[]>(() => (state.value?.facilities || []).filter((f: any) => f.ranch))
const animals = computed(() => pens.value.flatMap(f => (f.ranch.animals || []).map((animal: any) => ({ animal, pen: f.name }))))

/**
 * 按设施分组：窝（6）在前、棚（7）在后。服务器返回的设施顺序不固定，
 * 组内再按栏位、实例编号排序，刷新后位置不变。
 */
const PEN_ORDER: Record<number, number> = { 6: 0, 7: 1 }
const penGroups = computed(() => {
  const groups = new Map<number, { type: number, name: string, count: number, capacity: number, animals: any[] }>()
  for (const f of pens.value) {
    const type = Number(f.moduleType)
    const group = groups.get(type) || { type, name: f.name, count: 0, capacity: 0, animals: [] as any[] }
    group.count += Number(f.ranch.count) || 0
    group.capacity += Number(f.ranch.capacity) || 0
    group.animals.push(...(f.ranch.animals || []))
    groups.set(type, group)
  }
  return [...groups.values()]
    .sort((a, b) => (PEN_ORDER[a.type] ?? 9) - (PEN_ORDER[b.type] ?? 9) || a.type - b.type)
    .map(group => ({ ...group, animals: [...group.animals].sort((a, b) => (Number(a.slot) || 0) - (Number(b.slot) || 0) || Number(a.id) - Number(b.id)) }))
})
const capacity = computed(() => pens.value.reduce((sum, f) => sum + (Number(f.ranch.capacity) || 0), 0))
const shelves = computed(() => pens.value.flatMap(f => f.ranch.shelves.filter((s: any) => s.canCollect).map((s: any) => ({ ...s, pen: f.name, key: `${f.id}:${s.slot}` }))))
const hazards = computed(() => pens.value.reduce((sum, f) => sum + (f.ranch.hazards?.length || 0), 0))

const canProduce = computed(() => animals.value.some(({ animal }) => animal.canProduce))
const canHarvest = computed(() => animals.value.some(({ animal }) => animal.canHarvest) || shelves.value.length > 0)
const buckets = computed(() => BUCKETS.map(bucket => ({
  ...bucket,
  seconds: state.value?.buckets?.find((b: any) => Number(b.id) === bucket.id)?.seconds ?? 0,
})))
const feedable = computed(() => animals.value.filter(({ animal }) => animal.canFeed))
const normalCanUsed = computed(() => feedable.value.every(({ animal }) => animal.limitedCanUsed))

// 只在快照仍有在途产物时补读，正常生产响应已经带回上架后的货架。
const deliveryAt = computed(() => Math.max(0, ...animals.value.map(({ animal }) => Number(animal.deliveringUntilMs) || 0)))
let lastDeliveryRead = 0
watch([deliveryAt, disabled], ([deadline, blocked], _, onCleanup) => {
  if (blocked || deadline <= lastDeliveryRead)
    return
  const timer = setTimeout(() => {
    lastDeliveryRead = deadline
    void refresh()
  }, remainingSeconds(deadline) * 1000 + 350)
  onCleanup(() => clearTimeout(timer))
}, { immediate: true })

const busyHint = computed(() => disabled.value ? (loading.value ? '正在读取牧场' : '请先完成当前牧场操作') : undefined)
const cleanHint = computed(() => busyHint.value || (hazards.value ? undefined : '栏舍暂无可清理的污物'))
const produceHint = computed(() => busyHint.value || (canProduce.value ? undefined : '当前没有可生产的动物'))
const harvestHint = computed(() => busyHint.value || (canHarvest.value ? undefined : '当前没有可收获的动物或货架产物'))
const feedHint = computed(() => {
  if (busyHint.value)
    return busyHint.value
  if (!feedable.value.length)
    return '当前没有可喂养的动物'
  if (!buckets.value.some(bucket => Number(bucket.seconds) > 0 && (bucket.id === 7004 || !normalCanUsed.value))) {
    return buckets.value.some(bucket => Number(bucket.seconds) > 0)
      ? '普通罐头已用，有机罐头不足'
      : '罐头桶可用时长不足'
  }
  return undefined
})

const summary = computed(() => [
  { key: 'harvest', label: '可收获', tone: 'ready', value: animals.value.filter(({ animal }) => animal.canHarvest).length },
  { key: 'produce', label: '可生产', tone: 'produce', value: animals.value.filter(({ animal }) => animal.canProduce).length },
  // 数的是「因缺草卡住成长」的动物只数，不是牧草库存，和下方 stock 里的「牧草」不是同一个量。
  { key: 'blocked', label: '因缺草受阻', unit: '只', tone: 'warn', value: animals.value.filter(({ animal }) => animal.grassBlocked).length },
  { key: 'clean', label: '待清理', tone: 'clean', value: hazards.value },
].map(item => ({ unit: '', ...item })))
const stock = computed(() => [
  { key: 'grass', label: '牧草', image: RANCH_IMAGE(7001), value: formatCount(state.value?.grass ?? 0) },
  ...buckets.value.map(bucket => ({ key: bucket.id, label: bucket.name, image: bucket.image, value: formatHours(bucket.seconds) })),
])

/** 倒计时已到但服务器尚未推进阶段时，显示阶段名而不是“0秒”。 */
function animalRemaining(animal: any) {
  const deadline = animal.deliveringUntilMs || animal.nextAtMs
  const seconds = deadline ? remainingSeconds(deadline) : 0
  return seconds > 0 ? formatDuration(seconds) : ''
}
function target(animal: any) {
  return { ranchId: String(animal.ranchId), animalId: Number(animal.id) }
}

const selecting = ref(false)
const selectedKeys = ref<string[]>([])
const animalKey = (animal: any) => `${animal.ranchId}:${animal.id}`
const chosen = computed(() => animals.value.map(row => row.animal).filter(animal => selectedKeys.value.includes(animalKey(animal))))
const batch = {
  feed: computed(() => chosen.value.filter(animal => animal.canFeed)),
  produce: computed(() => chosen.value.filter(animal => animal.canProduce)),
  harvest: computed(() => chosen.value.filter(animal => animal.canHarvest)),
}
const batchNormalUsed = computed(() => batch.feed.value.every(animal => animal.limitedCanUsed))

watch(animals, (rows) => {
  const remaining = new Set(rows.map(({ animal }) => animalKey(animal)))
  selectedKeys.value = selectedKeys.value.filter(key => remaining.has(key))
  if (!remaining.size)
    selecting.value = false
})

function toggleBatch() {
  if (!disabled.value && (selecting.value || animals.value.length)) {
    selecting.value = !selecting.value
    selectedKeys.value = []
  }
}

function toggleAnimal(animal: any) {
  if (disabled.value || !selecting.value)
    return
  const key = animalKey(animal)
  selectedKeys.value = selectedKeys.value.includes(key)
    ? selectedKeys.value.filter(item => item !== key)
    : [...selectedKeys.value, key]
}

function submitBatch(action: 'feed' | 'produce' | 'harvest', args: Record<string, unknown> = {}) {
  const targets = batch[action].value.map(target)
  if (!disabled.value && selecting.value && targets.length)
    return requestDirect(action, { ...args, animals: targets })
}

const quickActionProps = computed(() => ({
  buckets: buckets.value,
  normalCanUsed: normalCanUsed.value,
  cleanHint: cleanHint.value,
  feedHint: feedHint.value,
  produceHint: produceHint.value,
  harvestHint: harvestHint.value,
}))
const quickActionHandlers = {
  clean: () => requestDirect('clean'),
  feed: (bucketType: 1 | 2, produceAfterFeed: boolean) => requestDirect('feed', { all: true, bucketType, produceAfterFeed }),
  produce: () => requestDirect('produce', { all: true }),
  harvest: () => requestDirect('harvest', { all: true }),
}
</script>

<template>
  <div class="personal-panel">
    <RanchGate @retry="refresh">
      <div class="personal-panel__card farm-card rounded-2xl !p-0">
        <div class="ranch-head panel-sticky">
          <div class="ranch-heading">
            <h3 class="flex items-center gap-2 whitespace-nowrap text-lg font-bold">
              <img src="/nav-icons/ranch-pasture.svg" alt="" width="20" height="20" class="h-5 w-5 shrink-0">
              <span>动物详情</span>
              <small class="ranch-head__count">{{ animals.length }} / {{ capacity }}</small>
            </h3>
            <div v-if="!selecting" class="ranch-mobile-actions">
              <NPopover trigger="click" placement="bottom-end" :show-arrow="false">
                <template #trigger>
                  <NButton size="small" circle quaternary title="牧场操作" aria-label="牧场操作">
                    <template #icon>
                      <span class="i-carbon-overflow-menu-horizontal" />
                    </template>
                  </NButton>
                </template>
                <RanchAnimalActions class="ranch-popover-actions" v-bind="quickActionProps" v-on="quickActionHandlers" />
              </NPopover>
            </div>
            <RefreshButton icon-only title="刷新牧场" :loading="loading" :disabled="disabled" @click="refresh" />
          </div>
          <div class="ranch-actions">
            <NButton size="small" class="ranch-batch-toggle" :type="selecting ? 'default' : 'primary'" :secondary="!selecting" :disabled="disabled || !animals.length" @click="toggleBatch">
              <span class="i-carbon-checkbox-checked" aria-hidden="true" />{{ selecting ? '退出选择' : '批量操作' }}
            </NButton>
            <RanchAnimalActions v-if="!selecting" class="ranch-desktop-actions" v-bind="quickActionProps" v-on="quickActionHandlers" />
          </div>
        </div>

        <div class="ranch-summary">
          <div class="ranch-summary__states">
            <span v-for="item in summary" :key="item.key" class="ranch-state" :class="[`tone-${item.tone}`, { 'is-zero': !item.value }]">
              <i class="ranch-state__dot" aria-hidden="true" />{{ item.label }}<b>{{ item.value }}{{ item.unit }}</b>
            </span>
          </div>
          <div class="ranch-summary__stock">
            <span v-for="item in stock" :key="item.key" :title="item.label">
              <img :src="item.image" alt="">{{ item.label }}<b>{{ item.value }}</b>
            </span>
          </div>
          <p v-if="busyHint || (animals.length && feedHint)" class="w-full text-xs text-gray-500 dark:text-gray-400" role="status">
            {{ busyHint || feedHint }}
          </p>
        </div>

        <div v-if="selecting" class="ranch-selection">
          <div class="ranch-selection__controls">
            <span>已选 <b>{{ chosen.length }}</b> 只</span>
            <NButton size="small" text :disabled="disabled || chosen.length === animals.length" @click="selectedKeys = animals.map(row => animalKey(row.animal))">
              全选
            </NButton>
            <NButton size="small" text :disabled="disabled || !chosen.length" @click="selectedKeys = []">
              清空
            </NButton>
          </div>
          <div class="ranch-selection__controls">
            <RanchFeedMenu :buckets="buckets" :limited-can-used="batchNormalUsed" :disabled="disabled || !batch.feed.value.length" @feed="(bucketType, produceAfterFeed) => submitBatch('feed', { bucketType, produceAfterFeed })">
              <NButton size="small" aria-haspopup="menu" :disabled="disabled || !batch.feed.value.length">
                喂养选中
              </NButton>
            </RanchFeedMenu>
            <NButton size="small" :disabled="disabled || !batch.produce.value.length" @click="submitBatch('produce')">
              生产选中
            </NButton>
            <NButton size="small" type="primary" :disabled="disabled || !batch.harvest.value.length" @click="submitBatch('harvest')">
              收获选中
            </NButton>
          </div>
        </div>

        <div class="p-4 sm:p-5">
          <EmptyState
            v-if="!animals.length"
            icon="i-farm-paw"
            title="还没有饲养动物"
            description="在牧场商店购买幼崽，到背包里放养到窝或棚。"
          >
            <BaseButton variant="secondary" size="sm" to="/ranch/game-mall">
              去牧场商店
            </BaseButton>
          </EmptyState>
          <template v-else>
            <section v-for="group in penGroups" :key="group.type" class="ranch-pen" :aria-label="`${group.name}的动物`">
              <header class="ranch-pen__head">
                <i aria-hidden="true" /><h4>{{ group.name }}</h4><span>{{ group.count }} / {{ group.capacity }}</span>
              </header>
              <div v-if="group.animals.length" class="ranch-grid">
                <RanchAnimalCard
                  v-for="animal in group.animals"
                  :key="`${animal.ranchId}:${animal.id}`"
                  :animal="animal"
                  :remaining="animalRemaining(animal)"
                  :buckets="buckets"
                  :actionable="!selecting"
                  :selecting="selecting"
                  :selected="selectedKeys.includes(animalKey(animal))"
                  :disabled="disabled"
                  @select="toggleAnimal(animal)"
                  @produce="requestDirect('produce', target(animal))"
                  @harvest="requestDirect('harvest', target(animal))"
                  @feed="(bucketType, produceAfterFeed) => requestDirect('feed', { ...target(animal), bucketType, produceAfterFeed })"
                  @release="request('release', target(animal))"
                />
              </div>
              <p v-else class="ranch-pen__empty">
                {{ group.name }}里还没有动物，可在背包放养或到牧场商店购买幼崽。
              </p>
            </section>
          </template>

          <section v-if="shelves.length" class="ranch-shelves" aria-label="待收产物">
            <h4><span class="i-carbon-box" aria-hidden="true" />待收产物</h4>
            <div class="ranch-shelves__list">
              <template v-for="shelf in shelves" :key="shelf.key">
                <span v-for="product in shelf.products" :key="`${shelf.key}:${product.id}`" class="ranch-product" :title="`${shelf.pen} · 货架 ${shelf.slot}`">
                  <img :src="product.image" alt="">{{ product.name }}<b>×{{ formatCount(product.count) }}</b>
                </span>
              </template>
            </div>
          </section>
        </div>
      </div>
    </RanchGate>
  </div>
</template>

<style scoped>
.ranch-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 16px 20px;
  border-bottom: 1px solid var(--ui-border);
  border-radius: var(--ui-radius-card) var(--ui-radius-card) 0 0;
}

.ranch-heading,
.ranch-selection__controls {
  display: flex;
  align-items: center;
  gap: 8px;
}

.ranch-selection__controls {
  flex-wrap: wrap;
}

.ranch-mobile-actions {
  display: none;
}

.ranch-popover-actions {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
}

.ranch-selection {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 10px 20px;
  border-bottom: 1px solid var(--ui-border);
  color: var(--ui-muted);
  background: var(--ui-surface-soft);
  font-size: 13px;
}

.ranch-head__count {
  color: var(--ui-subtle);
  font-size: 13px;
  font-weight: var(--fw-500);
  font-variant-numeric: tabular-nums;
}

.ranch-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.ranch-actions :deep(.n-button__content) {
  gap: 4px;
}

.ranch-summary {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px 16px;
  padding: 12px 20px;
  border-bottom: 1px solid var(--ui-border);
  font-size: 13px;
}

.ranch-summary__states {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.ranch-state {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 3px 10px 3px 9px;
  border: 1px solid var(--ui-border);
  border-radius: 999px;
  color: var(--ui-muted);
  background: var(--ui-surface-soft);
  font-variant-numeric: tabular-nums;
}

.ranch-state__dot {
  width: 7px;
  height: 7px;
  flex: none;
  border-radius: 50%;
  background: var(--ui-subtle);
}

.ranch-state.tone-ready .ranch-state__dot {
  background: var(--ui-primary-fill);
}

.ranch-state.tone-produce .ranch-state__dot {
  background: #2f9e8f;
}

.ranch-state.tone-warn .ranch-state__dot {
  background: #d9822b;
}

.ranch-state.tone-clean .ranch-state__dot {
  background: #6f8695;
}

.ranch-state b {
  margin-left: 2px;
  color: var(--ui-ink);
  font-weight: var(--fw-650);
}

.ranch-state.is-zero {
  opacity: 0.65;
}

.ranch-summary__stock {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 16px;
  color: var(--ui-muted);
}

.ranch-summary__stock > span {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-variant-numeric: tabular-nums;
}

.ranch-summary__stock img {
  width: 16px;
  height: 16px;
  object-fit: contain;
}

.ranch-summary__stock b {
  margin-left: 2px;
  color: var(--ui-ink);
  font-weight: var(--fw-650);
}

.ranch-pen + .ranch-pen {
  margin-top: 18px;
}

/* 分组标题：与图鉴分组同一种色标 + 名称 + 计数。 */
.ranch-pen__head {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 10px;
}

.ranch-pen__head > i {
  width: 3px;
  height: 14px;
  flex: none;
  border-radius: 2px;
  background: var(--ui-primary);
}

.ranch-pen__head h4 {
  margin: 0;
  color: var(--ui-ink);
  font-size: 14px;
  font-weight: var(--fw-650);
}

.ranch-pen__head span {
  color: var(--ui-subtle);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}

.ranch-pen__empty {
  margin: 0;
  padding: 14px;
  border: 1px dashed var(--ui-border-strong);
  border-radius: 12px;
  color: var(--ui-subtle);
  font-size: 12px;
}

.ranch-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(132px, 1fr));
  gap: 12px;
}

.ranch-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  padding: 36px 16px;
  color: var(--ui-muted);
  text-align: center;
}

.ranch-empty > span {
  margin-bottom: 4px;
  color: var(--ui-subtle);
  font-size: 30px;
}

.ranch-empty strong {
  color: var(--ui-ink);
  font-size: 15px;
}

.ranch-empty p {
  margin: 0 0 8px;
  font-size: 13px;
}

.ranch-shelves {
  margin-top: 18px;
  padding-top: 16px;
  border-top: 1px dashed var(--ui-border-strong);
}

.ranch-shelves h4 {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 0 0 10px;
  color: var(--ui-ink);
  font-size: 14px;
  font-weight: var(--fw-650);
}

.ranch-shelves__list {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.ranch-product {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 12px 4px 4px;
  border-radius: 10px;
  color: var(--ui-muted);
  background: var(--ui-surface-soft);
  font-size: 13px;
}

.ranch-product img {
  width: 28px;
  height: 28px;
  object-fit: contain;
}

.ranch-product b {
  color: var(--ui-ink);
  font-variant-numeric: tabular-nums;
}

@media (max-width: 639px) {
  .ranch-head,
  .ranch-summary {
    padding-inline: 16px;
  }

  .ranch-grid {
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 8px;
  }
}

@media (max-width: 479px) {
  .ranch-head {
    gap: 6px;
  }

  .ranch-heading {
    gap: 4px;
  }

  .ranch-heading h3 {
    font-size: 16px;
  }

  .ranch-mobile-actions {
    display: flex;
  }

  .ranch-head .ranch-desktop-actions {
    display: none;
  }

  .ranch-batch-toggle {
    min-height: 28px;
    padding-inline: 8px;
    font-size: 12px;
  }

  .ranch-selection {
    padding-inline: 16px;
  }
}

@media (max-width: 400px) {
  .ranch-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
</style>
