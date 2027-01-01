<script setup lang="ts">
import { onMounted, ref } from 'vue'
import api, { getApiErrorMessage } from '@/api'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseSwitch from '@/components/ui/BaseSwitch.vue'
import { useToastStore } from '@/stores/toast'
import SettingsSectionHeader from './SettingsSectionHeader.vue'

const toast = useToastStore()
const loading = ref(false)
const saving = ref(false)
const gidsText = ref('')
const exemptAdminAccounts = ref(true)
const exemptHarvestLinked = ref(true)
const savedCount = ref(0)

function parseGids(raw: string): number[] {
  const seen = new Set<number>()
  const out: number[] = []
  for (const part of raw.split(/[\s,，;；]+/)) {
    const clean = part.trim()
    if (!clean)
      continue
    const n = Number.parseInt(clean, 10)
    if (Number.isSafeInteger(n) && n > 0 && !seen.has(n)) {
      seen.add(n)
      out.push(n)
    }
  }
  return out
}

async function load() {
  loading.value = true
  try {
    const res = await api.get('/api/settings/protected-gids', { skipErrorToast: true })
    if (res.data?.ok && res.data?.data) {
      const list = Array.isArray(res.data.data.protectedGids) ? res.data.data.protectedGids : []
      gidsText.value = list.join('\n')
      savedCount.value = list.length
      exemptAdminAccounts.value = res.data.data.exemptAdminAccounts !== false
      exemptHarvestLinked.value = res.data.data.exemptHarvestLinked !== false
    }
  }
  catch (err) {
    toast.error(getApiErrorMessage(err, '读取全局好友保护失败'))
  }
  finally {
    loading.value = false
  }
}

async function save() {
  saving.value = true
  try {
    const protectedGids = parseGids(gidsText.value)
    const res = await api.post('/api/settings/protected-gids', {
      protectedGids,
      exemptAdminAccounts: exemptAdminAccounts.value,
      exemptHarvestLinked: exemptHarvestLinked.value,
    }, { skipErrorToast: true })
    if (!res.data?.ok)
      throw new Error(res.data?.error || '保存失败')
    gidsText.value = (res.data.data?.protectedGids || []).join('\n')
    savedCount.value = (res.data.data?.protectedGids || []).length
    toast.success(`已保存全局好友保护（${savedCount.value} 个 GID），立即生效`)
  }
  catch (err) {
    toast.error(getApiErrorMessage(err, '保存全局好友保护失败'))
  }
  finally {
    saving.value = false
  }
}

onMounted(() => {
  void load()
})
</script>

<template>
  <section class="farm-card p-4 md:p-5 flex flex-col gap-3">
    <SettingsSectionHeader
      title="全局好友保护（防偷 / 防捣乱）"
      description="被保护的 GID 在农场与牧场中均禁止被自动或手动偷取与捣乱；不影响浇水、除草、除虫、抚摸等正面帮忙。仅管理员可见。"
      icon="i-carbon-security"
    >
      <span class="text-xs text-[var(--ui-muted)] tabular-nums">已保护 {{ savedCount }} 个 GID</span>
    </SettingsSectionHeader>

    <div class="flex flex-col gap-3">
      <label class="flex flex-col gap-1.5">
        <span class="text-xs font-medium text-[var(--ui-ink)]">受保护 GID 列表（每行一个，或用逗号/空格分隔）</span>
        <textarea
          v-model="gidsText"
          rows="4"
          class="pg-textarea"
          :disabled="loading || saving"
          placeholder="例如：&#10;123456789&#10;987654321"
        />
      </label>

      <div class="flex flex-wrap items-center gap-x-6 gap-y-2">
        <div class="pg-switch">
          <BaseSwitch v-model="exemptAdminAccounts" label="管理员名下账号豁免" />
        </div>
        <div class="pg-switch">
          <BaseSwitch v-model="exemptHarvestLinked" label="已关联大小号豁免（双向）" />
        </div>
      </div>

      <div class="flex justify-end">
        <BaseButton variant="primary" size="sm" :loading="saving" :disabled="loading" @click="save">
          保存全局保护设置
        </BaseButton>
      </div>
    </div>
  </section>
</template>

<style scoped>
.pg-textarea {
  width: 100%;
  padding: 10px 12px;
  border-radius: 10px;
  border: 1px solid var(--ui-border);
  background: var(--ui-surface);
  color: var(--ui-ink);
  font-size: 13px;
  line-height: 1.5;
  resize: vertical;
}

.pg-switch :deep(.base-switch) {
  width: auto;
  flex-direction: row;
  gap: 10px;
}
</style>
