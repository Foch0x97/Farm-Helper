<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import ActivityBackBar from '@/components/activity/ActivityBackBar.vue'
import ConfirmModal from '@/components/ConfirmModal.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import BaseSelect from '@/components/ui/BaseSelect.vue'
import BaseSwitch from '@/components/ui/BaseSwitch.vue'
import { useAccountResource } from '@/composables/useAccountResource'
import { useSettingStore } from '@/stores/setting'
import { useToastStore } from '@/stores/toast'
import { formatRewardItems } from '@/utils/reward-toast'

defineEmits<{ back: [] }>()

type WinterTab = 'wish' | 'shop' | 'share' | 'auto' | 'tasks'

interface PendingAction {
  title: string
  message: string
  path: string
  body: Record<string, any>
  kind: 'draw' | 'exchange' | 'share'
}

const toast = useToastStore()
const settingStore = useSettingStore()

const { data, loading, busy, error, load, act, accountId } = useAccountResource<any>(
  '/api/activity-center/winter-wish',
)

const activeTab = ref<WinterTab>('wish')
const shopCategory = ref('全部')
const pending = ref<PendingAction | null>(null)
const lastDrawRewards = ref<Array<{ name: string, count: number, image: string, isNew?: boolean }>>([])
const shareCodeInput = ref('')
const generatedShareCode = ref('')
const shareLogs = ref<any[]>([])
const shareLogTab = ref<1 | 0>(1)
const shareLogsLoaded = ref(false)
const showPoolDetails = ref(false)
const autoSaving = ref(false)
const autoForm = ref({
  winter_wish_auto_claim: false,
  winter_wish_auto_draw: 0 as 0 | 1 | 10,
  winter_wish_auto_max_tickets: 100,
  winter_wish_auto_reserve_tickets: 0,
  winter_wish_auto_exchange_id: '',
  winter_wish_auto_reserve_stardust: 0,
})

function syncAutoFromStore() {
  const auto = settingStore.settings?.automation || {}
  autoForm.value = {
    winter_wish_auto_claim: auto.winter_wish_auto_claim === true,
    winter_wish_auto_draw: auto.winter_wish_auto_draw === 10 ? 10 : (auto.winter_wish_auto_draw === 1 ? 1 : 0),
    winter_wish_auto_max_tickets: Math.max(10, Math.min(3000, Math.floor(Number(auto.winter_wish_auto_max_tickets) || 100))),
    winter_wish_auto_reserve_tickets: Math.max(0, Math.floor(Number(auto.winter_wish_auto_reserve_tickets) || 0)),
    winter_wish_auto_exchange_id: String(auto.winter_wish_auto_exchange_id || ''),
    winter_wish_auto_reserve_stardust: Math.max(0, Math.floor(Number(auto.winter_wish_auto_reserve_stardust) || 0)),
  }
}

watch(accountId, async (id) => {
  lastDrawRewards.value = []
  generatedShareCode.value = ''
  shareLogs.value = []
  shareLogsLoaded.value = false
  shopCategory.value = '全部'
  if (id) {
    await settingStore.fetchSettings(id)
    syncAutoFromStore()
  }
}, { immediate: true })

async function saveAutoSettings() {
  if (!accountId.value || autoSaving.value)
    return
  autoSaving.value = true
  try {
    const drawVal = autoForm.value.winter_wish_auto_draw === 10 ? 10 : (autoForm.value.winter_wish_auto_draw === 1 ? 1 : 0)
    const maxRaw = Math.max(10, Math.min(3000, Math.floor(Number(autoForm.value.winter_wish_auto_max_tickets) || 100)))
    const maxTickets = Math.max(10, Math.floor(maxRaw / 10) * 10)
    const result = await settingStore.saveSettings(accountId.value, {
      automation: {
        winter_wish_auto_claim: autoForm.value.winter_wish_auto_claim === true,
        winter_wish_auto_draw: drawVal,
        winter_wish_auto_max_tickets: maxTickets,
        winter_wish_auto_reserve_tickets: Math.max(0, Math.floor(Number(autoForm.value.winter_wish_auto_reserve_tickets) || 0)),
        winter_wish_auto_exchange_id: String(autoForm.value.winter_wish_auto_exchange_id || '').trim(),
        winter_wish_auto_reserve_stardust: Math.max(0, Math.floor(Number(autoForm.value.winter_wish_auto_reserve_stardust) || 0)),
      },
    })
    if (result.ok || result.saved) {
      syncAutoFromStore()
      toast.success('雪乡围炉托管设置已保存')
    }
    else {
      toast.error(result.error || '保存失败')
    }
  }
  finally {
    autoSaving.value = false
  }
}

const endTimeFormatter = new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
})

const subtitleText = computed(() => {
  const parts: string[] = []
  if (data.value?.endTime)
    parts.push(`结束时间 ${endTimeFormatter.format(Number(data.value.endTime) * 1000)}`)
  if (data.value?.wish)
    parts.push(`祈愿券 ${data.value.wish.ticketBalance ?? 0} · 星尘 ${data.value.wish.stardustBalance ?? 0}`)
  return parts.join(' · ')
})

const tabs: Array<{ key: WinterTab, label: string, icon: string }> = [
  { key: 'wish', label: '围炉祈愿', icon: 'i-carbon-star' },
  { key: 'shop', label: '兑换商店', icon: 'i-carbon-shopping-bag' },
  { key: 'share', label: '有福同享', icon: 'i-carbon-share' },
  { key: 'auto', label: '预算托管', icon: 'i-carbon-settings-adjust' },
  { key: 'tasks', label: '掉落与规则', icon: 'i-carbon-list-checked' },
]

const drawAutoOptions = [
  { value: 0, label: '关闭自动祈愿' },
  { value: 1, label: '单抽（每次 10 张祈愿券）' },
  { value: 10, label: '十连（每次 100 张祈愿券）' },
]

const exchangeAutoOptions = computed(() => {
  const goods = data.value?.shop?.goods || []
  return [
    { value: '', label: '不自动兑换' },
    ...goods.map((item: any) => ({
      value: String(item.id),
      label: `${item.name}（${item.cost?.count ?? 0} ${item.cost?.name || '星尘'}）`,
    })),
  ]
})

const availableShareGifts = computed(() => (data.value?.share?.itemLinks || []).filter((row: any) => {
  const limit = Number(row.claimLimit || 0)
  return (!limit || Number(row.claimedCount || 0) < limit) && row.itemUid && String(row.itemUid) !== '0'
}))

const shareDisabledReason = computed(() => {
  if (!data.value?.active)
    return '活动未开放或已结束'
  if (!availableShareGifts.value.length)
    return '暂无可分享的有福同享礼包，每购买 50 张祈愿券可获得 1 个'
  return ''
})

const shopCategories = computed(() => {
  const raw = (data.value?.shop?.goods || [])
    .map((item: any) => String(item.category || '').trim())
    .filter(Boolean)
  return ['全部', ...Array.from(new Set<string>(raw))]
})

const filteredShopGoods = computed(() => {
  const goods = data.value?.shop?.goods || []
  if (shopCategory.value === '全部')
    return goods
  return goods.filter((item: any) => String(item.category || '').trim() === shopCategory.value)
})

function formatPercent(probability: number) {
  if (!Number.isFinite(probability) || probability <= 0)
    return '—'
  return `${(probability * 100).toFixed(2)}%`
}

function formatLogTime(ts: number | string | undefined) {
  const n = Number(ts)
  if (!Number.isFinite(n) || n <= 0)
    return ''
  return endTimeFormatter.format(n < 10_000_000_000 ? n * 1000 : n)
}

function requestDraw(count: 1 | 10) {
  const ticketCost = count * 10
  pending.value = {
    title: '雪乡围炉祈愿',
    message: `确认消耗 ${ticketCost} 张祈愿券进行 ${count} 次祈愿？`,
    path: '/api/activity-center/winter-wish/draw',
    body: { count },
    kind: 'draw',
  }
}

function requestExchange(goods: any) {
  const costText = (goods.costs || []).map((c: any) => `${c.name} ×${c.count}`).join('、')
  pending.value = {
    title: '兑换确认',
    message: `确认消耗 ${costText || '对应活动货币'} 兑换「${goods.name}」？`,
    path: '/api/activity-center/winter-wish/exchange',
    body: { goodsId: goods.id, count: 1 },
    kind: 'exchange',
  }
}

async function runPendingAction() {
  const action = pending.value
  if (!action)
    return
  try {
    const result = await act(action.path, action.body)
    if (result) {
      if (action.kind === 'draw') {
        const merged = [
          ...(result.specialRewards || []).flatMap((r: any) => (r.items || []).map((it: any) => ({ ...it, isNew: r.isNew }))),
          ...(result.normalRewards || []).flatMap((r: any) => (r.items || []).map((it: any) => ({ ...it, isNew: r.isNew }))),
        ]
        lastDrawRewards.value = merged
        const rewardsText = formatRewardItems(result.rewards)
        toast.success(`祈愿 ${result.count || 1} 次完成${rewardsText ? `：获得 ${rewardsText}` : ''}`)
      }
      else {
        const rewardsText = formatRewardItems(result.rewards)
        toast.success((result.message || '兑换成功') + (rewardsText ? `（${rewardsText}）` : ''))
      }
    }
    pending.value = null
  }
  catch {
    // Error is surfaced by useAccountResource
  }
}

async function performShareAction(action: 'daily' | 'share' | 'milestones' | 'resolve' | 'logs', body: Record<string, any> = {}) {
  try {
    const result = await act(`/api/activity-center/winter-wish/share/${action}`, body)
    if (!result)
      return
    if (action === 'share') {
      if (result.result?.shareCode)
        generatedShareCode.value = result.result.shareCode
      toast.success(result.message || '已发起有福同享')
    }
    else if (action === 'logs') {
      shareLogs.value = Array.isArray(result.result?.logs) ? result.result.logs : []
      shareLogsLoaded.value = true
    }
    else if (action === 'resolve') {
      const rewardsText = formatRewardItems(result.rewards)
      if (result.result?.result === 2) {
        shareCodeInput.value = ''
        toast.success((result.message || '领取成功') + (rewardsText ? `：获得 ${rewardsText}` : ''))
      }
      else {
        toast.info(result.message || '已处理好友分享码')
      }
    }
    else {
      const rewardsText = formatRewardItems(result.rewards)
      toast.success((result.message || '领取成功') + (rewardsText ? `：获得 ${rewardsText}` : ''))
    }
  }
  catch {
    // Error is surfaced by useAccountResource
  }
}

async function copyShareCode(code: string) {
  if (!code)
    return
  try {
    await navigator.clipboard.writeText(code)
    toast.success('分享码已复制到剪贴板')
  }
  catch {
    toast.info('复制失败，请手动选中分享码复制')
  }
}

function loadShareLogs(tab: 1 | 0) {
  shareLogTab.value = tab
  void performShareAction('logs', { tab })
}
</script>

<template>
  <div class="winter-wish-page page-stack space-y-4">
    <ActivityBackBar
      back-label="返回农场活动"
      icon="/activity-assets/winter-wish/icon_skinLottery.png"
      title="雪乡围炉"
      :subtitle="subtitleText"
      show-refresh
      :loading="loading"
      :refresh-disabled="busy || !accountId"
      @refresh="load"
      @back="$emit('back')"
    />

    <p v-if="error" role="alert" class="feature-error">
      {{ error }}
    </p>
    <p v-if="loading && !data" role="status" class="feature-muted">
      正在读取雪乡围炉活动…
    </p>
    <p v-else-if="!data" class="feature-muted">
      当前账号未返回雪乡围炉活动，或活动暂未开放。
    </p>

    <template v-if="data">
      <!-- 顶部主视觉横幅 -->
      <section class="winter-hero">
        <div class="winter-hero__content">
          <div class="winter-hero__brand">
            <img
              src="/activity-assets/winter-wish/img_skinLottery_title.png"
              alt="雪乡围炉"
              class="winter-hero__title-img"
            >
            <p class="winter-hero__desc">
              使用祈愿券围炉祈愿，收集雪乡星尘兑换限定场景装扮与珍品藏品。
            </p>
          </div>
          <div class="winter-hero__currencies">
            <div class="winter-currency-pill">
              <img
                :src="data.wish?.ticketImage || '/activity-assets/winter-wish/icon_skinLottery_ticket.png'"
                alt=""
                width="28"
                height="28"
              >
              <div>
                <span class="winter-currency-pill__label">祈愿券</span>
                <strong class="winter-currency-pill__value tabular-nums">{{ data.wish?.ticketBalance ?? 0 }}</strong>
              </div>
            </div>
            <div class="winter-currency-pill">
              <img
                :src="data.wish?.stardustImage || '/activity-assets/winter-wish/icon_skinLottery_storeCost.png'"
                alt=""
                width="28"
                height="28"
              >
              <div>
                <span class="winter-currency-pill__label">雪乡星尘</span>
                <strong class="winter-currency-pill__value tabular-nums">{{ data.wish?.stardustBalance ?? 0 }}</strong>
              </div>
            </div>
          </div>
        </div>

        <nav class="winter-tabs" role="tablist" aria-label="雪乡围炉功能分区">
          <button
            v-for="tab in tabs"
            :key="tab.key"
            type="button"
            role="tab"
            :aria-selected="activeTab === tab.key"
            class="winter-tab"
            :class="{ 'winter-tab--active': activeTab === tab.key }"
            @click="activeTab = tab.key"
          >
            <span :class="tab.icon" aria-hidden="true" />
            <span>{{ tab.label }}</span>
          </button>
        </nav>
      </section>

      <!-- Tab 1: 祈愿 -->
      <section v-if="activeTab === 'wish'" class="feature-surface space-y-4">
        <header class="feature-heading">
          <div>
            <h3>围炉祈愿</h3>
            <p class="feature-muted m-0">
              累计祈愿 <strong class="tabular-nums">{{ data.wish?.totalWishCount ?? 0 }}</strong> 次
              <template v-if="data.wish?.dailyLimit > 0">
                · 今日已祈愿 <strong class="tabular-nums">{{ data.wish?.dailyWishCount ?? 0 }} / {{ data.wish.dailyLimit }}</strong>
              </template>
              · 珍品保底进度 <strong class="tabular-nums">{{ data.wish?.specialProgress ?? 0 }}</strong>
            </p>
          </div>
          <div class="winter-draw-actions">
            <BaseButton
              variant="secondary"
              :loading="busy"
              :disabled="!data.wish?.actions?.canDraw"
              @click="requestDraw(1)"
            >
              祈愿 1 次（10 券）
            </BaseButton>
            <BaseButton
              variant="primary"
              :loading="busy"
              :disabled="!data.wish?.actions?.canDrawTen"
              @click="requestDraw(10)"
            >
              祈愿 10 次（100 券）
            </BaseButton>
          </div>
        </header>

        <p v-if="data.wish?.actions?.drawReason" class="feature-muted m-0">
          {{ data.wish.actions.drawReason }}
        </p>
        <p v-else class="feature-muted m-0">
          单抽消耗 10 张祈愿券，十连消耗 100 张祈愿券；每累计祈愿 10 次额外赠送 1 次特殊祈愿。未使用的祈愿券活动结束后保留。
        </p>

        <div v-if="lastDrawRewards.length" class="winter-result-box">
          <div class="winter-result-box__head">
            <strong>本次祈愿获得</strong>
            <button type="button" class="winter-link-btn" @click="lastDrawRewards = []">
              收起
            </button>
          </div>
          <div class="winter-reward-grid">
            <div v-for="(item, idx) in lastDrawRewards" :key="`${item.name}-${idx}`" class="winter-reward-chip">
              <img v-if="item.image" :src="item.image" alt="" width="36" height="36">
              <div class="min-w-0">
                <div class="truncate text-sm font-medium">
                  {{ item.name }}
                </div>
                <div class="text-xs text-[var(--ui-muted)] tabular-nums">
                  ×{{ item.count }}
                  <span v-if="item.isNew" class="ml-1 text-[var(--ui-primary)] font-semibold">NEW</span>
                </div>
              </div>
            </div>
          </div>
        </div>

        <div class="winter-pool-toggle">
          <BaseButton variant="secondary" size="sm" @click="showPoolDetails = !showPoolDetails">
            {{ showPoolDetails ? '收起奖池概率' : '查看奖池与概率' }}
          </BaseButton>
        </div>

        <div v-if="showPoolDetails" class="space-y-4">
          <div v-if="data.wish?.pool?.special?.length">
            <h4 class="winter-subhead">
              核心珍品奖池
            </h4>
            <div class="winter-pool-grid">
              <div v-for="entry in data.wish.pool.special" :key="`sp-${entry.goodsId}`" class="winter-pool-item">
                <img v-if="entry.reward?.image" :src="entry.reward.image" alt="" width="36" height="36">
                <div class="min-w-0 flex-1">
                  <div class="truncate text-sm font-medium">
                    {{ entry.reward?.name }}
                  </div>
                  <div class="text-xs text-[var(--ui-muted)] tabular-nums">
                    ×{{ entry.reward?.count ?? 1 }} · {{ formatPercent(entry.probability) }}
                  </div>
                </div>
              </div>
            </div>
          </div>
          <div v-if="data.wish?.pool?.normal?.length">
            <h4 class="winter-subhead">
              常规奖池
            </h4>
            <div class="winter-pool-grid">
              <div v-for="entry in data.wish.pool.normal" :key="`nm-${entry.goodsId}`" class="winter-pool-item">
                <img v-if="entry.reward?.image" :src="entry.reward.image" alt="" width="36" height="36">
                <div class="min-w-0 flex-1">
                  <div class="truncate text-sm font-medium">
                    {{ entry.reward?.name }}
                  </div>
                  <div class="text-xs text-[var(--ui-muted)] tabular-nums">
                    ×{{ entry.reward?.count ?? 1 }} · {{ formatPercent(entry.probability) }}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      <!-- Tab 2: 兑换商店 -->
      <section v-else-if="activeTab === 'shop'" class="feature-surface space-y-4">
        <header class="feature-heading">
          <div>
            <h3>{{ data.shop?.name || '雪乡兑换商店' }}</h3>
            <p class="feature-muted m-0">
              当前持有雪乡星尘 <strong class="tabular-nums">{{ data.wish?.stardustBalance ?? 0 }}</strong>
            </p>
          </div>
          <div v-if="shopCategories.length > 1" class="winter-filter-row">
            <button
              v-for="cat in shopCategories"
              :key="cat"
              type="button"
              class="winter-filter-pill"
              :class="{ 'winter-filter-pill--active': shopCategory === cat }"
              @click="shopCategory = cat"
            >
              {{ cat }}
            </button>
          </div>
        </header>

        <div v-if="filteredShopGoods.length" class="winter-shop-grid">
          <article v-for="goods in filteredShopGoods" :key="goods.id" class="winter-shop-card">
            <div class="winter-shop-card__head">
              <img v-if="goods.item?.image" :src="goods.item.image" alt="" width="44" height="44" class="winter-shop-card__img">
              <div class="min-w-0 flex-1">
                <div class="truncate font-semibold">
                  {{ goods.name }}
                </div>
                <div class="text-xs text-[var(--ui-muted)] tabular-nums">
                  数量 ×{{ goods.item?.count ?? 1 }}
                  <template v-if="goods.remaining !== null">
                    · 剩余 {{ goods.remaining }} / {{ goods.purchaseLimit }}
                  </template>
                </div>
              </div>
            </div>
            <p v-if="goods.desc" class="winter-shop-card__desc">
              {{ goods.desc }}
            </p>
            <div class="winter-shop-card__foot">
              <div class="winter-cost-inline">
                <img v-if="goods.cost?.image" :src="goods.cost.image" alt="" width="20" height="20">
                <span class="tabular-nums">{{ goods.cost?.count ?? 0 }} {{ goods.cost?.name }}</span>
              </div>
              <BaseButton
                size="sm"
                :variant="goods.affordable ? 'primary' : 'secondary'"
                :loading="busy"
                :disabled="!goods.affordable"
                @click="requestExchange(goods)"
              >
                {{ goods.blockedByOwnership ? '已拥有' : goods.limitReached ? '已兑完' : '兑换' }}
              </BaseButton>
            </div>
          </article>
        </div>
        <p v-else class="feature-muted m-0">
          当前分类暂无可兑换商品。
        </p>
      </section>

      <!-- Tab 3: 有福同享 -->
      <section v-else-if="activeTab === 'share'" class="feature-surface space-y-4">
        <header class="feature-heading">
          <div>
            <h3>{{ data.share?.title || '有福同享' }}</h3>
            <p class="feature-muted m-0">
              当前积分 <strong class="tabular-nums">{{ data.share?.score ?? 0 }}</strong>
              · 今日已领好友礼包 <strong class="tabular-nums">{{ data.share?.claimedCount ?? 0 }} / {{ data.share?.claimLimit ?? 0 }}</strong>
              · 我的分享被领 <strong class="tabular-nums">{{ data.share?.poolClaimedCount ?? 0 }} / {{ data.share?.poolClaimLimit ?? 0 }}</strong>
            </p>
          </div>
          <div class="flex flex-wrap gap-2">
            <BaseButton
              size="sm"
              variant="secondary"
              :loading="busy"
              :disabled="!data.share?.canClaimDaily"
              @click="performShareAction('daily')"
            >
              {{ data.share?.dailyRewardClaimed ? '今日奖励已领' : '领取每日奖励' }}
            </BaseButton>
            <BaseButton
              size="sm"
              variant="primary"
              :loading="busy"
              :disabled="!!shareDisabledReason"
              :title="shareDisabledReason"
              @click="performShareAction('share')"
            >
              分享有福同享礼包{{ availableShareGifts.length ? ` (${availableShareGifts.length})` : '' }}
            </BaseButton>
            <BaseButton
              v-if="data.share?.canClaimMilestones"
              size="sm"
              variant="primary"
              :loading="busy"
              @click="performShareAction('milestones')"
            >
              一键领档位奖励
            </BaseButton>
          </div>
        </header>

        <p class="feature-muted m-0">
          每购买 50 张祈愿券可获得 1 个有福同享礼包；分享给好友领取后，分享者获得 1 点福气值，好友随机获得 1～3 张祈愿券。单礼包最多被 5 位好友领取，每人每日最多领取 3 次他人礼包。
        </p>
        <p v-if="shareDisabledReason" class="text-xs text-[var(--ui-warn)] m-0">
          {{ shareDisabledReason }}
        </p>

        <div v-if="generatedShareCode" class="winter-share-code-box">
          <div class="min-w-0 flex-1">
            <div class="text-xs text-[var(--ui-muted)] font-semibold">
              我的分享码（可发给好友在本页粘贴领取）
            </div>
            <code class="winter-share-code-text">{{ generatedShareCode }}</code>
          </div>
          <BaseButton size="sm" variant="secondary" @click="copyShareCode(generatedShareCode)">
            复制分享码
          </BaseButton>
        </div>

        <div class="winter-resolve-row">
          <BaseInput
            v-model="shareCodeInput"
            label="粘贴好友分享码领取礼包"
            placeholder="粘贴好友生成的雪乡围炉分享码…"
            class="min-w-0 flex-1"
            :disabled="busy || !data.share?.canResolve"
          />
          <BaseButton
            variant="primary"
            :loading="busy"
            :disabled="!shareCodeInput.trim() || !data.share?.canResolve"
            @click="performShareAction('resolve', { shareCode: shareCodeInput.trim() })"
          >
            领取好友礼包
          </BaseButton>
        </div>

        <div v-if="data.share?.milestones?.length" class="space-y-2">
          <h4 class="winter-subhead">
            积分档位奖励
          </h4>
          <div class="winter-milestone-grid">
            <div v-for="tier in data.share.milestones" :key="tier.id" class="winter-milestone-card">
              <div class="flex items-center justify-between gap-2">
                <strong class="tabular-nums">{{ tier.threshold }} 积分</strong>
                <span class="text-xs" :class="tier.state === 2 ? 'text-[var(--ui-primary)] font-semibold' : 'text-[var(--ui-muted)]'">
                  {{ tier.state === 3 ? '已领取' : tier.state === 2 ? '可领取' : '未达成' }}
                </span>
              </div>
              <div class="mt-2 flex flex-wrap gap-2">
                <span v-for="r in tier.rewards" :key="`${tier.id}-${r.id}`" class="inline-flex items-center gap-1 text-xs">
                  <img v-if="r.image" :src="r.image" alt="" width="20" height="20">
                  <span>{{ r.name }} ×{{ r.count }}</span>
                </span>
              </div>
            </div>
          </div>
        </div>

        <div class="space-y-2">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <h4 class="winter-subhead m-0">
              分享记录
            </h4>
            <div class="flex gap-2">
              <BaseButton size="sm" :variant="shareLogTab === 1 && shareLogsLoaded ? 'primary' : 'secondary'" :loading="busy" @click="loadShareLogs(1)">
                我发起的
              </BaseButton>
              <BaseButton size="sm" :variant="shareLogTab === 0 && shareLogsLoaded ? 'primary' : 'secondary'" :loading="busy" @click="loadShareLogs(0)">
                我领取的
              </BaseButton>
            </div>
          </div>
          <ul v-if="shareLogs.length" class="winter-log-list">
            <li v-for="entry in shareLogs" :key="entry.seq" class="winter-log-item">
              <div class="min-w-0 flex-1">
                <span class="font-medium">{{ entry.actor?.name || '好友' }}</span>
                <span v-if="entry.score" class="ml-2 text-xs text-[var(--ui-primary)] tabular-nums">+{{ entry.score }} 积分</span>
                <span class="ml-2 text-xs text-[var(--ui-muted)] tabular-nums">{{ formatLogTime(entry.created_at) }}</span>
              </div>
              <BaseButton v-if="entry.shareCode" size="sm" variant="secondary" @click="copyShareCode(entry.shareCode)">
                复制分享码
              </BaseButton>
            </li>
          </ul>
          <p v-else-if="shareLogsLoaded" class="feature-muted m-0">
            暂无分享记录。
          </p>
        </div>
      </section>

      <!-- Tab 4: 预算托管 -->
      <section v-else-if="activeTab === 'auto'" class="feature-surface space-y-4">
        <header class="feature-heading">
          <div>
            <h3>雪乡围炉预算托管</h3>
            <p class="feature-muted m-0">
              每 15 分钟检查一次活动状态，按每日预算上限与背包保留量执行，超出额度自动停止。
            </p>
          </div>
          <BaseButton variant="primary" size="sm" :loading="autoSaving" @click="saveAutoSettings">
            保存托管设置
          </BaseButton>
        </header>

        <div class="winter-auto-grid">
          <div class="winter-auto-card">
            <h4 class="winter-subhead">
              有福同享免费领奖
            </h4>
            <BaseSwitch v-model="autoForm.winter_wish_auto_claim" label="自动领取每日奖励与已达标福气档位" />
          </div>

          <div class="winter-auto-card space-y-3">
            <h4 class="winter-subhead">
              围炉祈愿预算
            </h4>
            <BaseSelect
              v-model="autoForm.winter_wish_auto_draw"
              label="自动祈愿档位"
              :options="drawAutoOptions"
            />
            <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <BaseInput
                v-model.number="autoForm.winter_wish_auto_max_tickets"
                type="number"
                :min="10"
                :max="3000"
                :step="10"
                label="每日最多消耗祈愿券（10 的倍数）"
                :disabled="autoForm.winter_wish_auto_draw === 0"
              />
              <BaseInput
                v-model.number="autoForm.winter_wish_auto_reserve_tickets"
                type="number"
                :min="0"
                :max="9999999"
                label="背包至少保留祈愿券"
                :disabled="autoForm.winter_wish_auto_draw === 0"
              />
            </div>
          </div>

          <div class="winter-auto-card space-y-3">
            <h4 class="winter-subhead">
              雪乡星尘兑换
            </h4>
            <BaseSelect
              v-model="autoForm.winter_wish_auto_exchange_id"
              label="自动兑换目标商品"
              :options="exchangeAutoOptions"
            />
            <BaseInput
              v-model.number="autoForm.winter_wish_auto_reserve_stardust"
              type="number"
              :min="0"
              :max="9999999"
              label="背包至少保留雪乡星尘"
              :disabled="!autoForm.winter_wish_auto_exchange_id"
            />
          </div>
        </div>
      </section>

      <!-- Tab 5: 掉落任务与规则 -->
      <section v-else class="feature-surface space-y-4">
        <div class="space-y-2">
          <h3 class="m-0 text-base font-semibold">
            每日掉落进度
          </h3>
          <div v-if="data.randomDrop?.length" class="winter-pool-grid">
            <div v-for="task in data.randomDrop" :key="task.id" class="winter-pool-item">
              <img v-if="task.gainItem?.image" :src="task.gainItem.image" alt="" width="36" height="36">
              <div class="min-w-0 flex-1">
                <div class="text-sm font-medium">
                  {{ task.desc || task.gainItem?.name }}
                </div>
                <div class="text-xs text-[var(--ui-muted)] tabular-nums">
                  今日掉落 {{ task.dropCount }} / {{ task.dailyLimit }}
                </div>
              </div>
            </div>
          </div>
          <p v-else class="feature-muted m-0">
            当前暂无掉落任务数据。
          </p>
        </div>

        <div v-if="data.rules?.length" class="space-y-2">
          <h3 class="m-0 text-base font-semibold">
            活动规则
          </h3>
          <ul class="winter-rules-list">
            <li v-for="(line, idx) in data.rules" :key="idx">
              {{ line }}
            </li>
          </ul>
        </div>
      </section>
    </template>

    <ConfirmModal
      :show="!!pending"
      :title="pending?.title || '确认操作'"
      :message="pending?.message || ''"
      :loading="busy"
      @cancel="pending = null"
      @confirm="runPendingAction"
    />
  </div>
</template>

<style scoped>
.winter-hero {
  position: relative;
  overflow: hidden;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius-card);
  background:
    linear-gradient(
      125deg,
      color-mix(in srgb, #1b365d 84%, transparent),
      color-mix(in srgb, #2e4a6b 76%, transparent) 55%,
      color-mix(in srgb, #8c4a27 72%, transparent)
    ),
    url('/activity-assets/winter-wish/img_skinLottery_bg1.png') center / cover no-repeat;
  color: #f8fafc;
}

.winter-hero__content {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 20px 22px 16px;
}

.winter-hero__brand {
  display: flex;
  flex-direction: column;
  gap: 6px;
  max-width: 520px;
}

.winter-hero__title-img {
  height: 44px;
  width: auto;
  object-fit: contain;
  align-self: flex-start;
}

.winter-hero__desc {
  margin: 0;
  font-size: 13px;
  line-height: 1.5;
  color: rgba(248, 250, 252, 0.88);
}

.winter-hero__currencies {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
}

.winter-currency-pill {
  display: inline-flex;
  align-items: center;
  gap: 10px;
  padding: 8px 14px;
  border-radius: 12px;
  background: rgba(15, 23, 42, 0.45);
  border: 1px solid rgba(255, 255, 255, 0.2);
  backdrop-filter: blur(6px);
}

.winter-currency-pill__label {
  display: block;
  font-size: 11px;
  color: rgba(248, 250, 252, 0.78);
}

.winter-currency-pill__value {
  font-size: 18px;
  line-height: 1.1;
  color: #fff;
}

.winter-tabs {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  padding: 10px 16px;
  background: rgba(15, 23, 42, 0.35);
  border-top: 1px solid rgba(255, 255, 255, 0.14);
}

.winter-tab {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 7px 14px;
  border: 1px solid transparent;
  border-radius: 999px;
  background: transparent;
  color: rgba(248, 250, 252, 0.86);
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  transition:
    background-color 0.15s ease,
    color 0.15s ease;
}

.winter-tab:hover {
  background: rgba(255, 255, 255, 0.14);
}

.winter-tab--active {
  background: #fff;
  color: #1e293b;
  font-weight: 600;
}

.winter-draw-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.winter-result-box {
  padding: 14px;
  border-radius: 12px;
  border: 1px solid color-mix(in srgb, var(--ui-primary) 40%, var(--ui-border));
  background: color-mix(in srgb, var(--ui-primary) 7%, var(--ui-surface));
}

.winter-result-box__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 10px;
}

.winter-link-btn {
  border: 0;
  background: transparent;
  color: var(--ui-muted);
  font-size: 12px;
  cursor: pointer;
}

.winter-reward-grid,
.winter-pool-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(190px, 1fr));
  gap: 10px;
}

.winter-reward-chip,
.winter-pool-item {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 12px;
  border: 1px solid var(--ui-border);
  border-radius: 10px;
  background: var(--ui-surface-solid, var(--ui-surface));
}

.winter-subhead {
  margin: 0 0 8px;
  font-size: 14px;
  font-weight: 600;
}

.winter-filter-row {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.winter-filter-pill {
  padding: 5px 13px;
  border-radius: 999px;
  border: 1px solid var(--ui-border);
  background: var(--ui-surface-soft);
  color: var(--ui-muted);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  transition: background-color 0.16s ease, color 0.16s ease, box-shadow 0.16s ease;
}

.winter-filter-pill--active {
  border-color: var(--ui-border-strong, var(--ui-border));
  background: var(--ui-selected-bg, #fff);
  color: var(--ui-ink);
  font-weight: 600;
  box-shadow: var(--ui-shadow-xs, 0 1px 4px rgba(15, 23, 42, 0.08));
}

.winter-auto-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(280px, 1fr));
  gap: 12px;
}

.winter-auto-card {
  padding: 16px;
  border: 1px solid var(--ui-border);
  border-radius: 14px;
  background: var(--ui-surface-soft);
}

.winter-shop-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(250px, 1fr));
  gap: 12px;
}

.winter-shop-card {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 14px;
  border: 1px solid var(--ui-border);
  border-radius: 12px;
  background: var(--ui-surface-solid, var(--ui-surface));
}

.winter-shop-card__head {
  display: flex;
  align-items: center;
  gap: 10px;
}

.winter-shop-card__img {
  border-radius: 8px;
  object-fit: contain;
  flex-shrink: 0;
}

.winter-shop-card__desc {
  margin: 0;
  font-size: 12px;
  line-height: 1.5;
  color: var(--ui-muted);
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.winter-shop-card__foot {
  margin-top: auto;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding-top: 8px;
  border-top: 1px solid var(--ui-border);
}

.winter-cost-inline {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
  font-weight: 600;
}

.winter-share-code-box {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 12px 14px;
  border-radius: 10px;
  border: 1px dashed var(--ui-primary);
  background: color-mix(in srgb, var(--ui-primary) 6%, var(--ui-surface));
}

.winter-share-code-text {
  display: block;
  margin-top: 4px;
  font-size: 12px;
  word-break: break-all;
}

.winter-resolve-row {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  gap: 10px;
}

.winter-milestone-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
  gap: 10px;
}

.winter-milestone-card {
  padding: 12px;
  border: 1px solid var(--ui-border);
  border-radius: 10px;
  background: var(--ui-surface-solid, var(--ui-surface));
}

.winter-log-list {
  margin: 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.winter-log-item {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 10px 12px;
  border: 1px solid var(--ui-border);
  border-radius: 10px;
}

.winter-rules-list {
  margin: 0;
  padding-left: 18px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: 13px;
  line-height: 1.6;
  color: var(--ui-muted);
}

@media (max-width: 640px) {
  .winter-hero__content {
    padding: 16px;
  }

  .winter-hero__title-img {
    height: 36px;
  }
}
</style>
