<script setup lang="ts">
import type { Account } from '@/stores/account'
import { isAxiosError } from 'axios'
import { computed, onUnmounted, ref, shallowRef, watch } from 'vue'
import api from '@/api'
import StrategySettingsCard from '@/components/settings/StrategySettingsCard.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import BaseSelect from '@/components/ui/BaseSelect.vue'
import { getAccountLoginLabel, getPlatformClass } from '@/stores/account'
import { useToastStore } from '@/stores/toast'

interface HarvestLink {
  mainAccountId: string | null
  altAccountIds: string[]
  eligibleMainAccountIds: string[]
}

interface HarvestLinkResponse {
  ok: boolean
  data?: HarvestLink
  error?: string
}

const props = withDefaults(defineProps<{
  accountId: string
  accounts: Account[]
  embedded?: boolean
}>(), { embedded: false })

const emit = defineEmits<{
  openAccount: [accountId: string]
  summaryChange: [summary: { text: string, active: boolean }]
}>()

const toast = useToastStore()
const link = ref<HarvestLink | null>(null)
const chosenMain = ref<string | undefined>(undefined)
const altSearch = shallowRef('')
const brokenAvatars = ref<Set<string>>(new Set())
const loading = ref(false)
const saving = ref(false)
const error = ref('')
let controller: AbortController | null = null
let loadSeq = 0

const endpoint = computed(() => `/api/accounts/${encodeURIComponent(props.accountId)}/harvest-link`)
const selectableMainIds = computed(() => link.value?.eligibleMainAccountIds ?? [])
const accountMap = computed(() => new Map(props.accounts.map(item => [String(item.id), item])))

const canSave = computed(() => Boolean(link.value
  && link.value.altAccountIds.length === 0
  && chosenMain.value
  && chosenMain.value !== link.value.mainAccountId
  && selectableMainIds.value.includes(chosenMain.value)
  && !saving.value))

const roleKind = computed<'main' | 'alt' | 'none'>(() => {
  if (!link.value)
    return 'none'
  if (link.value.mainAccountId)
    return 'alt'
  if (link.value.altAccountIds.length)
    return 'main'
  return 'none'
})

const roleSummary = computed(() => {
  if (!link.value)
    return loading.value ? '读取中' : '未关联'
  if (link.value.mainAccountId)
    return '小号'
  if (link.value.altAccountIds.length)
    return `大号 · ${link.value.altAccountIds.length} 个小号`
  return '未关联'
})

const roleActive = computed(() => Boolean(link.value?.mainAccountId || link.value?.altAccountIds.length))

watch([roleSummary, roleActive], ([text, active]) => {
  emit('summaryChange', { text, active })
}, { immediate: true })

function getAccountMeta(id: string) {
  const acc = accountMap.value.get(String(id))
  const name = acc?.name || acc?.nick || `账号 #${id}`
  const platformLabel = acc?.platform ? getAccountLoginLabel(acc) : ''
  const platformClass = acc?.platform ? getPlatformClass(acc.platform) : ''
  const avatar = String(acc?.avatar || '').trim()
  const showAvatar = Boolean(avatar) && !brokenAvatars.value.has(String(id))
  return {
    id: String(id),
    name,
    uin: acc?.uin ? String(acc.uin) : '',
    running: Boolean(acc?.running),
    platformLabel,
    platformClass,
    avatar,
    showAvatar,
  }
}

function onAvatarError(id: string) {
  brokenAvatars.value = new Set([...brokenAvatars.value, String(id)])
}

const currentMeta = computed(() => getAccountMeta(props.accountId))
const mainMeta = computed(() => link.value?.mainAccountId ? getAccountMeta(link.value.mainAccountId) : null)

const altMetas = computed(() => (link.value?.altAccountIds || []).map(getAccountMeta))
const runningAltCount = computed(() => altMetas.value.filter(a => a.running).length)

const filteredAltMetas = computed(() => {
  const q = altSearch.value.trim().toLowerCase()
  if (!q)
    return altMetas.value
  return altMetas.value.filter(a =>
    a.name.toLowerCase().includes(q)
    || a.id.includes(q)
    || a.uin.toLowerCase().includes(q)
    || a.platformLabel.toLowerCase().includes(q),
  )
})

const mainSelectOptions = computed(() => selectableMainIds.value.map((id) => {
  const m = getAccountMeta(id)
  const suffix = [
    `#${m.id}`,
    m.platformLabel,
    m.running ? '运行中' : '已停止',
  ].filter(Boolean).join(' · ')
  return {
    value: m.id,
    label: `${m.name}（${suffix}）`,
  }
}))

function applyLink(response: HarvestLinkResponse, fallback: string) {
  if (!response.ok || !response.data)
    throw new Error(response.error || fallback)
  link.value = response.data
  chosenMain.value = response.data.mainAccountId || undefined
}

function errorMessage(cause: unknown, fallback: string) {
  if (isAxiosError<HarvestLinkResponse>(cause))
    return cause.response?.data?.error || fallback
  return cause instanceof Error ? cause.message : fallback
}

async function loadLink() {
  controller?.abort()
  const seq = ++loadSeq
  const id = String(props.accountId || '').trim()
  error.value = ''
  link.value = null
  chosenMain.value = undefined
  altSearch.value = ''
  if (!id) {
    loading.value = false
    return
  }
  const currentController = new AbortController()
  controller = currentController
  loading.value = true
  try {
    const { data } = await api.get<HarvestLinkResponse>(endpoint.value, {
      skipErrorToast: true,
      signal: currentController.signal,
    } as any)
    if (seq !== loadSeq)
      return
    applyLink(data, '读取收获关联失败，请重试')
  }
  catch (cause: unknown) {
    if (seq === loadSeq && !currentController.signal.aborted)
      error.value = errorMessage(cause, '读取收获关联失败，请重试')
  }
  finally {
    if (seq === loadSeq)
      loading.value = false
  }
}

async function saveLink(mainAccountId: string | null) {
  if (mainAccountId === null ? !link.value?.mainAccountId || saving.value : !canSave.value)
    return

  const fallback = mainAccountId ? '保存关联失败，请重试' : '解除关联失败，请重试'
  saving.value = true
  error.value = ''
  try {
    const { data } = await api.put<HarvestLinkResponse>(
      endpoint.value,
      { mainAccountId },
      { skipErrorToast: true } as any,
    )
    applyLink(data, fallback)
    toast.success(mainAccountId ? '收获关联已保存' : '已解除关联，小号恢复原有收获规则')
  }
  catch (cause: unknown) {
    error.value = errorMessage(cause, fallback)
  }
  finally {
    saving.value = false
  }
}

watch(() => props.accountId, () => {
  void loadLink()
}, { immediate: true })

onUnmounted(() => {
  controller?.abort()
})
</script>

<template>
  <component
    :is="embedded ? 'div' : StrategySettingsCard"
    v-bind="embedded ? { class: 'hl-root' } : {
      icon: 'i-carbon-connection-signal',
      iconTone: 'blue',
      title: '大小号收获联动',
      collapsible: true,
      defaultOpen: false,
      summary: roleSummary,
      summaryActive: roleActive,
    }"
  >
    <div class="hl-body">
      <p v-if="loading && !link" role="status" class="hl-muted">
        正在读取收获关联…
      </p>

      <div v-if="error" class="hl-error" role="alert">
        <span>{{ error }}</span>
        <BaseButton v-if="!saving" size="sm" variant="text" @click="loadLink">
          重新读取
        </BaseButton>
      </div>

      <template v-if="link">
        <!-- 关系总览卡（紧凑限宽，彻底取代通屏长条） -->
        <div v-if="roleKind === 'alt' && mainMeta" class="hl-relation">
          <div class="hl-node">
            <div class="hl-avatar">
              <img
                v-if="currentMeta.showAvatar"
                :src="currentMeta.avatar"
                alt=""
                width="32"
                height="32"
                @error="onAvatarError(currentMeta.id)"
              >
              <span v-else class="i-carbon-user" aria-hidden="true" />
            </div>
            <div class="min-w-0 flex-1">
              <div class="hl-node__top">
                <span class="hl-role-tag hl-role-tag--alt">当前 · 小号</span>
                <span class="hl-id">#{{ currentMeta.id }}</span>
              </div>
              <div class="hl-node__name">
                {{ currentMeta.name }}
              </div>
            </div>
          </div>

          <div class="hl-arrow" aria-hidden="true">
            <span class="hl-arrow__label">优先给大号偷</span>
            <span class="i-carbon-arrow-right text-base" />
          </div>

          <div class="hl-node hl-node--main">
            <div class="hl-avatar">
              <img
                v-if="mainMeta.showAvatar"
                :src="mainMeta.avatar"
                alt=""
                width="32"
                height="32"
                @error="onAvatarError(mainMeta.id)"
              >
              <span v-else class="i-carbon-user" aria-hidden="true" />
            </div>
            <div class="min-w-0 flex-1">
              <div class="hl-node__top">
                <span class="hl-role-tag hl-role-tag--main">关联大号</span>
                <span class="hl-status-dot" :class="{ 'is-on': mainMeta.running }" />
                <span class="hl-status-text">{{ mainMeta.running ? '运行中' : '已停止' }}</span>
                <span class="hl-id">#{{ mainMeta.id }}</span>
              </div>
              <div class="hl-node__name">
                {{ mainMeta.name }}
              </div>
            </div>
            <BaseButton size="sm" variant="secondary" @click="emit('openAccount', mainMeta.id)">
              切换
            </BaseButton>
          </div>
        </div>

        <!-- 大号视角：紧凑摘要条 + 可搜索多列小号卡片墙（加到 10~30 个也清晰可辨） -->
        <div v-else-if="roleKind === 'main'" class="hl-main-wrap">
          <div class="hl-summary-bar">
            <div class="hl-summary-bar__left">
              <span class="hl-role-tag hl-role-tag--main">当前 · 大号</span>
              <span class="hl-summary-stat">已关联 <strong>{{ altMetas.length }}</strong> 个小号</span>
              <span class="hl-summary-stat hl-summary-stat--muted">
                运行中 <strong>{{ runningAltCount }}</strong> · 已停 {{ altMetas.length - runningAltCount }}
              </span>
            </div>
            <div v-if="altMetas.length > 4" class="hl-search">
              <BaseInput
                v-model="altSearch"
                aria-label="筛选已关联小号"
                placeholder="搜备注 / #ID…"
                autocomplete="off"
              />
            </div>
          </div>

          <div v-if="filteredAltMetas.length" class="hl-alt-grid">
            <div v-for="alt in filteredAltMetas" :key="alt.id" class="hl-alt-card">
              <div class="hl-avatar hl-avatar--sm">
                <img
                  v-if="alt.showAvatar"
                  :src="alt.avatar"
                  alt=""
                  width="28"
                  height="28"
                  @error="onAvatarError(alt.id)"
                >
                <span v-else class="i-carbon-user" aria-hidden="true" />
              </div>
              <div class="min-w-0 flex-1">
                <div class="hl-alt-card__top">
                  <span class="hl-alt-card__name" :title="alt.name">{{ alt.name }}</span>
                  <span class="hl-id">#{{ alt.id }}</span>
                </div>
                <div class="hl-alt-card__meta">
                  <span class="hl-status-dot" :class="{ 'is-on': alt.running }" />
                  <span>{{ alt.running ? '运行中' : '已停止' }}</span>
                  <span v-if="alt.platformLabel" class="hl-platform" :class="alt.platformClass">
                    {{ alt.platformLabel }}
                  </span>
                </div>
              </div>
              <BaseButton size="sm" variant="text" :aria-label="`切换到小号 ${alt.name}`" @click="emit('openAccount', alt.id)">
                切换
              </BaseButton>
            </div>
          </div>
          <p v-else class="hl-muted">
            没有匹配「{{ altSearch }}」的小号。
          </p>
        </div>

        <!-- 未关联状态：紧凑徽章提示 -->
        <div v-else class="hl-unlinked-badge">
          <span class="hl-role-tag">当前 · 未关联</span>
          <span class="hl-muted">尚未绑定大号，也无小号关联到当前账号。</span>
        </div>

        <!-- 选择 / 修改 / 解除关联表单（使用统一 BaseSelect 支持搜索筛选，紧凑同行对齐） -->
        <form v-if="!link.altAccountIds.length" class="hl-form" @submit.prevent="saveLink(chosenMain || null)">
          <div v-if="selectableMainIds.length" class="hl-form__row">
            <div class="hl-form__select">
              <BaseSelect
                v-model="chosenMain"
                label="绑定大号账号"
                filterable
                placeholder="搜索或选择同平台大号…"
                :disabled="saving"
                :options="mainSelectOptions"
              />
            </div>
            <div class="hl-form__actions">
              <BaseButton type="submit" size="sm" variant="primary" :loading="saving" :disabled="!canSave">
                保存关联
              </BaseButton>
              <BaseButton v-if="link.mainAccountId" size="sm" variant="outline" :disabled="saving" @click="saveLink(null)">
                解除关联
              </BaseButton>
            </div>
          </div>
          <p v-else class="hl-muted">
            暂无可关联的同平台大号（须归属当前面板用户、平台相同且非同一游戏账号）。
          </p>
        </form>

        <p class="hl-hint">
          关联后小号成熟会优先等待大号定向偷取，再凭回执或服务端记录放行收获；小号巡查自动避开关联大号。同 IP 多账号高频联动存在风控风险，请按需开启。
        </p>
      </template>
    </div>
  </component>
</template>

<style scoped>
.hl-root {
  min-width: 0;
  container-type: inline-size;
}

.hl-body {
  display: flex;
  flex-direction: column;
  gap: 14px;
  width: 100%;
  font-size: 13px;
}

/* 1. 小号 -> 大号 关系图卡 */
.hl-relation {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto minmax(0, 1.15fr);
  align-items: center;
  gap: 10px 14px;
  padding: 12px 14px;
  border: 1px solid var(--ui-border);
  border-radius: 12px;
  background: var(--ui-surface-soft);
}

.hl-node {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
  padding: 8px 10px;
  border: 1px solid var(--ui-border);
  border-radius: 10px;
  background: var(--ui-surface-solid);
}

.hl-node--main {
  border-color: color-mix(in srgb, var(--ui-primary) 35%, var(--ui-border));
}

.hl-avatar {
  width: 32px;
  height: 32px;
  border-radius: 999px;
  overflow: hidden;
  display: grid;
  place-items: center;
  flex: none;
  background: var(--ui-bg-soft);
  color: var(--ui-muted);
  font-size: 16px;
}

.hl-avatar--sm {
  width: 28px;
  height: 28px;
  font-size: 14px;
}

.hl-avatar img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.hl-node__top {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}

.hl-node__name {
  margin-top: 2px;
  font-size: 13.5px;
  font-weight: 600;
  color: var(--ui-ink);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.hl-arrow {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
  color: var(--ui-primary);
  flex: none;
}

.hl-arrow__label {
  font-size: 11px;
  font-weight: 600;
  color: var(--ui-muted);
  white-space: nowrap;
}

/* 2. 大号视角：摘要 + 多小号卡片墙 */
.hl-main-wrap {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.hl-summary-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px 12px;
  padding: 10px 12px;
  border: 1px solid var(--ui-border);
  border-radius: 10px;
  background: var(--ui-surface-soft);
}

.hl-summary-bar__left {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 12px;
}

.hl-summary-stat {
  font-size: 12.5px;
  color: var(--ui-ink);
  font-variant-numeric: tabular-nums;
}

.hl-summary-stat--muted {
  color: var(--ui-muted);
}

.hl-search {
  width: 190px;
  max-width: 100%;
}

.hl-alt-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(230px, 1fr));
  gap: 8px;
  max-height: 310px;
  overflow-y: auto;
  padding-right: 2px;
}

.hl-alt-card {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  padding: 8px 10px;
  border: 1px solid var(--ui-border);
  border-radius: 10px;
  background: var(--ui-surface-solid);
  transition: border-color 0.14s ease;
}

.hl-alt-card:hover {
  border-color: color-mix(in srgb, var(--ui-primary) 40%, var(--ui-border));
}

.hl-alt-card__top {
  display: flex;
  align-items: baseline;
  gap: 6px;
  min-width: 0;
}

.hl-alt-card__name {
  font-size: 13px;
  font-weight: 600;
  color: var(--ui-ink);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.hl-alt-card__meta {
  margin-top: 2px;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 5px;
  font-size: 11px;
  color: var(--ui-muted);
}

/* 3. 通用小标签 */
.hl-unlinked-badge {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.hl-role-tag {
  display: inline-flex;
  align-items: center;
  padding: 1px 8px;
  border-radius: 999px;
  background: var(--ui-bg-soft);
  color: var(--ui-muted);
  font-size: 11px;
  font-weight: 600;
  white-space: nowrap;
}

.hl-role-tag--main {
  background: var(--ui-primary-soft);
  color: var(--ui-primary);
}

.hl-role-tag--alt {
  background: color-mix(in srgb, #3b82f6 14%, transparent);
  color: #1d4ed8;
}

:global(.dark) .hl-role-tag--alt {
  background: color-mix(in srgb, #3b82f6 24%, transparent);
  color: #bfdbfe;
}

.hl-status-dot {
  width: 7px;
  height: 7px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--ui-muted) 45%, transparent);
  flex: none;
}

.hl-status-dot.is-on {
  background: #22c55e;
}

.hl-status-text {
  font-size: 11px;
  color: var(--ui-muted);
}

.hl-id {
  font-size: 11px;
  color: var(--ui-muted);
  font-variant-numeric: tabular-nums;
  flex: none;
}

.hl-platform {
  padding: 0 5px;
  border-radius: 4px;
  font-size: 10px;
  font-weight: 600;
  line-height: 1.5;
}

/* 4. 绑定表单 */
.hl-form__row {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  gap: 10px 12px;
}

.hl-form__select {
  flex: 1 1 260px;
  min-width: 0;
}

.hl-form__actions {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-height: 38px;
}

.hl-error {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 12px;
  border-radius: 8px;
  background: color-mix(in srgb, var(--ui-danger, #dc2626) 10%, transparent);
  color: var(--ui-danger, #dc2626);
}

.hl-muted,
.hl-hint {
  margin: 0;
  color: var(--ui-muted);
  font-size: 12px;
  line-height: 1.55;
}

@container (max-width: 580px) {
  .hl-relation {
    grid-template-columns: minmax(0, 1fr);
  }

  .hl-arrow {
    flex-direction: row;
    justify-content: center;
  }

  .hl-arrow .i-carbon-arrow-right {
    transform: rotate(90deg);
  }

  .hl-search {
    width: 100%;
  }

  .hl-form__select {
    max-width: none;
    width: 100%;
  }
}

@media (max-width: 720px) {
  .hl-relation {
    grid-template-columns: minmax(0, 1fr);
  }

  .hl-arrow {
    flex-direction: row;
    justify-content: center;
  }

  .hl-arrow .i-carbon-arrow-right {
    transform: rotate(90deg);
  }

  .hl-search {
    width: 100%;
  }

  .hl-form__select {
    max-width: none;
    width: 100%;
  }
}

@media (prefers-reduced-motion: reduce) {
  .hl-alt-card {
    transition: none;
  }
}
</style>
