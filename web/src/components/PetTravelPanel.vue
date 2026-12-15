<script setup lang="ts">
import { NTab } from 'naive-ui/es/tabs'
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import api from '@/api'
import ConfirmModal from '@/components/ConfirmModal.vue'
import PageTabs from '@/components/PageTabs.vue'
import TravelAlbum from '@/components/TravelAlbum.vue'
import TravelFoodShop from '@/components/TravelFoodShop.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import BaseSelect from '@/components/ui/BaseSelect.vue'
import { useAccountResource } from '@/composables/useAccountResource'
import { useToastStore } from '@/stores/toast'
import { formatClaimToast, formatPurchaseToast, formatRewardItems } from '@/utils/reward-toast'
import { travelAsset } from '@/utils/travel-assets'

interface PendingAction {
  action: string
  label: string
  body?: Record<string, any>
  meta?: Record<string, any>
}

const { accountId, data, loading, error, busy, load, act } = useAccountResource<Record<string, any>>('/api/activity-center/travel')
const route = useRoute()
const router = useRouter()
const toast = useToastStore()

const travelMenus = [
  { key: 'trip', label: '行程行囊' },
  { key: 'shop', label: '食物商店' },
  { key: 'map', label: '游历地图' },
  { key: 'memories', label: '旅行纪念' },
  { key: 'companions', label: '好友同游' },
  { key: 'diaries', label: '游历日记' },
  { key: 'levels', label: '探险等级' },
]
const travelTab = computed({
  get: () => travelMenus.some(menu => menu.key === route.query.travelTab) ? String(route.query.travelTab) : 'trip',
  set: (value) => { void router.replace({ query: { ...route.query, travelTab: value } }) },
})

const companionTab = ref<'sent' | 'received'>('sent')
const companionRows = computed(() => data.value?.invites?.[companionTab.value] || [])
const selectedCompanion = ref<{ uid: string, inviteCode: string, nickname: string } | null>(null)
const dogId = ref<string | number>('')
const foodId = ref<string | number>('')
const toyId = ref<string | number>('0')
const count = ref<string | number>(1)
const inviteUid = ref('')
const pending = ref<PendingAction | null>(null)
const collectionSnapshot = ref<Record<string, any> | null>(null)

async function loadCollections() {
  const id = accountId.value
  if (!id) {
    collectionSnapshot.value = null
    return
  }
  try {
    const response = await api.get('/api/collections', {
      headers: { 'x-account-id': id },
      timeout: 30000,
      skipErrorToast: true,
    } as any)
    if (id === accountId.value && response.data?.ok)
      collectionSnapshot.value = response.data.data || null
  }
  catch { /* Keep bag-count fallback if collections snapshot is unavailable. */ }
}

watch(accountId, () => {
  pending.value = null
  selectedCompanion.value = null
  collectionSnapshot.value = null
})

watch([travelTab, accountId], ([tab, id]) => {
  if (tab === 'memories' && id && !collectionSnapshot.value)
    void loadCollections()
}, { immediate: true })

const albumTravelData = computed(() => {
  const base = data.value
  if (!base)
    return base
  const snap = collectionSnapshot.value
  if (!snap)
    return base
  const liveMap = new Map<string, any>()
  for (const series of snap.series || []) {
    for (const item of series.items || [])
      liveMap.set(String(item.id), item)
  }
  if (!liveMap.size)
    return base
  const displayedId = String(snap.display?.itemId || '0')
  return {
    ...base,
    collectionDisplayItemId: displayedId,
    collections: (base.collections || []).map((row: any) => {
      const live = liveMap.get(String(row.id))
      if (!live)
        return row
      const starLevel = Number(live.starLevel || 0)
      return {
        ...row,
        count: Number(live.ownCount ?? row.count ?? 0),
        owned: Number(live.ownCount ?? row.count ?? 0) > 0 || starLevel > 0,
        activated: Boolean(live.activated || starLevel > 0),
        starLevel,
        maxStarLevel: Number(live.maxStarLevel || 0),
        canUpgrade: Boolean(live.canUpgrade),
        nextStarCosts: Array.isArray(live.nextStarCosts) ? live.nextStarCosts : [],
        displayed: displayedId !== '0' && displayedId === String(row.id),
      }
    }),
  }
})

const pendingLetters = computed(() => (data.value?.letters || []).filter((letter: any) => Number(letter.state) === 1))
const isTraveling = computed(() => (data.value?.dogs || []).some((dog: any) => dog.busy) || Number(data.value?.trip?.remainingSec || 0) > 0)
const availableDogs = computed(() => (data.value?.dogs || [])
  .filter((dog: any) => dog.unlocked && !dog.busy && !dog.resting && !dog.fatigued)
  .map((dog: any) => {
    const tags = [
      dog.speedBonus ? `加快 +${dog.speedBonus}%` : '',
      dog.guarding ? '看护中 · 出发时自动收回' : '',
    ].filter(Boolean)
    return {
      label: tags.length ? `${dog.name}（${tags.join(' · ')}）` : dog.name,
      value: dog.id,
    }
  }))
const selectedDog = computed(() => (data.value?.dogs || []).find((dog: any) => String(dog.id) === String(dogId.value)) || null)
const foods = computed(() => (data.value?.foods || [])
  .filter((food: any) => food.unlocked || Number(food.owned ?? food.count ?? 0) > 0)
  .map((food: any) => ({ label: `${food.name} · 库存 ${food.owned ?? food.count ?? 0}`, value: food.id })))
const toys = computed(() => [
  { label: '不带玩具', value: '0' },
  ...(data.value?.toys || []).map((toy: any) => ({ label: `${toy.name} ×${toy.count}`, value: toy.id })),
])

function dogPortrait(dog: any) {
  return String(dog?.avatar || '').trim() || travelAsset(dog?.image)
}

function cleanRichText(raw: unknown) {
  return String(raw || '')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<\/?(?:[biu]|color(?:=[^>]*)?)>/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
}

function dogStatusText(dog: any) {
  if (!dog.unlocked)
    return '尚未解锁'
  if (dog.busy)
    return '旅行中'
  if (dog.resting || Number(dog.restRemainingSec || 0) > 0) {
    const mins = Math.max(1, Math.ceil(Number(dog.restRemainingSec || 0) / 60))
    return `休息中 · 剩 ${mins} 分钟`
  }
  if (dog.fatigued)
    return '疲劳中'
  if (dog.guarding)
    return '看护中'
  return '空闲'
}

function canDeployDog(dog: any) {
  return dog.unlocked && !dog.guarding && !dog.busy && !dog.fatigued
}

function joinCompanion(invite: any) {
  if (!invite?.uid || !invite?.inviteCode)
    return
  selectedCompanion.value = {
    uid: String(invite.uid),
    inviteCode: String(invite.inviteCode),
    nickname: String(invite.nickname || invite.uid),
  }
  travelTab.value = 'trip'
}

function queueDepart() {
  const chosenDog = selectedDog.value
  const chosenFood = (data.value?.foods || []).find((food: any) => String(food.id) === String(foodId.value))
  const body: Record<string, any> = {
    dogId: dogId.value,
    foodId: foodId.value,
    toyId: toyId.value,
    foodCount: Number(count.value) || 1,
  }
  if (selectedCompanion.value) {
    body.companionUid = selectedCompanion.value.uid
    body.inviteCode = selectedCompanion.value.inviteCode
  }
  const isGuarding = Boolean(chosenDog?.guarding)
  pending.value = {
    action: isGuarding ? 'recall-and-place' : 'place',
    label: isGuarding
      ? (selectedCompanion.value
          ? `收回看护中的「${chosenDog?.name || '宠物'}」并与 ${selectedCompanion.value.nickname} 结伴出发`
          : `收回看护中的「${chosenDog?.name || '宠物'}」并出发旅行`)
      : (selectedCompanion.value
          ? `与 ${selectedCompanion.value.nickname} 结伴出发`
          : `派遣 ${chosenDog?.name || '宠物'} 出发旅行`),
    body,
    meta: { dogName: chosenDog?.name || '', foodName: chosenFood?.name || '', foodCount: body.foodCount },
  }
}

async function refreshSlice(slice: 'trip' | 'memory' | 'invites') {
  const id = accountId.value
  if (!id)
    return
  if (!data.value) {
    await load()
    return
  }
  try {
    const response = await api.get(`/api/activity-center/travel/${slice}`, {
      headers: { 'x-account-id': id },
      timeout: 90000,
      skipErrorToast: true,
    })
    if (id !== accountId.value || !response.data?.ok || !response.data?.data) {
      if (id === accountId.value)
        await load()
      return
    }
    const fresh = response.data.data
    const current = data.value || {}
    if (slice === 'invites') {
      data.value = {
        ...current,
        invites: {
          ...(current.invites || {}),
          sent: Array.isArray(fresh.sent) ? fresh.sent : (current.invites?.sent || []),
          received: Array.isArray(fresh.received) ? fresh.received : (current.invites?.received || []),
        },
      }
      return
    }
    if (slice === 'memory') {
      data.value = {
        ...current,
        collection: fresh.collection ?? current.collection,
        cardInbox: fresh.cardInbox ?? current.cardInbox,
        cardChip: fresh.cardChip ?? current.cardChip,
        cardQuota: fresh.cardQuota ?? current.cardQuota,
        collections: fresh.collections ?? current.collections,
        wallet: fresh.wallet ?? current.wallet,
      }
      return
    }
    data.value = {
      ...current,
      available: fresh.available ?? current.available,
      serverTime: fresh.serverTime ?? current.serverTime,
      active: fresh.active ?? current.active,
      trip: fresh.trip ?? current.trip,
      settlePending: fresh.settlePending ?? current.settlePending,
      level: fresh.level ?? current.level,
      exp: fresh.exp ?? current.exp,
      nextLevelExp: fresh.nextLevelExp ?? current.nextLevelExp,
      levelBenefits: fresh.levelBenefits ?? current.levelBenefits,
      levelSkills: fresh.levelSkills ?? current.levelSkills,
      guardDogId: fresh.guardDogId ?? current.guardDogId,
      dogs: fresh.dogs ?? current.dogs,
      foods: fresh.foods ?? current.foods,
      toys: fresh.toys ?? current.toys,
      letters: fresh.letters ?? current.letters,
      wallet: fresh.wallet ?? current.wallet,
      invites: {
        ...(current.invites || {}),
        inviteOpen: fresh.invites?.inviteOpen ?? current.invites?.inviteOpen,
        inviteDeadline: fresh.invites?.inviteDeadline ?? current.invites?.inviteDeadline,
        companions: fresh.invites?.companions ?? current.invites?.companions,
        companionCount: fresh.invites?.companionCount ?? current.invites?.companionCount,
      },
    }
  }
  catch {
    if (id === accountId.value)
      await load()
  }
}

function resolveRefresh(action: string): boolean | (() => Promise<void>) {
  if (action === 'settle/claim')
    return true
  if (action === 'invite/send')
    return () => refreshSlice('invites')
  if (action === 'album/claim' || action.startsWith('card/'))
    return () => refreshSlice('memory')
  return () => refreshSlice('trip')
}

function formatActionSuccess(request: PendingAction, result: any): string {
  if (request.action === 'food/buy') {
    const gained = Array.isArray(result?.gained) && result.gained.length
      ? result.gained
      : [{ name: result?.foodName || request.meta?.foodName || '旅行食物', count: result?.count ?? request.meta?.count ?? 1 }]
    const cost = Array.isArray(result?.cost) && result.cost.length
      ? result.cost
      : Number(request.meta?.price || 0) > 0
        ? [{ name: request.meta?.currency || '', count: Number(request.meta?.price || 0) }]
        : null
    return formatPurchaseToast(gained, { cost })
  }
  if (request.action === 'letter/claim') {
    const items = Array.isArray(result?.rewardItems) && result.rewardItems.length
      ? result.rewardItems
      : result?.rewards
    return formatClaimToast(items, { fallback: '信件奖励已领取' })
  }
  if (request.action === 'settle/claim') {
    if (result?.alreadyClaimed)
      return '游历结算已领取，状态已同步'
    return formatClaimToast(result?.rewards, { fallback: '游历结算奖励已领取' })
  }
  if (request.action === 'initial/claim')
    return '初始行囊道具已领取'
  if (request.action === 'card/unlock')
    return `已解锁明信片「${result?.name || request.meta?.cardName || ''}」`
  if (request.action === 'card/claim') {
    if (Array.isArray(result?.rewards) && result.rewards.length)
      return formatClaimToast(result.rewards, { prefix: '收取赠卡成功' })
    return `已收取明信片「${result?.name || request.meta?.cardName || ''}」`
  }
  if (request.action === 'card/gift')
    return `已赠送明信片「${result?.name || request.meta?.cardName || ''}」`
  if (request.action === 'card/request')
    return `已向好友发起索要「${result?.name || request.meta?.cardName || ''}」`
  if (request.action === 'card/agree')
    return `已同意并赠送明信片「${result?.name || request.meta?.cardName || ''}」`
  if (request.action === 'card/decline')
    return '已谢绝该求卡请求'
  if (request.action === 'card/mark-read')
    return '新收录明信片已标为已读'
  if (request.action === 'album/claim') {
    const fallback = request.meta?.itemName
      ? `已领取 ${request.meta?.target || ''} 张集卡进度奖励：${request.meta.itemName}${request.meta.itemCount ? ` ×${request.meta.itemCount}` : ''}`
      : `已领取 ${request.meta?.target || ''} 张集卡进度奖励`
    return formatClaimToast(result?.rewards, { fallback })
  }
  if (request.action === 'collection/upgrade')
    return `${request.meta?.mode === 'upgrade' ? '已升星' : '已激活'}文创藏品「${request.meta?.name || ''}」`
  if (request.action === 'collection/display')
    return request.body?.displayed ? `已将「${request.meta?.name || ''}」设为场景展示` : `已取消「${request.meta?.name || ''}」场景展示`
  if (request.action === 'dog/deploy')
    return `已启用「${result?.name || request.meta?.dogName || '宠物'}」看护农场`
  if (request.action === 'dog/withdraw')
    return '已收回看护宠物'
  if (request.action === 'place' || request.action === 'recall-and-place') {
    const prefix = request.action === 'recall-and-place' ? '已收回守护，' : ''
    const extra = result?.autoSettled ? '（已自动领取上一趟结算）' : ''
    return `${prefix}${request.meta?.dogName || '宠物'}已携带 ${request.meta?.foodName || '食物'} ×${request.meta?.foodCount || 1} 出发旅行${extra}`
  }
  if (request.action === 'invite/send')
    return result?.note || '同游邀请已发送'
  return `${request.label}已完成`
}

async function execute() {
  if (!pending.value)
    return
  try {
    const request = pending.value
    let result: any
    if (request.action === 'recall-and-place') {
      await act('/api/activity-center/travel/dog/withdraw', {}, { reload: false })
      if (pending.value !== request)
        return
      result = await act('/api/activity-center/travel/place', request.body || {}, { reload: () => refreshSlice('trip') })
    }
    else if (request.action === 'collection/upgrade') {
      result = await act('/api/collections/upgrade', request.body || {}, { reload: loadCollections })
    }
    else if (request.action === 'collection/display') {
      result = await act('/api/collections/display', request.body || {}, { reload: loadCollections })
    }
    else {
      result = await act(`/api/activity-center/travel/${request.action}`, request.body || {}, { reload: resolveRefresh(request.action) })
    }
    if (pending.value !== request)
      return
    if (request.action === 'place' || request.action === 'recall-and-place')
      selectedCompanion.value = null
    toast.success(formatActionSuccess(request, result))
    pending.value = null
  }
  catch { /* Keep error visible. */ }
}
</script>

<template>
  <section class="feature-surface">
    <header class="feature-heading">
      <div>
        <h2>宠物旅行</h2>
      </div>
      <div class="feature-actions">
        <BaseButton variant="secondary" to="/activity?activity=pet-journey">
          川蜀纪行
        </BaseButton>
        <BaseButton variant="secondary" :loading="loading" :disabled="busy" @click="load">
          刷新
        </BaseButton>
      </div>
    </header>
    <p v-if="error" role="alert" class="feature-error">
      {{ error }}
    </p>
    <PageTabs v-model:value="travelTab" inline aria-label="宠物旅行功能">
      <NTab v-for="menu in travelMenus" :key="menu.key" :name="menu.key">
        {{ menu.label }}
      </NTab>
    </PageTabs>

    <template v-if="data">
      <template v-if="travelTab === 'trip'">
        <div class="travel-summary-bar">
          <span>探险等级 <b>{{ data.level }}</b></span>
          <span>经验 <b>{{ Number(data.exp || 0).toLocaleString('zh-CN') }} / {{ Number(data.nextLevelExp || 0).toLocaleString('zh-CN') }}</b></span>
          <span v-if="data.invites?.companionCount">当前同游好友 <b>{{ data.invites.companionCount }}</b> 人</span>
        </div>

        <div class="feature-actions">
          <BaseButton :disabled="busy || !data.available" @click="pending = { action: 'initial/claim', label: '领取初始道具' }">
            领取初始道具
          </BaseButton>
          <BaseButton :disabled="busy || !data.settlePending" @click="pending = { action: 'settle/claim', label: '领取旅行结算' }">
            领取旅行结算
          </BaseButton>
          <BaseButton :disabled="busy || !pendingLetters.length" @click="pending = { action: 'letter/claim', label: '领取信件奖励' }">
            {{ pendingLetters.length ? `领取信件奖励 (${pendingLetters.length})` : '领取信件奖励' }}
          </BaseButton>
        </div>

        <div v-if="data.trip?.beginTime && isTraveling" class="travel-active-banner">
          <img v-if="data.trip.dogAvatar" :src="data.trip.dogAvatar" :alt="data.trip.dogName" width="48" height="48" class="travel-dog-avatar">
          <div class="min-w-0 flex-1">
            <strong>{{ data.trip.dogName }} 正在旅行中</strong>
            <p class="feature-muted">
              出发 {{ new Date(data.trip.beginTime * 1000).toLocaleString('zh-CN', { hour12: false }) }}
              · 预计归来 {{ data.trip.endTime ? new Date(data.trip.endTime * 1000).toLocaleString('zh-CN', { hour12: false }) : '等待游戏同步' }}
            </p>
            <p v-if="data.invites?.companions?.length" class="feature-muted">
              同游伙伴：{{ data.invites.companions.map((c: any) => c.nickname || c.uid).join('、') }}
            </p>
          </div>
        </div>

        <div v-if="pendingLetters.length" class="travel-letters">
          <article v-for="letter in pendingLetters" :key="`${letter.letterId}-${letter.createdAt}`" class="feature-item">
            <strong>{{ letter.dogName }} 寄来的信</strong>
            <p class="feature-muted">
              待领奖励：{{ formatRewardItems(letter.rewards) || '见游戏内详情' }}
            </p>
          </article>
        </div>

        <div class="feature-grid">
          <article v-for="dog in data.dogs" :key="dog.id" class="feature-item travel-dog-card" :class="{ 'is-locked': !dog.unlocked }">
            <div class="travel-dog-card__head">
              <div class="travel-dog-avatar-well">
                <img v-if="dogPortrait(dog)" :src="dogPortrait(dog)" :alt="dog.name" width="56" height="56" loading="lazy">
                <span v-else class="i-farm-paw text-2xl" aria-hidden="true" />
              </div>
              <div class="min-w-0 flex-1">
                <h3>{{ dog.name }}</h3>
                <p class="travel-dog-card__status">
                  {{ dogStatusText(dog) }}<template v-if="dog.speedBonus">
                    · 旅行加快 +{{ dog.speedBonus }}%
                  </template>
                </p>
              </div>
            </div>
            <p v-if="dog.skillList?.length" class="feature-muted">
              {{ dog.skillList.map((skill: any) => `${skill.name}：${cleanRichText(skill.desc)}`).join('；') }}
            </p>
            <p v-else-if="dog.skillDesc" class="feature-muted">
              {{ cleanRichText(dog.skillDesc) }}
            </p>
            <div v-if="dog.guarding || canDeployDog(dog)" class="travel-dog-card__actions">
              <BaseButton
                v-if="dog.guarding"
                size="sm"
                variant="secondary"
                :disabled="busy"
                @click="pending = { action: 'dog/withdraw', label: `收回守护宠物「${dog.name}」`, meta: { dogName: dog.name } }"
              >
                收回守护
              </BaseButton>
              <BaseButton
                v-else-if="canDeployDog(dog)"
                size="sm"
                variant="secondary"
                :disabled="busy"
                @click="pending = { action: 'dog/deploy', label: `启用「${dog.name}」看护农场`, body: { dogId: dog.id }, meta: { dogName: dog.name } }"
              >
                启用看护
              </BaseButton>
            </div>
          </article>
        </div>

        <section class="travel-pack-card" aria-label="准备行囊">
          <div class="travel-pack-card__head">
            <h3>准备行囊</h3>
            <p class="feature-muted">
              选择空闲或可收回守护的宠物，搭配旅行食物与玩具即可出发。
            </p>
          </div>
          <div v-if="selectedCompanion" class="travel-companion-banner">
            <span>已选择同游伙伴：<strong>{{ selectedCompanion.nickname }}</strong>（UID {{ selectedCompanion.uid }}）</span>
            <BaseButton size="sm" variant="text" @click="selectedCompanion = null">
              改为单人出发
            </BaseButton>
          </div>
          <div class="travel-pack-grid">
            <BaseSelect v-model="dogId" label="旅行宠物" :options="availableDogs" />
            <BaseSelect v-model="foodId" label="旅行食物" :options="foods" />
            <BaseInput v-model="count" type="number" :min="1" :max="99" label="食物份数" />
            <BaseSelect v-model="toyId" label="旅行玩具" :options="toys" />
          </div>
          <div class="travel-pack-card__foot">
            <BaseButton :disabled="busy || !data.available || !dogId || !foodId" @click="queueDepart">
              <template v-if="selectedDog?.guarding">
                {{ selectedCompanion ? `收回守护并与 ${selectedCompanion.nickname} 结伴出发` : '收回守护并出发' }}
              </template>
              <template v-else>
                {{ selectedCompanion ? `与 ${selectedCompanion.nickname} 结伴出发` : '出发旅行' }}
              </template>
            </BaseButton>
          </div>
        </section>
      </template>

      <TravelFoodShop
        v-else-if="travelTab === 'shop'"
        :foods="data.foods || []"
        :wallet="data.wallet"
        :busy="busy"
        @action="pending = $event"
      />

      <template v-else-if="travelTab === 'companions'">
        <h3>好友同游</h3>
        <div v-if="data.invites?.companions?.length" class="travel-companion-banner">
          <span>当前同行好友：<strong>{{ data.invites.companions.map((c: any) => c.nickname || c.uid).join('、') }}</strong></span>
        </div>
        <div class="feature-actions">
          <BaseInput v-model="inviteUid" label="好友 UID" />
          <BaseButton
            :disabled="busy || !inviteUid || !data.invites?.inviteOpen"
            @click="pending = { action: 'invite/send', label: '邀请好友同游', body: { uid: inviteUid } }"
          >
            发送邀请
          </BaseButton>
        </div>
        <p class="feature-muted">
          出发后 1 小时内可邀请好友；收到好友邀请后可直接点击「结伴出发」携带邀请码一起出发。
        </p>
        <PageTabs v-model:value="companionTab" inline aria-label="同游邀请">
          <NTab name="sent">
            邀请好友 ({{ data.invites?.sent?.length || 0 }})
          </NTab>
          <NTab name="received">
            收到邀请 ({{ data.invites?.received?.length || 0 }})
          </NTab>
        </PageTabs>
        <p v-if="!companionRows.length" class="feature-muted">
          {{ companionTab === 'received' ? '暂未收到同游邀请。' : data.invites?.inviteOpen ? '当前可以邀请好友同游。' : '宠物出门旅行 1 小时之内才能邀请好友。' }}
        </p>
        <div v-else class="travel-list">
          <article v-for="(invite, index) in companionRows" :key="invite.uid || index" class="feature-item travel-invite-row">
            <div class="min-w-0 flex-1">
              <h3>{{ invite.nickname || invite.uid || '同游邀请' }}</h3>
              <p class="feature-muted">
                {{ invite.statusText || '待确认' }}
              </p>
            </div>
            <BaseButton
              v-if="companionTab === 'sent' && invite.state === 1 && !invite.pending"
              size="sm"
              :disabled="busy || !data.invites?.inviteOpen"
              @click="pending = { action: 'invite/send', label: `邀请「${invite.nickname || invite.uid}」同游`, body: { uid: invite.uid } }"
            >
              邀请同游
            </BaseButton>
            <BaseButton
              v-else-if="companionTab === 'received' && invite.inviteCode"
              size="sm"
              :disabled="busy || isTraveling"
              @click="joinCompanion(invite)"
            >
              结伴出发
            </BaseButton>
          </article>
        </div>
      </template>

      <template v-else-if="travelTab === 'diaries'">
        <h3>游历日记</h3>
        <p v-if="!data.diaries?.length" class="feature-muted">
          还没有旅行日记。
        </p>
        <div v-else class="travel-list">
          <article v-for="(diary, index) in data.diaries" :key="index" class="feature-item travel-diary-card">
            <header class="travel-diary-card__head">
              <strong>{{ diary.city || '未知地点' }}</strong>
              <span class="feature-muted">
                {{ diary.dateText || new Date(diary.createdAt * 1000).toLocaleString('zh-CN', { hour12: false }) }}
                <template v-if="diary.weather"> · {{ diary.weather }}</template>
                <template v-if="diary.dogName"> · {{ diary.dogName }}</template>
                <template v-if="diary.together"> · 同游：{{ diary.companionName }}</template>
              </span>
            </header>
            <p class="travel-diary-card__body">
              <span
                v-for="(segment, n) in diary.segments"
                :key="n"
                :class="{ 'font-semibold': segment.bold }"
                :style="segment.color ? { color: segment.color } : undefined"
              >{{ segment.text }}</span>
            </p>
            <p v-if="diary.rewards?.length" class="feature-muted">
              获得奖励：{{ formatRewardItems(diary.rewards) }}
            </p>
          </article>
        </div>
      </template>

      <template v-else-if="travelTab === 'levels'">
        <h3>探险等级 {{ data.level }}</h3>
        <p class="feature-muted">
          旅行经验 {{ Number(data.exp || 0).toLocaleString('zh-CN') }} / {{ Number(data.nextLevelExp || 0).toLocaleString('zh-CN') }}
        </p>
        <progress class="travel-progress" :value="data.exp" :max="data.nextLevelExp || 1" aria-label="探险经验" />
        <div class="feature-grid">
          <article v-for="benefit in data.levelBenefits || []" :key="benefit.level" class="feature-item" :class="{ 'travel-locked': !benefit.unlocked }">
            <h3>{{ benefit.level }} 级 · {{ benefit.unlocked ? '已解锁' : '待解锁' }}</h3>
            <p v-for="skill in benefit.skills" :key="skill.id">
              {{ cleanRichText(skill.desc) || skill.name }}
            </p>
          </article>
        </div>
      </template>

      <TravelAlbum
        v-else
        :view="travelTab === 'map' ? 'map' : 'memories'"
        :travel="albumTravelData"
        :account-id="accountId"
        :busy="busy"
        @action="pending = $event"
      />
    </template>

    <ConfirmModal
      :show="!!pending"
      :title="pending?.label"
      message="确认执行该操作？"
      :loading="busy"
      @cancel="pending = null"
      @confirm="execute"
    />
  </section>
</template>

<style scoped>
.travel-summary-bar {
  display: flex;
  flex-wrap: wrap;
  gap: 16px;
  font-size: 13px;
  color: var(--ui-muted);
  font-variant-numeric: tabular-nums;
}
.travel-summary-bar b {
  color: var(--ui-ink);
  font-weight: 600;
  margin-left: 4px;
}
.travel-active-banner,
.travel-companion-banner {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 12px 14px;
  border: 1px solid color-mix(in srgb, var(--ui-primary) 28%, var(--ui-border));
  border-radius: 12px;
  background: color-mix(in srgb, var(--ui-primary-soft) 45%, var(--ui-surface-solid));
}
.travel-letters,
.travel-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.travel-dog-card {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.travel-dog-card.is-locked {
  opacity: 0.72;
}
.travel-dog-card__head {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
}
.travel-dog-avatar-well {
  width: 56px;
  height: 56px;
  flex: none;
  display: grid;
  place-items: center;
  border-radius: 12px;
  background: var(--ui-bg-soft);
  border: 1px solid var(--ui-border);
  overflow: hidden;
}
.travel-dog-avatar-well img,
.travel-dog-avatar {
  width: 100%;
  height: 100%;
  object-fit: contain;
}
.travel-dog-avatar {
  width: 48px;
  height: 48px;
  flex: none;
  border-radius: 10px;
  background: var(--ui-bg-soft);
  padding: 2px;
}
.travel-dog-card__status {
  font-size: 12px;
  color: var(--ui-muted);
  margin-top: 2px;
}
.travel-dog-card__actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: auto;
  padding-top: 4px;
}
.travel-pack-card {
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 18px;
  border: 1px solid var(--ui-border);
  border-radius: 14px;
  background: color-mix(in srgb, var(--ui-bg-soft) 55%, var(--ui-surface-solid));
}
.travel-pack-card__head h3 {
  font-size: 15px;
  font-weight: 600;
  color: var(--ui-ink);
  margin: 0 0 2px;
}
.travel-pack-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 14px;
}
.travel-pack-card__foot {
  display: flex;
  justify-content: flex-start;
}
@media (max-width: 1024px) {
  .travel-pack-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
@media (max-width: 560px) {
  .travel-pack-card {
    padding: 14px;
  }
  .travel-pack-grid {
    grid-template-columns: 1fr;
  }
  .travel-pack-card__foot :deep(.n-button) {
    width: 100%;
  }
}
.travel-invite-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.travel-diary-card {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.travel-diary-card__head {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
}
.travel-diary-card__body {
  font-size: 13px;
  line-height: 1.65;
  color: var(--ui-ink);
}
.travel-progress {
  width: 100%;
  height: 10px;
  accent-color: var(--ui-primary);
}
.travel-locked {
  color: var(--ui-muted);
  background: var(--ui-surface-strong);
}
</style>
