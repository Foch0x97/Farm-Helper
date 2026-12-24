<script setup lang="ts">
import type { TravelCatalogDog } from '@/utils/travel-automation'
import { computed, shallowRef, watch } from 'vue'
import api, { getApiErrorMessage } from '@/api'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseSelect from '@/components/ui/BaseSelect.vue'
import { travelAsset } from '@/utils/travel-assets'

const { accountId, connected, catalogDogs = [], compact = false } = defineProps<{
  accountId: string
  connected: boolean
  catalogDogs?: TravelCatalogDog[]
  compact?: boolean
}>()

const priority = defineModel<string[]>({ default: () => [] })
const liveDogs = shallowRef<Array<{ id: string, name: string, owned: boolean }>>([])
const selected = shallowRef<string | number | undefined>(undefined)
const loading = shallowRef(false)
const error = shallowRef('')
const revision = shallowRef(0)

const catalogById = computed(() => new Map(catalogDogs.map(dog => [String(dog.id), dog])))

const mergedDogs = computed(() => {
  if (liveDogs.value.length > 0) {
    return liveDogs.value.map((dog) => {
      const meta = catalogById.value.get(dog.id)
      return {
        id: dog.id,
        name: dog.name || meta?.name || `宠物 #${dog.id}`,
        speedBonus: meta?.speedBonus ?? 0,
        skillNames: meta?.skillNames ?? [],
        icon: meta?.icon ?? '',
      }
    })
  }
  return catalogDogs.map(dog => ({
    id: String(dog.id),
    name: dog.name,
    speedBonus: dog.speedBonus,
    skillNames: dog.skillNames,
    icon: dog.icon,
  }))
})

const mergedById = computed(() => new Map(mergedDogs.value.map(dog => [dog.id, dog])))

const options = computed(() => mergedDogs.value
  .filter(dog => !priority.value.includes(dog.id))
  .map((dog) => {
    const tags = [
      dog.speedBonus > 0 ? `+${dog.speedBonus}%` : '',
      dog.skillNames.length ? dog.skillNames.join('·') : '',
    ].filter(Boolean).join(' / ')
    return { value: dog.id, label: tags ? `${dog.name}（${tags}）` : dog.name }
  }))

const rows = computed(() => priority.value.map((id) => {
  const meta = mergedById.value.get(id)
  return {
    id,
    name: meta?.name || `已保存的宠物 #${id}`,
    speedBonus: meta?.speedBonus ?? 0,
    skillNames: meta?.skillNames ?? [],
    icon: meta?.icon ? travelAsset(meta.icon) : '',
  }
}))

watch([() => accountId, () => connected, revision], async ([id, isOnline], _, onCleanup) => {
  liveDogs.value = []
  selected.value = undefined
  error.value = ''
  loading.value = false
  if (!id || !isOnline)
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
    liveDogs.value = (response.data.data?.dogs || [])
      .filter((dog: any) => dog.owned)
      .map((dog: any) => ({ id: String(dog.id), name: String(dog.name || ''), owned: true }))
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
  if (target < 0 || target >= next.length)
    return
  const moved = next.splice(index, 1)[0]!
  next.splice(target, 0, moved)
  priority.value = next
}
</script>

<template>
  <div class="priority-wrap">
    <BaseSelect
      v-model="selected"
      :label="compact ? '' : '出游宠物优先顺序'"
      :aria-label="compact ? '添加优先出游宠物' : undefined"
      :options="options"
      :disabled="loading && !options.length"
      :placeholder="loading ? '正在读取宠物…' : options.length ? '选择宠物加入优先顺序…' : '已添加全部宠物'"
      @change="add"
    />
    <p v-if="error && !catalogDogs.length" class="feature-error" role="alert">
      {{ error }}
      <BaseButton size="sm" variant="text" @click="revision++">
        重试
      </BaseButton>
    </p>
    <ol v-if="rows.length" class="priority-list" aria-label="出游宠物顺序">
      <li v-for="(dog, index) in rows" :key="dog.id" class="priority-row">
        <span class="priority-rank">{{ index + 1 }}</span>
        <img
          v-if="dog.icon"
          :src="dog.icon"
          :alt="dog.name"
          width="24"
          height="24"
          loading="lazy"
          class="priority-icon"
        >
        <div class="priority-main">
          <div class="priority-title">
            <span>{{ dog.name }}</span>
            <span v-if="dog.speedBonus > 0" class="priority-badge">速度 +{{ dog.speedBonus }}%</span>
            <span v-if="dog.skillNames.length" class="priority-skill">{{ dog.skillNames.join(' · ') }}</span>
          </div>
        </div>
        <div class="priority-actions">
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
    <p v-if="!compact" class="priority-hint">
      按顺序挑选空闲宠物；旅行中、休息中及疲劳宠物会自动跳过。
    </p>
  </div>
</template>

<style scoped>
.priority-wrap {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
}

.priority-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.priority-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  padding: 6px 10px;
  border: 1px solid var(--ui-border);
  border-radius: 8px;
  background: var(--ui-surface-solid);
}

.priority-rank {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  border-radius: 999px;
  background: var(--ui-primary-soft);
  color: var(--ui-primary);
  font-size: 11px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  flex-shrink: 0;
}

.priority-icon {
  width: 24px;
  height: 24px;
  border-radius: 6px;
  object-fit: contain;
  flex-shrink: 0;
}

.priority-main {
  min-width: 0;
  flex: 1 1 160px;
}

.priority-title {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  font-size: 13px;
  font-weight: 600;
  color: var(--ui-ink);
}

.priority-badge {
  padding: 1px 6px;
  border-radius: 999px;
  background: var(--ui-primary-soft);
  color: var(--ui-primary);
  font-size: 11px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.priority-skill {
  font-size: 12px;
  font-weight: 400;
  color: var(--ui-muted);
}

.priority-actions {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  margin-left: auto;
}

.priority-hint {
  margin: 0;
  font-size: 12px;
  color: var(--ui-muted);
}

.feature-error {
  margin: 0;
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
  color: #dc2626;
}
</style>
