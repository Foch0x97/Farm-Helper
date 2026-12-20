<script setup lang="ts">
import { NCard } from 'naive-ui/es/card'
import { NModal } from 'naive-ui/es/modal'
import { NTab } from 'naive-ui/es/tabs'
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import api, { getApiErrorMessage } from '@/api'
import PageTabs from '@/components/PageTabs.vue'
import TravelMemoryCard from '@/components/TravelMemoryCard.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import { travelAsset } from '@/utils/travel-assets'
import { cardOrderReason, holderRequestReason } from '@/utils/travel-cards'

interface TravelActionRequest {
  action: string
  label: string
  body?: Record<string, any>
  meta?: Record<string, any>
}

const props = defineProps<{
  travel: any
  accountId: string
  busy: boolean
  view: 'map' | 'memories'
}>()
const emit = defineEmits<{ action: [value: TravelActionRequest] }>()

const route = useRoute()
const router = useRouter()
const memoryTab = computed({
  get: () => {
    const raw = String(route.query.albumTab || '')
    if (raw === 'collections' || raw === 'inbox')
      return raw
    return 'postcards'
  },
  set: (albumTab: string) => { void router.replace({ query: { ...route.query, albumTab }, hash: route.hash }) },
})

const collectionsOwned = computed(() => (props.travel.collections || []).filter((item: any) => Number(item.count) > 0).length)
const newCardIds = computed<string[]>(() => (props.travel.collection?.cards || []).filter((card: any) => card.isNew).map((card: any) => String(card.id)))
const inboxRows = computed<any[]>(() => props.travel.cardInbox || [])
const sentFriends = computed<any[]>(() => props.travel.invites?.sent || [])

const socialModal = ref<{ mode: 'request' | 'gift', card: any } | null>(null)
const holders = ref<Array<{ uid: string, name?: string, count: number, tradeable?: boolean }>>([])
const holdersLoading = ref(false)
const holdersError = ref('')
const manualUid = ref('')
let socialRevision = 0
watch(() => props.accountId, () => {
  socialRevision++
  socialModal.value = null
  holders.value = []
  holdersError.value = ''
  holdersLoading.value = false
}, { flush: 'sync' })
const ownedHolders = computed(() => holders.value.filter(holder => Number(holder.count) > 0))
const socialReason = computed(() => socialModal.value
  ? cardOrderReason(socialModal.value.mode, socialModal.value.card, props.travel.cardQuota)
  : '')

function unlock(card: any) {
  emit('action', {
    action: 'card/unlock',
    label: `消耗 ${card.cost} 个碎片解锁「${card.name}」`,
    body: { cardId: card.id },
    meta: { cardName: card.name, cost: card.cost },
  })
}

function claimMilestone(row: any) {
  const rewardId = Number(row?.target || row?.id || 0)
  if (rewardId <= 0)
    return
  emit('action', {
    action: 'album/claim',
    label: `领取 ${row.target} 张集卡进度奖励`,
    body: { rewardId },
    meta: {
      target: row.target,
      itemName: row.item?.name || '',
      itemCount: Number(row.item?.count || 0),
    },
  })
}

function upgradeCulturalCollection(item: any) {
  const starLevel = Number(item.starLevel || 0)
  const isUpgrade = starLevel > 0
  emit('action', {
    action: 'collection/upgrade',
    label: `${isUpgrade ? '升星' : '激活'}文创藏品「${item.name}」`,
    body: {
      collectionId: Number(item.id),
      expectedStarLevel: starLevel,
      expectedCosts: (item.nextStarCosts || []).map((cost: any) => ({
        itemId: Number(cost.itemId),
        count: Number(cost.count),
      })),
    },
    meta: { name: item.name, mode: isUpgrade ? 'upgrade' : 'activate' },
  })
}

function toggleDisplayCulturalCollection(item: any) {
  const nextDisplayed = !item.displayed
  emit('action', {
    action: 'collection/display',
    label: nextDisplayed ? `将「${item.name}」设为场景展示` : `取消「${item.name}」场景展示`,
    body: {
      collectionId: Number(item.id),
      displayed: nextDisplayed,
      expectedDisplayItemId: String(props.travel.collectionDisplayItemId || '0'),
    },
    meta: { name: item.name },
  })
}

async function openSocial(mode: 'request' | 'gift', card: any) {
  if (cardOrderReason(mode, card, props.travel.cardQuota))
    return
  const revision = ++socialRevision
  socialModal.value = { mode, card }
  manualUid.value = ''
  holders.value = []
  holdersError.value = ''
  if (mode === 'request' && props.accountId) {
    holdersLoading.value = true
    try {
      const { data } = await api.get('/api/activity-center/travel/card/holders', {
        params: { cardId: card.id },
        headers: { 'x-account-id': props.accountId },
        skipErrorToast: true,
      } as any)
      if (!data?.ok)
        throw new Error(getApiErrorMessage(data, '查询好友持卡失败'))
      if (revision === socialRevision)
        holders.value = Array.isArray(data.data) ? data.data : []
    }
    catch (cause) {
      if (revision === socialRevision)
        holdersError.value = getApiErrorMessage(cause, '查询好友持卡失败')
    }
    finally {
      if (revision === socialRevision)
        holdersLoading.value = false
    }
  }
}

function submitCardOrder(uid: string, nickname?: string) {
  const modal = socialModal.value
  const cleanUid = String(uid || '').trim()
  if (!modal || !/^[1-9]\d{4,19}$/.test(cleanUid) || socialReason.value)
    return
  const holder = holders.value.find(row => row.uid === cleanUid)
  if (modal.mode === 'request' && holder && holderRequestReason(holder))
    return
  const isGift = modal.mode === 'gift'
  emit('action', {
    action: isGift ? 'card/gift' : 'card/request',
    label: `${isGift ? '赠送' : '索要'}明信片「${modal.card.name}」（好友 ${nickname || cleanUid}）`,
    body: { uid: cleanUid, cardId: modal.card.id },
    meta: { cardName: modal.card.name, friendName: nickname || cleanUid },
  })
  socialModal.value = null
}

function cityCollections(cityName: string) {
  return (props.travel.collections || []).filter((item: any) => item.city === cityName)
}

function cityMetaText(city: any) {
  const status = city.discovered
    ? (city.visits > 0 ? `已到访 ${city.visits} 次` : '已发现')
    : '尚未发现'
  const cardTotal = city.totalCount ?? city.total ?? city.cards?.length ?? 0
  if (cardTotal > 0) {
    const ownedCards = city.cards?.filter((card: any) => card.owned).length ?? 0
    return `${status} · ${ownedCards} / ${cardTotal} 张明信片`
  }
  const cols = cityCollections(city.name)
  if (cols.length > 0) {
    const ownedCols = cols.filter((item: any) => Number(item.count || 0) > 0 || item.activated).length
    return `${status} · 已收集 ${ownedCols} / ${cols.length} 件文创藏品`
  }
  return status
}
</script>

<template>
  <section v-if="view === 'memories'" class="travel-album" aria-label="旅行纪念">
    <header class="album-toolbar">
      <PageTabs v-model:value="memoryTab" compact inline aria-label="旅行纪念分类">
        <NTab name="postcards">
          <span class="inline-flex items-center gap-2"><span class="i-carbon-image" aria-hidden="true" />明信片册</span>
        </NTab>
        <NTab name="collections">
          <span class="inline-flex items-center gap-2"><span class="i-carbon-gift" aria-hidden="true" />文创藏品</span>
        </NTab>
        <NTab name="inbox">
          <span class="inline-flex items-center gap-2">
            <span class="i-carbon-email" aria-hidden="true" />明信片收件箱
            <span v-if="inboxRows.length" class="album-badge">{{ inboxRows.length }}</span>
          </span>
        </NTab>
      </PageTabs>
      <div class="album-summary" aria-live="polite">
        <span v-if="memoryTab === 'postcards'">已收藏 <b>{{ travel.collection?.owned ?? '未获取' }}</b> / {{ travel.collection?.total ?? '未获取' }}</span>
        <span v-else-if="memoryTab === 'collections'">已收集 <b>{{ collectionsOwned }}</b> / {{ travel.collections?.length ?? 0 }}</span>
        <span v-else>待处理消息 <b>{{ inboxRows.length }}</b></span>
        <span v-if="memoryTab === 'postcards'" class="album-currency">
          <img v-if="travelAsset(travel.cardChip?.image)" :src="travelAsset(travel.cardChip.image)" alt="" width="20" height="20">
          卡牌碎片 <b>{{ travel.cardChip?.count ?? '未获取' }}</b>
        </span>
        <span v-if="travel.cardQuota">
          今日额度：赠送 <b>{{ travel.cardQuota.giveLeft }}</b> · 索要 <b>{{ travel.cardQuota.askLeft }}</b>
        </span>
        <BaseButton
          v-if="memoryTab === 'postcards' && newCardIds.length"
          size="sm"
          variant="secondary"
          :disabled="busy"
          @click="emit('action', { action: 'card/mark-read', label: `将 ${newCardIds.length} 张新明信片标为已读`, body: { ids: newCardIds } })"
        >
          标记已读 ({{ newCardIds.length }})
        </BaseButton>
      </div>
    </header>

    <template v-if="memoryTab === 'postcards'">
      <div v-if="travel.collection?.rewards?.length" class="album-milestones" aria-label="集卡进度奖励">
        <div
          v-for="row in travel.collection.rewards"
          :key="row.target"
          class="album-milestone"
          :class="{
            'is-claimed': row.claimed || row.state === 'claimed',
            'is-reached': !row.claimed && row.state === 'claimable',
          }"
        >
          <b>{{ row.target }} 张</b>
          <span>{{ row.item?.name || `道具 ${row.item?.id}` }} ×{{ row.item?.count }}</span>
          <span v-if="row.claimed || row.state === 'claimed'" class="album-milestone__status">已领取</span>
          <BaseButton
            v-else-if="row.state === 'claimable' && Number(row.id) > 0"
            size="sm"
            :disabled="busy"
            @click="claimMilestone(row)"
          >
            领取
          </BaseButton>
          <span v-else class="album-milestone__status">未达标</span>
        </div>
      </div>
      <div class="travel-album-grid" aria-label="明信片册">
        <TravelMemoryCard
          v-for="card in travel.collection?.cards || []"
          :key="card.id"
          :name="card.name"
          :image="travelAsset(card.image)"
          :subtitle="`${card.city} · ${card.star} 星 · 持有 ${Number(card.count || 0)} 张`"
          :description="card.desc"
          :status="card.isNew ? '新收录' : card.owned ? '已收藏' : '未收藏'"
          :action-label="card.owned ? undefined : card.cost ? `${card.cost} 碎片解锁` : '暂不可解锁'"
          :disabled="busy || card.owned || !card.canExchange || !card.cost || travel.cardChip?.count == null || travel.cardChip.count < card.cost"
          @activate="unlock(card)"
        >
          <template v-if="!card.owned || (card.owned && Number(card.count || 0) > 1)" #actions>
            <BaseButton
              v-if="!card.owned"
              block
              size="sm"
              variant="secondary"
              :disabled="busy || !!cardOrderReason('request', card, travel.cardQuota)"
              :title="cardOrderReason('request', card, travel.cardQuota)"
              @click="openSocial('request', card)"
            >
              向好友索要
            </BaseButton>
            <BaseButton
              v-if="card.owned && Number(card.count || 0) > 1"
              block
              size="sm"
              variant="secondary"
              :disabled="busy || !!cardOrderReason('gift', card, travel.cardQuota)"
              :title="cardOrderReason('gift', card, travel.cardQuota)"
              @click="openSocial('gift', card)"
            >
              赠送多余卡
            </BaseButton>
            <p v-if="cardOrderReason(card.owned ? 'gift' : 'request', card, travel.cardQuota)" class="feature-muted text-xs">
              {{ cardOrderReason(card.owned ? 'gift' : 'request', card, travel.cardQuota) }}
            </p>
          </template>
        </TravelMemoryCard>
      </div>
    </template>

    <div v-else-if="memoryTab === 'collections'" class="travel-album-grid" aria-label="文创藏品">
      <TravelMemoryCard
        v-for="item in travel.collections || []"
        :key="item.id"
        :name="item.name"
        :image="travelAsset(item.image)"
        :subtitle="item.activated ? `${item.starLevel || 1} 星 · 持有 ${item.count} 个` : `拥有 ${item.count} 个`"
        :description="[item.desc, item.wayDesc].filter(Boolean).join('。')"
        :status="item.displayed ? '展示中' : item.activated ? '已激活' : item.count > 0 ? '待激活' : '未收集'"
        :action-label="item.canUpgrade ? (item.activated ? '升星藏品' : '激活藏品') : undefined"
        :disabled="busy || !item.canUpgrade"
        @activate="upgradeCulturalCollection(item)"
      >
        <template v-if="item.activated" #actions>
          <BaseButton
            block
            size="sm"
            variant="secondary"
            :disabled="busy"
            @click="toggleDisplayCulturalCollection(item)"
          >
            {{ item.displayed ? '取消展示' : '设为展示' }}
          </BaseButton>
        </template>
      </TravelMemoryCard>
    </div>

    <div v-else class="album-inbox" aria-label="明信片收件箱">
      <p v-if="!inboxRows.length" class="feature-muted">
        当前没有待处理的赠卡或求卡消息。
      </p>
      <article v-for="row in inboxRows" :key="row.message" class="feature-item album-inbox__row">
        <div class="min-w-0 flex-1">
          <h4>{{ row.kind === 1 ? '好友赠卡' : '好友求卡' }} · {{ row.cardName || row.cardId }}</h4>
          <p class="feature-muted">
            来自 {{ row.nickname || row.uid }}
            <template v-if="row.createdAt">
              · {{ new Date(row.createdAt * 1000).toLocaleString('zh-CN', { hour12: false }) }}
            </template>
          </p>
        </div>
        <div class="feature-actions">
          <BaseButton
            v-if="row.kind === 1"
            size="sm"
            :disabled="busy"
            @click="emit('action', { action: 'card/claim', label: `收取「${row.cardName || row.cardId}」`, body: { message: row.message }, meta: { cardName: row.cardName } })"
          >
            收取赠卡
          </BaseButton>
          <template v-else>
            <BaseButton
              size="sm"
              :disabled="busy"
              @click="emit('action', { action: 'card/agree', label: `同意赠送「${row.cardName || row.cardId}」给 ${row.nickname || row.uid}`, body: { message: row.message }, meta: { cardName: row.cardName } })"
            >
              同意赠送
            </BaseButton>
            <BaseButton
              size="sm"
              variant="secondary"
              :disabled="busy"
              @click="emit('action', { action: 'card/decline', label: `谢绝 ${row.nickname || row.uid} 的求卡`, body: { message: row.message } })"
            >
              谢绝
            </BaseButton>
          </template>
        </div>
      </article>
    </div>

    <NModal :show="!!socialModal" @update:show="show => { if (!show) socialModal = null }">
      <NCard
        v-if="socialModal"
        role="dialog"
        aria-modal="true"
        :aria-label="socialModal.mode === 'gift' ? '赠送明信片' : '索要明信片'"
        class="max-w-md w-[calc(100vw-32px)]"
        :title="socialModal.mode === 'gift' ? `赠送明信片 · ${socialModal.card.name}` : `索要明信片 · ${socialModal.card.name}`"
        closable
        @close="socialModal = null"
      >
        <div class="space-y-4">
          <p v-if="holdersError" class="feature-error" role="alert">
            {{ holdersError }}
          </p>
          <p v-else-if="holdersLoading" class="feature-muted">
            正在查询持有该明信片的好友…
          </p>
          <p class="feature-muted">
            自己持有 {{ Number(socialModal.card.count || 0) }} 张
            <template v-if="socialModal.mode === 'request'">
              · {{ ownedHolders.length }} 位好友持有
            </template>
          </p>
          <p v-if="socialReason" class="feature-muted" role="status">
            {{ socialReason }}
          </p>
          <div v-if="socialModal.mode === 'request' && ownedHolders.length" class="space-y-2">
            <p class="feature-muted">
              可向以下好友发起索要：
            </p>
            <div v-for="holder in ownedHolders" :key="holder.uid" class="album-holder-row">
              <span>{{ holder.name || holder.uid }}<small class="feature-muted">（持有 {{ holder.count }} 张）</small><small v-if="holderRequestReason(holder)" class="feature-muted"> · {{ holderRequestReason(holder) }}</small></span>
              <BaseButton size="sm" :disabled="busy || !!socialReason || !!holderRequestReason(holder)" @click="submitCardOrder(holder.uid, holder.name)">
                索要
              </BaseButton>
            </div>
          </div>
          <div v-else-if="socialModal.mode === 'gift' && sentFriends.length" class="space-y-2">
            <p class="feature-muted">
              从近期好友中选择赠送对象：
            </p>
            <div v-for="friend in sentFriends" :key="friend.uid" class="album-holder-row">
              <span>{{ friend.nickname || friend.uid }}</span>
              <BaseButton size="sm" :disabled="busy || !!socialReason" @click="submitCardOrder(friend.uid, friend.nickname)">
                赠送
              </BaseButton>
            </div>
          </div>
          <div class="feature-actions">
            <BaseInput v-model="manualUid" label="或输入好友 UID" name="travel-card-friend" inputmode="numeric" autocomplete="off" placeholder="输入 5~20 位好友 UID…" />
            <BaseButton :disabled="busy || !!socialReason || !/^[1-9]\d{4,19}$/.test(manualUid.trim())" @click="submitCardOrder(manualUid)">
              {{ socialModal.mode === 'gift' ? '确认赠送' : '发送索要' }}
            </BaseButton>
          </div>
        </div>
      </NCard>
    </NModal>
  </section>

  <section v-else class="travel-album" aria-label="游历地图">
    <h3 class="font-semibold">
      游历地图
    </h3>
    <div class="travel-city-grid">
      <article v-for="city in travel.cities || []" :key="city.id" class="travel-city" :class="{ 'is-locked': !city.discovered }">
        <div class="travel-city__head">
          <img v-if="travelAsset(city.image)" :src="travelAsset(city.image)" :alt="city.name" width="44" height="44" class="travel-city__icon" loading="lazy">
          <div class="min-w-0 flex-1">
            <div class="travel-city__title-row">
              <h4>{{ city.name }}</h4>
              <span v-if="city.hidden" class="travel-city__badge">隐藏地点</span>
            </div>
            <p class="feature-muted">
              {{ cityMetaText(city) }}
            </p>
          </div>
        </div>
        <p>{{ city.desc }}</p>
        <div v-if="cityCollections(city.name).length" class="travel-city__collections" aria-label="本城文创藏品">
          <span
            v-for="col in cityCollections(city.name)"
            :key="col.id"
            class="travel-city__chip"
            :class="{ 'is-owned': Number(col.count || 0) > 0 || col.activated }"
            :title="`${col.name}${Number(col.count || 0) > 0 ? `（持有 ${col.count} 件）` : col.activated ? '（已激活）' : '（未收集）'}`"
          >
            <img v-if="travelAsset(col.image)" :src="travelAsset(col.image)" alt="" width="18" height="18" loading="lazy">
            <span class="travel-city__chip-name">{{ col.name }}</span>
            <span v-if="Number(col.count || 0) > 0" class="travel-city__chip-count">×{{ col.count }}</span>
          </span>
        </div>
      </article>
    </div>
  </section>
</template>

<style scoped>
.travel-album {
  display: flex;
  flex-direction: column;
  gap: 20px;
  min-width: 0;
}
.album-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 16px;
}
.album-summary {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 14px;
  color: var(--ui-muted);
  font-size: 13px;
  font-variant-numeric: tabular-nums;
}
.album-summary b {
  color: var(--ui-ink);
  font-weight: 600;
}
.album-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 18px;
  height: 18px;
  padding: 0 5px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 600;
  color: #fff;
  background: var(--ui-primary);
}
.album-currency {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}
.album-milestones {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.album-milestone {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 6px 10px;
  border: 1px solid var(--ui-border);
  border-radius: 10px;
  font-size: 12px;
  color: var(--ui-muted);
  background: var(--ui-surface-solid);
}
.album-milestone.is-reached {
  border-color: color-mix(in srgb, var(--ui-primary) 45%, var(--ui-border));
  color: var(--ui-primary);
}
.album-milestone.is-claimed {
  border-color: color-mix(in srgb, var(--ui-primary) 24%, var(--ui-border));
  background: color-mix(in srgb, var(--ui-primary-soft) 35%, var(--ui-surface-solid));
  color: var(--ui-muted);
}
.album-milestone__status {
  font-size: 11px;
  opacity: 0.85;
}
.album-milestone b {
  font-weight: 600;
}
.travel-album-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 210px), 1fr));
  gap: 16px;
}
.album-inbox {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.album-inbox__row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.album-holder-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 8px 10px;
  border: 1px solid var(--ui-border);
  border-radius: 10px;
  font-size: 13px;
}
.travel-city-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 300px), 1fr));
  gap: 16px;
}
.travel-city {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-width: 0;
  padding: 16px;
  border: 1px solid var(--ui-border);
  border-radius: 12px;
  background: var(--ui-surface-solid);
}
.travel-city.is-locked {
  opacity: 0.84;
}
.travel-city__head {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
}
.travel-city__title-row {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.travel-city__badge {
  flex: none;
  padding: 1px 7px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--ui-primary) 12%, transparent);
  color: var(--ui-primary);
  font-size: 11px;
  font-weight: 600;
}
.travel-city__icon {
  width: 44px;
  height: 44px;
  flex: none;
  object-fit: contain;
}
.travel-city h4 {
  font-weight: 600;
}
.travel-city p {
  font-size: 13px;
  line-height: 1.6;
}
.travel-city__collections {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
  margin-top: auto;
  padding-top: 4px;
}
.travel-city__chip {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  padding: 5px 8px;
  border: 1px solid var(--ui-border);
  border-radius: 9px;
  background: var(--ui-bg-soft);
  color: var(--ui-muted);
  font-size: 12px;
}
.travel-city__chip img {
  width: 18px;
  height: 18px;
  flex: none;
  object-fit: contain;
}
.travel-city__chip.is-owned {
  border-color: color-mix(in srgb, var(--ui-primary) 35%, var(--ui-border));
  background: color-mix(in srgb, var(--ui-primary-soft) 45%, var(--ui-surface-solid));
  color: var(--ui-ink);
}
.travel-city__chip-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.travel-city__chip-count {
  margin-left: auto;
  flex: none;
  font-size: 11px;
  font-weight: 600;
  color: var(--ui-primary);
  font-variant-numeric: tabular-nums;
}
@media (max-width: 480px) {
  .album-toolbar {
    align-items: stretch;
    gap: 12px;
  }
  .album-summary {
    font-size: 12px;
    gap: 10px;
  }
  .travel-album-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 12px;
  }
}
</style>
