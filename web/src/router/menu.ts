import type { GameSpace } from '@/components/space-transition'
import type { SettingsSection } from './settings-tabs'

export type NavGroupKey = 'game' | 'automation' | 'account'

export interface MenuItem {
  path: string
  name: string
  label: string
  icon: string
  iconImg?: string
  component: () => Promise<any>
  meta?: {
    adminOnly?: boolean
    management?: boolean
    fullBleed?: boolean
    navGroup?: NavGroupKey
    settingsSection?: SettingsSection
    gameSpace?: 'ranch' | 'restaurant'
    ranchSection?: 'personal' | 'shine' | 'illustrated' | 'mall' | 'friends' | 'activity'
    disabled?: boolean
    disabledHint?: string
  }
}

export const menuRoutes: MenuItem[] = [
  {
    path: '',
    name: 'dashboard',
    label: '农场概览',
    icon: 'i-carbon-dashboard',
    iconImg: '/nav-icons/farm-home.svg',
    component: () => import('@/views/Dashboard.vue'),
    meta: { navGroup: 'game' },
  },
  {
    path: 'personal',
    name: 'personal',
    label: '我的农田',
    icon: 'i-carbon-sprout',
    iconImg: '/nav-icons/farm-land.svg',
    component: () => import('@/views/Personal.vue'),
    meta: { navGroup: 'game' },
  },
  {
    path: 'friends',
    name: 'friends',
    label: '好友互动',
    icon: 'i-carbon-user-multiple',
    iconImg: '/activity-assets/friend-recall/icon.png',
    component: () => import('@/views/Friends.vue'),
    meta: { navGroup: 'game' },
  },
  {
    path: 'pets',
    name: 'pets',
    label: '宠物乐园',
    icon: 'i-farm-paw',
    iconImg: '/activity-assets/chuanshu/petTravelDogIcon/icon_petTravel_dog_0.png',
    component: () => import('@/components/PetWorkspace.vue'),
    meta: { navGroup: 'game' },
  },
  {
    path: 'activity',
    name: 'activity-center',
    label: '农场活动',
    icon: 'i-carbon-gift',
    iconImg: '/nav-icons/farm-activity.svg',
    component: () => import('@/views/ActivityCenter.vue'),
    meta: { navGroup: 'game' },
  },
  {
    path: 'game-mall',
    name: 'game-mall',
    label: '农场商店',
    icon: 'i-carbon-shopping-cart',
    iconImg: '/game-config/seed_images_named/seed_images/1001.png',
    component: () => import('@/views/GameMall.vue'),
    meta: { navGroup: 'game' },
  },
  {
    path: 'illustrated',
    name: 'illustrated',
    label: '图鉴工具',
    icon: 'i-carbon-book',
    iconImg: '/nav-icons/farm-book.svg',
    component: () => import('@/views/Illustrated.vue'),
    meta: { navGroup: 'game' },
  },
  {
    path: 'farm/config',
    name: 'Configuration',
    label: '自动策略',
    icon: 'i-carbon-settings-adjust',
    iconImg: '/nav-icons/nav-auto.svg',
    component: () => import('@/views/Settings.vue'),
    meta: { navGroup: 'automation', settingsSection: 'configuration' },
  },
  {
    path: 'settings',
    name: 'Settings',
    label: '管理后台',
    icon: 'i-carbon-settings',
    iconImg: '/nav-icons/nav-admin.svg',
    component: () => import('@/views/Settings.vue'),
    meta: { navGroup: 'account', settingsSection: 'general' },
  },
]

export const ranchMenuRoutes: MenuItem[] = [
  {
    path: 'ranch',
    name: 'ranch-dashboard',
    label: '牧场概览',
    icon: 'i-carbon-dashboard',
    iconImg: '/nav-icons/ranch-home.svg',
    component: () => import('@/views/RanchOverview.vue'),
    meta: { navGroup: 'game', gameSpace: 'ranch' },
  },
  {
    path: 'ranch/personal',
    name: 'ranch-personal',
    label: '我的牧场',
    icon: 'i-farm-barn',
    iconImg: '/nav-icons/ranch-pasture.svg',
    component: () => import('@/views/Ranch.vue'),
    meta: { navGroup: 'game', gameSpace: 'ranch', ranchSection: 'personal' },
  },
  {
    path: 'ranch/friends',
    name: 'ranch-friends',
    label: '好友互动',
    icon: 'i-carbon-user-multiple',
    iconImg: '/activity-assets/friend-recall/icon.png',
    component: () => import('@/views/Ranch.vue'),
    meta: { navGroup: 'game', gameSpace: 'ranch', ranchSection: 'friends' },
  },
  {
    path: 'ranch/shine',
    name: 'ranch-shine',
    label: '闪耀装扮',
    icon: 'i-carbon-gem',
    iconImg: '/nav-icons/ranch-shine.svg',
    component: () => import('@/views/Ranch.vue'),
    meta: { navGroup: 'game', gameSpace: 'ranch', ranchSection: 'shine' },
  },
  {
    path: 'ranch/activity',
    name: 'ranch-activity-center',
    label: '牧场活动',
    icon: 'i-carbon-gift',
    iconImg: '/nav-icons/farm-activity.svg',
    component: () => import('@/components/ranch/RanchActivityPanel.vue'),
    meta: { navGroup: 'game', gameSpace: 'ranch', ranchSection: 'activity' },
  },
  {
    path: 'ranch/game-mall',
    name: 'ranch-game-mall',
    label: '牧场集市',
    icon: 'i-carbon-shopping-cart',
    iconImg: '/game-config/seed_images_named/seed_images/1007.png',
    component: () => import('@/views/Ranch.vue'),
    meta: { navGroup: 'game', gameSpace: 'ranch', ranchSection: 'mall' },
  },
  {
    path: 'ranch/illustrated',
    name: 'ranch-illustrated',
    label: '牧场图鉴',
    icon: 'i-carbon-book',
    iconImg: '/nav-icons/ranch-book.svg',
    component: () => import('@/views/Ranch.vue'),
    meta: { navGroup: 'game', gameSpace: 'ranch', ranchSection: 'illustrated' },
  },
  {
    path: 'ranch/config',
    name: 'ranch-Configuration',
    label: '自动策略',
    icon: 'i-carbon-settings-adjust',
    iconImg: '/nav-icons/nav-auto.svg',
    component: () => import('@/views/Settings.vue'),
    meta: { navGroup: 'automation', gameSpace: 'ranch', settingsSection: 'configuration' },
  },
  {
    path: 'ranch/settings',
    name: 'ranch-Settings',
    label: '管理后台',
    icon: 'i-carbon-settings',
    iconImg: '/nav-icons/nav-admin.svg',
    component: () => import('@/views/Settings.vue'),
    meta: { navGroup: 'account', gameSpace: 'ranch', settingsSection: 'general' },
  },
]

export const restaurantMenuRoutes: MenuItem[] = [
  {
    path: 'restaurant',
    name: 'restaurant-dashboard',
    label: '餐厅概览',
    icon: 'i-carbon-dashboard',
    iconImg: '/nav-icons/restaurant-home.svg',
    component: () => import('@/views/RestaurantOverview.vue'),
    meta: { navGroup: 'game', gameSpace: 'restaurant' },
  },
  {
    path: 'restaurant/personal',
    name: 'restaurant-personal',
    label: '我的餐厅',
    icon: 'i-carbon-restaurant',
    iconImg: '/nav-icons/restaurant-hall.svg',
    component: () => import('@/views/RestaurantPersonal.vue'),
    meta: { navGroup: 'game', gameSpace: 'restaurant' },
  },
  {
    path: 'restaurant/friends',
    name: 'restaurant-friends',
    label: '好友餐厅',
    icon: 'i-carbon-user-multiple',
    iconImg: '/activity-assets/friend-recall/icon.png',
    component: () => import('@/views/RestaurantFriends.vue'),
    meta: { navGroup: 'game', gameSpace: 'restaurant' },
  },
  {
    path: 'restaurant/recipes',
    name: 'restaurant-recipes',
    label: '菜谱研发',
    icon: 'i-carbon-chemistry',
    iconImg: '/nav-icons/restaurant-recipe.svg',
    component: () => import('@/views/RestaurantRecipes.vue'),
    meta: { navGroup: 'game', gameSpace: 'restaurant' },
  },
  {
    path: 'restaurant/staff',
    name: 'restaurant-staff',
    label: '工作管理',
    icon: 'i-carbon-events',
    iconImg: '/nav-icons/restaurant-staff.svg',
    component: () => import('@/views/RestaurantStaff.vue'),
    meta: { navGroup: 'game', gameSpace: 'restaurant' },
  },
  {
    path: 'restaurant/decor',
    name: 'restaurant-decor',
    label: '餐厅装修',
    icon: 'i-carbon-paint-brush',
    iconImg: '/nav-icons/restaurant-decor.svg',
    component: () => import('@/views/RestaurantBuild.vue'),
    meta: { navGroup: 'game', gameSpace: 'restaurant' },
  },
  {
    path: 'restaurant/activity',
    name: 'restaurant-activity-center',
    label: '餐厅活动',
    icon: 'i-carbon-gift',
    iconImg: '/nav-icons/farm-activity.svg',
    component: () => import('@/views/RestaurantActivity.vue'),
    meta: { navGroup: 'game', gameSpace: 'restaurant' },
  },
  {
    path: 'restaurant/game-mall',
    name: 'restaurant-game-mall',
    label: '餐厅商店',
    icon: 'i-carbon-shopping-cart',
    iconImg: '/restaurant/ui/icon_rt_coin.png',
    component: () => import('@/views/RestaurantMall.vue'),
    meta: { navGroup: 'game', gameSpace: 'restaurant' },
  },
  {
    path: 'restaurant/illustrated',
    name: 'restaurant-illustrated',
    label: '餐厅图鉴',
    icon: 'i-carbon-book',
    iconImg: '/nav-icons/restaurant-book.svg',
    component: () => import('@/views/RestaurantIllustrated.vue'),
    meta: { navGroup: 'game', gameSpace: 'restaurant' },
  },
  {
    path: 'restaurant/config',
    name: 'restaurant-Configuration',
    label: '自动策略',
    icon: 'i-carbon-settings-adjust',
    iconImg: '/nav-icons/nav-auto.svg',
    component: () => import('@/views/Settings.vue'),
    meta: { navGroup: 'automation', gameSpace: 'restaurant', settingsSection: 'configuration' },
  },
  {
    path: 'restaurant/settings',
    name: 'restaurant-Settings',
    label: '管理后台',
    icon: 'i-carbon-settings',
    iconImg: '/nav-icons/nav-admin.svg',
    component: () => import('@/views/Settings.vue'),
    meta: { navGroup: 'account', gameSpace: 'restaurant', settingsSection: 'general' },
  },
]

export const legacyManagementRoutes = [
  { path: 'official-resources', name: 'official-resources' },
  { path: 'runtime-diagnostics', name: 'runtime-diagnostics' },
  { path: 'security-audit', name: 'security-audit' },
].flatMap(route => [
  { path: route.path, name: route.name, target: 'Settings', tab: route.name },
  { path: `ranch/${route.path}`, name: `ranch-${route.name}`, target: 'ranch-Settings', tab: route.name },
  { path: `restaurant/${route.path}`, name: `restaurant-${route.name}`, target: 'restaurant-Settings', tab: route.name },
])

export const legacyFeatureRedirects = [
  { path: 'solar-calendar', name: 'solar-calendar', target: 'illustrated', tab: 'solar-calendar' },
  { path: 'analytics', name: 'analytics', target: 'illustrated', tab: 'analytics' },
  { path: 'task-center', name: 'task-center', target: 'Configuration', tab: 'monitor' },
  { path: 'ranch/task-center', name: 'ranch-task-center', target: 'ranch-Configuration', tab: 'monitor' },
  { path: 'restaurant/task-center', name: 'restaurant-task-center', target: 'restaurant-Configuration', tab: 'monitor' },
] as const

export const allMenuRoutes = [...menuRoutes, ...ranchMenuRoutes, ...restaurantMenuRoutes]

export function getSpaceMenu(space: boolean | GameSpace) {
  const resolved: GameSpace = typeof space === 'boolean' ? (space ? 'ranch' : 'farm') : space
  const routes = resolved === 'ranch'
    ? ranchMenuRoutes
    : resolved === 'restaurant'
      ? restaurantMenuRoutes
      : menuRoutes
  const order = resolved === 'ranch'
    ? ['dashboard', 'personal', 'friends', 'shine', 'activity-center', 'game-mall', 'illustrated', 'Configuration', 'Settings']
    : resolved === 'restaurant'
      ? ['dashboard', 'personal', 'friends', 'recipes', 'staff', 'decor', 'activity-center', 'game-mall', 'illustrated', 'Configuration', 'Settings']
      : ['dashboard', 'personal', 'friends', 'pets', 'activity-center', 'game-mall', 'illustrated', 'Configuration', 'Settings']
  const position = (item: MenuItem) => {
    const index = order.indexOf(item.name.replace(/^(?:ranch|restaurant)-/, ''))
    return index < 0 ? order.length : index
  }
  return [...routes].sort((a, b) => position(a) - position(b))
}
