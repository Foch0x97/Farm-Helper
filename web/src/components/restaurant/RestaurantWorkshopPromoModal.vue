<script setup lang="ts">
import { NModal } from 'naive-ui/es/modal'
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import RestaurantSchemeCanvas from '@/components/restaurant/RestaurantSchemeCanvas.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import { useNotificationStore } from '@/stores/notifications'
import { useUserStore } from '@/stores/user'

const PROMO_STORAGE_KEY = 'fh_restaurant_workshop_promo_v1412_seen'

// 真实 2.5D 精选布局快照（16×16 复式假两层·经典视差布局），0ms 首帧直出无需等待接口
const SHOWCASE_TILES: [number, number, number, number, number][] = [
  [18020001, 101, 5, 5, 1],
  [18020001, 101, 5, 7, 1],
  [18020001, 101, 5, 9, 1],
  [18020001, 101, 5, 11, 1],
  [18010001, 102, 9, 5, 4],
  [18010001, 102, 9, 6, 4],
  [18010001, 102, 12, 5, 2],
  [18010001, 102, 12, 6, 2],
  [18010001, 102, 7, 8, 1],
  [18010001, 102, 8, 8, 1],
  [18090017, 102, 12, 10, 1],
  [18090017, 102, 13, 10, 1],
  [18090017, 102, 14, 10, 1],
  [18090020, 102, 15, 9, 1],
  [18090020, 102, 15, 11, 1],
  [18090017, 102, 7, 11, 1],
  [18090017, 102, 8, 11, 1],
  [18010001, 102, 9, 13, 4],
  [18010001, 102, 9, 14, 4],
  [18010001, 102, 12, 13, 2],
  [18010001, 102, 12, 14, 2],
  [18010001, 102, 15, 13, 4],
  [18010001, 102, 15, 14, 4],
  [18090012, 102, 17, 17, 1],
  [18090008, 102, 13, 3, 4],
  [18090018, 102, 18, 3, 1],
  [18080019, 102, 7, 12, 1],
  [18080019, 102, 9, 12, 1],
  [18080019, 102, 11, 12, 1],
  [18080019, 102, 13, 12, 1],
  [18080019, 102, 15, 12, 1],
  [18080019, 102, 7, 14, 1],
  [18080019, 102, 9, 14, 1],
  [18080019, 102, 11, 14, 1],
  [18080019, 102, 13, 14, 1],
  [18080019, 102, 15, 14, 1],
  [18100014, 105, 3, 2, 1],
  [18100014, 105, 5, 2, 1],
  [18100014, 105, 10, 2, 1],
  [18100014, 105, 12, 2, 1],
  [18100014, 105, 14, 2, 1],
  [18100014, 105, 16, 2, 1],
  [18100013, 105, 18, 2, 1],
  [18100013, 106, 2, 3, 2],
  [18100013, 106, 2, 4, 2],
  [18100013, 106, 2, 5, 2],
  [18100013, 106, 2, 6, 2],
  [18100013, 106, 2, 7, 2],
  [18100013, 106, 2, 8, 2],
  [18100013, 106, 2, 9, 2],
  [18100013, 106, 2, 10, 2],
  [18100013, 106, 2, 11, 2],
  [18100013, 106, 2, 12, 2],
  [18100013, 106, 2, 13, 2],
  [18100013, 106, 2, 14, 2],
  [18100013, 106, 2, 15, 2],
  [18100013, 106, 2, 16, 2],
  [18100013, 106, 2, 17, 2],
  [18100013, 106, 2, 18, 2],
]

const HIGHLIGHTS = [
  {
    icon: 'i-carbon-grid',
    title: '全服抄作业',
    desc: '按综合人气、收藏数、高分冲档或送菜最快挑选全服装修方案，一键应用并随扩建自动铺放。',
  },
  {
    icon: 'i-carbon-floorplan',
    title: '可视化布置焕新',
    desc: '浏览与编辑分离，支持点击查看属性与原地升级、全向旋转与动线防堵门体检。',
  },
  {
    icon: 'i-carbon-cloud-upload',
    title: '支持署名投稿',
    desc: '保存房间布局即可投稿到创意工坊，支持收藏、发布修订版与随时撤回下架。',
  },
]

const route = useRoute()
const router = useRouter()
const userStore = useUserStore()
const notificationStore = useNotificationStore()

const open = ref(false)

function hasSeenPromo(): boolean {
  try {
    return window.localStorage.getItem(PROMO_STORAGE_KEY) === '1'
  }
  catch {
    return true
  }
}

function markSeen() {
  try {
    window.localStorage.setItem(PROMO_STORAGE_KEY, '1')
  }
  catch {
    // ignore storage quota / privacy mode errors
  }
}

const isRestaurantSpace = computed(() => route.meta.gameSpace === 'restaurant')
const isAlreadyInWorkshop = computed(() =>
  String(route.name || '') === 'restaurant-decor'
  && String(route.query.tab || '') === 'layouts'
  && String(route.query.sub || '') === 'workshop',
)

watch(
  [isRestaurantSpace, isAlreadyInWorkshop, () => userStore.isLoggedIn, () => notificationStore.unreadAnnouncement],
  ([inRestaurant, inWorkshop, loggedIn, announcement]) => {
    if (__DEMO_MODE__ || !loggedIn || !inRestaurant) {
      open.value = false
      return
    }
    if (hasSeenPromo())
      return
    if (inWorkshop) {
      markSeen()
      open.value = false
      return
    }
    if (announcement) {
      open.value = false
      return
    }
    open.value = true
  },
  { immediate: true },
)

function handleUpdateShow(show: boolean) {
  if (!show) {
    markSeen()
    open.value = false
  }
}

function handleDismiss() {
  markSeen()
  open.value = false
}

function handleGoWorkshop() {
  markSeen()
  open.value = false
  void router.push({ path: '/restaurant/decor', query: { tab: 'layouts', sub: 'workshop' } })
}
</script>

<template>
  <NModal
    :show="open"
    preset="card"
    class="ws-promo-modal"
    style="width: min(560px, calc(100vw - 32px))"
    :auto-focus="false"
    @update:show="handleUpdateShow"
  >
    <template #header>
      <div class="ws-promo__header">
        <span class="ws-promo__badge-icon" aria-hidden="true">
          <span class="i-carbon-idea" />
        </span>
        <span class="ws-promo__title">餐厅「创意工坊」上线</span>
        <span class="ws-promo__pill">新功能</span>
      </div>
    </template>

    <div class="ws-promo__body">
      <div class="ws-promo__stage">
        <RestaurantSchemeCanvas
          :width="16"
          :height="16"
          :render-tiles="SHOWCASE_TILES"
          compact
        />
        <span class="ws-promo__stage-tag">16×16 复式视差 · 全服共享</span>
      </div>

      <ul class="ws-promo__list">
        <li v-for="item in HIGHLIGHTS" :key="item.title" class="ws-promo__item">
          <span class="ws-promo__item-icon" aria-hidden="true">
            <span :class="item.icon" />
          </span>
          <div class="min-w-0">
            <strong class="ws-promo__item-title">{{ item.title }}</strong>
            <p class="ws-promo__item-desc">
              {{ item.desc }}
            </p>
          </div>
        </li>
      </ul>
    </div>

    <template #footer>
      <div class="ws-promo__footer">
        <BaseButton variant="secondary" @click="handleDismiss">
          知道了
        </BaseButton>
        <BaseButton variant="primary" @click="handleGoWorkshop">
          前往创意工坊 →
        </BaseButton>
      </div>
    </template>
  </NModal>
</template>

<style scoped>
.ws-promo__header {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: 10px;
  color: var(--ui-ink);
}

.ws-promo__badge-icon {
  display: inline-flex;
  width: 30px;
  height: 30px;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  border-radius: 10px;
  background: var(--ui-primary-soft);
  color: var(--ui-primary);
  font-size: 16px;
}

.ws-promo__title {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 16px;
  font-weight: 650;
  color: var(--ui-ink);
}

.ws-promo__pill {
  flex-shrink: 0;
  padding: 2px 8px;
  border: 1px solid color-mix(in srgb, var(--ui-primary) 28%, transparent);
  border-radius: 999px;
  background: var(--ui-primary-soft);
  color: var(--ui-primary);
  font-size: 11px;
  font-weight: 600;
  line-height: 1.4;
}

.ws-promo__body {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.ws-promo__stage {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  height: 260px;
  width: 100%;
  overflow: hidden;
  border: 1px solid var(--ui-border);
  border-radius: 14px;
  background: var(--ui-surface-soft);
}

.ws-promo__stage :deep(.rsc-root) {
  width: 100%;
  height: 100%;
  isolation: isolate;
}

.ws-promo__stage :deep(.rsc-stage) {
  width: auto;
  height: 100%;
  max-width: 100%;
}

.ws-promo__stage-tag {
  position: absolute;
  right: 10px;
  bottom: 10px;
  z-index: 10;
  padding: 3px 9px;
  border: 1px solid var(--glass-border);
  border-radius: 999px;
  background: color-mix(in srgb, var(--ui-surface) 92%, transparent);
  backdrop-filter: blur(8px);
  color: var(--ui-ink);
  font-size: 11.5px;
  font-weight: 500;
  pointer-events: none;
}

.ws-promo__list {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.ws-promo__item {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 9px 11px;
  border: 1px solid var(--ui-border);
  border-radius: 12px;
  background: var(--ui-surface-soft);
}

.ws-promo__item-icon {
  display: inline-flex;
  width: 26px;
  height: 26px;
  margin-top: 1px;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  border-radius: 8px;
  background: var(--ui-primary-soft);
  color: var(--ui-primary);
  font-size: 14px;
}

.ws-promo__item-title {
  display: block;
  font-size: 13.5px;
  font-weight: 600;
  color: var(--ui-ink);
  line-height: 1.35;
}

.ws-promo__item-desc {
  margin: 2px 0 0;
  font-size: 12.5px;
  line-height: 1.45;
  color: var(--ui-muted);
}

.ws-promo__footer {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}

@media (max-width: 639px) {
  .ws-promo__stage {
    height: auto;
    aspect-ratio: 920 / 560;
  }

  .ws-promo__item {
    padding: 8px 10px;
  }
}
</style>
