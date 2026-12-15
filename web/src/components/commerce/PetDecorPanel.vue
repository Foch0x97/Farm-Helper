<script setup lang="ts">
import { NTab } from 'naive-ui/es/tabs'
import { computed, shallowRef, watch } from 'vue'
import ConfirmModal from '@/components/ConfirmModal.vue'
import PageTabs from '@/components/PageTabs.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import { useAccountResource } from '@/composables/useAccountResource'
import { useToastStore } from '@/stores/toast'
import { formatPurchaseToast } from '@/utils/reward-toast'

interface PetDecorBuyRequest {
  title: string
  message: string
  body: Record<string, any>
  itemName: string
  price: number
  currencyName: string
}

const { accountId, data, loading, error, busy, load, act } = useAccountResource<Record<string, any>>('/api/pet-decor')
const toast = useToastStore()

const sectionTab = shallowRef<'shop' | 'fashion'>('shop')
const pending = shallowRef<PetDecorBuyRequest | null>(null)

watch(accountId, () => {
  pending.value = null
})

const skins = computed<any[]>(() => Array.isArray(data.value?.skins) ? data.value.skins : [])
const fashion = computed<any[]>(() => Array.isArray(data.value?.fashion) ? data.value.fashion : [])

function rarityStars(rarity: number): string {
  const count = Math.max(0, Math.min(5, Number(rarity) || 0))
  return count > 0 ? '★'.repeat(count) : ''
}

function queueBuy(item: any) {
  const currencyName = item.currency?.name || '货币'
  pending.value = {
    title: `购买宠物装扮「${item.name}」`,
    message: `确认花费 ${Number(item.price || 0).toLocaleString('zh-CN')} ${currencyName}购买该宠物装扮吗？执行前将核对商店最新价格。`,
    body: {
      shopId: data.value?.shopId || 3,
      goodsId: item.goodsId || item.id,
      price: item.price,
      count: 1,
    },
    itemName: item.name,
    price: Number(item.price || 0),
    currencyName,
  }
}

async function confirmBuy() {
  const request = pending.value
  if (!request)
    return
  try {
    const result = await act('/api/shop-buy', request.body)
    if (pending.value !== request)
      return
    const gained = Array.isArray(result?.getItems) && result.getItems.length
      ? result.getItems
      : [{ name: request.itemName, count: 1 }]
    const cost = Array.isArray(result?.costItems) && result.costItems.length
      ? result.costItems
      : request.price > 0
        ? [{ name: request.currencyName, count: request.price }]
        : null
    toast.success(formatPurchaseToast(gained, { cost }))
    pending.value = null
  }
  catch { /* Keep panel error alert visible. */ }
}
</script>

<template>
  <section class="feature-surface pet-decor-panel" aria-label="宠物装扮">
    <header class="feature-heading">
      <div>
        <h2>宠物装扮</h2>
        <p>浏览宠物商店在售皮肤与限时活动时装，价格与持有状态实时同步游戏商店。</p>
      </div>
      <div class="feature-actions">
        <BaseButton variant="secondary" :loading="loading" :disabled="busy" @click="load">
          刷新
        </BaseButton>
      </div>
    </header>

    <p v-if="error" role="alert" class="feature-error">
      {{ error }}
    </p>

    <PageTabs v-model:value="sectionTab" compact inline aria-label="宠物装扮分类">
      <NTab name="shop">
        在售装扮 ({{ skins.length }})
      </NTab>
      <NTab name="fashion">
        活动时装 ({{ fashion.length }})
      </NTab>
    </PageTabs>

    <div v-if="loading && !data" class="feature-muted" role="status" aria-live="polite">
      正在读取宠物装扮数据…
    </div>

    <template v-else-if="data">
      <div v-if="sectionTab === 'shop'">
        <p v-if="!skins.length" class="feature-muted">
          宠物商店当前没有在售的宠物装扮。
        </p>
        <div v-else class="pet-decor-grid">
          <article
            v-for="item in skins"
            :key="item.id"
            class="pet-decor-card"
            :style="item.rarityColor ? { '--decor-accent': item.rarityColor } : undefined"
          >
            <div class="pet-decor-card__thumb">
              <img v-if="item.image" :src="item.image" :alt="item.name" width="56" height="56" loading="lazy">
              <span v-else class="i-carbon-favorite text-2xl opacity-45" aria-hidden="true" />
            </div>
            <div class="pet-decor-card__body">
              <div class="pet-decor-card__head">
                <strong class="pet-decor-card__name" :title="item.name">{{ item.name }}</strong>
                <span v-if="item.owned" class="pet-decor-pill pet-decor-pill--active">已拥有</span>
                <span v-else-if="!item.unlocked" class="pet-decor-pill">未解锁</span>
              </div>
              <p v-if="rarityStars(item.rarity)" class="pet-decor-card__stars" :aria-label="`品质 ${item.rarity} 星`">
                {{ rarityStars(item.rarity) }}
              </p>
              <p class="pet-decor-card__price">
                <img v-if="item.currency?.image" :src="item.currency.image" alt="" width="16" height="16" loading="lazy">
                <span>{{ Number(item.price || 0).toLocaleString('zh-CN') }} {{ item.currency?.name || '' }}</span>
                <del v-if="item.originalPrice > item.price" class="pet-decor-card__orig">{{ Number(item.originalPrice).toLocaleString('zh-CN') }}</del>
              </p>
            </div>
            <div class="pet-decor-card__foot">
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

      <div v-else>
        <p v-if="!fashion.length" class="feature-muted">
          暂无活动限定宠物时装记录。
        </p>
        <div v-else class="pet-decor-grid">
          <article
            v-for="item in fashion"
            :key="item.itemId"
            class="pet-decor-card"
            :style="item.rarityColor ? { '--decor-accent': item.rarityColor } : undefined"
          >
            <div class="pet-decor-card__thumb">
              <img v-if="item.image" :src="item.image" :alt="item.name" width="56" height="56" loading="lazy">
              <span v-else class="i-carbon-favorite text-2xl opacity-45" aria-hidden="true" />
            </div>
            <div class="pet-decor-card__body">
              <div class="pet-decor-card__head">
                <strong class="pet-decor-card__name" :title="item.name">{{ item.name }}</strong>
                <span v-if="item.acquire || item.source" class="pet-decor-pill">{{ item.source || item.acquire }}</span>
              </div>
              <p v-if="rarityStars(item.rarity)" class="pet-decor-card__stars" :aria-label="`品质 ${item.rarity} 星`">
                {{ rarityStars(item.rarity) }}
              </p>
              <p v-if="item.desc" class="pet-decor-card__desc">
                {{ item.desc }}
              </p>
            </div>
          </article>
        </div>
      </div>
    </template>

    <ConfirmModal
      :show="!!pending"
      :title="pending?.title"
      :message="pending?.message"
      :loading="busy"
      @cancel="pending = null"
      @confirm="confirmBuy"
    />
  </section>
</template>

<style scoped>
.pet-decor-panel {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.pet-decor-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 240px), 1fr));
  gap: 12px;
}

.pet-decor-card {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-width: 0;
  padding: 14px;
  border: 1px solid var(--ui-border);
  border-top: 3px solid var(--decor-accent, var(--ui-border));
  border-radius: 12px;
  background: var(--ui-surface-solid);
  transition:
    border-color 0.16s ease,
    box-shadow 0.16s ease;
}

.pet-decor-card__thumb {
  width: 64px;
  height: 64px;
  display: grid;
  place-items: center;
  border-radius: 10px;
  background: var(--ui-bg-soft);
  border: 1px solid var(--ui-border);
  overflow: hidden;
}

.pet-decor-card__thumb img {
  width: 56px;
  height: 56px;
  object-fit: contain;
}

.pet-decor-card__body {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
  flex: 1;
}

.pet-decor-card__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-width: 0;
}

.pet-decor-card__name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 14px;
  font-weight: 600;
  color: var(--ui-ink);
}

.pet-decor-pill {
  flex: none;
  padding: 2px 7px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 600;
  color: var(--ui-muted);
  background: var(--ui-bg-soft);
}

.pet-decor-pill--active {
  color: var(--ui-primary);
  background: var(--ui-primary-soft);
}

.pet-decor-card__stars {
  font-size: 12px;
  letter-spacing: 1px;
  color: var(--decor-accent, #d97706);
  font-variant-numeric: tabular-nums;
}

.pet-decor-card__price {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
  font-weight: 600;
  color: var(--ui-ink);
  font-variant-numeric: tabular-nums;
}

.pet-decor-card__orig {
  font-size: 12px;
  font-weight: 400;
  color: var(--ui-muted);
}

.pet-decor-card__desc {
  font-size: 12px;
  line-height: 1.55;
  color: var(--ui-muted);
}

.pet-decor-card__foot {
  display: flex;
  justify-content: flex-end;
  padding-top: 4px;
}

@media (prefers-reduced-motion: reduce) {
  .pet-decor-card {
    transition: none;
  }
}
</style>
