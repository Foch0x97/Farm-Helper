<script setup lang="ts">
import type { ButtonProps } from 'naive-ui'
import { NButton } from 'naive-ui/es/button'
import { computed } from 'vue'
import { RouterLink } from 'vue-router'

const props = defineProps<{
  variant?: 'primary' | 'secondary' | 'danger' | 'success' | 'ghost' | 'outline' | 'text'
  size?: 'sm' | 'md' | 'lg'
  loading?: boolean
  disabled?: boolean
  muted?: boolean
  block?: boolean
  to?: string
  href?: string
  type?: 'button' | 'submit' | 'reset'
}>()

const emit = defineEmits<{
  (e: 'click', event: MouseEvent): void
}>()

const naiveSize = computed<ButtonProps['size']>(() => {
  if (props.size === 'sm')
    return 'small'
  if (props.size === 'lg')
    return 'large'
  return 'medium'
})

const naiveType = computed<ButtonProps['type']>(() => {
  if (props.muted)
    return 'default'
  if (props.variant === 'danger')
    return 'error'
  if (props.variant === 'success')
    return 'success'
  if (!props.variant || props.variant === 'primary')
    return 'primary'
  return 'default'
})

function handleClick(event: MouseEvent) {
  if (!props.disabled && !props.loading)
    emit('click', event)
}

function handleRouterClick(event: MouseEvent, navigate: (event?: MouseEvent) => void) {
  if (props.disabled || props.loading)
    return
  emit('click', event)
  navigate(event)
}
</script>

<template>
  <NButton
    v-if="!to"
    class="base-button"
    :class="{ 'base-button--muted': muted && !disabled }"
    :tag="href ? 'a' : 'button'"
    :href="href"
    :attr-type="type || 'button'"
    :type="naiveType"
    :size="naiveSize"
    :loading="loading"
    :disabled="disabled"
    :aria-disabled="muted && !disabled ? 'true' : undefined"
    :block="block"
    :secondary="muted || variant === 'secondary'"
    :quaternary="!muted && variant === 'ghost'"
    :ghost="!muted && variant === 'outline'"
    :text="!muted && variant === 'text'"
    @click="handleClick"
  >
    <template v-if="$slots.icon" #icon>
      <slot name="icon" />
    </template>
    <slot />
  </NButton>
  <RouterLink v-else v-slot="{ href: routerHref, navigate }" :to="to" custom>
    <NButton
      class="base-button"
      tag="a"
      :href="routerHref"
      :type="naiveType"
      :size="naiveSize"
      :loading="loading"
      :disabled="disabled"
      :block="block"
      :secondary="variant === 'secondary'"
      :quaternary="variant === 'ghost'"
      :ghost="variant === 'outline'"
      :text="variant === 'text'"
      @click="handleRouterClick($event, navigate)"
    >
      <template v-if="$slots.icon" #icon>
        <slot name="icon" />
      </template>
      <slot />
    </NButton>
  </RouterLink>
</template>

<style scoped>
.base-button:not(.n-button--text-type) {
  border-radius: 10px;
}

.base-button.n-button--small-type:not(.n-button--text-type) {
  height: 34px;
  min-height: 34px;
  padding-inline: 14px;
  font-size: 13px;
}

.base-button.n-button--medium-type:not(.n-button--text-type) {
  height: 38px;
  min-height: 38px;
  padding-inline: 16px;
  font-size: 13.5px;
}

.base-button--muted {
  color: var(--ui-muted) !important;
  background-color: var(--ui-bg-soft) !important;
  border-color: var(--ui-border) !important;
  opacity: 0.78;
}

.base-button--muted:hover {
  opacity: 0.88;
}
</style>
