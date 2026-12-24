<script setup lang="ts">
import type { ActivityDirectoryItemDto } from '@/stores/activity-center'
import { computed, ref, watch } from 'vue'
import api, { getApiErrorMessage } from '@/api'
import ActivityBackBar from '@/components/activity/ActivityBackBar.vue'
import { useAccountStore } from '@/stores/account'

const props = withDefaults(defineProps<{
  activity: ActivityDirectoryItemDto
  icon?: string
  space?: 'farm' | 'ranch'
}>(), {
  icon: '',
  space: 'farm',
})

const emit = defineEmits<{ back: [] }>()

const accountStore = useAccountStore()
const loading = ref(false)
const error = ref('')
const detail = ref<any>(null)
let loadSeq = 0

const dateTimeFormatter = new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
})

function formatSec(sec: number | null | undefined) {
  const n = Number(sec || 0)
  if (!Number.isFinite(n) || n <= 0)
    return ''
  return dateTimeFormatter.format(n * 1000)
}

function formatMs(ms: number | null | undefined) {
  const n = Number(ms || 0)
  if (!Number.isFinite(n) || n <= 0)
    return ''
  return dateTimeFormatter.format(n)
}

const backLabel = computed(() => props.space === 'ranch' ? '返回牧场活动' : '返回农场活动')
const title = computed(() => detail.value?.name || props.activity.name || `活动 ${props.activity.id}`)
const subtitle = computed(() => {
  const parts: string[] = [`编号 ${props.activity.id}`]
  const endSec = Number(detail.value?.endTime || 0)
  if (endSec > 0)
    parts.push(`结束时间 ${formatSec(endSec)}`)
  else if (props.activity.endTime)
    parts.push(`结束时间 ${formatMs(props.activity.endTime)}`)
  return parts.join(' · ')
})

const allGoods = computed(() => {
  const own = Array.isArray(detail.value?.goods) ? detail.value.goods : []
  const childGoods = (Array.isArray(detail.value?.children) ? detail.value.children : [])
    .flatMap((c: any) => Array.isArray(c.goods) ? c.goods : [])
  return [...own, ...childGoods]
})

const allRules = computed(() => {
  const list: Array<{ title: string, paragraphs: string[] }> = []
  if (detail.value?.rules?.paragraphs?.length)
    list.push(detail.value.rules)
  for (const child of (Array.isArray(detail.value?.children) ? detail.value.children : [])) {
    if (child?.rules?.paragraphs?.length)
      list.push({ title: child.rules.title || child.name, paragraphs: child.rules.paragraphs })
  }
  return list
})

const showcaseItems = computed(() => Array.isArray(detail.value?.showcaseItems) ? detail.value.showcaseItems : [])
const ownedShowcaseCount = computed(() => showcaseItems.value.filter((item: any) => item.owned).length)
const hasAnyContent = computed(() => showcaseItems.value.length > 0 || allGoods.value.length > 0 || allRules.value.length > 0)

async function load() {
  const accountId = String(accountStore.currentAccountId || '')
  const groupId = String(props.activity.id || '').trim()
  const seq = ++loadSeq
  error.value = ''
  if (!accountId || !groupId) {
    detail.value = null
    return
  }
  loading.value = true
  try {
    const { data } = await api.get('/api/activity-center/group', {
      params: { groupId, scene: props.space === 'ranch' ? 2 : 1 },
      headers: { 'x-account-id': accountId },
      skipErrorToast: true,
    } as any)
    if (seq !== loadSeq)
      return
    if (!data?.ok)
      throw new Error(getApiErrorMessage(data, '读取活动详情失败'))
    detail.value = data.data || null
  }
  catch (cause) {
    if (seq === loadSeq)
      error.value = getApiErrorMessage(cause, '读取活动详情失败')
  }
  finally {
    if (seq === loadSeq)
      loading.value = false
  }
}

watch(() => [accountStore.currentAccountId, props.activity.id, props.space], () => {
  void load()
}, { immediate: true })
</script>

<template>
  <div class="page-stack space-y-4">
    <ActivityBackBar
      :back-label="backLabel"
      :icon="icon"
      :title="title"
      :subtitle="subtitle"
      show-refresh
      :loading="loading"
      :refresh-disabled="!accountStore.currentAccountId"
      @refresh="load"
      @back="emit('back')"
    />

    <p v-if="error" role="alert" class="feature-error">
      {{ error }}
    </p>
    <p v-if="loading && !detail" role="status" class="feature-muted">
      正在读取活动详情…
    </p>

    <section v-if="showcaseItems.length" class="feature-surface" aria-label="本期奖励与持有情况">
      <header class="feature-heading">
        <div>
          <h3>本期奖励与道具</h3>
          <p class="feature-muted">
            已持有 {{ ownedShowcaseCount }} / {{ showcaseItems.length }} 项
          </p>
        </div>
      </header>
      <div class="showcase-grid">
        <div v-for="item in showcaseItems" :key="item.id" class="showcase-card" :class="{ 'is-owned': item.owned }">
          <div class="showcase-card__thumb">
            <img v-if="item.image" :src="item.image" alt="" width="40" height="40" loading="lazy">
            <span v-else class="i-carbon-gift text-xl text-[var(--ui-muted)]" aria-hidden="true" />
          </div>
          <div class="showcase-card__body">
            <div class="showcase-card__name">
              <strong>{{ item.name }}</strong>
              <span class="showcase-card__badge" :class="{ 'is-owned': item.owned }">
                {{ item.count === null ? '未同步' : (item.owned ? `持有 ×${item.count}` : '未持有') }}
              </span>
            </div>
            <p v-if="item.desc" class="showcase-card__desc">
              {{ item.desc }}
            </p>
          </div>
        </div>
      </div>
    </section>

    <section v-if="allGoods.length" class="feature-surface" aria-label="活动兑换清单">
      <header class="feature-heading">
        <div>
          <h3>活动兑换清单</h3>
          <p class="feature-muted">
            共 {{ allGoods.length }} 件活动商品
          </p>
        </div>
      </header>
      <div class="showcase-grid">
        <div v-for="goods in allGoods" :key="goods.goodsId" class="showcase-card" :class="{ 'is-owned': goods.owned }">
          <div class="showcase-card__thumb">
            <img v-if="goods.item?.image" :src="goods.item.image" alt="" width="40" height="40" loading="lazy">
            <span v-else class="i-carbon-shopping-bag text-xl text-[var(--ui-muted)]" aria-hidden="true" />
          </div>
          <div class="showcase-card__body">
            <div class="showcase-card__name">
              <strong>{{ goods.name || goods.item?.name || `商品 ${goods.goodsId}` }}</strong>
              <span v-if="goods.owned" class="showcase-card__badge is-owned">已拥有</span>
            </div>
            <p v-if="goods.cost?.name" class="showcase-card__desc">
              消耗 {{ goods.cost.name }} ×{{ goods.cost.count }}
            </p>
          </div>
        </div>
      </div>
    </section>

    <section v-if="allRules.length" class="feature-surface" aria-label="活动规则">
      <header class="feature-heading">
        <h3>活动说明</h3>
      </header>
      <div class="rules-stack">
        <div v-for="(block, idx) in allRules" :key="idx" class="rules-block">
          <h4 v-if="block.title" class="rules-block__title">
            {{ block.title }}
          </h4>
          <p v-for="(line, li) in block.paragraphs" :key="li" class="rules-block__line">
            {{ line }}
          </p>
        </div>
      </div>
    </section>

    <p v-else-if="!loading && !error && !hasAnyContent" class="feature-muted">
      当前活动暂无可展示内容。
    </p>
  </div>
</template>

<style scoped>
.showcase-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(280px, 100%), 1fr));
  gap: 10px;
}

.showcase-card {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  padding: 12px;
  border: 1px solid var(--ui-border);
  border-radius: 12px;
  background: var(--ui-surface-soft);
  min-width: 0;
}

.showcase-card.is-owned {
  border-color: color-mix(in srgb, var(--ui-primary) 35%, var(--ui-border));
  background: color-mix(in srgb, var(--ui-primary-soft) 35%, var(--ui-surface-soft));
}

.showcase-card__thumb {
  width: 44px;
  height: 44px;
  flex: none;
  display: grid;
  place-items: center;
  border: 1px solid var(--ui-border);
  border-radius: 10px;
  background: var(--ui-surface);
  overflow: hidden;
}

.showcase-card__thumb img {
  width: 38px;
  height: 38px;
  object-fit: contain;
}

.showcase-card__body {
  min-width: 0;
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.showcase-card__name {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}

.showcase-card__name strong {
  font-size: 13.5px;
  color: var(--ui-ink);
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.showcase-card__badge {
  flex: none;
  padding: 1px 7px;
  border-radius: 999px;
  background: var(--ui-bg-soft);
  color: var(--ui-muted);
  font-size: 11px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.showcase-card__badge.is-owned {
  background: var(--ui-primary-soft);
  color: var(--ui-primary);
}

.showcase-card__desc {
  margin: 0;
  font-size: 12px;
  color: var(--ui-muted);
  line-height: 1.45;
}

.rules-stack {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.rules-block__title {
  margin: 0 0 4px;
  font-size: 13.5px;
  font-weight: 600;
  color: var(--ui-ink);
}

.rules-block__line {
  margin: 0 0 4px;
  font-size: 12.5px;
  color: var(--ui-muted);
  line-height: 1.6;
}
</style>
