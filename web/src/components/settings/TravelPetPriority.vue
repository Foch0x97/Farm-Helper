<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import api, { getApiErrorMessage } from '@/api'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseSelect from '@/components/ui/BaseSelect.vue'

const props = defineProps<{ accountId: string, connected: boolean }>()
const priority = defineModel<string[]>({ default: () => [] })
const dogs = ref<Array<{ id: string, name: string }>>([])
const selected = ref<string | number>()
const loading = ref(false)
const error = ref('')
const revision = ref(0)
const options = computed(() => dogs.value.filter(dog => !priority.value.includes(dog.id))
  .map(dog => ({ value: dog.id, label: dog.name })))
const rows = computed(() => priority.value.map(id => ({ id, name: dogs.value.find(dog => dog.id === id)?.name || `已保存的宠物 #${id}` })))

watch([() => props.accountId, () => props.connected, revision], async ([id, connected], _, onCleanup) => {
  dogs.value = []
  selected.value = undefined
  error.value = ''
  loading.value = false
  if (!id || !connected)
    return
  const controller = new AbortController()
  onCleanup(() => controller.abort())
  loading.value = true
  try {
    const response = await api.get('/api/pets', {
      headers: { 'x-account-id': id },
      signal: controller.signal,
      skipErrorToast: true,
    } as any)
    if (controller.signal.aborted)
      return
    if (!response.data?.ok)
      throw new Error(getApiErrorMessage(response.data, '读取宠物失败'))
    dogs.value = (response.data.data?.dogs || []).filter((dog: any) => dog.owned).map((dog: any) => ({ id: String(dog.id), name: dog.name }))
  }
  catch (cause) {
    if (!controller.signal.aborted)
      error.value = getApiErrorMessage(cause, '读取宠物失败')
  }
  finally {
    if (!controller.signal.aborted)
      loading.value = false
  }
}, { immediate: true })

function add(value: string | number) {
  const id = String(value)
  if (options.value.some(option => option.value === id))
    priority.value = [...priority.value, id]
  selected.value = undefined
}

function move(index: number, offset: number) {
  const next = [...priority.value]
  const target = index + offset
  if (target < 0 || target >= next.length) {
    return
  }
  const moved = next.splice(index, 1)[0]!
  next.splice(target, 0, moved)
  priority.value = next
}
</script>

<template>
  <div class="space-y-3">
    <BaseSelect v-model="selected" label="出游宠物优先顺序" :options="options" :disabled="loading || !connected" :placeholder="loading ? '正在读取宠物…' : '选择宠物加入优先顺序…'" @change="add" />
    <p v-if="error" class="feature-error" role="alert">
      {{ error }} <BaseButton size="sm" variant="text" @click="revision++">
        重试
      </BaseButton>
    </p>
    <ol v-if="rows.length" class="space-y-2" aria-label="出游宠物顺序">
      <li v-for="(dog, index) in rows" :key="dog.id" class="priority-row">
        <span class="min-w-0 flex-1 break-words">{{ index + 1 }}. {{ dog.name }}</span>
        <div class="flex items-center gap-1">
          <BaseButton size="sm" variant="secondary" :disabled="index === 0" :aria-label="`上移${dog.name}`" @click="move(index, -1)">
            <span class="i-carbon-arrow-up" aria-hidden="true" />
          </BaseButton>
          <BaseButton size="sm" variant="secondary" :disabled="index === rows.length - 1" :aria-label="`下移${dog.name}`" @click="move(index, 1)">
            <span class="i-carbon-arrow-down" aria-hidden="true" />
          </BaseButton>
          <BaseButton size="sm" variant="text" :aria-label="`移除${dog.name}的出游优先级`" @click="priority = priority.filter(id => id !== dog.id)">
            移除
          </BaseButton>
        </div>
      </li>
    </ol>
    <p class="auto-meta">
      按顺序选择可出游宠物，未指定的宠物按旅行加快排序。旅行中、休息中及疲劳宠物自动跳过。
    </p>
  </div>
</template>

<style scoped>
.priority-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  padding: 8px 12px;
  border: 1px solid var(--ui-border);
  border-radius: 10px;
  background: var(--ui-surface-solid);
}
</style>
