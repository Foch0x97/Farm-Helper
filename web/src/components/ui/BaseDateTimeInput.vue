<script setup lang="ts">
import { NDatePicker } from 'naive-ui/es/date-picker'

defineProps<{
  label: string
  placeholder?: string
  disabled?: boolean
}>()

const value = defineModel<number | null>({ required: true })
</script>

<template>
  <label class="base-field">
    <span class="base-field__label">{{ label }}</span>
    <NDatePicker
      v-model:value="value"
      type="datetime"
      class="w-full"
      format="yyyy/MM/dd HH:mm"
      time-picker-format="HH:mm"
      :placeholder="placeholder || '选择日期和时间'"
      :disabled="disabled"
      clearable
    />
  </label>
</template>
