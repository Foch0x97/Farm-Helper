<script setup lang="ts">
import { useDebounceFn, useNow } from '@vueuse/core'
import { NButton } from 'naive-ui/es/button'
import { storeToRefs } from 'pinia'
import { computed, ref, watch } from 'vue'
import LevelForecast from '@/components/LevelForecast.vue'
import OverviewActivityCards from '@/components/OverviewActivityCards.vue'
import OverviewCareerPanel from '@/components/OverviewCareerPanel.vue'
import OverviewInventory from '@/components/OverviewInventory.vue'
import { BUCKETS, formatCount, formatDuration, formatHours, sortFacilities, useRanchClock, useRanchLoader, useRanchUnmountReset } from '@/components/ranch/ranch-shared'
import RanchGate from '@/components/ranch/RanchGate.vue'
import RunLogPanel from '@/components/RunLogPanel.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import { getAccountLoginLabel, useAccountStore } from '@/stores/account'
import { useRanchStore } from '@/stores/ranch'
import { useStatusStore } from '@/stores/status'

const accountStore = useAccountStore()
const { currentAccountId, currentAccount } = storeToRefs(accountStore)
const { status, currentAccountConnected: isOnline } = storeToRefs(useStatusStore())
const { state, loading } = storeToRefs(useRanchStore())
const { refresh } = useRanchLoader('overview')
const { remainingSeconds } = useRanchClock()
useRanchUnmountReset()

const facilities = computed<any[]>(() => sortFacilities(state.value?.facilities || []))
const pens = computed(() => facilities.value.filter(f => f.ranch))
const animals = computed(() => pens.value.flatMap(f => (f.ranch.animals || []).map((animal: any) => ({ animal, pen: f.name }))))
const blocked = computed(() => animals.value.filter(({ animal }) => animal.grassBlocked).length)

const displayName = computed(() => {
  const account = currentAccount.value
  const live = String(status.value?.accountId || '') === String(account?.id || '') ? status.value?.status?.name : ''
  const name = live || account?.nick || account?.name || '我的牧场'
  return account?.name && account.name !== name ? `${name} (${account.name})` : name
})
const avatar = computed(() => {
  const account = currentAccount.value
  const live = String(status.value?.accountId || '') === String(account?.id || '') ? String(status.value?.status?.avatarUrl || '').trim() : ''
  return live || String(account?.avatar || '').trim()
})
const failedAvatar = ref('')
watch(avatar, () => {
  failedAvatar.value = ''
})
const platformLabel = computed(() => getAccountLoginLabel(currentAccount.value))
const clock = useNow({ interval: 1000 })
const statusReceivedAt = ref(Date.now())
const liveStatus = computed(() => String(status.value?.accountId || '') === String(currentAccountId.value || '') ? status.value : null)
watch(liveStatus, () => {
  statusReceivedAt.value = Date.now()
}, { immediate: true })
const statusAge = computed(() => Math.max(0, Math.floor((clock.value.getTime() - statusReceivedAt.value) / 1000)))
const uptime = computed(() => liveStatus.value ? (Number(liveStatus.value.uptime) || 0) + statusAge.value : 0)
const expRate = computed(() => {
  const rate = state.value?.experience?.expPerHour
  return typeof rate === 'number' && Number.isFinite(rate) ? `${formatCount(Math.floor(rate))}/时` : '待统计'
})

const expPercent = computed(() => {
  const needed = Number(state.value?.neededExp) || 0
  return needed > 0 ? Math.min(100, Math.max(0, Number(state.value.currentExp) / needed * 100)) : 100
})
const expHint = computed(() => {
  if (!state.value?.neededExp)
    return '牧场已满级'
  const remain = Number(state.value.neededExp) - Number(state.value.currentExp)
  return `距 Lv.${Number(state.value.level) + 1} 还差 ${formatCount(Math.max(0, remain))} 经验`
})

const currency = (id: number) => state.value?.currencies?.find((c: any) => Number(c.id) === id)
const assetTiles = computed(() => [1007, 1002, 1005, 1008].map(id => currency(id)).filter(Boolean))
const inventoryItems = computed(() => {
  const buckets = BUCKETS.map(bucket => ({
    label: bucket.name,
    icon: bucket.id === 7004 ? 'i-farm-can-organic' : 'i-farm-can',
    value: formatHours(state.value?.buckets?.find((b: any) => Number(b.id) === bucket.id)?.seconds ?? 0),
  }))
  const dung = currency(7002)
  return [
    { label: '牧草', icon: 'i-carbon-sprout', value: formatCount(state.value?.grass ?? 0) },
    ...(dung ? [{ label: dung.name, icon: 'i-carbon-clean', value: formatCount(dung.count) }] : []),
    ...buckets,
  ]
})

function countdown(remain: number | null | undefined, quiet: boolean | undefined) {
  if (!isOnline.value)
    return '账号未登录'
  if (Number(liveStatus.value?.automationPausedUntil || 0) > Date.now())
    return '已暂停'
  if (quiet)
    return '静默中'
  if (remain === null)
    return '暂无待巡查'
  if (remain === undefined)
    return '--:--:--'
  const seconds = Math.max(0, remain - statusAge.value)
  return seconds ? formatUptime(seconds) : '巡查中…'
}
function formatUptime(seconds: number) {
  const part = (value: number) => String(Math.floor(value)).padStart(2, '0')
  return `${part(seconds / 3600)}:${part(seconds / 60 % 60)}:${part(seconds % 60)}`
}
const patrols = computed(() => {
  const next = liveStatus.value?.ranchNextChecks
  return [
    { label: '巡查', icon: 'i-farm-barn', value: countdown(next?.ownRemainSec, next?.ownQuiet) },
    { label: '好友巡查', icon: 'i-carbon-collaborate', value: countdown(next?.friendRemainSec, next?.friendQuiet) },
  ]
})

const refreshAfterOperation = useDebounceFn((accountId: string) => {
  if (accountId === currentAccountId.value && isOnline.value && !loading.value)
    void refresh()
}, 750)
watch(
  () => [liveStatus.value?.ranchOperations?.harvest, liveStatus.value?.ranchOperations?.produce] as const,
  ([harvest, produce], [previousHarvest, previousProduce]) => {
    if (state.value?.unlocked && currentAccountId.value && (harvest !== previousHarvest || produce !== previousProduce))
      void refreshAfterOperation(currentAccountId.value)
  },
)

const todayOperations = computed(() => {
  const operations = liveStatus.value?.ranchOperations
  return [
    { key: 'harvest', label: '收获', icon: 'i-farm-egg', count: formatCount(operations?.harvest ?? 0) },
    { key: 'produce', label: '生产', icon: 'i-farm-paw', count: formatCount(operations?.produce ?? 0) },
    { key: 'helpFarming', label: '帮忙', icon: 'i-carbon-collaborate', count: formatCount(operations?.helpFarming ?? 0) },
    { key: 'steal', label: '偷取', icon: 'i-carbon-run', count: formatCount(operations?.steal ?? 0) },
  ]
})

function facilityMeter(f: any) {
  if (f.state === 2)
    return { text: '待建造', percent: 0 }
  if (f.upgradeState)
    return { text: `升级中 · ${formatDuration(remainingSeconds(f.upgradeEndTime))}`, percent: 0 }
  if (f.ranch)
    return { text: `${f.ranch.count} / ${f.ranch.capacity}`, percent: f.ranch.capacity ? f.ranch.count / f.ranch.capacity * 100 : 0 }
  if (f.feed)
    return { text: `牧草 ${f.feed.count} / ${f.capacity}`, percent: f.capacity ? f.feed.count / f.capacity * 100 : 0 }
  return { text: `容量 ${f.capacity}`, percent: 0 }
}
</script>

<template>
  <div class="ranch-overview">
    <EmptyState v-if="!currentAccountId" title="请先选择账号" description="在左侧选择账号后查看牧场" icon="i-carbon-user-avatar" />
    <RanchGate v-else @retry="refresh">
      <div class="overview-top">
        <section class="account-summary" aria-label="牧场账号与资产">
          <div class="account-summary__main">
            <div class="account-identity">
              <div class="account-identity__avatar">
                <img v-if="avatar && avatar !== failedAvatar" :key="avatar" :src="avatar" alt="" width="76" height="76" @error="failedAvatar = avatar">
                <span v-else class="i-carbon-user-avatar" aria-hidden="true" />
              </div>
              <div class="account-identity__text">
                <p class="account-identity__status">
                  <i :class="{ online: isOnline }" />{{ isOnline ? '正在打理牧场' : '账号离线' }}<span v-if="platformLabel">{{ platformLabel }}</span>
                </p>
                <h2 :title="displayName">
                  {{ displayName }}
                </h2>
                <p class="account-identity__uptime">
                  {{ isOnline && liveStatus ? `本次已运行 ${formatUptime(uptime)}` : '上线后同步牧场进度与资产' }}
                </p>
              </div>
            </div>
            <div class="account-summary__aside">
              <div class="level-progress" :aria-label="`牧场等级 ${state.level}，经验进度 ${Math.floor(expPercent)}%`">
                <svg class="level-progress__ring" viewBox="0 0 104 104" aria-hidden="true">
                  <circle cx="52" cy="52" r="45" />
                  <circle class="level-progress__value" cx="52" cy="52" r="45" :stroke-dasharray="`${expPercent * 2.8274} 282.74`" />
                </svg>
                <div>
                  <span>等级</span>
                  <strong>{{ state.level }}</strong>
                </div>
              </div>
              <NButton class="account-summary__refresh" circle quaternary size="small" :loading="loading" title="刷新牧场" aria-label="刷新牧场" @click="refresh">
                <template #icon>
                  <span class="i-carbon-renew" aria-hidden="true" />
                </template>
              </NButton>
            </div>
          </div>

          <div class="account-summary__progress">
            <span>经验 <b>{{ formatCount(state.currentExp) }} / {{ state.neededExp ? formatCount(state.neededExp) : '—' }}</b></span>
            <span>本次效率 <b>{{ expRate }}</b></span>
          </div>
          <LevelForecast v-if="isOnline && state.experience?.forecast" class="account-summary__forecast" space="ranch" :forecast="state.experience.forecast" />
          <p v-else class="account-summary__hint">
            {{ expHint }}
          </p>

          <div class="asset-ledger">
            <div v-for="item in assetTiles" :key="item.id" class="asset-ledger__item">
              <span class="asset-ledger__label">{{ item.name }}</span>
              <strong :title="formatCount(item.count)">{{ formatCount(item.count) }}</strong>
            </div>
          </div>
        </section>

        <OverviewInventory
          :items="inventoryItems"
          :available="!!currentAccountId"
          :link-to="{ path: '/ranch/personal', query: { tab: 'bag' } }"
        />
      </div>

      <div v-if="blocked" class="ranch-alert" role="status">
        <span class="i-carbon-warning-alt" aria-hidden="true" />
        <span>牧草不足，{{ blocked }} 只动物已暂停成长。</span>
        <BaseButton variant="text" size="sm" to="/ranch/personal?tab=facilities">
          去补充牧草
        </BaseButton>
      </div>

      <div class="overview-activity">
        <OverviewActivityCards :online="isOnline" :patrols="patrols" :operations="todayOperations" />
      </div>

      <OverviewCareerPanel v-if="state.career" :key="currentAccountId" :career="state.career" title="牧场生涯" />

      <section v-if="facilities.length" class="ranch-facilities-panel" aria-label="牧场设施">
        <header class="ranch-facilities-panel__head">
          <h2>牧场设施</h2>
          <RouterLink :to="{ path: '/ranch/personal', query: { tab: 'facilities' } }">
            管理设施<span class="i-carbon-chevron-right" aria-hidden="true" />
          </RouterLink>
        </header>
        <div class="ranch-facilities">
          <div v-for="f in facilities" :key="f.id" class="ranch-facility" :class="{ 'is-pending': f.state === 2 }">
            <div class="ranch-facility__row">
              <span class="ranch-facility__name">{{ f.name }}<small>Lv.{{ f.level }}</small></span>
              <span class="ranch-facility__value">{{ facilityMeter(f).text }}</span>
            </div>
            <div class="ranch-facility__track" aria-hidden="true">
              <i :style="{ width: `${Math.min(100, facilityMeter(f).percent)}%` }" />
            </div>
          </div>
        </div>
      </section>

      <section class="overview-log" aria-label="运行日志">
        <RunLogPanel default-module="ranch" :max-logs="200" list-class="max-h-[45vh] min-h-[220px] flex-1" />
      </section>
    </RanchGate>
  </div>
</template>

<style scoped>
.ranch-overview {
  display: flex;
  flex-direction: column;
  gap: 24px;
  min-width: 0;
}
.overview-top {
  display: grid;
  grid-template-columns: minmax(0, 1.7fr) minmax(260px, 1fr);
  gap: 24px;
  align-items: stretch;
}
.account-summary {
  min-width: 0;
  background: var(--ui-surface-solid);
  border-radius: 20px;
  padding: 28px 28px 0;
  border: 1px solid var(--ui-border);
}
.account-summary__main {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 20px;
}
.account-summary__aside {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  flex: none;
}
.account-summary__refresh {
  margin-top: -4px;
}
.account-identity {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: 16px;
}
.account-identity__avatar {
  display: grid;
  place-items: center;
  width: 76px;
  height: 76px;
  flex: none;
  border-radius: 16px;
  color: var(--ui-muted);
  background: var(--ui-bg-soft);
  font-size: 32px;
  overflow: hidden;
}
.account-identity__avatar img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.account-identity__text {
  min-width: 0;
}
.account-identity h2 {
  font-size: 25px;
  letter-spacing: -0.7px;
  line-height: 1.4;
  font-weight: 650;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  margin: 7px 0 4px;
}
.account-identity__status {
  display: flex;
  gap: 7px;
  align-items: center;
  flex-wrap: wrap;
  color: var(--ui-muted);
  font-size: 11px;
}
.account-identity__status i {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--ui-subtle);
}
.account-identity__status i.online {
  background: #248a3d;
}
.account-identity__status span {
  padding-left: 7px;
  border-left: 1px solid var(--ui-border-strong);
}
.account-identity__uptime {
  color: var(--ui-muted);
  font-size: 12px;
}
.level-progress {
  position: relative;
  flex: none;
  height: 104px;
  width: 104px;
}
.level-progress__ring {
  width: 100%;
  height: 100%;
  fill: none;
  stroke: var(--ui-bg-soft);
  stroke-width: 5;
  transform: rotate(-90deg);
}
.level-progress__ring .level-progress__value {
  stroke: #248a3d;
  stroke-linecap: round;
}
.level-progress > div {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
}
.level-progress span {
  font-size: 10px;
  color: var(--ui-muted);
}
.level-progress strong {
  font-size: 30px;
  line-height: 1.2;
  letter-spacing: -1px;
  font-variant-numeric: tabular-nums;
}
.account-summary__progress {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 8px;
  margin: 20px 0 12px;
  color: var(--ui-muted);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}
.account-summary__progress b {
  color: var(--ui-ink);
  font-weight: 500;
  margin-left: 6px;
}
.account-summary__forecast {
  margin-top: 0 !important;
  padding-bottom: 16px;
  color: var(--ui-muted);
}
.account-summary__hint {
  margin: 0 0 16px;
  color: var(--ui-muted);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}
.asset-ledger {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  border-top: 1px solid var(--ui-border);
  padding: 20px 0 24px;
  gap: 12px;
}
.asset-ledger__item {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 5px;
}
.asset-ledger__label {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 11px;
  color: var(--ui-muted);
}
.asset-ledger__img {
  width: 14px;
  height: 14px;
  flex: none;
  object-fit: contain;
}
.asset-ledger__item strong {
  font-size: 24px;
  font-weight: 600;
  letter-spacing: -0.8px;
  font-variant-numeric: tabular-nums;
  overflow-wrap: anywhere;
}
.overview-activity {
  display: grid;
  grid-template-columns: minmax(260px, 1fr) minmax(0, 1.7fr);
  gap: 24px;
}
.overview-log {
  min-width: 0;
  background: var(--ui-surface-solid);
  border: 1px solid var(--ui-border);
  border-radius: 16px;
  padding: 24px;
}

.ranch-alert {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 8px;
  padding: 12px 16px;
  border: 1px solid color-mix(in srgb, var(--ui-warning) 30%, transparent);
  border-radius: 12px;
  color: var(--ui-warning);
  background: var(--ui-warning-soft);
  font-size: 13px;
}
.ranch-alert > :last-child {
  margin-left: auto;
}

.ranch-facilities-panel {
  min-width: 0;
  padding: 24px;
  border: 1px solid var(--ui-border);
  border-radius: 16px;
  background: var(--ui-surface-solid);
}
.ranch-facilities-panel__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 16px;
}
.ranch-facilities-panel__head h2 {
  font-size: 17px;
  font-weight: 600;
  letter-spacing: -0.3px;
  margin: 0;
}
.ranch-facilities-panel__head a {
  color: var(--ui-primary);
  display: inline-flex;
  align-items: center;
  gap: 3px;
  font-size: 11px;
}
.ranch-facilities-panel__head a:hover {
  text-decoration: underline;
}

.ranch-facilities {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
  gap: 16px 24px;
}
.ranch-facility {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
}
.ranch-facility__row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 10px;
  font-size: 13px;
}
.ranch-facility__name {
  font-weight: 600;
  color: var(--ui-ink);
}
.ranch-facility__name small {
  margin-left: 6px;
  font-size: 11px;
  font-weight: 500;
  color: var(--ui-muted);
  font-variant-numeric: tabular-nums;
}
.ranch-facility__value {
  font-size: 12px;
  color: var(--ui-muted);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.ranch-facility__track {
  height: 6px;
  overflow: hidden;
  border-radius: 999px;
  background: var(--ui-bg-soft);
}
.ranch-facility__track i {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: var(--ui-primary-fill);
}
.ranch-facility.is-pending {
  opacity: 0.62;
}

@media (max-width: 1099px) {
  .overview-top {
    grid-template-columns: minmax(0, 1fr);
  }
  .account-summary {
    padding-top: 24px;
  }
  .overview-activity {
    grid-template-columns: minmax(240px, 1fr) minmax(0, 1.3fr);
  }
}
@media (max-width: 639px) {
  .ranch-overview {
    gap: 16px;
  }
  .overview-top,
  .overview-activity {
    display: flex;
    flex-direction: column;
    gap: 16px;
  }
  .account-summary {
    padding: 20px 18px 0;
    border-radius: 16px;
  }
  .account-summary__main {
    gap: 8px;
  }
  .account-identity {
    gap: 10px;
  }
  .account-identity__avatar {
    width: 60px;
    height: 60px;
    border-radius: 12px;
    font-size: 24px;
  }
  .account-identity h2 {
    font-size: 19px;
  }
  .account-identity__uptime {
    font-size: 11px;
  }
  .level-progress {
    width: 76px;
    height: 76px;
  }
  .level-progress strong {
    font-size: 24px;
  }
  .asset-ledger {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 20px;
  }
  .asset-ledger__item strong {
    font-size: 24px;
  }
  .ranch-facilities-panel,
  .overview-log {
    padding: 18px 14px;
  }
}
</style>
