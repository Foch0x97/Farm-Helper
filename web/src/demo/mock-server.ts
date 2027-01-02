import type { AxiosAdapter, InternalAxiosRequestConfig } from 'axios'
import axios from 'axios'
import api from '@/api'
import { rewriteDemoAssetUrl } from './asset-rewrite'
import { createInitialDemoState, type DemoState } from './mock-data'

let state: DemoState = createInitialDemoState()
const listeners = new Set<() => void>()

export function getDemoState(): DemoState {
  return state
}

export function subscribeDemoState(fn: () => void) {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

function notifyDemoChange() {
  for (const fn of listeners)
    fn()
}

export function resetDemoState() {
  const prevRole = state.role
  state = createInitialDemoState()
  state.role = prevRole
  notifyDemoChange()
}

export function setDemoRole(role: 'admin' | 'user') {
  state.role = role
  const userInfo = role === 'admin'
    ? { username: '测试管理员', role: 'admin', accountLimit: 20, expiresAt: null }
    : { username: '测试用户', role: 'user', accountLimit: 3, expiresAt: Date.now() + 86400_000 * 90 }
  try {
    localStorage.setItem('admin_token', role === 'admin' ? 'demo-admin-token' : 'demo-user-token')
    localStorage.setItem('user_info', JSON.stringify(userInfo))
  }
  catch {}
  notifyDemoChange()
}

function pushLog(tag: string, msg: string, module = 'system') {
  const now = Date.now()
  state.logs.push({
    ts: now,
    time: new Date(now).toTimeString().slice(0, 8),
    tag,
    level: 'info',
    msg,
    meta: { module, event: 'demo_action' },
  })
  if (state.logs.length > 200)
    state.logs = state.logs.slice(-200)
}

function parseQuery(urlStr: string, params?: Record<string, any>) {
  const q: Record<string, string> = {}
  const idx = urlStr.indexOf('?')
  if (idx >= 0) {
    const sp = new URLSearchParams(urlStr.slice(idx + 1))
    sp.forEach((v, k) => { q[k] = v })
  }
  if (params && typeof params === 'object') {
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== null)
        q[k] = String(v)
    }
  }
  return q
}

function parseBody(data: any) {
  if (!data)
    return {}
  if (typeof data === 'string') {
    try {
      return JSON.parse(data)
    }
    catch {
      return {}
    }
  }
  return data
}

function getAccountId(config: InternalAxiosRequestConfig): string {
  const raw = config.headers?.['x-account-id'] ?? config.headers?.get?.('x-account-id')
  const id = String(raw || localStorage.getItem('current_account_id') || 'demo-wx-1')
  return state.statuses[id] ? id : 'demo-wx-1'
}

function buildRestaurantPage(page: string) {
  const rs = state.restaurantState
  const nowSec = Math.floor(Date.now() / 1000)
  const restaurantObj = {
    profile: { name: rs.name, level: rs.level, exp: rs.exp, created_at: nowSec - 86400 * 30, character_id: 1 },
    status: 1,
    staffs: rs.staffs,
    dish_slots: rs.dish_slots,
    open_orders: rs.open_orders,
    layout: rs.layout,
    expansion: rs.expansion,
    score: rs.score,
    offline_settlement: {
      offline_seconds: rs.offlineSettlement.offlineSeconds,
      started_at_ms: rs.offlineSettlement.startedAtMs,
      main_sold_count: rs.offlineSettlement.mainSoldCount,
      side_sold_count: rs.offlineSettlement.sideSoldCount,
      coin: rs.offlineSettlement.coin,
      exp: rs.offlineSettlement.exp,
    },
    business_forecast: { sell_out_at_ms: Date.now() + 18000_000, coin_per_hour: 34200, exp_per_hour: 6840, orders_per_hour: 48 },
    learners: [],
    social: { can_clean_trash: true, trashes: [], social_items: [] },
  }

  switch (page) {
    case 'overview':
      return {
        exists: true,
        status: 1,
        serverTime: nowSec,
        restaurant: restaurantObj,
        offlineSettlement: rs.offlineSettlement,
        currencies: rs.currencies,
        profile: {
          name: rs.name,
          level: rs.level,
          exp: rs.exp,
          currentExp: rs.currentExp,
          nextExp: rs.nextExp,
          cuisineId: rs.cuisineId,
          cuisineName: rs.cuisineName,
          characterId: 1,
          employeeLimit: 6,
          baseWagePerHour: 1200,
        },
        recipe: { cuisineId: rs.cuisineId, cuisineName: rs.cuisineName, dishes: rs.dishes, research: rs.dishes },
        employ: {
          employer_state: { staffs: rs.staffs, max_staffs: 6, quotas: [{ job: 1, count: 3, max: 3 }, { job: 2, count: 2, max: 6 }, { job: 3, count: 1, max: 1 }] },
          employee_state: { hire_state: 0, active: [], history: [], today_buffs: [] },
          active_buffs: rs.staffs.flatMap(s => s.buffs),
        },
        study: rs.studyRecords,
        events: 3,
        claimableEventsCount: 2,
        tasksSummary: { total: 6, claimable: 2 },
        freeDailyGiftsCount: 1,
        usableItemsCount: 14,
        friendsCount: state.friends.length,
        dishes: rs.dishes,
        staffs: rs.staffs,
        roles: [{ id: 1, name: '川味大厨' }, { id: 2, name: '茶楼掌柜' }],
      }
    case 'build':
      return {
        exists: true,
        layoutSet: {
          layout_set: {
            active_layout_id: 1,
            briefs: [
              { layout_id: 1, name: rs.layout.name, active: true, has_saved_layout: true, version: rs.layout.version },
              { layout_id: 2, name: '迎宾大堂方案', active: false, has_saved_layout: true, version: 2 },
            ],
          },
          products: [
            { layout_id: 3, unlocked: false, buy_costs: [{ id: 1034, count: 300000 }] },
          ],
        },
        layout: { layout: rs.layout, expansion: rs.expansion },
        inventory: rs.inventory,
        decorRewards: {
          levels: [
            { level: 4, required_score: 3600, buffs: [{ type: 1, effect_value: 1200 }, { type: 2, effect_value: 900 }] },
            { level: 5, required_score: 4500, buffs: [{ type: 1, effect_value: 1500 }, { type: 2, effect_value: 1200 }] },
            { level: 6, required_score: 6000, buffs: [{ type: 1, effect_value: 1800 }, { type: 2, effect_value: 1500 }] },
          ],
        },
        score: rs.score,
        expansion: rs.expansion,
        furniture: state.restaurantFurnitureConfigs,
        furnitureTypeNames: { 1: '桌椅', 2: '灶台', 3: '出餐台', 4: '地板', 5: '墙纸', 6: '门', 7: '学艺台', 8: '地毯', 9: '摆件', 10: '墙饰', 11: '招牌' },
        furnitureLevelNeeds: [
          { furniture_type: '桌椅', level: 5, cond: '餐厅等级:40', items_need: '1034:50000' },
          { furniture_type: '桌椅', level: 6, cond: '餐厅等级:55', items_need: '1034:120000' },
          { furniture_type: '灶台', level: 5, cond: '餐厅等级:40', items_need: '1034:45000' },
          { furniture_type: '灶台', level: 6, cond: '餐厅等级:55', items_need: '1034:110000' },
        ],
        expansions: [
          { times: 3, size: 1, conds: '餐厅等级:32;餐厅装修等级:3', items: '1034:900000' },
        ],
        schemes: state.restaurantLayoutSchemes,
        layoutSlots: [
          { slot_id: 1, cond: '初始自带' },
          { slot_id: 2, cond: '餐厅等级:20' },
          { slot_id: 3, cond: '餐厅等级:40', buy_costs: '1034:300000' },
        ],
      }
    case 'recipes':
      return {
        exists: true,
        cuisineId: rs.cuisineId,
        cuisineName: rs.cuisineName,
        level: rs.level,
        currencies: rs.currencies,
        dishes: rs.dishes,
        cuisines: [
          { id: 1, name: '川菜' }, { id: 2, name: '鲁菜' }, { id: 3, name: '粤菜' }, { id: 4, name: '湘菜' },
          { id: 5, name: '闽菜' }, { id: 6, name: '苏菜' }, { id: 7, name: '浙菜' }, { id: 8, name: '徽菜' },
        ],
      }
    case 'staff':
      return {
        exists: true,
        currencies: rs.currencies,
        employ: {
          employer_state: { staffs: rs.staffs, max_staffs: 6, quotas: [{ job: 1, count: 3, max: 3 }, { job: 2, count: 2, max: 6 }, { job: 3, count: 1, max: 1 }] },
          employee_state: { hire_state: 0, active: [], history: [], today_buffs: [] },
          active_buffs: rs.staffs.flatMap(s => s.buffs),
        },
        candidates: [
          { target: { gid: 2006, name: '测试候选厨师', avatar_url: '/icon.png', source: 2 }, state: 0, buffs: [{ type: 2, grade: 4, effect_value: 400, name: '精准火候 +4%', scope_role: 1 }], hire_costs: [{ tier_id: 1, wage: 6000, hire_sec: 14400 }] },
          { target: { gid: 2007, name: '测试候选服务员', avatar_url: '/icon.png', source: 2 }, state: 0, buffs: [{ type: 6, grade: 4, effect_value: 400, name: '招牌推荐 +4%', scope_role: 2 }], hire_costs: [{ tier_id: 1, wage: 5200, hire_sec: 14400 }] },
        ],
        records: [],
      }
    case 'study':
      return {
        exists: true,
        friends: state.friends.map((f, idx) => ({
          gid: Number(f.gid),
          name: f.name,
          remark: '',
          avatarUrl: f.avatarUrl,
          hostType: 0,
          staffInfo: idx === 0
            ? { status: 'employed', job: 1, buffs: [{ type: 2, grade: 4, name: '精准火候', effectValue: 400, scopeRole: 1 }] }
            : idx === 1
              ? { status: 'available', state: 1, workingJob: 2, buffs: [{ type: 6, grade: 3, name: '招牌推荐', effectValue: 300, scopeRole: 2 }] }
              : null,
          restaurant: {
            name: `${f.name}的茶餐厅`,
            level: Math.max(20, f.level - 40),
            canMooch: f.canSteal,
            canCleanTrash: f.canHelp,
            canStudy: true,
            receptionFree: 2,
          },
        })),
        records: rs.studyRecords,
        hostLearners: { learners: [] },
        dishes: rs.dishes,
      }
    case 'items':
      return {
        capacity: 60,
        usedSlots: 4,
        items: [
          { itemId: 80043, uid: 1, count: 4, name: '超级外卖券', desc: '立即完成一批高额餐厅外卖订单', image: '/restaurant/ui/takeout_80043.png', useId: 1, canUse: true },
          { itemId: 80042, uid: 2, count: 6, name: '中级外卖券', desc: '立即完成一批餐厅外卖订单', image: '/restaurant/ui/takeout_80042.png', useId: 2, canUse: true },
          { itemId: 1035, uid: 3, count: 4, name: '研发加速时钟', desc: '缩短当前菜谱研发耗时', image: '/restaurant/ui/icon_rt_time.png', useId: 3, canUse: false },
        ],
      }
    case 'mall':
      return {
        exists: true,
        currencies: { ...rs.currencies },
        tabs: rs.mallTabs.map((tab: any) => ({
          ...tab,
          products: tab.products.map((product: any) => {
            const hasLimit = product.limitCount > 0
            const remaining = hasLimit ? Math.max(0, product.limitCount - product.boughtCount) : null
            const soldOut = hasLimit && product.boughtCount >= product.limitCount
            const balanceMap: Record<number, number> = {
              1034: rs.currencies.foodCoin,
              1036: rs.currencies.chefTicket,
              1004: rs.currencies.diamond,
              1035: rs.currencies.clockSeconds,
            }
            const priceId = Number(product.price?.id || 0)
            const unitPrice = product.discountPrice != null && product.discountPrice > 0 ? product.discountPrice : Number(product.price?.count || 0)
            const balance = Object.prototype.hasOwnProperty.call(balanceMap, priceId) ? balanceMap[priceId]! : null
            const insufficientBalance = !product.isFree && balance !== null && unitPrice > 0 && balance < unitPrice
            const unavailableReason = soldOut ? '已售罄' : (insufficientBalance ? '余额不足' : '')
            return {
              ...product,
              price: { ...product.price, balance },
              remaining,
              soldOut,
              insufficientBalance,
              isAvailable: !unavailableReason,
              unavailableReason,
            }
          }),
        })),
      }
    case 'tasks':
      return {
        dailyTasks: [
          { id: 101, desc: '完成 20 笔餐厅结账', progress: 20, total_progress: 20, is_unlocked: true, is_claimed: rs.tasksClaimed.has(101), rewards: [{ id: 1034, name: '美食金币', count: 12000 }] },
          { id: 102, desc: '补货菜品 5 次', progress: 5, total_progress: 5, is_unlocked: true, is_claimed: rs.tasksClaimed.has(102), rewards: [{ id: 1036, name: '厨神券', count: 180 }] },
        ],
        growthTasks: [
          { id: 201, desc: '餐厅等级达到 50 级', progress: 58, total_progress: 50, is_unlocked: true, is_claimed: true, rewards: [{ id: 1034, name: '美食金币', count: 50000 }] },
        ],
        otherTasks: [],
        actives: [{ id: 1, name: '日常活跃', progress: 80, target: 100 }],
        freeDailyGifts: [{ goodsId: 9001, name: '每日免费美食礼包' }],
      }
    case 'events':
      return {
        events: [
          {
            id: 3001,
            name: '开业大吉',
            type: 80,
            beginTime: nowSec - 86400 * 3,
            endTime: nowSec + 86400 * 11,
            tierPoints: 320,
            tasks: [
              { taskId: 1, unlockDay: 1, desc: '第 1 天 · 完成 10 次上菜', progress: 10, target: 10, status: 3, rewards: [{ id: 1034, name: '美食金币', count: 15000 }] },
              { taskId: 2, unlockDay: 2, desc: '第 2 天 · 研发 1 道新菜谱', progress: 1, target: 1, status: 2, rewards: [{ id: 1036, name: '厨神券', count: 240 }] },
            ],
            tiers: [],
          },
        ],
        growthFunds: [
          {
            id: 3002,
            name: '爆单计划',
            unlocked: true,
            level: 6,
            score: 1800,
            tiers: [
              { tierId: 1, groupId: 1, reached: true, freeClaimed: true, premiumClaimed: false, freeCanClaim: false, paidCanClaim: !rs.growthClaimed.has('1'), claimable: !rs.growthClaimed.has('1'), freeRewards: [{ id: 1034, name: '美食金币', count: 20000 }], rewards: [{ id: 1036, name: '厨神券', count: 300 }], threshold: 500 },
              { tierId: 2, groupId: 1, reached: true, freeClaimed: rs.growthClaimed.has('2'), premiumClaimed: true, freeCanClaim: !rs.growthClaimed.has('2'), paidCanClaim: false, claimable: !rs.growthClaimed.has('2'), freeRewards: [{ id: 1034, name: '美食金币', count: 35000 }], rewards: [{ id: 1034, name: '美食金币', count: 60000 }], threshold: 1200 },
            ],
          },
        ],
        inviteEvents: [],
      }
    default:
      return {}
  }
}

function applyRestaurantLayoutChange(change: any, commit: boolean) {
  const rs = state.restaurantState
  const added = Array.isArray(change?.added) ? change.added : []
  const updated = Array.isArray(change?.updated) ? change.updated : []
  const removed = new Set<number>((change?.removed_instance_ids || []).map(Number).filter(Boolean))
  const covers = Array.isArray(change?.covers) ? change.covers : []

  const beforeTotal = rs.score.total_score
  const scoreDelta = added.length * 56 - removed.size * 44 + updated.length * 10 + covers.length * 20
  const afterTotal = Math.max(0, beforeTotal + scoreDelta)

  if (commit) {
    let nextFurnitures = rs.layout.furnitures.filter((f: any) => !removed.has(Number(f.instance_id)))
    for (const upd of updated) {
      const target = nextFurnitures.find((f: any) => Number(f.instance_id) === Number(upd.instance_id))
      if (target) {
        if (upd.placement)
          target.placement = { ...target.placement, ...upd.placement }
        if (upd.skin?.skin_id)
          target.skin = { skin_id: Number(upd.skin.skin_id) }
      }
    }
    let nextInst = 1200 + nextFurnitures.length
    for (const add of added) {
      const instId = Number(add.instance_id) || ++nextInst
      nextFurnitures.push({
        instance_id: instId,
        item_id: Number(add.item_id),
        level: 1,
        placement: { ...add.placement },
        skin: add.skin ? { skin_id: Number(add.skin.skin_id) } : { skin_id: 0 },
      })
      rs.inventory.furnitures = rs.inventory.furnitures.filter((inv: any) => Number(inv.instance_id) !== instId)
    }
    if (covers.length) {
      for (const cv of covers) {
        const prefix = String(cv.item_id).slice(0, 8)
        const existing = rs.layout.covers.find((c: any) => String(c.item_id).startsWith(prefix))
        if (existing)
          existing.item_id = Number(cv.item_id)
      }
    }
    rs.layout = { ...rs.layout, version: rs.layout.version + 1, furnitures: nextFurnitures }
    rs.score = { ...rs.score, total_score: afterTotal }
    pushLog('餐厅', `已保存演示布局（调整 ${updated.length} 件 / 新增 ${added.length} 件 / 收纳 ${removed.size} 件）`, 'restaurant')
  }

  return {
    change,
    costs: [],
    score_preview: {
      before_total: beforeTotal,
      after_total: afterTotal,
      before_build_level: rs.score.decor_level,
      after_build_level: rs.score.decor_level,
    },
    layout: rs.layout,
  }
}

function handleRestaurantAction(action: string, input: any) {
  const rs = state.restaurantState
  switch (action) {
    case 'previewSaveLayout':
      return applyRestaurantLayoutChange(input?.change, false)
    case 'saveLayout':
      return applyRestaurantLayoutChange(input?.change, true)
    case 'restockDish':
    case 'restockAll': {
      for (const slot of [...rs.dish_slots.main_slot, ...rs.dish_slots.side_slot])
        slot.remaining = slot.capacity
      pushLog('餐厅', '演示补货完成：全部菜品槽已补满', 'restaurant')
      return { restockedCount: 5, failedCount: 0 }
    }
    case 'replaceDish': {
      const slot = [...rs.dish_slots.main_slot, ...rs.dish_slots.side_slot].find(s => s.slot_id === Number(input?.slotId))
      if (slot && input?.dishId)
        slot.dish_id = Number(input.dishId)
      return { slot }
    }
    case 'autoEquipBestSkins':
      rs.score.total_score += 350
      return { updatedCount: 3, scoreGain: 350 }
    case 'autoPlaceTables':
      return { placedCount: 1, message: '已在演示大厅自动摆放 1 套空闲桌椅' }
    case 'upgradeFurniture': {
      const furn = rs.layout.furnitures.find((f: any) => Number(f.instance_id) === Number(input?.instanceId))
      if (furn)
        furn.level = Number(furn.level || 1) + 1
      rs.score.total_score += 60
      return { furniture: furn }
    }
    case 'expandLayout':
      rs.expansion = { x: Math.min(20, rs.expansion.x + (Number(input?.xCells) || 0)), y: Math.min(20, rs.expansion.y + (Number(input?.yCells) || 0)), count: rs.expansion.count + 1 }
      return { expansion: rs.expansion }
    case 'recallStudy':
      rs.studyRecords = []
      pushLog('餐厅', '已召回偷师并领取演示熟练度 +2', 'restaurant')
      return { gained_proficiency: 2 }
    case 'claimTasks':
    case 'claimTask':
      rs.tasksClaimed.add(101)
      rs.tasksClaimed.add(102)
      return { claimed: 2, rewards: [{ id: 1034, name: '美食金币', count: 12000 }, { id: 1036, name: '厨神券', count: 180 }] }
    case 'claimDailyGift':
      return { claimed: 1, rewards: [{ id: 1034, name: '美食金币', count: 8000 }] }
    case 'claimGrowthFundTier':
      rs.growthClaimed.add(String(input?.tierId || 1))
      return { rewards: [{ id: 1036, name: '厨神券', count: 300 }] }
    case 'buyMallGoods': {
      const goodsId = Number(input?.goodsId || 0)
      const count = Math.max(1, Math.trunc(Number(input?.count) || 1))
      const product = rs.mallTabs.flatMap((t: any) => t.products).find((p: any) => Number(p.goodsId) === goodsId)
      if (!product)
        return { ok: false, error: '商品不存在' }
      const unitPrice = product.discountPrice != null && product.discountPrice > 0 ? product.discountPrice : Number(product.price?.count || 0)
      const totalCost = product.isFree ? 0 : unitPrice * count
      const currencyField: Record<number, keyof typeof rs.currencies> = {
        1034: 'foodCoin',
        1036: 'chefTicket',
        1004: 'diamond',
        1035: 'clockSeconds',
      }
      const key = currencyField[Number(product.price?.id || 0)]
      if (key && totalCost > 0)
        rs.currencies[key] = Math.max(0, Number(rs.currencies[key] || 0) - totalCost)
      product.boughtCount = Number(product.boughtCount || 0) + count
      const rewards = (product.rewards || []).map((r: any) => ({ ...r, count: Number(r.count || 0) * count }))
      for (const r of rewards) {
        const rKey = currencyField[Number(r.id || 0)]
        if (rKey)
          rs.currencies[rKey] = Number(rs.currencies[rKey] || 0) + Number(r.count || 0)
      }
      pushLog('餐厅', `演示购买「${product.name}」×${count}`, 'restaurant')
      return { success: true, goods_id: goodsId, rewards }
    }
    default:
      return { ok: true, message: '演示操作已完成' }
  }
}

function buildActivitiesByScene(sceneId: number) {
  const nowSec = Math.floor(Date.now() / 1000)
  if (sceneId === 3) {
    return [
      { id: 3001, name: '开业大吉', sceneId: 3, kind: 'task', claimableCount: 1, endTime: nowSec + 86400 * 11, banner: '/restaurant/cuisine/1.png' },
      { id: 3002, name: '爆单计划', sceneId: 3, kind: 'growth_fund', claimableCount: 1, endTime: nowSec + 86400 * 18, banner: '/restaurant/cuisine/3.png' },
    ]
  }
  if (sceneId === 2) {
    return [
      { id: 2001, name: '牧场闪耀盛典', sceneId: 2, kind: 'task', claimableCount: 1, endTime: nowSec + 86400 * 9 },
    ]
  }
  return [
    { id: 1001, name: '雪乡围炉', sceneId: 1, kind: 'task', claimableCount: 2, endTime: nowSec + 86400 * 12 },
    { id: 1002, name: '川蜀纪行', sceneId: 1, kind: 'pass', claimableCount: 1, endTime: nowSec + 86400 * 15 },
  ]
}

function okResponse(config: InternalAxiosRequestConfig, data: any) {
  return {
    data: { ok: true, data },
    status: 200,
    statusText: 'OK',
    headers: { 'content-type': 'application/json' },
    config,
  }
}

function errResponse(config: InternalAxiosRequestConfig, error: string, status = 200) {
  return {
    data: { ok: false, error },
    status,
    statusText: status === 200 ? 'OK' : 'Error',
    headers: { 'content-type': 'application/json' },
    config,
  }
}

function routeDemoRequest(config: InternalAxiosRequestConfig) {
  const method = String(config.method || 'get').toLowerCase()
  const rawUrl = String(config.url || '')
  const path = rawUrl.split('?')[0] || '/'
  const query = parseQuery(rawUrl, config.params)
  const body = parseBody(config.data)
  const accountId = getAccountId(config)

  // Auth & User
  if (path === '/api/auth/validate')
    return okResponse(config, { valid: true, role: state.role })
  if (path === '/api/user/me') {
    return okResponse(config, state.role === 'admin'
      ? { username: '测试管理员', role: 'admin', accountLimit: 20, expiresAt: null, mustChangePassword: false }
      : { username: '测试用户', role: 'user', accountLimit: 3, expiresAt: Date.now() + 86400_000 * 90, mustChangePassword: false })
  }
  if (path === '/api/ping' || path === '/api/game-version') {
    return okResponse(config, {
      clientVersion: '1.19.0.8_20261228',
      wxClientVersion: '1.19.0.8_20261228',
      botVersion: __APP_VERSION__,
      webBuildId: __WEB_BUILD_ID__,
      hostRunning: true,
    })
  }
  if (path === '/api/accounts' && method === 'get')
    return okResponse(config, { accounts: state.accounts })
  if (path === '/api/status')
    return okResponse(config, state.statuses[accountId] || state.statuses['demo-wx-1'])
  if (path === '/api/diamond')
    return okResponse(config, { diamond: state.statuses[accountId]?.status?.diamond || 3680 })
  if (path === '/api/logs' && method === 'get')
    return okResponse(config, state.logs)
  if (path === '/api/logs' && method === 'delete') {
    state.logs = []
    return okResponse(config, { cleared: true })
  }
  if (path === '/api/account-logs')
    return okResponse(config, state.logs.slice(-20).map(l => ({ time: l.time, action: l.tag, msg: l.msg })))
  if (path === '/api/account-ledger') {
    return okResponse(config, {
      today: { gold: 624800, exp: 148200, coupon: 320, foodCoin: 84200 },
      entries: [
        { ts: Date.now() - 300_000, label: '农场 · 收获成熟作物', items: [{ id: 1001, name: '金币', count: '48600' }] },
        { ts: Date.now() - 120_000, label: '餐厅 · 自动结账收益', items: [{ id: 1034, name: '美食金币', count: '14280' }] },
      ],
    })
  }

  // Farm lands & operations
  if (path === '/api/lands') {
    const lands = state.landsByAccount[accountId] || state.landsByAccount['demo-wx-1']!
    return okResponse(config, { lands, summary: state.summarizeLands(lands), socialEvents: [] })
  }
  if (path === '/api/farm/operate' && method === 'post') {
    const lands = state.landsByAccount[accountId] || state.landsByAccount['demo-wx-1']!
    const op = String(body.opType || 'all')
    let count = 0
    for (const land of lands) {
      if (!land.unlocked)
        continue
      if ((op === 'harvest' || op === 'all') && land.status === 'harvestable') {
        land.status = 'empty'
        land.plantName = ''
        land.seedImage = ''
        land.phaseName = '空闲'
        count++
      }
      if ((op === 'clear' || op === 'all') && land.status === 'dead') {
        land.status = 'empty'
        land.plantName = ''
        land.seedImage = ''
        land.phaseName = '空闲'
        count++
      }
      if ((op === 'plant' || op === 'all') && land.status === 'empty') {
        land.status = 'growing'
        land.plantName = '仙桃'
        land.seedId = 20042
        land.seedImage = '/game-config/seed_images_named/seed_images/20042.png'
        land.phaseName = '发芽期'
        land.matureInSec = 1800
        count++
      }
      if ((op === 'water' || op === 'all') && land.needWater) {
        land.needWater = false
        count++
      }
      if ((op === 'weed' || op === 'all') && land.needWeed) {
        land.needWeed = false
        count++
      }
      if ((op === 'bug' || op === 'all') && land.needBug) {
        land.needBug = false
        count++
      }
    }
    state.statuses[accountId].status.gold += count * 6400
    pushLog('农场', `演示农场操作「${op}」完成（处理 ${count} 块土地）`, 'farm')
    return okResponse(config, { count, lands, summary: state.summarizeLands(lands) })
  }
  if (path === '/api/farm/fertilize' || path === '/api/farm/fertilize-all') {
    pushLog('农场', '演示施肥完成：生长中土地已缩短成熟时间', 'farm')
    return okResponse(config, { successCount: 6, skippedCount: 0, fertilizerRemainingSec: 39600, updatedLands: [] })
  }

  // Bag, Seeds, Shop, Analytics, Illustrated, Pets, Solar, Collections
  if (path === '/api/bag') {
    return okResponse(config, {
      items: [
        { id: 1001, name: '金币', count: state.statuses[accountId]?.status?.gold || 18426500, category: 'currency', image: '/game-config/seed_images_named/seed_images/1001.png' },
        { id: 1002, name: '点券', count: 12840, category: 'currency', image: '/game-config/seed_images_named/seed_images/1002.png' },
        { id: 20042, name: '仙桃种子', count: 86, category: 'seed', image: '/game-config/seed_images_named/seed_images/20042.png' },
        { id: 20007, name: '草莓种子', count: 140, category: 'seed', image: '/game-config/seed_images_named/seed_images/20007.png' },
        { id: 40042, name: '仙桃果实', count: 320, category: 'fruit', price: 480, image: '/game-config/seed_images_named/seed_images/20042.png' },
      ],
    })
  }
  if (path === '/api/seeds' || path === '/api/bag/seeds' || path === '/api/config/seeds') {
    return okResponse(config, [
      { seedId: 20042, name: '仙桃', price: 1200, requiredLevel: 42, growSec: 3600, exp: 420, image: '/game-config/seed_images_named/seed_images/20042.png', unlocked: true, count: 86 },
      { seedId: 20031, name: '金桔', price: 780, requiredLevel: 30, growSec: 2700, exp: 310, image: '/game-config/seed_images_named/seed_images/20031.png', unlocked: true, count: 54 },
      { seedId: 20007, name: '草莓', price: 320, requiredLevel: 10, growSec: 1800, exp: 180, image: '/game-config/seed_images_named/seed_images/20007.png', unlocked: true, count: 140 },
      { seedId: 20003, name: '白萝卜', price: 60, requiredLevel: 1, growSec: 600, exp: 45, image: '/game-config/seed_images_named/seed_images/20003.png', unlocked: true, count: 220 },
    ])
  }
  if (path === '/api/friends' || path === '/api/friends/cache' || path === '/api/friends/management')
    return okResponse(config, { friends: state.friends, total: state.friends.length })
  if (path === '/api/daily-gifts') {
    return okResponse(config, {
      date: new Date().toISOString().slice(0, 10),
      growth: { key: 'growth', label: '成长任务', doneToday: true, completedCount: 5, totalCount: 5 },
      gifts: [
        { key: 'vip', label: 'VIP 每日礼包', doneToday: true },
        { key: 'share', label: '每日分享礼包', doneToday: true },
        { key: 'email', label: '邮件奖励', doneToday: true },
      ],
      ranch: { unlocked: true, gifts: [{ key: 'ranch_daily', label: '牧场每日福利', doneToday: true }, { key: 'ranch_share', label: '牧场分享礼包', doneToday: false }] },
    })
  }
  if (path === '/api/pets') {
    return okResponse(config, {
      dogs: [
        { id: 1, name: '拉布拉多', owned: true, active: true, level: 12, satietySec: 14200 },
        { id: 2, name: '柴犬', owned: true, active: false, level: 8, satietySec: 0 },
      ],
      foods: [{ id: 5001, name: '高级狗粮', count: 14 }],
    })
  }
  if (path === '/api/analytics') {
    return okResponse(config, [
      { seedId: 20042, name: '仙桃', level: 42, expPerHour: 840, goldPerHour: 14200, image: '/game-config/seed_images_named/seed_images/20042.png' },
      { seedId: 20031, name: '金桔', level: 30, expPerHour: 690, goldPerHour: 10800, image: '/game-config/seed_images_named/seed_images/20031.png' },
      { seedId: 20007, name: '草莓', level: 10, expPerHour: 460, goldPerHour: 6400, image: '/game-config/seed_images_named/seed_images/20007.png' },
    ])
  }
  if (path === '/api/illustrated')
    return okResponse(config, { total: 361, unlocked: 284, claimable: 2, items: [] })
  if (path === '/api/illustrated/mutations')
    return okResponse(config, { total: 19, unlocked: 14, items: [] })
  if (path === '/api/mystery-shop')
    return okResponse(config, { refreshedAt: Date.now(), items: [] })
  if (path === '/api/solar-calendar')
    return okResponse(config, { currentTerm: '冬至', seasonName: '冬季', answeredToday: true, tasks: [], rewards: [] })
  if (path === '/api/collections')
    return okResponse(config, { points: 18420, claimable: 0, categories: [] })
  if (path === '/api/interact-records')
    return okResponse(config, [])
  if (path === '/api/farm/interaction-items' || path === '/api/friend-interaction-items' || path === '/api/close-friend/options')
    return okResponse(config, { items: [], options: [] })

  // Ranch
  if (path === '/api/ranch') {
    const view = query.view || 'overview'
    return okResponse(config, {
      view,
      ...state.ranchState,
      shineBook: { total: 45, unlocked: 31, colors: [] },
      lab: { unlocked: true, active: false, plan: state.settings.automation.ranch_lab_plan },
      market: { goods: [] },
      bag: { items: [] },
    })
  }
  if (path.startsWith('/api/ranch/')) {
    if (path.endsWith('/quote'))
      return okResponse(config, { action: 'demo', label: '牧场演示操作', costs: [], costItems: [], rewards: [], expected: { signature: 'demo' }, skipped: false, count: 1 })
    pushLog('牧场', '牧场演示操作已执行', 'ranch')
    return okResponse(config, { status: 'confirmed', notice: '牧场演示操作已生效', snapshot: state.ranchState })
  }

  // Restaurant
  if (path === '/api/restaurant/page')
    return okResponse(config, buildRestaurantPage(query.page || 'overview'))
  if (path === '/api/restaurant/action' && method === 'post')
    return okResponse(config, handleRestaurantAction(String(body.action || ''), body.input || {}))
  if (path === '/api/restaurant/events/claim' && method === 'post') {
    state.restaurantState.growthClaimed.add('1')
    state.restaurantState.growthClaimed.add('2')
    return okResponse(config, { claimed: 2, rewards: [{ id: 1036, name: '厨神券', count: 300 }, { id: 1034, name: '美食金币', count: 35000 }] })
  }
  if (path === '/api/restaurant/decor-hub/state') {
    const curated = [
      {
        id: 'demo_faux_2f',
        title: '复式假两层·经典视差布局',
        summary: '一层前厅迎宾、二层景观高台，层次分明且动线通畅。',
        stageLabel: '16×16 颜值',
        styleCategory: 'aesthetic',
        tags: ['假两层', '颜值'],
        width: 16,
        height: 16,
        tableCount: 12,
        stoveCount: 4,
        decorScore: 2080,
        avgWaiterSteps: 10,
        renderTiles: [
          [18020001, 101, 5, 5, 1], [18020001, 101, 5, 7, 1], [18020001, 101, 5, 9, 1], [18020001, 101, 5, 11, 1],
          [18010001, 102, 9, 5, 4], [18010001, 102, 9, 6, 4], [18010001, 102, 12, 5, 2], [18010001, 102, 12, 6, 2],
          [18010001, 102, 7, 8, 1], [18010001, 102, 8, 8, 1], [18010001, 102, 9, 13, 4], [18010001, 102, 9, 14, 4],
          [18010001, 102, 12, 13, 2], [18010001, 102, 12, 14, 2], [18010001, 102, 15, 13, 4], [18010001, 102, 15, 14, 4],
          [18080019, 102, 7, 12, 1], [18080019, 102, 9, 12, 1], [18080019, 102, 11, 12, 1], [18080019, 102, 13, 12, 1],
          [18100014, 105, 3, 2, 1], [18100014, 105, 5, 2, 1], [18100014, 105, 10, 2, 1], [18100014, 105, 12, 2, 1],
        ],
      },
      {
        id: 'demo_u_trap',
        title: 'U型圈养秒取·翻台王',
        summary: '出餐台黄金内廊围成 U 型桌椅，服务员 1–2 步秒取秒送。',
        stageLabel: '12×12 起步',
        styleCategory: 'efficiency',
        tags: ['圈养秒取', '效率'],
        width: 12,
        height: 12,
        tableCount: 10,
        stoveCount: 3,
        decorScore: 1026,
        avgWaiterSteps: 5.9,
        renderTiles: [
          [18020001, 101, 5, 5, 1], [18020001, 101, 5, 7, 1], [18020001, 101, 5, 9, 1],
          [18010001, 102, 9, 5, 4], [18010001, 102, 9, 6, 4], [18010001, 102, 9, 7, 4], [18010001, 102, 9, 8, 4],
          [18010001, 102, 7, 9, 1], [18010001, 102, 8, 9, 1], [18010001, 102, 12, 5, 2], [18010001, 102, 12, 6, 2],
        ],
      },
    ]
    return okResponse(config, {
      hubAvailable: true,
      hubError: '',
      selected: { type: 'mine', id: 'mine', title: '默认方案', width: 12, height: 12 },
      myScheme: null,
      personalSchemes: [],
      curated,
      favorites: [],
      submissions: [],
    })
  }
  if (path === '/api/restaurant/decor-hub/plaza' && method === 'get') {
    const items = [
      {
        id: 'ws_demo_1',
        title: '复式假两层·经典视差布局',
        authorName: '演示餐厅',
        summary: '一层前厅迎宾、二层景观高台，层次分明且动线通畅。',
        styleCategory: 'aesthetic',
        tags: ['假两层', '颜值'],
        width: 16,
        height: 16,
        tableCount: 12,
        stoveCount: 4,
        decorScore: 2080,
        avgWaiterSteps: 10,
        favoriteCount: 128,
        usageCount: 342,
        favorited: false,
        renderTiles: [
          [18020001, 101, 5, 5, 1], [18020001, 101, 5, 7, 1], [18020001, 101, 5, 9, 1], [18020001, 101, 5, 11, 1],
          [18010001, 102, 9, 5, 4], [18010001, 102, 9, 6, 4], [18010001, 102, 12, 5, 2], [18010001, 102, 12, 6, 2],
          [18010001, 102, 9, 13, 4], [18010001, 102, 9, 14, 4], [18010001, 102, 12, 13, 2], [18010001, 102, 12, 14, 2],
          [18080019, 102, 7, 12, 1], [18080019, 102, 9, 12, 1], [18080019, 102, 11, 12, 1], [18080019, 102, 13, 12, 1],
        ],
      },
      {
        id: 'ws_demo_2',
        title: 'U型圈养秒取·翻台王',
        authorName: '演示餐厅',
        summary: '出餐台黄金内廊围成 U 型桌椅，服务员 1–2 步秒取秒送。',
        styleCategory: 'efficiency',
        tags: ['圈养秒取', '效率'],
        width: 12,
        height: 12,
        tableCount: 10,
        stoveCount: 3,
        decorScore: 1026,
        avgWaiterSteps: 5.9,
        favoriteCount: 96,
        usageCount: 280,
        favorited: false,
        renderTiles: [
          [18020001, 101, 5, 5, 1], [18020001, 101, 5, 7, 1], [18020001, 101, 5, 9, 1],
          [18010001, 102, 9, 5, 4], [18010001, 102, 9, 6, 4], [18010001, 102, 9, 7, 4], [18010001, 102, 9, 8, 4],
          [18010001, 102, 7, 9, 1], [18010001, 102, 8, 9, 1], [18010001, 102, 12, 5, 2], [18010001, 102, 12, 6, 2],
        ],
      },
    ]
    return okResponse(config, { items, total: items.length, page: 1, pageSize: 12 })
  }
  if (path.startsWith('/api/restaurant/decor-hub/')) {
    if (path.includes('/favorite'))
      return okResponse(config, { favorited: true, favoriteCount: 129 })
    return okResponse(config, { demo: true })
  }
  if (path === '/api/admin/protected-gids') {
    if (method === 'get')
      return okResponse(config, { list: [] })
    return okResponse(config, { list: [] })
  }
  if (path.startsWith('/api/admin/protected-gids/'))
    return okResponse(config, { list: [] })

  // Activity Center
  if (path === '/api/activity-center/activities') {
    const sceneId = Number(query.sceneId || query.scene || 1)
    return okResponse(config, { sceneId, activities: buildActivitiesByScene(sceneId) })
  }
  if (path.startsWith('/api/activity-center/'))
    return okResponse(config, { ok: true, items: [], claimed: 1 })

  // Settings & Blacklists
  if (path === '/api/settings')
    return okResponse(config, state.settings)
  if (path === '/api/settings/save' && method === 'post') {
    state.settings = {
      ...state.settings,
      ...body,
      automation: { ...state.settings.automation, ...(body.automation || {}) },
      intervals: { ...state.settings.intervals, ...(body.intervals || {}) },
    }
    pushLog('设置', '演示配置已保存（仅保存在当前浏览器内存，刷新恢复）', 'settings')
    return okResponse(config, state.settings)
  }
  if (path === '/api/settings/offline-reminder' && method === 'post') {
    state.settings.offlineReminder = { ...state.settings.offlineReminder, ...body }
    return okResponse(config, state.settings.offlineReminder)
  }
  if (path === '/api/plant-blacklist') {
    if (method === 'get')
      return okResponse(config, { mode: state.settings.plantBlacklistMode, list: state.settings.plantBlacklist })
    if (method === 'post' && body.seedId) {
      if (!state.settings.plantBlacklist.includes(Number(body.seedId)))
        state.settings.plantBlacklist.push(Number(body.seedId))
      return okResponse(config, { mode: state.settings.plantBlacklistMode, list: state.settings.plantBlacklist })
    }
  }
  if (path === '/api/plant-blacklist/mode' && method === 'post') {
    state.settings.plantBlacklistMode = body.mode === 'whitelist' ? 'whitelist' : 'blacklist'
    return okResponse(config, { mode: state.settings.plantBlacklistMode, list: state.settings.plantBlacklist })
  }
  if (path === '/api/friend-blacklist')
    return okResponse(config, state.settings.friendBlacklist)
  if (path === '/api/steal-blacklist')
    return okResponse(config, state.settings.stealBlacklist)
  if (path === '/api/friend-blacklist/toggle' && method === 'post') {
    const gid = String(body.gid || '')
    const list: string[] = state.settings.friendBlacklist
    state.settings.friendBlacklist = list.includes(gid) ? list.filter(x => x !== gid) : [...list, gid]
    return okResponse(config, state.settings.friendBlacklist)
  }
  if (path === '/api/steal-blacklist/toggle' && method === 'post') {
    const gid = String(body.gid || '')
    const list: string[] = state.settings.stealBlacklist
    state.settings.stealBlacklist = list.includes(gid) ? list.filter(x => x !== gid) : [...list, gid]
    return okResponse(config, state.settings.stealBlacklist)
  }

  // Notifications & Admin pages
  if (path === '/api/user/notifications')
    return okResponse(config, { items: state.notifications, unreadCount: state.notifications.filter(n => !n.read).length })
  if (path === '/api/user/notifications/read') {
    for (const n of state.notifications)
      n.read = true
    return okResponse(config, { ok: true })
  }
  if (path === '/api/users' && method === 'get')
    return okResponse(config, { users: state.users })
  if (path === '/api/cards' && method === 'get')
    return okResponse(config, { cards: state.cards })
  if (path === '/api/system/update/status')
    return okResponse(config, { currentVersion: __APP_VERSION__, latestVersion: __APP_VERSION__, hasUpdate: false, managedByScript: false })
  if (path === '/api/settings/login-config' || path === '/api/yyb-scan/config')
    return okResponse(config, { enabled: true, mode: 'demo', channels: ['yyb', 'gameassist', 'pcmgr'] })
  if (path === '/api/game-reference')
    return okResponse(config, { updatedAt: Date.now(), items: [] })

  // Backend-only sensitive actions
  if (
    path.startsWith('/api/yyb-scan/tasks')
    || path.startsWith('/api/qq-login/tasks')
    || path.startsWith('/api/qq-scan')
    || path.includes('/credentials')
    || path.startsWith('/api/system/update/')
    || path === '/api/logout'
  ) {
    return errResponse(config, '当前为在线预览模式，真实扫码、修改凭据与系统维护请部署后使用')
  }

  if (method === 'get')
    return okResponse(config, {})
  return okResponse(config, { demo: true, message: '在线预览操作已完成' })
}

const demoAdapter: AxiosAdapter = async (config) => {
  const rawUrl = String(config.url || '')
  // 静态 JSON 配置文件直接走浏览器原生 fetch（已带 BASE_URL 重写）
  if (rawUrl.startsWith('/game-config/') || rawUrl.startsWith('/restaurant/') || rawUrl.endsWith('.json')) {
    const res = await window.fetch(rewriteDemoAssetUrl(rawUrl))
    const text = await res.text()
    let data: any = text
    try {
      data = JSON.parse(text)
    }
    catch {}
    return {
      data,
      status: res.status,
      statusText: res.statusText,
      headers: { 'content-type': res.headers.get('content-type') || 'application/json' },
      config,
    }
  }
  return routeDemoRequest(config)
}

export function installDemoMockServer() {
  axios.defaults.adapter = demoAdapter
  api.defaults.adapter = demoAdapter
}
