<script setup lang="ts">
import type { GameSpace } from '@/components/space-transition'
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import { getSpaceMenu } from '@/router/menu'
import { useAppStore } from '@/stores/app'

const route = useRoute()
const app = useAppStore()

// 移动端三空间底栏保持完全对称：概览 / 农田(牧场/餐厅) / 策略 / 导航。
const items = computed(() => {
  const space: GameSpace = route.meta.gameSpace === 'ranch'
    ? 'ranch'
    : route.meta.gameSpace === 'restaurant'
      ? 'restaurant'
      : 'farm'
  const entries: Array<[string, string]> = space === 'ranch'
    ? [['dashboard', '概览'], ['personal', '牧场'], ['Configuration', '策略']]
    : space === 'restaurant'
      ? [['dashboard', '概览'], ['personal', '餐厅'], ['Configuration', '策略']]
      : [['dashboard', '概览'], ['personal', '农田'], ['Configuration', '策略']]
  const prefix = space === 'farm' ? '' : `${space}-`
  return entries.flatMap(([name, shortLabel]) => {
    const targetName = `${prefix}${name}`
    const item = getSpaceMenu(space).find(entry => entry.name === targetName)
    return item
      ? [{
          name: item.name,
          path: `/${item.path}`,
          label: shortLabel,
          icon: item.icon,
          iconImg: item.iconImg,
          disabled: Boolean(item.meta?.disabled),
          disabledHint: item.meta?.disabledHint || '等待适配',
        }]
      : []
  })
})

function isActive(item: { name: string, path: string, disabled?: boolean }) {
  if (item.disabled)
    return false
  if (route.name === item.name)
    return true
  if (item.name === 'Configuration' || item.name === 'ranch-Configuration' || item.name === 'restaurant-Configuration')
    return route.path === item.path || route.path.startsWith(`${item.path}/`)
  return false
}
</script>

<template>
  <nav v-liquid-pill="'18px'" v-liquid-glass="'top-edge'" class="mobile-bottom-nav lg:hidden" aria-label="主要导航">
    <template v-for="item in items" :key="item.path">
      <span
        v-if="item.disabled"
        class="mobile-bottom-nav__item mobile-bottom-nav__item--disabled"
        aria-disabled="true"
        :title="item.disabledHint"
      >
        <img v-if="item.iconImg" :src="item.iconImg" alt="" width="20" height="20" class="mobile-bottom-nav__img" aria-hidden="true">
        <span v-else :class="item.icon" class="mobile-bottom-nav__icon" aria-hidden="true" />
        <span>{{ item.label }}</span>
      </span>
      <RouterLink
        v-else
        :to="item.path"
        class="mobile-bottom-nav__item"
        :class="{ 'mobile-bottom-nav__item--active': isActive(item) }"
        :aria-current="isActive(item) ? 'page' : undefined"
      >
        <img v-if="item.iconImg" :src="item.iconImg" alt="" width="20" height="20" class="mobile-bottom-nav__img" aria-hidden="true">
        <span v-else :class="item.icon" class="mobile-bottom-nav__icon" aria-hidden="true" />
        <span>{{ item.label }}</span>
      </RouterLink>
    </template>
    <button type="button" class="mobile-bottom-nav__item" :aria-expanded="app.sidebarOpen" aria-controls="app-sidebar" @click="app.openSidebar">
      <img src="/nav-icons/nav-menu.svg" alt="" width="20" height="20" class="mobile-bottom-nav__img" aria-hidden="true"><span>导航</span>
    </button>
  </nav>
</template>

<style scoped>
.mobile-bottom-nav {
  position: relative;
  isolation: isolate;
  flex: 0 0 auto;
  z-index: 35;
  display: none;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 6px;
  min-height: 62px;
  padding: 6px 10px max(8px, env(safe-area-inset-bottom));
  border-top: 1px solid var(--glass-border);
  border-radius: 0;
  background: transparent;
  box-shadow:
    inset 0 1px 0.5px rgba(255, 255, 255, 0.72),
    0 -8px 24px rgba(18, 30, 24, 0.06);
}

.mobile-bottom-nav::before {
  content: '';
  position: absolute;
  inset: 0;
  z-index: -1;
  pointer-events: none;
  background:
    linear-gradient(
      180deg,
      rgba(255, 255, 255, 0.24) 0%,
      rgba(255, 255, 255, 0.04) 55%,
      rgba(255, 255, 255, 0.1) 100%
    ),
    var(--chrome-bg);
  backdrop-filter: var(--lg-element-filter, var(--glass-chrome-filter, var(--glass-filter)));
  -webkit-backdrop-filter: var(--lg-element-filter, var(--glass-chrome-filter, var(--glass-filter)));
}

:global(.dark) .mobile-bottom-nav {
  box-shadow:
    inset 0 1px 0.5px rgba(255, 255, 255, 0.12),
    0 -10px 26px rgba(0, 0, 0, 0.34);
}

:global(.dark) .mobile-bottom-nav::before {
  background:
    linear-gradient(
      180deg,
      rgba(255, 255, 255, 0.08) 0%,
      rgba(255, 255, 255, 0.01) 55%,
      rgba(255, 255, 255, 0.04) 100%
    ),
    var(--chrome-bg);
}

@media (max-width: 1023px) {
  .mobile-bottom-nav {
    display: grid;
  }
}

.mobile-bottom-nav__item {
  position: relative;
  z-index: 1;
  display: flex;
  min-width: 0;
  min-height: 48px;
  align-items: center;
  justify-content: center;
  flex-direction: column;
  gap: 3px;
  border: 0;
  border-radius: 18px;
  background: transparent;
  color: var(--ui-muted);
  font-size: 11.5px;
  font-weight: 500;
  line-height: 1.1;
  text-decoration: none;
  cursor: pointer;
  transition:
    color 160ms ease,
    background-color 160ms ease;
}

.mobile-bottom-nav__icon {
  width: 20px;
  height: 20px;
}

.mobile-bottom-nav__img {
  width: 20px;
  height: 20px;
  object-fit: contain;
}

.mobile-bottom-nav__item--active {
  color: var(--ui-selected-ink);
  background: var(--ui-selected-bg);
  font-weight: 600;
  box-shadow: none !important;
}

.mobile-bottom-nav__item--disabled {
  opacity: 0.42;
  cursor: not-allowed;
  user-select: none;
}

.mobile-bottom-nav__item--disabled .mobile-bottom-nav__img,
.mobile-bottom-nav__item--disabled .mobile-bottom-nav__icon {
  filter: grayscale(1);
}

@media (prefers-reduced-motion: reduce) {
  .mobile-bottom-nav__item {
    transition: none;
  }
}
</style>
