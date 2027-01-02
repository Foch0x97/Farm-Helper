<script setup lang="ts">
import { computed, shallowRef, watch } from 'vue'
import ConfirmModal from '@/components/ConfirmModal.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import RefreshButton from '@/components/ui/RefreshButton.vue'
import { useAccountResource } from '@/composables/useAccountResource'
import { useToastStore } from '@/stores/toast'
import { formatPurchaseToast } from '@/utils/reward-toast'

interface DecorPendingAction {
  kind: 'equip' | 'buy'
  title: string
  message: string
  path: string
  body: Record<string, any>
  itemName: string
  price?: number
  currencyName?: string
}

const { accountId, data, loading, error, busy, load, act } = useAccountResource<Record<string, any>>('/api/decor-state')
const toast = useToastStore()

const sectionTab = shallowRef<'owned' | 'shop' | 'activity'>('owned')
const pending = shallowRef<DecorPendingAction | null>(null)

watch(accountId, () => {
  pending.value = null
})

const slotGroups = computed<Array<{ slotType: string, label: string, items: any[] }>>(() => {
  const slots = data.value?.slots || {}
  return Object.entries(slots)
    .map(([slotType, items]) => {
      const list = Array.isArray(items) ? items : []
      return {
        slotType,
        label: String(list[0]?.slotLabel || `槽位 ${slotType}`),
        items: list,
      }
    })
    .filter(group => group.items.length > 0)
    .sort((a, b) => Number(a.slotType) - Number(b.slotType))
})

const shopItems = computed<any[]>(() => Array.isArray(data.value?.shopDecor) ? data.value.shopDecor : [])
const activityGroups = computed<Array<{ name: string, items: any[] }>>(() => {
  const raw = data.value?.activityGroups || {}
  return Object.entries(raw)
    .map(([name, items]) => ({ name, items: Array.isArray(items) ? items : [] }))
    .filter(group => group.items.length > 0)
})

function rarityStars(rarity: number): string {
  const count = Math.max(0, Math.min(5, Number(rarity) || 0))
  return count > 0 ? '★'.repeat(count) : ''
}

function queueEquip(item: any) {
  pending.value = {
    kind: 'equip',
    title: `装备「${item.name}」`,
    message: `将在「${item.slotLabel || `槽位 ${item.slotType}`}」切换为该场景装扮。`,
    path: '/api/decor-equip',
    body: { skinId: item.skinId, slotType: item.slotType },
    itemName: item.name,
  }
}

function queueBuy(item: any) {
  const currencyName = item.currency?.name || '货币'
  pending.value = {
    kind: 'buy',
    title: `购买「${item.name}」`,
    message: `确认花费 ${Number(item.price || 0).toLocaleString('zh-CN')} ${currencyName}购买该场景装扮吗？执行前将核对最新价格。`,
    path: '/api/shop-buy',
    body: {
      shopId: item.shopId || data.value?.shopId || 4,
      goodsId: item.goodsId,
      price: item.price,
      count: 1,
    },
    itemName: item.name,
    price: Number(item.price || 0),
    currencyName,
  }
}

async function confirmAction() {
  const request = pending.value
  if (!request)
    return
  try {
    const result = await act(request.path, request.body)
    if (pending.value !== request)
      return
    if (request.kind === 'equip') {
      toast.success(`已装备场景装扮「${result?.name || request.itemName}」`)
    }
    else {
      const gained = Array.isArray(result?.getItems) && result.getItems.length
        ? result.getItems
        : [{ name: request.itemName, count: 1 }]
      const cost = Array.isArray(result?.costItems) && result.costItems.length
        ? result.costItems
        : request.price
          ? [{ name: request.currencyName || '', count: request.price }]
          : null
      toast.success(formatPurchaseToast(gained, { cost }))
    }
    pending.value = null
  }
  catch { /* Error remains visible in panel alert. */ }
}
</script>

<template>
  <section class="farm-card shop-panel decor-panel" aria-label="场景装扮">
    <header class="shop-panel__head">
      <div class="shop-panel__title">
        <h3>场景装扮</h3>
        <p class="shop-muted">
          管理已拥有、商店在售及活动限定的农场场景装扮
        </p>
      </div>
      <div class="shop-panel__end">
        <RefreshButton icon-only title="刷新场景装扮" :loading="loading" :disabled="busy" @click="load" />
      </div>
    </header>

    <div class="shop-toolbar">
      <div v-liquid-pill="'999px'" class="segmented-pill" role="tablist" aria-label="场景装扮分类">
        <button type="button" role="tab" :aria-selected="sectionTab === 'owned'" :class="{ 'is-active': sectionTab === 'owned' }" @click="sectionTab = 'owned'">
          <span>已拥有 ({{ data?.owned?.length ?? 0 }})</span>
        </button>
        <button type="button" role="tab" :aria-selected="sectionTab === 'shop'" :class="{ 'is-active': sectionTab === 'shop' }" @click="sectionTab = 'shop'">
          <span>装扮商店 ({{ shopItems.length }})</span>
        </button>
        <button type="button" role="tab" :aria-selected="sectionTab === 'activity'" :class="{ 'is-active': sectionTab === 'activity' }" @click="sectionTab = 'activity'">
          <span>活动限定 ({{ data?.activityDecor?.length ?? 0 }})</span>
        </button>
      </div>
    </div>

    <p v-if="error" role="alert" class="feature-error">
      {{ error }}
    </p>

    <div v-if="loading && !data" class="feature-muted" role="status" aria-live="polite">
      正在读取场景装扮数据…
    </div>

    <template v-else-if="data">
      <div v-if="sectionTab === 'owned'" class="decor-sections">
        <p v-if="!slotGroups.length" class="feature-muted">
          当前暂无已拥有的场景装扮。
        </p>
        <section v-for="group in slotGroups" :key="group.slotType" class="decor-group">
          <h3 class="decor-group__title">
            {{ group.label }}
            <span class="decor-group__count">{{ group.items.length }} 件</span>
          </h3>
          <div class="decor-grid">
            <article
              v-for="item in group.items"
              :key="`${item.slotType}-${item.skinId}`"
              class="decor-card"
              :class="{ 'is-equipped': item.equipped }"
              :style="item.rarityColor ? { '--decor-accent': item.rarityColor } : undefined"
            >
              <div class="decor-card__thumb">
                <img v-if="item.image" :src="item.image" :alt="item.name" width="56" height="56" loading="lazy">
                <span v-else class="i-carbon-paint-brush text-2xl opacity-45" aria-hidden="true" />
              </div>
              <div class="decor-card__body">
                <div class="decor-card__head">
                  <strong class="decor-card__name" :title="item.name">{{ item.name }}</strong>
                  <span v-if="item.equipped" class="decor-pill decor-pill--active">已装备</span>
                  <span v-else-if="item.isNew" class="decor-pill decor-pill--new">新获得</span>
                </div>
                <p v-if="rarityStars(item.rarity)" class="decor-card__stars" :aria-label="`品质 ${item.rarity} 星`">
                  {{ rarityStars(item.rarity) }}
                </p>
              </div>
              <div class="decor-card__foot">
                <BaseButton
                  size="sm"
                  :variant="item.equipped ? 'secondary' : 'primary'"
                  :disabled="busy || item.equipped"
                  @click="queueEquip(item)"
                >
                  {{ item.equipped ? '当前使用中' : '切换装备' }}
                </BaseButton>
              </div>
            </article>
          </div>
        </section>
      </div>

      <div v-else-if="sectionTab === 'shop'" class="decor-sections">
        <p v-if="!shopItems.length" class="feature-muted">
          道具商店当前没有在售的场景装扮。
        </p>
        <div v-else class="decor-grid">
          <article
            v-for="item in shopItems"
            :key="item.goodsId"
            class="decor-card"
            :style="item.rarityColor ? { '--decor-accent': item.rarityColor } : undefined"
          >
            <div class="decor-card__thumb">
              <img v-if="item.image" :src="item.image" :alt="item.name" width="56" height="56" loading="lazy">
              <span v-else class="i-carbon-paint-brush text-2xl opacity-45" aria-hidden="true" />
            </div>
            <div class="decor-card__body">
              <div class="decor-card__head">
                <strong class="decor-card__name" :title="item.name">{{ item.name }}</strong>
                <span v-if="item.owned" class="decor-pill decor-pill--active">已拥有</span>
                <span v-else-if="!item.unlocked" class="decor-pill">未解锁</span>
              </div>
              <p v-if="rarityStars(item.rarity)" class="decor-card__stars" :aria-label="`品质 ${item.rarity} 星`">
                {{ rarityStars(item.rarity) }}
              </p>
              <p class="decor-card__price">
                <img v-if="item.currency?.image" :src="item.currency.image" alt="" width="16" height="16" loading="lazy">
                <span>{{ Number(item.price || 0).toLocaleString('zh-CN') }} {{ item.currency?.name || '' }}</span>
                <del v-if="item.originalPrice > item.price" class="decor-card__orig">{{ Number(item.originalPrice).toLocaleString('zh-CN') }}</del>
              </p>
            </div>
            <div class="decor-card__foot">
              <BaseButton
                size="sm"
                :variant="item.owned ? 'secondary' : 'primary'"
                :disabled="busy || item.owned || !item.unlocked"
                @click="queueBuy(item)"
              >
                {{ item.owned ? '已拥有' : item.unlocked ? '购买装扮' : '暂未解锁' }}
              </BaseButton>
            </div>
          </article>
        </div>
      </div>

      <div v-else class="decor-sections">
        <p v-if="!activityGroups.length" class="feature-muted">
          暂无活动限定场景装扮记录。
        </p>
        <section v-for="group in activityGroups" :key="group.name" class="decor-group">
          <h3 class="decor-group__title">
            {{ group.name }}
            <span class="decor-group__count">{{ group.items.length }} 件</span>
          </h3>
          <div class="decor-grid">
            <article
              v-for="item in group.items"
              :key="item.itemId"
              class="decor-card"
              :class="{ 'is-equipped': item.equipped }"
              :style="item.rarityColor ? { '--decor-accent': item.rarityColor } : undefined"
            >
              <div class="decor-card__thumb">
                <img v-if="item.image" :src="item.image" :alt="item.name" width="56" height="56" loading="lazy">
                <span v-else class="i-carbon-paint-brush text-2xl opacity-45" aria-hidden="true" />
              </div>
              <div class="decor-card__body">
                <div class="decor-card__head">
                  <strong class="decor-card__name" :title="item.name">{{ item.name }}</strong>
                  <span v-if="item.equipped" class="decor-pill decor-pill--active">已装备</span>
                  <span v-else-if="item.owned" class="decor-pill decor-pill--active">已拥有</span>
                  <span v-else-if="item.acquire" class="decor-pill">{{ item.acquire }}</span>
                </div>
                <p v-if="rarityStars(item.rarity)" class="decor-card__stars" :aria-label="`品质 ${item.rarity} 星`">
                  {{ rarityStars(item.rarity) }}
                </p>
                <p v-if="item.desc" class="decor-card__desc">
                  {{ item.desc }}
                </p>
              </div>
            </article>
          </div>
        </section>
      </div>
    </template>

    <ConfirmModal
      :show="!!pending"
      :title="pending?.title"
      :message="pending?.message"
      :loading="busy"
      @cancel="pending = null"
      @confirm="confirmAction"
    />
  </section>
</template>

<style scoped>
.decor-panel {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.decor-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 12px;
}

.decor-sections {
  display: flex;
  flex-direction: column;
  gap: 20px;
}

.decor-group {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.decor-group__title {
  display: flex;
  align-items: baseline;
  gap: 8px;
  font-size: 14px;
  font-weight: 600;
  color: var(--ui-ink);
}

.decor-group__count {
  font-size: 12px;
  font-weight: 400;
  color: var(--ui-muted);
  font-variant-numeric: tabular-nums;
}

.decor-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 240px), 1fr));
  gap: 12px;
}

.decor-card {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-width: 0;
  padding: 14px;
  border: 1px solid var(--glass-border);
  border-top: 3px solid var(--decor-accent, var(--glass-border));
  border-radius: 14px;
  background: var(--ui-surface-soft);
  transition:
    border-color 0.16s ease,
    box-shadow 0.16s ease;
}

.decor-card.is-equipped {
  border-color: color-mix(in srgb, var(--ui-primary) 50%, var(--ui-border));
  border-top-color: var(--ui-primary);
}

.decor-card__thumb {
  width: 64px;
  height: 64px;
  display: grid;
  place-items: center;
  border-radius: 10px;
  background: var(--ui-bg-soft);
  border: 1px solid var(--ui-border);
  overflow: hidden;
}

.decor-card__thumb img {
  width: 56px;
  height: 56px;
  object-fit: contain;
}

.decor-card__body {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
  flex: 1;
}

.decor-card__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-width: 0;
}

.decor-card__name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 14px;
  font-weight: 600;
  color: var(--ui-ink);
}

.decor-pill {
  flex: none;
  padding: 2px 7px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 600;
  color: var(--ui-muted);
  background: var(--ui-bg-soft);
}

.decor-pill--active {
  color: var(--ui-primary);
  background: var(--ui-primary-soft);
}

.decor-pill--new {
  color: #b45309;
  background: rgba(245, 158, 11, 0.16);
}

.decor-card__stars {
  font-size: 12px;
  letter-spacing: 1px;
  color: var(--decor-accent, #d97706);
  font-variant-numeric: tabular-nums;
}

.decor-card__price {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
  font-weight: 600;
  color: var(--ui-ink);
  font-variant-numeric: tabular-nums;
}

.decor-card__orig {
  font-size: 12px;
  font-weight: 400;
  color: var(--ui-muted);
}

.decor-card__desc {
  font-size: 12px;
  line-height: 1.55;
  color: var(--ui-muted);
}

.decor-card__foot {
  display: flex;
  justify-content: flex-end;
  padding-top: 4px;
}

@media (prefers-reduced-motion: reduce) {
  .decor-card {
    transition: none;
  }
}
</style>
