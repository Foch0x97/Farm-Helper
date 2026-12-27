<script setup lang="ts">
import type { AuditEntryRecord } from '@/utils/audit-presentation'
import { computed, onMounted, ref, shallowRef } from 'vue'
import api, { getApiErrorMessage } from '@/api'
import SettingsSectionHeader from '@/components/settings/SettingsSectionHeader.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseDateTimeInput from '@/components/ui/BaseDateTimeInput.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import BaseSelect from '@/components/ui/BaseSelect.vue'
import RefreshButton from '@/components/ui/RefreshButton.vue'
import {
  formatAuditFullTimestamp,
  formatAuditTimestamp,
  presentAuditEntry,
} from '@/utils/audit-presentation'

interface SimpleUser {
  id: string
  username: string
}

const entries = ref<AuditEntryRecord[]>([])
const users = ref<SimpleUser[]>([])
const actor = shallowRef<string | number>('')
const target = shallowRef('')
const outcomeFilter = shallowRef<string | number>('all')
const from = shallowRef<number | null>(null)
const until = shallowRef<number | null>(null)
const loading = shallowRef(false)
const error = shallowRef('')
const hasMore = shallowRef(false)

const usersById = computed(() => new Map(users.value.map(user => [user.id, user.username])))

const actorOptions = computed(() => [
  { label: '全部操作者', value: '' },
  { label: '超级管理员', value: 'admin' },
  { label: '未登录访客', value: 'anonymous' },
  ...users.value.map(user => ({ label: user.username, value: user.id })),
])

const outcomeOptions = [
  { label: '全部结果', value: 'all' },
  { label: '仅看成功', value: 'accepted' },
  { label: '仅看拒绝', value: 'rejected' },
]

const presentedEntries = computed(() =>
  entries.value.map(entry => presentAuditEntry(entry, usersById.value)),
)

const visibleEntries = computed(() => {
  if (outcomeFilter.value === 'all')
    return presentedEntries.value
  return presentedEntries.value.filter(entry => entry.outcome === outcomeFilter.value)
})

const rejectedCount = computed(() =>
  presentedEntries.value.filter(entry => entry.outcome === 'rejected').length,
)

const hasActiveFilters = computed(() =>
  Boolean(actor.value || target.value.trim() || outcomeFilter.value !== 'all' || from.value !== null || until.value !== null),
)

async function loadUsers() {
  try {
    const response = await api.get('/api/admin/users', { skipErrorToast: true })
    if (response.data?.ok && Array.isArray(response.data.data))
      users.value = response.data.data.map((u: any) => ({ id: String(u.id), username: String(u.username) }))
  }
  catch {
    // 审计日志主流程不依赖用户列表是否可读
  }
}

async function load(more = false) {
  if (loading.value)
    return
  loading.value = true
  error.value = ''
  try {
    const response = await api.get('/api/admin/audit', {
      params: {
        actor: String(actor.value || '').trim() || undefined,
        target: target.value.trim() || undefined,
        from: from.value ?? undefined,
        until: until.value ?? undefined,
        before: more ? entries.value[entries.value.length - 1]?.id : undefined,
      },
      skipErrorToast: true,
    })
    if (!response.data.ok)
      throw new Error(response.data.error)
    entries.value = more ? [...entries.value, ...response.data.data] : response.data.data
    hasMore.value = response.data.data.length === 50
  }
  catch (e) {
    error.value = getApiErrorMessage(e)
  }
  finally {
    loading.value = false
  }
}

function resetFilters() {
  actor.value = ''
  target.value = ''
  outcomeFilter.value = 'all'
  from.value = null
  until.value = null
  void load(false)
}

onMounted(() => {
  void loadUsers()
  void load(false)
})
</script>

<template>
  <section class="feature-surface audit-panel" aria-label="安全审计">
    <SettingsSectionHeader title="安全审计" icon="i-carbon-security">
      <span class="audit-stat-pill">已加载 {{ visibleEntries.length }} 条</span>
      <span v-if="rejectedCount > 0" class="audit-stat-pill audit-stat-pill--warn">
        {{ rejectedCount }} 条拒绝
      </span>
      <RefreshButton :loading="loading" @click="load(false)" />
    </SettingsSectionHeader>

    <form class="audit-toolbar" @submit.prevent="load(false)">
      <div class="audit-filter audit-filter--actor">
        <BaseSelect v-model="actor" label="操作者" :options="actorOptions" filterable />
      </div>
      <div class="audit-filter audit-filter--outcome">
        <BaseSelect v-model="outcomeFilter" label="结果" :options="outcomeOptions" />
      </div>
      <div class="audit-filter audit-filter--target">
        <BaseInput v-model="target" label="目标对象" placeholder="账号 ID 或用户…" autocomplete="off" />
      </div>
      <div class="audit-filter audit-filter--time">
        <BaseDateTimeInput v-model="from" label="开始时间" :disabled="loading" />
      </div>
      <div class="audit-filter audit-filter--time">
        <BaseDateTimeInput v-model="until" label="结束时间" :disabled="loading" />
      </div>
      <div class="audit-toolbar__actions">
        <BaseButton type="submit" class="audit-toolbar__btn" :loading="loading">
          查询
        </BaseButton>
        <BaseButton
          v-if="hasActiveFilters"
          type="button"
          variant="secondary"
          class="audit-toolbar__btn"
          :disabled="loading"
          @click="resetFilters"
        >
          重置
        </BaseButton>
      </div>
    </form>

    <p v-if="error" role="alert" class="feature-error">
      {{ error }}
    </p>

    <p v-else-if="loading && !entries.length" class="audit-empty">
      正在读取审计记录…
    </p>

    <p v-else-if="!visibleEntries.length" class="audit-empty">
      没有符合条件的审计记录
    </p>

    <template v-else>
      <!-- 桌面端结构化审计表 -->
      <div class="audit-table-wrap">
        <table class="audit-table">
          <thead>
            <tr>
              <th>时间</th>
              <th>操作</th>
              <th>结果</th>
              <th>操作者</th>
              <th>对象</th>
              <th>来源与详情</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="entry in visibleEntries" :key="entry.id">
              <td class="audit-cell--time" :title="formatAuditFullTimestamp(entry.at)">
                {{ formatAuditTimestamp(entry.at) }}
              </td>
              <td class="audit-cell--action">
                <div class="audit-action-name">
                  {{ entry.actionLabel }}
                </div>
                <div v-if="entry.actionMeta" class="audit-action-meta" :title="entry.actionMeta">
                  {{ entry.actionMeta }}
                </div>
              </td>
              <td>
                <span class="audit-outcome" :class="`audit-outcome--${entry.outcome}`">
                  {{ entry.outcomeLabel }}
                </span>
              </td>
              <td :title="entry.actorRaw || undefined">
                <span class="audit-actor" :class="{ 'audit-actor--admin': entry.actorIsAdmin, 'audit-actor--anon': entry.actorIsAnonymous }">
                  {{ entry.actorLabel }}
                </span>
              </td>
              <td class="audit-cell--target" :title="entry.targetRaw || undefined">
                {{ entry.targetLabel }}
              </td>
              <td class="audit-cell--detail">
                <div class="audit-detail-row">
                  <span v-if="entry.ip" class="audit-ip">{{ entry.ip }}</span>
                  <span v-if="entry.durationLabel" class="audit-duration">{{ entry.durationLabel }}</span>
                  <span v-if="entry.note" class="audit-note">{{ entry.note }}</span>
                  <span v-if="!entry.ip && !entry.durationLabel && !entry.note" class="audit-muted">—</span>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <!-- 移动端紧凑审计卡片 -->
      <div class="audit-mobile-list">
        <article v-for="entry in visibleEntries" :key="entry.id" class="audit-mobile-card">
          <div class="audit-mobile-card__top">
            <div class="min-w-0">
              <div class="audit-action-name">
                {{ entry.actionLabel }}
              </div>
              <div v-if="entry.actionMeta" class="audit-action-meta">
                {{ entry.actionMeta }}
              </div>
            </div>
            <span class="audit-outcome shrink-0" :class="`audit-outcome--${entry.outcome}`">
              {{ entry.outcomeLabel }}
            </span>
          </div>
          <div class="audit-mobile-card__meta">
            <span class="audit-cell--time">{{ formatAuditTimestamp(entry.at) }}</span>
            <span aria-hidden="true">·</span>
            <span>{{ entry.actorLabel }}</span>
            <span aria-hidden="true">→</span>
            <span>{{ entry.targetLabel }}</span>
          </div>
          <div v-if="entry.ip || entry.durationLabel || entry.note" class="audit-detail-row">
            <span v-if="entry.ip" class="audit-ip">{{ entry.ip }}</span>
            <span v-if="entry.durationLabel" class="audit-duration">{{ entry.durationLabel }}</span>
            <span v-if="entry.note" class="audit-note">{{ entry.note }}</span>
          </div>
        </article>
      </div>

      <footer v-if="hasMore" class="audit-footer">
        <BaseButton variant="secondary" size="sm" :loading="loading" @click="load(true)">
          加载更早记录
        </BaseButton>
      </footer>
    </template>
  </section>
</template>

<style scoped>
.audit-panel {
  gap: 16px;
}

.audit-panel :deep(.settings-section-header) {
  margin-bottom: 0;
}

.audit-stat-pill {
  display: inline-flex;
  align-items: center;
  padding: 2px 9px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--ui-surface-strong) 78%, transparent);
  color: var(--ui-muted);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}

.audit-stat-pill--warn {
  background: color-mix(in srgb, #dc2626 12%, transparent);
  color: #b91c1c;
}

:global(.dark) .audit-stat-pill--warn {
  color: #f87171;
}

.audit-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  gap: 10px;
}

.audit-filter--actor {
  width: 176px;
}

.audit-filter--outcome {
  width: 132px;
}

.audit-filter--target {
  width: 184px;
}

.audit-filter--time {
  width: 196px;
}

.audit-toolbar__actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

.audit-toolbar__btn {
  height: 40px;
  min-height: 40px;
}

.audit-empty {
  margin: 0;
  padding: 28px 16px;
  border: 1px dashed var(--ui-border);
  border-radius: 12px;
  color: var(--ui-muted);
  font-size: 13px;
  text-align: center;
}

.audit-table-wrap {
  overflow-x: auto;
  border: 1px solid var(--ui-border);
  border-radius: 12px;
}

.audit-table {
  width: 100%;
  min-width: 780px;
  border-collapse: collapse;
  text-align: left;
  font-size: 13px;
}

.audit-table thead {
  background: color-mix(in srgb, var(--ui-surface-strong) 56%, transparent);
}

.audit-table th {
  padding: 10px 14px;
  color: var(--ui-muted);
  font-size: 12px;
  font-weight: 600;
  white-space: nowrap;
  border-bottom: 1px solid var(--ui-border);
}

.audit-table td {
  padding: 11px 14px;
  color: var(--ui-ink);
  vertical-align: middle;
  border-bottom: 1px solid color-mix(in srgb, var(--ui-border) 72%, transparent);
}

.audit-table tbody tr:last-child td {
  border-bottom: none;
}

.audit-table tbody tr:hover {
  background: color-mix(in srgb, var(--ui-surface-strong) 34%, transparent);
}

.audit-cell--time {
  white-space: nowrap;
  color: var(--ui-muted);
  font-size: 12.5px;
  font-variant-numeric: tabular-nums;
}

.audit-cell--action {
  max-width: 280px;
}

.audit-action-name {
  color: var(--ui-ink);
  font-weight: 600;
  line-height: 1.4;
}

.audit-action-meta {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--ui-muted);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11px;
  line-height: 1.45;
  margin-top: 2px;
}

.audit-outcome {
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 11.5px;
  font-weight: 600;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}

.audit-outcome--accepted {
  background: color-mix(in srgb, var(--ui-primary) 13%, transparent);
  color: var(--ui-primary);
}

.audit-outcome--rejected {
  background: color-mix(in srgb, #dc2626 13%, transparent);
  color: #b91c1c;
}

:global(.dark) .audit-outcome--rejected {
  color: #f87171;
}

.audit-outcome--info {
  background: color-mix(in srgb, var(--ui-surface-strong) 80%, transparent);
  color: var(--ui-muted);
}

.audit-actor {
  font-weight: 500;
  white-space: nowrap;
}

.audit-actor--admin {
  color: var(--ui-primary);
}

.audit-actor--anon {
  color: var(--ui-muted);
}

.audit-cell--target {
  white-space: nowrap;
  color: var(--ui-ink);
}

.audit-cell--detail {
  min-width: 180px;
}

.audit-detail-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 10px;
}

.audit-ip {
  display: inline-flex;
  align-items: center;
  padding: 1px 7px;
  border-radius: 6px;
  background: color-mix(in srgb, var(--ui-surface-strong) 75%, transparent);
  color: var(--ui-ink);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}

.audit-duration {
  color: var(--ui-muted);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}

.audit-note {
  color: var(--ui-muted);
  font-size: 12px;
  word-break: break-word;
}

.audit-muted {
  color: var(--ui-muted);
}

.audit-mobile-list {
  display: none;
}

.audit-footer {
  display: flex;
  justify-content: center;
  padding-top: 4px;
}

@media (max-width: 767px) {
  .audit-filter--actor,
  .audit-filter--outcome,
  .audit-filter--target,
  .audit-filter--time {
    width: calc(50% - 5px);
  }

  .audit-toolbar__actions {
    width: 100%;
  }

  .audit-toolbar__actions > :deep(button) {
    flex: 1 1 0;
  }

  .audit-table-wrap {
    display: none;
  }

  .audit-mobile-list {
    display: grid;
    gap: 10px;
  }

  .audit-mobile-card {
    display: grid;
    gap: 8px;
    padding: 12px;
    border: 1px solid var(--ui-border);
    border-radius: 12px;
    background: color-mix(in srgb, var(--ui-surface-strong) 34%, transparent);
    min-width: 0;
  }

  .audit-mobile-card__top {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 10px;
  }

  .audit-mobile-card__meta {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 6px;
    font-size: 12px;
    color: var(--ui-muted);
  }
}

@media (max-width: 479px) {
  .audit-filter--actor,
  .audit-filter--outcome,
  .audit-filter--target,
  .audit-filter--time {
    width: 100%;
  }
}
</style>
