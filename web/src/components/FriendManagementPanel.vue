<script setup lang="ts">
import { ref, watch } from 'vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import BaseTextarea from '@/components/ui/BaseTextarea.vue'
import { useAccountResource } from '@/composables/useAccountResource'
import { useToastStore } from '@/stores/toast'

const { data, error, loading, busy, act } = useAccountResource<any>('/api/friends/management')
const blocked = ref('')
const pool = ref('')
const draft = ref<any>(null)
watch(data, (value) => {
  draft.value = value ? JSON.parse(JSON.stringify(value)) : null
  blocked.value = value?.stealBlockedGids.join('\n') || ''
  pool.value = value?.pool.join('\n') || ''
})
const parse = (text: string) => [...new Set(text.split(/[\s,，;；]+/).filter(Boolean))]
async function save() {
  try {
    await act('/api/friends/management', { ...draft.value, stealBlockedGids: parse(blocked.value), pool: parse(pool.value) })
    useToastStore().success('好友管理配置已保存')
  }
  catch { /* Inline error. */ }
}
</script>

<template>
  <section class="feature-surface">
    <header class="feature-heading">
      <div>
        <h2>号池与分组</h2>
        <p>仅限制偷取，仍可正常帮忙。号池与分组保存在当前游戏账号下，可在好友列表中筛选；保存号池不会自动发送好友申请。</p>
      </div>
      <div class="flex flex-wrap items-center gap-2">
        <BaseButton variant="secondary" size="sm" to="/farm/config?tab=strategy">
          偷菜静默时段设置
        </BaseButton>
        <BaseButton :loading="busy" :disabled="loading || !draft" @click="save">
          保存
        </BaseButton>
      </div>
    </header>
    <p v-if="error" role="alert" class="feature-error">
      {{ error }}
    </p>
    <template v-if="draft">
      <BaseTextarea v-model="blocked" label="只禁止偷取的好友 GID（每行一个）" />
      <BaseTextarea v-model="pool" label="好友号池 GID（每行一个）" />
      <header class="feature-heading">
        <h3>好友分组</h3><BaseButton variant="secondary" :disabled="draft.groups.length >= 50" @click="draft.groups.push({ name: '', gids: [] })">
          新建分组
        </BaseButton>
      </header>
      <div v-for="(group, index) in draft.groups" :key="group.id || index" class="feature-item">
        <BaseInput v-model="group.name" label="分组名称" /><BaseTextarea :model-value="group.gids.join('\n')" label="成员 GID" @update:model-value="group.gids = parse(String($event))" /><BaseButton variant="secondary" @click="draft.groups.splice(index, 1)">
          移除分组
        </BaseButton>
      </div>
    </template>
  </section>
</template>
