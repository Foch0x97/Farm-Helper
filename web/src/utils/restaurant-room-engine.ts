export interface FurnitureSpec {
  w: number
  h: number
  defaultDir: number
  mask: number
  canDrag: boolean
  layer: number
  typeCode: number
}

export interface RoomPlacementPos {
  zoneId: number
  x: number
  y: number
  direction: number
}

export interface RoomItem {
  key: string
  instanceId: number
  itemId: number
  level: number
  zoneId: number
  x: number
  y: number
  direction: number
  skinId: number
  isNew: boolean
  removed: boolean
  orig: {
    zoneId: number
    x: number
    y: number
    direction: number
    skinId: number
  } | null
}

export interface GridMetrics {
  cols: number
  rows: number
  roomCols: number
  roomRows: number
  mid: number
  cx: number
  cy: number
  tw: number
  th: number
  wallH: number
}

export const STAGE_W = 920
export const STAGE_H = 560
export const MIN_FLOOR_COORD = 3

export const FLOOR_BASE_ID = 18040001
export const WALL_BASE_ID = 18050001
export const DOOR_BASE_ID = 18060001
export const SIGN_BASE_ID = 18110001
export const CHAIR_BASE_ID = 18010001
export const STOVE_BASE_ID = 18020001

export const WALL_ZONES = new Set([105, 106])

export const DIRECTION_LABELS: Record<number, string> = {
  1: '右上 ↗',
  2: '右下 ↘',
  3: '左下 ↙',
  4: '左上 ↖',
}

export const DIRECTION_ARROWS: Record<number, string> = {
  1: '↗',
  2: '↘',
  3: '↙',
  4: '↖',
}

const DIRECTION_NAME_TO_NUM: Record<string, number> = {
  右上: 1,
  右下: 2,
  左下: 3,
  左上: 4,
}

export const TYPE_NAME_TO_CODE: Record<string, number> = {
  桌椅: 1,
  灶台: 2,
  出餐台: 3,
  地板: 4,
  墙纸: 5,
  门: 6,
  学艺台: 7,
  地毯: 8,
  摆件: 9,
  墙饰: 10,
  招牌: 11,
}

export const CODE_TO_TYPE_NAME: Record<number, string> = {
  1: '桌椅',
  2: '灶台',
  3: '出餐台',
  4: '地板',
  5: '墙纸',
  6: '门',
  7: '学艺台',
  8: '地毯',
  9: '摆件',
  10: '墙饰',
  11: '招牌',
}

// 对应游戏 RSTRestaurantZone.json 区域允许的家具类型与朝向掩码
export const ZONE_RULES: Record<number, { name: string, types: number[], dirMask: number }> = {
  101: { name: '厨房', types: [2, 4, 8, 9], dirMask: 15 },
  102: { name: '大厅', types: [1, 4, 8, 9], dirMask: 15 },
  103: { name: '出餐区', types: [3, 4], dirMask: 15 },
  105: { name: '东北墙', types: [5, 6, 10, 11], dirMask: 5 },
  106: { name: '西北墙', types: [5, 10, 11], dirMask: 10 },
  107: { name: '学艺区', types: [4, 7, 8], dirMask: 15 },
}

// 对应游戏 RSTRestaurantFurnitureOverlap.json 叠放白名单
export const ALLOWED_OVERLAP_TYPES: Record<number, number[]> = {
  1: [8],
  2: [8],
  5: [6, 10, 11],
  6: [5],
  7: [8],
  8: [1, 2, 7, 9],
  9: [8],
  10: [5],
  11: [5],
}

// 常见基础设施与特殊占格家具的静态兜底（以服务端下发的 RSTRestaurantFurniture 配置为准，缺失时兜底）
const FALLBACK_SPECS: Record<number, FurnitureSpec> = {
  18010001: { w: 1, h: 2, defaultDir: 2, mask: 15, canDrag: true, layer: 1, typeCode: 1 },
  18020001: { w: 1, h: 1, defaultDir: 1, mask: 15, canDrag: true, layer: 6, typeCode: 2 },
  18030001: { w: 1, h: 1, defaultDir: 1, mask: 1, canDrag: false, layer: 7, typeCode: 3 },
  18040001: { w: 1, h: 1, defaultDir: 1, mask: 1, canDrag: false, layer: 4, typeCode: 4 },
  18050001: { w: 1, h: 1, defaultDir: 1, mask: 3, canDrag: false, layer: 2, typeCode: 5 },
  18060001: { w: 2, h: 1, defaultDir: 1, mask: 1, canDrag: false, layer: 3, typeCode: 6 },
  18070001: { w: 1, h: 1, defaultDir: 1, mask: 1, canDrag: false, layer: 6, typeCode: 7 },
  18110001: { w: 2, h: 1, defaultDir: 1, mask: 6, canDrag: true, layer: 3, typeCode: 11 },
}

export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

export function parseDefaultDirection(raw: unknown, fallback = 1): number {
  if (typeof raw === 'number' && raw >= 1 && raw <= 4)
    return Math.round(raw)
  const text = String(raw || '').trim()
  if (DIRECTION_NAME_TO_NUM[text])
    return DIRECTION_NAME_TO_NUM[text]!
  const n = Number(text)
  if (Number.isFinite(n) && n >= 1 && n <= 4)
    return Math.round(n)
  return fallback
}

export function resolveFurnitureSpec(
  itemId: number,
  cfgMap: Map<number, any>,
  catalogFurniture?: Map<number, { type?: string, w?: number, h?: number }>,
): FurnitureSpec {
  const id = Number(itemId || 0)
  const cfg = cfgMap.get(id)
  const cat = catalogFurniture?.get(id)
  const fb = FALLBACK_SPECS[id]
  const typeName = String(cfg?.furniture_type || cat?.type || '')
  const typeCode = TYPE_NAME_TO_CODE[typeName] || fb?.typeCode || 9
  const isWall = typeCode === 5 || typeCode === 6 || typeCode === 10 || typeCode === 11
  const w = Math.max(1, Number(cfg?.grid_size?.width ?? cat?.w ?? fb?.w ?? 1))
  const h = Math.max(1, Number(cfg?.grid_size?.height ?? cat?.h ?? fb?.h ?? 1))
  const defaultDir = parseDefaultDirection(
    cfg?.default_direction,
    fb?.defaultDir ?? (typeCode === 1 ? 2 : 1),
  )
  const mask = Number(cfg?.direction_mask) > 0
    ? Number(cfg.direction_mask)
    : (fb?.mask ?? (isWall ? (typeCode === 11 ? 6 : typeCode === 6 ? 1 : 3) : 9))
  const canDrag = cfg?.canDrag !== undefined
    ? Boolean(cfg.canDrag)
    : (fb ? fb.canDrag : ![3, 4, 5, 6, 7].includes(typeCode))
  const layer = Number(cfg?.place_layer) > 0
    ? Number(cfg.place_layer)
    : (fb?.layer ?? (typeCode === 8 ? 5 : isWall ? 3 : 1))
  return { w, h, defaultDir, mask, canDrag, layer, typeCode }
}

export function isWallTypeCode(typeCode: number): boolean {
  return typeCode === 5 || typeCode === 6 || typeCode === 10 || typeCode === 11
}

export function isSurfaceTypeCode(typeCode: number): boolean {
  return typeCode === 4 || typeCode === 5
}

/** 占格宽高：grid_size 按 dir=1 定义；dir=2（右下）或 dir=4（左上）时宽高互换 */
export function footprintForSpec(spec: FurnitureSpec, direction: number): { w: number, h: number } {
  const dir = Number(direction || spec.defaultDir || 1)
  return dir === 2 || dir === 4 ? { w: spec.h, h: spec.w } : { w: spec.w, h: spec.h }
}

export function allowedDirectionsForSpec(spec: FurnitureSpec): number[] {
  if (isWallTypeCode(spec.typeCode)) {
    if (spec.typeCode === 6 || spec.typeCode === 5)
      return [1]
    if (spec.typeCode === 11)
      return [2, 3]
    return [1, 2]
  }
  const dirs: number[] = []
  for (let d = 1; d <= 4; d++) {
    if (spec.mask & (1 << (d - 1)))
      dirs.push(d)
  }
  return dirs.length ? dirs : [spec.defaultDir || 1]
}

export function wallDirectionForSpec(spec: FurnitureSpec, zoneId: number): number {
  const zoneMask = ZONE_RULES[zoneId]?.dirMask ?? 15
  const combined = spec.mask & zoneMask
  for (let d = 1; d <= 4; d++) {
    if (combined & (1 << (d - 1)))
      return d
  }
  return zoneId === 105 ? (spec.typeCode === 11 ? 3 : 1) : 2
}

export function allowedZonesForType(typeCode: number): number[] {
  const out: number[] = []
  for (const [idStr, rule] of Object.entries(ZONE_RULES)) {
    if (rule.types.includes(typeCode))
      out.push(Number(idStr))
  }
  return out.length ? out : [102]
}

export function defaultZoneForType(typeCode: number): number {
  const zones = allowedZonesForType(typeCode)
  if (zones.includes(102))
    return 102
  if (zones.includes(105))
    return 105
  return zones[0] || 102
}

export function canTypesOverlap(aType: number, bType: number): boolean {
  return Boolean(ALLOWED_OVERLAP_TYPES[aType]?.includes(bType) || ALLOWED_OVERLAP_TYPES[bType]?.includes(aType))
}

export function zoneBounds(zoneId: number, grid: Pick<GridMetrics, 'cols' | 'rows'>): { minX: number, maxX: number, minY: number, maxY: number } {
  switch (zoneId) {
    case 101:
      return { minX: 3, maxX: 5, minY: 5, maxY: grid.rows }
    case 102:
      return { minX: 7, maxX: grid.cols, minY: 3, maxY: grid.rows }
    case 103:
      return { minX: 6, maxX: 6, minY: 3, maxY: grid.rows }
    case 105:
      return { minX: 3, maxX: grid.cols, minY: 2, maxY: 2 }
    case 106:
      return { minX: 2, maxX: 2, minY: 3, maxY: grid.rows }
    case 107:
      return { minX: 3, maxX: 5, minY: 3, maxY: 4 }
    default:
      return { minX: 3, maxX: grid.cols, minY: 3, maxY: grid.rows }
  }
}

export function countFloorCoverCells(covers: any[]): number {
  let maxCount = 0
  for (const cover of covers || []) {
    const idStr = String(cover?.item_id ?? cover?.itemId ?? '')
    if (idStr && !idStr.startsWith(String(FLOOR_BASE_ID)))
      continue
    const ids = Array.isArray(cover?.cell_ids)
      ? cover.cell_ids
      : Array.isArray(cover?.cellIds)
        ? cover.cellIds
        : []
    const count = Number(cover?.cellCount || ids.length || 0)
    if (count > maxCount)
      maxCount = count
  }
  return maxCount
}

export function resolveRoomDimensions(
  expansion: { x?: number | string, y?: number | string, x_size?: number | string, y_size?: number | string } | null | undefined,
  covers: any[] = [],
): { width: number, height: number } {
  const expX = Math.round(Number(expansion?.x ?? expansion?.x_size) || 0)
  const expY = Math.round(Number(expansion?.y ?? expansion?.y_size) || 0)
  const floorCount = countFloorCoverCells(covers)

  if (expX > 0 && expX <= 10 && expY > 0 && expY <= 10) {
    return { width: 12 + expX, height: 12 + expY }
  }
  if (expX >= 14 && expY >= 14) {
    if (floorCount > 0 && floorCount === expX * expY)
      return { width: expX, height: expY }
    return { width: expX - MIN_FLOOR_COORD + 1, height: expY - MIN_FLOOR_COORD + 1 }
  }
  if (expX >= 12 && expY >= 12) {
    return { width: expX, height: expY }
  }
  return { width: 12, height: 12 }
}

export function computeGridMetrics(
  expansion: { x?: number | string, y?: number | string, x_size?: number | string, y_size?: number | string } | null | undefined,
  covers: any[],
  placedFurnitures: any[],
  cfgMap: Map<number, any>,
  catalogFurniture?: Map<number, { type?: string, w?: number, h?: number }>,
): GridMetrics {
  const dims = resolveRoomDimensions(expansion, covers)
  let maxX = MIN_FLOOR_COORD + dims.width - 1
  let maxY = MIN_FLOOR_COORD + dims.height - 1

  for (const p of placedFurnitures || []) {
    const px = Number(p?.placement?.position_x ?? p?.x ?? 0)
    const py = Number(p?.placement?.position_y ?? p?.y ?? 0)
    const dir = Number(p?.placement?.direction ?? p?.direction ?? 1)
    const zoneId = Number(p?.placement?.zone_id ?? p?.zoneId ?? 0)
    const spec = resolveFurnitureSpec(Number(p?.item_id ?? p?.itemId ?? 0), cfgMap, catalogFurniture)
    const fp = footprintForSpec(spec, dir)
    if (zoneId !== 106 && px >= MIN_FLOOR_COORD)
      maxX = Math.max(maxX, px + fp.w - 1)
    if (zoneId !== 105 && py >= MIN_FLOOR_COORD)
      maxY = Math.max(maxY, py + fp.h - 1)
  }

  const cols = clamp(maxX, 10, 26)
  const rows = clamp(maxY, 10, 26)
  const roomCols = cols - MIN_FLOOR_COORD + 1
  const roomRows = rows - MIN_FLOOR_COORD + 1
  const sumSpan = roomCols + roomRows
  const tw = Math.min(34, (STAGE_W - 28) / sumSpan, (STAGE_H - 18) / (sumSpan / 2 + 102 / 32))
  const th = tw / 2
  const wallH = (102 / 32) * tw
  const mid = (2 * MIN_FLOOR_COORD + cols + rows) / 2
  const cx = STAGE_W / 2 - ((cols - rows) / 2) * tw
  const cy = STAGE_H / 2 + wallH / 2
  return { cols, rows, roomCols, roomRows, mid, cx, cy, tw, th, wallH }
}

export function projectIso(grid: GridMetrics, x: number, y: number): { x: number, y: number } {
  return {
    x: grid.cx + (x - y) * grid.tw,
    y: grid.cy + (x + y - grid.mid) * grid.th,
  }
}

export function unprojectIso(grid: GridMetrics, stageX: number, stageY: number): { fx: number, fy: number } {
  const a = (stageX - grid.cx) / grid.tw
  const b = (stageY - grid.cy) / grid.th
  return {
    fx: (a + b + grid.mid) / 2,
    fy: (b - a + grid.mid) / 2,
  }
}

export function isPlacementValid(
  spec: FurnitureSpec,
  pos: RoomPlacementPos,
  visibleItems: RoomItem[],
  grid: GridMetrics,
  cfgMap: Map<number, any>,
  catalogFurniture?: Map<number, { type?: string, w?: number, h?: number }>,
  excludeKey = '',
): boolean {
  const allowedZones = allowedZonesForType(spec.typeCode)
  if (!allowedZones.includes(pos.zoneId))
    return false
  const zoneRule = ZONE_RULES[pos.zoneId]
  const dirBit = 1 << (Math.max(1, Math.min(4, pos.direction)) - 1)
  if (zoneRule && !(zoneRule.dirMask & dirBit))
    return false
  if (!isWallTypeCode(spec.typeCode) && !(spec.mask & dirBit))
    return false

  const fp = footprintForSpec(spec, pos.direction)
  const zb = zoneBounds(pos.zoneId, grid)
  if (pos.x < zb.minX || pos.y < zb.minY || pos.x + fp.w - 1 > zb.maxX || pos.y + fp.h - 1 > zb.maxY)
    return false

  for (const other of visibleItems) {
    if (other.key === excludeKey || other.removed)
      continue
    const otherSpec = resolveFurnitureSpec(other.itemId, cfgMap, catalogFurniture)
    if (isSurfaceTypeCode(otherSpec.typeCode))
      continue
    if (canTypesOverlap(spec.typeCode, otherSpec.typeCode))
      continue
    const ofp = footprintForSpec(otherSpec, other.direction)
    const overlapX = pos.x < other.x + ofp.w && pos.x + fp.w > other.x
    const overlapY = pos.y < other.y + ofp.h && pos.y + fp.h > other.y
    if (overlapX && overlapY)
      return false
  }
  return true
}

export function resolvePointerCell(
  fx: number,
  fy: number,
  spec: FurnitureSpec,
  currentPos: Partial<RoomPlacementPos>,
  grid: GridMetrics,
): RoomPlacementPos {
  if (isWallTypeCode(spec.typeCode)) {
    const allowed = allowedZonesForType(spec.typeCode)
    const can105 = allowed.includes(105)
    const can106 = allowed.includes(106)
    const curZone = Number(currentPos.zoneId || (can105 ? 105 : 106))
    let zoneId = curZone
    if (can105 && can106) {
      const preferRight = curZone === 105
      const wantRight = preferRight
        ? Math.abs(fy - 2) <= Math.abs(fx - 2) + 0.8
        : Math.abs(fy - 2) < Math.abs(fx - 2) - 0.8
      zoneId = wantRight ? 105 : 106
    }
    else {
      zoneId = can105 ? 105 : 106
    }
    const direction = wallDirectionForSpec(spec, zoneId)
    const fp = footprintForSpec(spec, direction)
    const zb = zoneBounds(zoneId, grid)
    if (zoneId === 105) {
      const x = clamp(Math.round(fx - (fp.w - 1) / 2), zb.minX, Math.max(zb.minX, zb.maxX - fp.w + 1))
      return { zoneId: 105, x, y: 2, direction }
    }
    const y = clamp(Math.round(fy - (fp.h - 1) / 2), zb.minY, Math.max(zb.minY, zb.maxY - fp.h + 1))
    return { zoneId: 106, x: 2, y, direction }
  }

  const allowedDirs = allowedDirectionsForSpec(spec)
  const rawDir = Number(currentPos.direction || spec.defaultDir || 1)
  const direction = allowedDirs.includes(rawDir) ? rawDir : (allowedDirs[0] || 1)
  const fp = footprintForSpec(spec, direction)
  const targetX = fx - (fp.w - 1) / 2
  const targetY = fy - (fp.h - 1) / 2
  const candidates = allowedZonesForType(spec.typeCode)
  let best = { zoneId: candidates[0] || 102, x: MIN_FLOOR_COORD, y: MIN_FLOOR_COORD, dist: Infinity }
  for (const zid of candidates) {
    const zb = zoneBounds(zid, grid)
    if (zb.maxX - zb.minX + 1 < fp.w || zb.maxY - zb.minY + 1 < fp.h)
      continue
    const cx = clamp(Math.round(targetX), zb.minX, zb.maxX - fp.w + 1)
    const cy = clamp(Math.round(targetY), zb.minY, zb.maxY - fp.h + 1)
    const dist = Math.hypot(cx - targetX, cy - targetY)
    if (dist < best.dist)
      best = { zoneId: zid, x: cx, y: cy, dist }
  }
  return { zoneId: best.zoneId, x: best.x, y: best.y, direction }
}

/** 旋转家具并自动同步墙面 zone_id 与越界回退，保证输出朝向 100% 合法 */
export function rotateItemPosition(
  spec: FurnitureSpec,
  pos: RoomPlacementPos,
  grid: GridMetrics,
): RoomPlacementPos {
  const dirs = allowedDirectionsForSpec(spec)
  if (dirs.length <= 1)
    return pos

  if (isWallTypeCode(spec.typeCode)) {
    const nextZone = pos.zoneId === 105 ? 106 : 105
    const nextDir = wallDirectionForSpec(spec, nextZone)
    const fp = footprintForSpec(spec, nextDir)
    const zb = zoneBounds(nextZone, grid)
    if (nextZone === 106) {
      return {
        zoneId: 106,
        x: 2,
        y: clamp(pos.x || MIN_FLOOR_COORD, zb.minY, Math.max(zb.minY, zb.maxY - fp.h + 1)),
        direction: nextDir,
      }
    }
    return {
      zoneId: 105,
      x: clamp(pos.y || MIN_FLOOR_COORD, zb.minX, Math.max(zb.minX, zb.maxX - fp.w + 1)),
      y: 2,
      direction: nextDir,
    }
  }

  const idx = dirs.indexOf(pos.direction)
  const nextDir = dirs[(idx + 1) % dirs.length] ?? dirs[0] ?? 1
  const zb = zoneBounds(pos.zoneId, grid)

  // 桌椅以桌面 tableCell 为圆心旋转（椅子绕桌子 4 方向摆动）
  if (spec.typeCode === 1) {
    const { table } = tableAndChairCells(pos)
    const rotated = rotateTableAroundCenter(pos.x, pos.y, pos.direction, nextDir)
    const fp = footprintForSpec(spec, nextDir)
    const safeX = clamp(rotated.x, zb.minX, Math.max(zb.minX, zb.maxX - fp.w + 1))
    const safeY = clamp(rotated.y, zb.minY, Math.max(zb.minY, zb.maxY - fp.h + 1))
    void table
    return {
      zoneId: pos.zoneId,
      x: safeX,
      y: safeY,
      direction: nextDir,
    }
  }

  const fp = footprintForSpec(spec, nextDir)
  return {
    zoneId: pos.zoneId,
    x: clamp(pos.x, zb.minX, Math.max(zb.minX, zb.maxX - fp.w + 1)),
    y: clamp(pos.y, zb.minY, Math.max(zb.minY, zb.maxY - fp.h + 1)),
    direction: nextDir,
  }
}

export function tableAndChairCells(item: { x: number, y: number, direction: number }): {
  table: { x: number, y: number }
  chair: { x: number, y: number }
} {
  const d = Number(item.direction || 2)
  if (d === 1)
    return { table: { x: item.x, y: item.y }, chair: { x: item.x, y: item.y + 1 } }
  if (d === 2)
    return { table: { x: item.x + 1, y: item.y }, chair: { x: item.x, y: item.y } }
  if (d === 3)
    return { table: { x: item.x, y: item.y + 1 }, chair: { x: item.x, y: item.y } }
  return { table: { x: item.x, y: item.y }, chair: { x: item.x + 1, y: item.y } }
}

export function rotateTableAroundCenter(
  x: number,
  y: number,
  currentDir: number,
  nextDir: number,
): { x: number, y: number, direction: number } {
  const { table } = tableAndChairCells({ x, y, direction: currentDir })
  const d = ((Math.round(nextDir) - 1 + 4) % 4) + 1
  if (d === 1)
    return { x: table.x, y: table.y, direction: 1 }
  if (d === 2)
    return { x: table.x - 1, y: table.y, direction: 2 }
  if (d === 3)
    return { x: table.x, y: table.y - 1, direction: 3 }
  return { x: table.x, y: table.y, direction: 4 }
}

export interface RoomPathingReport {
  ok: boolean
  doorBlocked: boolean
  pickupBlocked: boolean
  unreachableTables: Array<{ key: string, x: number, y: number, tableCell: { x: number, y: number }, chairCell: { x: number, y: number }, reason: 'guest' | 'waiter' | 'both' }>
  avgWaiterSteps: number
  guestCells: Set<string>
  waiterCells: Set<string>
}

export function validateRoomPathing(
  items: RoomItem[],
  grid: Pick<GridMetrics, 'cols' | 'rows'>,
  cfgMap: Map<number, any>,
  catalogFurniture?: Map<number, { type?: string, w?: number, h?: number }>,
): RoomPathingReport {
  const solid = new Set<string>()
  const tables: RoomItem[] = []
  for (const it of items) {
    if (it.removed)
      continue
    const spec = resolveFurnitureSpec(it.itemId, cfgMap, catalogFurniture)
    if ([1, 2, 3, 7, 9].includes(spec.typeCode)) {
      const fp = footprintForSpec(spec, it.direction)
      for (let dx = 0; dx < fp.w; dx++) {
        for (let dy = 0; dy < fp.h; dy++)
          solid.add(`${it.x + dx},${it.y + dy}`)
      }
    }
    if (spec.typeCode === 1)
      tables.push(it)
  }
  const doorBlocked = solid.has('8,3')
  const pickupBlocked = solid.has('7,4')
  for (let y = MIN_FLOOR_COORD; y <= grid.rows; y++)
    solid.add(`6,${y}`)
  solid.delete('8,2')
  solid.delete('9,2')

  const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]] as const
  const bfs = (start: { x: number, y: number }) => {
    const dist = new Map<string, number>()
    const sk = `${start.x},${start.y}`
    if (solid.has(sk))
      return dist
    dist.set(sk, 0)
    const q: Array<{ x: number, y: number, d: number }> = [{ x: start.x, y: start.y, d: 0 }]
    for (let i = 0; i < q.length; i++) {
      const cur = q[i]!
      for (const [dx, dy] of dirs) {
        const nx = cur.x + dx
        const ny = cur.y + dy
        if (nx < 7 || nx > grid.cols || ny < MIN_FLOOR_COORD || ny > grid.rows)
          continue
        const k = `${nx},${ny}`
        if (dist.has(k) || solid.has(k))
          continue
        dist.set(k, cur.d + 1)
        q.push({ x: nx, y: ny, d: cur.d + 1 })
      }
    }
    return dist
  }

  const gDist = bfs({ x: 8, y: 3 })
  const wDist = bfs({ x: 7, y: 4 })
  const unreachableTables: RoomPathingReport['unreachableTables'] = []
  let stepSum = 0
  let stepCount = 0

  for (const tbl of tables) {
    const { table, chair } = tableAndChairCells(tbl)
    const gOk = dirs.some(([dx, dy]) => gDist.has(`${chair.x + dx},${chair.y + dy}`))
    let bestW: number | null = null
    for (const [dx, dy] of dirs) {
      const d = wDist.get(`${table.x + dx},${table.y + dy}`)
      if (d !== undefined && (bestW === null || d < bestW))
        bestW = d
    }
    if (bestW !== null) {
      stepSum += bestW
      stepCount++
    }
    if (!gOk || bestW === null) {
      unreachableTables.push({
        key: tbl.key,
        x: tbl.x,
        y: tbl.y,
        tableCell: table,
        chairCell: chair,
        reason: !gOk && bestW === null ? 'both' : !gOk ? 'guest' : 'waiter',
      })
    }
  }

  return {
    ok: !doorBlocked && !pickupBlocked && unreachableTables.length === 0,
    doorBlocked,
    pickupBlocked,
    unreachableTables,
    avgWaiterSteps: stepCount > 0 ? Math.round((stepSum / stepCount) * 100) / 100 : 0,
    guestCells: new Set(gDist.keys()),
    waiterCells: new Set(wDist.keys()),
  }
}

/** 按游戏素材的原始等距绘制朝向判断是否需要水平镜像（scaleX(-1)） */
export function isSpriteFlipped(spec: FurnitureSpec, zoneId: number, direction: number): boolean {
  if (isWallTypeCode(spec.typeCode)) {
    if (zoneId === 105)
      return true
    if (zoneId === 106)
      return false
    return direction === 1 || direction === 3
  }
  // 桌椅 (1×2) 原图为 dir=2（右下 ↘，长轴沿 x）；dir=1/3 沿 y 轴，需水平镜像保持占格一致
  if (spec.typeCode === 1)
    return direction === 1 || direction === 3
  // 灶台 (1×1) 在 dir=2/3 镜像
  if (spec.typeCode === 2)
    return direction === 2 || direction === 3
  // 地毯与摆件按 default_direction 对齐
  if (spec.defaultDir === 4 || spec.defaultDir === 2)
    return direction === 1 || direction === 3
  return direction === 2 || direction === 4
}

export interface SpriteBoxMetrics {
  leftPct: number
  topPct: number
  widthPct: number
  anchorY: string
  zIndex: number
}

export function computeSpriteMetrics(
  spec: FurnitureSpec,
  pos: RoomPlacementPos,
  grid: GridMetrics,
): SpriteBoxMetrics {
  const fp = footprintForSpec(spec, pos.direction)
  const x = Number(pos.x || MIN_FLOOR_COORD)
  const y = Number(pos.y || MIN_FLOOR_COORD)
  const zoneId = Number(pos.zoneId || 102)

  if (WALL_ZONES.has(zoneId) || isWallTypeCode(spec.typeCode)) {
    const onRightWall = zoneId !== 106
    const span = onRightWall ? fp.w : fp.h
    let seamX: number
    let seamY: number
    if (onRightWall) {
      const p1 = projectIso(grid, x, MIN_FLOOR_COORD)
      const p2 = projectIso(grid, x + span - 1, MIN_FLOOR_COORD)
      seamX = (p1.x + p2.x + grid.tw) / 2
      seamY = (p1.y - grid.th + p2.y) / 2
    }
    else {
      const p1 = projectIso(grid, MIN_FLOOR_COORD, y)
      const p2 = projectIso(grid, MIN_FLOOR_COORD, y + span - 1)
      seamX = (p1.x + p2.x - grid.tw) / 2
      seamY = (p1.y - grid.th + p2.y) / 2
    }

    if (spec.typeCode === 6) {
      const pxWidth = span * grid.tw * 1.92
      return {
        leftPct: (seamX / STAGE_W) * 100,
        topPct: (seamY / STAGE_H) * 100,
        widthPct: (pxWidth / STAGE_W) * 100,
        anchorY: '-89%',
        zIndex: 24,
      }
    }
    if (spec.typeCode === 11) {
      const pxWidth = span * grid.tw * 0.96
      return {
        leftPct: (seamX / STAGE_W) * 100,
        topPct: ((seamY - grid.wallH * 0.66) / STAGE_H) * 100,
        widthPct: (pxWidth / STAGE_W) * 100,
        anchorY: '-50%',
        zIndex: 26,
      }
    }
    const pxWidth = span >= 2 ? span * grid.tw * 1.25 : grid.tw * 1.65
    return {
      leftPct: (seamX / STAGE_W) * 100,
      topPct: ((seamY - grid.wallH * 0.56) / STAGE_H) * 100,
      widthPct: (pxWidth / STAGE_W) * 100,
      anchorY: '-50%',
      zIndex: 25,
    }
  }

  const center = projectIso(grid, x + (fp.w - 1) / 2, y + (fp.h - 1) / 2)
  const diamondW = (fp.w + fp.h) * grid.tw
  const bottomY = center.y + ((fp.w + fp.h) * grid.th) / 2
  const depthZ = 40 + Math.round(((x + fp.w - 1) + (y + fp.h - 1)) * 4 + (x + fp.w - 1))

  if (spec.typeCode === 8) {
    // 严格贴合等距地毯占格边界（修复旧版本 18.6% 放大溢出）
    const pxWidth = diamondW * 0.96
    return {
      leftPct: (center.x / STAGE_W) * 100,
      topPct: (center.y / STAGE_H) * 100,
      widthPct: (pxWidth / STAGE_W) * 100,
      anchorY: '-50%',
      zIndex: 8,
    }
  }

  if (spec.typeCode === 1) {
    const pxWidth = grid.tw * 2.5
    return {
      leftPct: (center.x / STAGE_W) * 100,
      topPct: (bottomY / STAGE_H) * 100,
      widthPct: (pxWidth / STAGE_W) * 100,
      anchorY: '-82%',
      zIndex: depthZ,
    }
  }

  if (spec.typeCode === 3) {
    const pxWidth = grid.tw * 2.04
    return {
      leftPct: (center.x / STAGE_W) * 100,
      topPct: (bottomY / STAGE_H) * 100,
      widthPct: (pxWidth / STAGE_W) * 100,
      anchorY: '-89%',
      zIndex: depthZ,
    }
  }

  if (spec.typeCode === 2 || spec.typeCode === 7) {
    const pxWidth = grid.tw * 1.96
    return {
      leftPct: (center.x / STAGE_W) * 100,
      topPct: (bottomY / STAGE_H) * 100,
      widthPct: (pxWidth / STAGE_W) * 100,
      anchorY: '-89%',
      zIndex: depthZ,
    }
  }

  const spanCells = fp.w + fp.h
  const pxWidth = spanCells <= 2 ? grid.tw * 1.65 : (spanCells === 3 ? grid.tw * 2.55 : grid.tw * 2.85)
  return {
    leftPct: (center.x / STAGE_W) * 100,
    topPct: (bottomY / STAGE_H) * 100,
    widthPct: (pxWidth / STAGE_W) * 100,
    anchorY: '-90%',
    zIndex: depthZ,
  }
}

export interface PresetSlot {
  typeCode: number
  zoneId: number
  x: number
  y: number
  direction: number
}

/** 解析游戏 RSTRestaurantLayoutScheme.json 的 layout 字符串（格式：typeCode:x:y:direction;...） */
export function parseLayoutScheme(layoutStr: string): PresetSlot[] {
  const out: PresetSlot[] = []
  for (const token of String(layoutStr || '').split(';')) {
    const parts = token.trim().split(':').map(Number)
    if (parts.length < 4 || parts.some(n => !Number.isFinite(n)))
      continue
    const [typeCode = 0, x = 0, y = 0, direction = 1] = parts
    if (!typeCode)
      continue
    let zoneId = 102
    if (typeCode === 2)
      zoneId = 101
    else if (typeCode === 1)
      zoneId = 102
    else if (typeCode === 10 || typeCode === 11)
      zoneId = y === 2 ? 105 : 106
    else if (typeCode === 3)
      zoneId = 103
    else if (typeCode === 7)
      zoneId = 107
    out.push({ typeCode, zoneId, x, y, direction })
  }
  return out
}

/**
 * 将官方预设布局套用到当前房间已摆放的同类可移动家具（桌椅/灶台/墙饰）：
 * 仅重排落在当前房间尺寸内的有效位点，不凭空新增未持有家具，也不动固定设施与地毯/摆件。
 */
export function planPresetSchemeMove(
  schemeLayoutStr: string,
  items: RoomItem[],
  grid: GridMetrics,
  cfgMap: Map<number, any>,
  catalogFurniture?: Map<number, { type?: string, w?: number, h?: number }>,
): { movedCount: number, updates: Map<string, RoomPlacementPos> } {
  const slots = parseLayoutScheme(schemeLayoutStr)
  const updates = new Map<string, RoomPlacementPos>()
  const slotsByType = new Map<number, PresetSlot[]>()
  for (const slot of slots) {
    const list = slotsByType.get(slot.typeCode) || []
    list.push(slot)
    slotsByType.set(slot.typeCode, list)
  }

  for (const targetType of [1, 2, 10]) {
    const rawSlots = slotsByType.get(targetType) || []
    if (!rawSlots.length)
      continue
    const movable = items.filter((item) => {
      if (item.removed)
        return false
      const spec = resolveFurnitureSpec(item.itemId, cfgMap, catalogFurniture)
      return spec.typeCode === targetType && spec.canDrag
    })
    if (!movable.length)
      continue

    // 过滤出能完整放进当前房间扩建边界的预设位点
    let slotIdx = 0
    for (const item of movable) {
      const spec = resolveFurnitureSpec(item.itemId, cfgMap, catalogFurniture)
      let assigned: PresetSlot | null = null
      while (slotIdx < rawSlots.length) {
        const candidate = rawSlots[slotIdx++]!
        const dir = isWallTypeCode(spec.typeCode) ? wallDirectionForSpec(spec, candidate.zoneId) : candidate.direction
        const fp = footprintForSpec(spec, dir)
        const zb = zoneBounds(candidate.zoneId, grid)
        if (candidate.x >= zb.minX && candidate.y >= zb.minY && candidate.x + fp.w - 1 <= zb.maxX && candidate.y + fp.h - 1 <= zb.maxY) {
          assigned = { ...candidate, direction: dir }
          break
        }
      }
      if (!assigned)
        break
      updates.set(item.key, {
        zoneId: assigned.zoneId,
        x: assigned.x,
        y: assigned.y,
        direction: assigned.direction,
      })
    }
  }

  return { movedCount: updates.size, updates }
}

export function buildLayoutChangePayload(
  items: RoomItem[],
  pendingCovers: Array<{ item_id: number, cell_ids: number[] }> = [],
) {
  const added: any[] = []
  const updated: any[] = []
  const removedIds: number[] = []
  for (const item of items) {
    const placement = {
      zone_id: Number(item.zoneId),
      position_x: Number(item.x),
      position_y: Number(item.y),
      direction: Number(item.direction),
    }
    if (item.isNew) {
      if (item.removed)
        continue
      added.push({
        ...(item.instanceId > 0 ? { instance_id: item.instanceId } : {}),
        item_id: Number(item.itemId),
        placement,
        ...(item.skinId > 0 ? { skin: { skin_id: Number(item.skinId) } } : {}),
      })
    }
    else if (item.removed) {
      if (item.instanceId > 0)
        removedIds.push(item.instanceId)
    }
    else if (
      item.orig
      && (item.x !== item.orig.x
        || item.y !== item.orig.y
        || item.direction !== item.orig.direction
        || item.zoneId !== item.orig.zoneId
        || item.skinId !== item.orig.skinId)
    ) {
      updated.push({
        instance_id: Number(item.instanceId),
        item_id: Number(item.itemId),
        placement,
        ...(item.skinId > 0 ? { skin: { skin_id: Number(item.skinId) } } : {}),
      })
    }
  }
  return {
    added,
    updated,
    removed_instance_ids: removedIds,
    ...(pendingCovers.length ? { covers: pendingCovers } : {}),
  }
}
