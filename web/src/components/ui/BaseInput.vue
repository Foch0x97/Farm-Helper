<script setup lang="ts">
import type { InputHTMLAttributes, StyleValue } from 'vue'
import { NInput } from 'naive-ui/es/input'
import { NInputNumber } from 'naive-ui/es/input-number'
import { computed, useAttrs, useId } from 'vue'

defineOptions({ inheritAttrs: false })

const props = defineProps<{
  type?: string
  inputProps?: InputHTMLAttributes
  placeholder?: string
  label?: string
  disabled?: boolean
  clearable?: boolean
  min?: string | number
  max?: string | number
  step?: string | number
  status?: 'success' | 'warning' | 'error'
}>()

const emit = defineEmits<{
  (e: 'clear'): void
}>()

const attrs = useAttrs()
const fieldId = useId()
const inputProps = computed(() => ({ ...props.inputProps, id: String(attrs.id || fieldId) }))
const rootClass = computed(() => attrs.class)
const rootStyle = computed(() => attrs.style as StyleValue)
const controlAttrs = computed(() => {
  const rest: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(attrs)) {
    if (key === 'class' || key === 'style')
      continue
    rest[key] = value
  }
  return rest
})
const model = defineModel<string | number>()

const textValue = computed({
  get: () => model.value === undefined || model.value === null ? '' : String(model.value),
  set: (value: string) => {
    model.value = value
  },
})

const numberValue = computed<number | null>({
  get: () => {
    if (model.value === undefined || model.value === null || model.value === '')
      return null
    const value = Number(model.value)
    return Number.isFinite(value) ? value : null
  },
  set: (value) => {
    model.value = value === null ? '' : value
  },
})
</script>

<template>
  <div class="base-field" :class="[rootClass, { 'base-field--error': status === 'error' }]" :style="rootStyle">
    <label v-if="label" class="base-field__label" :for="String(attrs.id || fieldId)">
      {{ label }}
    </label>
    <NInputNumber
      v-if="type === 'number'"
      v-model:value="numberValue"
      v-bind="controlAttrs"
      :input-props="inputProps"
      class="w-full"
      :placeholder="placeholder"
      :disabled="disabled"
      :clearable="clearable"
      :min="min"
      :max="max"
      :step="step"
      :status="status"
      @clear="emit('clear')"
    />
    <NInput
      v-else
      v-model:value="textValue"
      v-bind="controlAttrs"
      :input-props="inputProps"
      :type="type === 'password' ? 'password' : 'text'"
      :placeholder="placeholder"
      :disabled="disabled"
      :clearable="clearable"
      :status="status"
      :show-password-on="type === 'password' ? 'click' : undefined"
      @clear="emit('clear')"
    />
  </div>
</template>

<style scoped>
.base-field--error :deep(.n-input),
.base-field--error :deep(.n-input-number .n-input) {
  background: color-mix(in srgb, var(--ui-danger, #dc2626) 6%, var(--glass-input, var(--ui-surface-solid)));
}

.base-field--error :deep(.n-input__input-el) {
  color: var(--ui-danger, #dc2626);
  font-weight: 600;
}
</style>
