<script setup lang="ts">
import { storeToRefs } from 'pinia'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import api, { getApiErrorMessage } from '@/api'
import BaseButton from '@/components/ui/BaseButton.vue'
import { useAccountStore } from '@/stores/account'

const ANNUAL_START = Date.parse('2026-12-31T10:00:00+08:00')
const ANNUAL_END = Date.parse('2027-01-08T00:00:00+08:00')

const accountStore = useAccountStore()
const { currentAccountId } = storeToRefs(accountStore)

const now = ref(Date.now())
const inSeason = computed(() => now.value >= ANNUAL_START && now.value < ANNUAL_END)
const loading = ref(false)
const error = ref('')
const status = ref<{
  active: boolean
  readAt: number
  entry: 'listed' | 'hidden' | 'absent' | 'incomplete'
} | null>(null)

const timeFormatter = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai',
  month: 'numeric',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})

let timer: ReturnType<typeof setTimeout> | undefined

function syncClock() {
  clearTimeout(timer)
  now.value = Date.now()
  const next = now.value < ANNUAL_START ? ANNUAL_START : ANNUAL_END
  if (now.value < next)
    timer = setTimeout(syncClock, Math.min(next - now.value, 2_147_483_647))
}

async function checkEntry(force = true) {
  syncClock()
  const id = String(currentAccountId.value || '')
  if (!id || !inSeason.value || loading.value)
    return
  loading.value = true
  error.value = ''
  try {
    const { data } = await api.get('/api/activity-center/annual-report', {
      params: force ? { force: 1 } : undefined,
      headers: { 'x-account-id': id },
      skipErrorToast: true,
    } as any)
    if (!data?.ok)
      throw new Error(data?.error || '年度报告入口查询失败')
    status.value = data.data
  }
  catch (cause) {
    error.value = getApiErrorMessage(cause, '年度报告入口查询失败，请稍后重试')
  }
  finally {
    loading.value = false
    now.value = Date.now()
  }
}

watch(currentAccountId, () => {
  status.value = null
  error.value = ''
})

onMounted(() => {
  syncClock()
  globalThis.document?.addEventListener?.('visibilitychange', syncClock)
})

onBeforeUnmount(() => {
  clearTimeout(timer)
  globalThis.document?.removeEventListener?.('visibilitychange', syncClock)
})
</script>

<template>
  <section v-if="inSeason && currentAccountId" class="ov-module annual-report-card" aria-label="年度报告入口">
    <div class="annual-report-card__head">
      <div class="annual-report-card__title">
        <img src="/nav-icons/farm-book.svg" alt="" width="24" height="24" class="annual-report-card__icon">
        <div class="min-w-0">
          <h3>年度报告入口</h3>
          <p class="annual-report-card__meta">
            北京时间 12 月 31 日 10:00 至 1 月 7 日 23:59
          </p>
        </div>
      </div>
      <BaseButton variant="secondary" size="sm" :loading="loading" @click="checkEntry(true)">
        {{ status ? '刷新入口状态' : '查询入口状态' }}
      </BaseButton>
    </div>

    <p v-if="error" role="alert" class="annual-report-card__error">
      {{ error }}
    </p>
    <p v-else-if="status?.active === false" class="annual-report-card__body">
      当前不在年度报告活动期。
    </p>
    <p v-else-if="status?.active" class="annual-report-card__body" aria-live="polite">
      北京时间 {{ timeFormatter.format(status.readAt) }} ·
      <template v-if="status.entry === 'listed'">
        当前账号的活动列表已显示「年度报告」，请在微信 / QQ 小游戏客户端内打开该入口查看个人年度数据。
      </template>
      <template v-else-if="status.entry === 'hidden'">
        本次活动列表中「年度报告」入口处于隐藏状态。
      </template>
      <template v-else-if="status.entry === 'absent'">
        本次活动列表暂未出现「年度报告」入口。
      </template>
      <template v-else>
        本次未读到完整的「年度报告」入口配置。
      </template>
    </p>
    <p v-else class="annual-report-card__body">
      可点击右侧按钮实时检测当前账号的活动列表是否已下发「年度报告」入口（个人年度报告内容仅在小游戏内查看）。
    </p>
  </section>
</template>

<style scoped>
.annual-report-card {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.annual-report-card__head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.annual-report-card__title {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}

.annual-report-card__icon {
  flex-shrink: 0;
  border-radius: 8px;
}

.annual-report-card__title h3 {
  margin: 0;
  font-size: var(--text-heading, 15px);
  font-weight: var(--fw-650, 650);
  color: var(--ui-ink);
}

.annual-report-card__meta {
  margin: 2px 0 0;
  font-size: var(--text-caption, 12px);
  color: var(--ui-muted);
}

.annual-report-card__body {
  margin: 0;
  font-size: var(--text-body, 13.5px);
  line-height: 1.55;
  color: var(--ui-ink);
}

.annual-report-card__error {
  margin: 0;
  font-size: var(--text-body, 13.5px);
  color: var(--ui-danger);
}
</style>
