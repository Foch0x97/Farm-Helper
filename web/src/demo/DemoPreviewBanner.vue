<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { useAccountStore } from '@/stores/account'
import { useStatusStore } from '@/stores/status'
import { useToastStore } from '@/stores/toast'
import { useUserStore } from '@/stores/user'
import { getDemoState, resetDemoState, setDemoRole, subscribeDemoState } from './mock-server'

const router = useRouter()
const userStore = useUserStore()
const accountStore = useAccountStore()
const statusStore = useStatusStore()
const toast = useToastStore()

const role = ref<'admin' | 'user'>(getDemoState().role)
let unsub: (() => void) | null = null

onMounted(() => {
  unsub = subscribeDemoState(() => {
    role.value = getDemoState().role
  })
})

onBeforeUnmount(() => {
  unsub?.()
})

async function switchRole(next: 'admin' | 'user') {
  if (role.value === next)
    return
  setDemoRole(next)
  userStore.token = next === 'admin' ? 'demo-admin-token' : 'demo-user-token'
  await userStore.fetchUserInfo()
  if (next === 'user' && router.currentRoute.value.meta?.adminOnly) {
    await router.replace({ name: 'dashboard' })
  }
  toast.info(next === 'admin' ? '已切换至管理员演示视角（可见系统设置与用户/卡密管理）' : '已切换至普通用户演示视角（自动隐藏管理后台菜单）')
}

async function handleReset() {
  resetDemoState()
  await accountStore.fetchAccounts()
  if (accountStore.currentAccountId) {
    await statusStore.fetchStatus(accountStore.currentAccountId)
    await statusStore.fetchLogs(accountStore.currentAccountId)
  }
  toast.success('演示数据已重置为初始状态')
}
</script>

<template>
  <div class="demo-banner" role="region" aria-label="在线预览提示栏">
    <div class="demo-banner__left">
      <span class="demo-banner__tag">在线交互预览</span>
      <span class="demo-banner__desc">纯前端模拟数据，刷新自动恢复 · 完整挂机请部署后使用</span>
    </div>
    <div class="demo-banner__right">
      <div class="demo-role-switch" role="group" aria-label="切换预览角色视角">
        <button
          type="button"
          class="demo-role-btn"
          :class="{ 'is-active': role === 'admin' }"
          @click="switchRole('admin')"
        >
          管理员视角
        </button>
        <button
          type="button"
          class="demo-role-btn"
          :class="{ 'is-active': role === 'user' }"
          @click="switchRole('user')"
        >
          普通用户视角
        </button>
      </div>
      <button type="button" class="demo-link-btn" @click="handleReset">
        重置数据
      </button>
      <a
        class="demo-link-btn is-primary"
        href="https://github.com/Foch0x97/Farm-Helper"
        target="_blank"
        rel="noopener noreferrer"
      >
        GitHub / 前往部署
      </a>
    </div>
  </div>
</template>

<style scoped>
.demo-banner {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px 14px;
  padding: 6px 14px;
  border-bottom: 1px solid var(--ui-border);
  background: color-mix(in srgb, var(--ui-primary) 10%, var(--ui-surface) 90%);
  color: var(--ui-ink);
  font-size: 12px;
  line-height: 1.4;
  z-index: 50;
  flex-shrink: 0;
}

.demo-banner__left {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.demo-banner__tag {
  padding: 1px 8px;
  border-radius: 999px;
  background: var(--ui-primary);
  color: #fff;
  font-weight: 600;
  font-size: 11px;
  white-space: nowrap;
}

.demo-banner__desc {
  color: var(--ui-muted);
}

.demo-banner__right {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}

.demo-role-switch {
  display: inline-flex;
  padding: 2px;
  border: 1px solid var(--ui-border);
  border-radius: 8px;
  background: var(--ui-surface);
}

.demo-role-btn {
  padding: 2px 8px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--ui-muted);
  font-size: 11px;
  font-weight: 500;
  cursor: pointer;
}

.demo-role-btn.is-active {
  background: var(--ui-selected-bg);
  color: var(--ui-ink);
  font-weight: 600;
}

.demo-link-btn {
  display: inline-flex;
  align-items: center;
  padding: 3px 10px;
  border: 1px solid var(--ui-border);
  border-radius: 8px;
  background: var(--ui-surface);
  color: var(--ui-ink);
  font-size: 11px;
  font-weight: 500;
  text-decoration: none;
  cursor: pointer;
  white-space: nowrap;
}

.demo-link-btn:hover {
  border-color: var(--ui-selected-border);
  background: var(--ui-selected-bg);
}

.demo-link-btn.is-primary {
  border-color: color-mix(in srgb, var(--ui-primary) 45%, transparent);
  background: var(--ui-primary);
  color: #fff;
}

@media (max-width: 767px) {
  .demo-banner__desc {
    display: none;
  }
}
</style>
