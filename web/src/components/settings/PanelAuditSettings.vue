<script setup lang="ts">
import type { AuditEntryRecord } from '@/utils/audit-presentation'
import { computed, ref, shallowRef } from 'vue'
import api, { getApiErrorMessage } from '@/api'
import SettingsSectionHeader from '@/components/settings/SettingsSectionHeader.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseDateTimeInput from '@/components/ui/BaseDateTimeInput.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import BaseSelect from '@/components/ui/BaseSelect.vue'
import {
  formatAuditFullTimestamp,
  formatAuditTimestamp,
  presentAuditEntry,
} from '@/utils/audit-presentation'

const props = defineProps<{ users: { id: string, username: string }[] }>()
const entries = ref<AuditEntryRecord[]>([])
const actor = shallowRef('')
const target = shallowRef<string | number>('')
const from = shallowRef<number | null>(null)
const until = shallowRef<number | null>(null)
const loading = shallowRef(false)
const opened = shallowRef(false)
const hasMore = shallowRef(false)
const error = shallowRef('')
const usersById = computed(() => new Map(props.users.map(user => [user.id, user.username])))
const userOptions = computed(() => [
  { label: '所有对象', value: '' },
  { label: '超级管理员', value: 'admin' },
  ...props.users.map(user => ({ label: user.username, value: user.id })),
])
const presentedEntries = computed(() =>
  entries.value.map(entry => presentAuditEntry(entry, usersById.value)),
)
let filters: { actor?: string, target?: string | number, from?: number, until?: number } = {}

async function loadAudit(append = false) {
  if (loading.value)
    return
  if (!append)
    filters = { actor: actor.value || undefined, target: target.value || undefined, from: from.value ?? undefined, until: until.value ?? undefined }
  const before = append ? entries.value[entries.value.length - 1]?.id : undefined
  opened.value = true
  loading.value = true
  error.value = ''
  try {
    const { data } = await api.get('/api/admin/audit', { params: { ...filters, before }, skipErrorToast: true })
    if (!data.ok)
      throw new Error(data.error || '审计记录读取失败')
    entries.value = append ? [...entries.value, ...data.data] : data.data
    hasMore.value = data.data.length === 50
  }
  catch (cause) {
    error.value = getApiErrorMessage(cause, '审计记录读取失败')
  }
  finally {
    loading.value = false
  }
}
</script>

<template>
  <section class="surface-panel rounded-xl p-4 space-y-3">
    <SettingsSectionHeader title="管理审计" icon="i-carbon-document" />
    <form class="flex flex-wrap items-end gap-2" @submit.prevent="loadAudit()">
      <BaseInput v-model="actor" label="操作人" placeholder="admin 或用户 ID…" />
      <BaseSelect v-model="target" label="对象" :options="userOptions" filterable />
      <BaseDateTimeInput v-model="from" label="开始时间" :disabled="loading" />
      <BaseDateTimeInput v-model="until" label="结束时间" :disabled="loading" />
      <BaseButton type="submit" class="h-10 min-h-10" :loading="loading">
        查询
      </BaseButton>
    </form>
    <p v-if="error" role="alert" class="text-sm text-red-600 dark:text-red-400">
      {{ error }}
    </p>
    <p v-else-if="opened && !loading && !entries.length" class="text-sm text-gray-500">
      没有符合条件的记录
    </p>
    <div v-if="presentedEntries.length" class="overflow-x-auto">
      <table class="w-full text-left text-sm">
        <thead>
          <tr>
            <th class="p-2">
              时间
            </th>
            <th class="p-2">
              操作
            </th>
            <th class="p-2">
              结果
            </th>
            <th class="p-2">
              操作人
            </th>
            <th class="p-2">
              对象
            </th>
            <th class="p-2">
              来源与详情
            </th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="entry in presentedEntries" :key="entry.id" class="border-t border-[var(--ui-border)]">
            <td class="whitespace-nowrap p-2 text-xs text-[var(--ui-muted)] tabular-nums" :title="formatAuditFullTimestamp(entry.at)">
              {{ formatAuditTimestamp(entry.at) }}
            </td>
            <td class="p-2 font-medium" :title="entry.actionMeta || undefined">
              {{ entry.actionLabel }}
            </td>
            <td class="whitespace-nowrap p-2 text-xs">
              <span
                class="inline-flex items-center rounded-full px-2 py-0.5 font-medium"
                :class="entry.outcome === 'accepted'
                  ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                  : entry.outcome === 'rejected'
                    ? 'bg-red-500/12 text-red-700 dark:text-red-300'
                    : 'bg-gray-500/12 text-[var(--ui-muted)]'"
              >
                {{ entry.outcomeLabel }}
              </span>
            </td>
            <td class="whitespace-nowrap p-2" :title="entry.actorRaw || undefined">
              {{ entry.actorLabel }}
            </td>
            <td class="whitespace-nowrap p-2" :title="entry.targetRaw || undefined">
              {{ entry.targetLabel }}
            </td>
            <td class="p-2 text-xs text-[var(--ui-muted)]">
              <span v-if="entry.ip" class="mr-2 text-[var(--ui-ink)] font-mono">{{ entry.ip }}</span>
              <span v-if="entry.durationLabel" class="mr-2 tabular-nums">{{ entry.durationLabel }}</span>
              <span v-if="entry.note">{{ entry.note }}</span>
              <span v-if="!entry.ip && !entry.durationLabel && !entry.note">—</span>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <BaseButton v-if="hasMore" size="sm" variant="secondary" :loading="loading" @click="loadAudit(true)">
      加载更早记录
    </BaseButton>
  </section>
</template>
