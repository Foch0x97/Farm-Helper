import assert from 'node:assert/strict'
import test from 'node:test'
import {
  allowedDirectionsForSpec,
  buildLayoutChangePayload,
  computeGridMetrics,
  footprintForSpec,
  isPlacementValid,
  isSpriteFlipped,
  parseDefaultDirection,
  parseLayoutScheme,
  planPresetSchemeMove,
  resolveFurnitureSpec,
  rotateItemPosition,
  wallDirectionForSpec,
} from '../src/utils/restaurant-room-engine.ts'

const cfgMap = new Map([
  [18010001, { id: 18010001, furniture_type: '桌椅', default_direction: '右下', direction_mask: 15, canDrag: true, place_layer: 1, grid_size: { width: 1, height: 2 } }],
  [18020001, { id: 18020001, furniture_type: '灶台', default_direction: '右上', direction_mask: 15, canDrag: true, place_layer: 6, grid_size: { width: 1, height: 1 } }],
  [18030001, { id: 18030001, furniture_type: '出餐台', default_direction: '右上', direction_mask: 1, canDrag: false, place_layer: 7, grid_size: { width: 1, height: 1 } }],
  [18080010, { id: 18080010, furniture_type: '地毯', default_direction: '左上', direction_mask: 9, canDrag: true, place_layer: 5, grid_size: { width: 2, height: 1 } }],
  [18100014, { id: 18100014, furniture_type: '墙饰', default_direction: '右上', direction_mask: 3, canDrag: true, place_layer: 3, grid_size: { width: 2, height: 1 } }],
  [18110001, { id: 18110001, furniture_type: '招牌', default_direction: '右上', direction_mask: 6, canDrag: true, place_layer: 3, grid_size: { width: 2, height: 1 } }],
])

test('parseDefaultDirection & direction_mask honor official furniture direction rules', () => {
  assert.equal(parseDefaultDirection('右上'), 1)
  assert.equal(parseDefaultDirection('右下'), 2)
  assert.equal(parseDefaultDirection('左下'), 3)
  assert.equal(parseDefaultDirection('左上'), 4)

  const carpetSpec = resolveFurnitureSpec(18080010, cfgMap)
  assert.equal(carpetSpec.defaultDir, 4)
  assert.deepEqual(allowedDirectionsForSpec(carpetSpec), [1, 4])
  assert.deepEqual(footprintForSpec(carpetSpec, 1), { w: 2, h: 1 })
  assert.deepEqual(footprintForSpec(carpetSpec, 4), { w: 1, h: 2 })

  const signSpec = resolveFurnitureSpec(18110001, cfgMap)
  assert.equal(wallDirectionForSpec(signSpec, 105), 3)
  assert.equal(wallDirectionForSpec(signSpec, 106), 2)
})

test('rotateItemPosition switches wall zones 105 <-> 106 with legal direction and clamps bounds', () => {
  const grid = computeGridMetrics({ x: 0, y: 0 }, [], [], cfgMap)
  assert.equal(grid.cols, 14)
  assert.equal(grid.rows, 14)
  assert.equal(grid.roomCols, 12)
  assert.equal(grid.roomRows, 12)

  // 墙饰在东北墙 (105, x=5, y=2, dir=1) 旋转应切换到西北墙 (106, x=2, y=5, dir=2)
  const wallSpec = resolveFurnitureSpec(18100014, cfgMap)
  const rotatedWall = rotateItemPosition(wallSpec, { zoneId: 105, x: 5, y: 2, direction: 1 }, grid)
  assert.deepEqual(rotatedWall, { zoneId: 106, x: 2, y: 5, direction: 2 })

  // 地毯仅允许方向 1/4（mask=9），旋转后不应产生非法方向 2 或 3
  const carpetSpec = resolveFurnitureSpec(18080010, cfgMap)
  const r1 = rotateItemPosition(carpetSpec, { zoneId: 102, x: 14, y: 14, direction: 4 }, grid)
  assert.equal(r1.direction, 1)
  assert.equal(r1.x, 13, 'dir=1 占宽 2 格时在 x=14 贴边应自动回退到 x=13 避免越界')
})

test('isSpriteFlipped mirrors wall/table/carpet sprites to match visual facing', () => {
  const wallSpec = resolveFurnitureSpec(18100014, cfgMap)
  assert.equal(isSpriteFlipped(wallSpec, 105, 1), true)
  assert.equal(isSpriteFlipped(wallSpec, 106, 2), false)

  const tableSpec = resolveFurnitureSpec(18010001, cfgMap)
  assert.equal(isSpriteFlipped(tableSpec, 102, 2), false)
  assert.equal(isSpriteFlipped(tableSpec, 102, 4), false)
  assert.equal(isSpriteFlipped(tableSpec, 102, 1), true)
  assert.equal(isSpriteFlipped(tableSpec, 102, 3), true)
})

test('isPlacementValid enforces zone boundaries and carpet overlap whitelist', () => {
  const grid = computeGridMetrics({ x: 14, y: 14 }, [], [], cfgMap)
  const tableSpec = resolveFurnitureSpec(18010001, cfgMap)
  const carpetSpec = resolveFurnitureSpec(18080010, cfgMap)
  const existing = [
    { key: 't1', instanceId: 1, itemId: 18010001, level: 1, zoneId: 102, x: 8, y: 7, direction: 2, skinId: 0, isNew: false, removed: false, orig: null },
  ]
  // 地毯可以叠放在桌椅下方
  assert.equal(isPlacementValid(carpetSpec, { zoneId: 102, x: 8, y: 7, direction: 4 }, existing, grid, cfgMap), true)
  // 另一张桌椅不能与现有桌椅重叠，也不能放到厨房 zone 101
  assert.equal(isPlacementValid(tableSpec, { zoneId: 102, x: 9, y: 7, direction: 2 }, existing, grid, cfgMap), false)
  assert.equal(isPlacementValid(tableSpec, { zoneId: 101, x: 4, y: 6, direction: 2 }, existing, grid, cfgMap), false)
})

test('planPresetSchemeMove & buildLayoutChangePayload preserve exact direction and cover changes', () => {
  const grid = computeGridMetrics({ x: 14, y: 14 }, [], [], cfgMap)
  const scheme = '10:4:2:1;2:5:5:1;1:8:7:2;1:10:7:4'
  assert.equal(parseLayoutScheme(scheme).length, 4)

  const items = [
    { key: 's-1', instanceId: 1, itemId: 18010001, level: 1, zoneId: 102, x: 7, y: 3, direction: 1, skinId: 0, isNew: false, removed: false, orig: { zoneId: 102, x: 7, y: 3, direction: 1, skinId: 0 } },
    { key: 's-2', instanceId: 2, itemId: 18010001, level: 1, zoneId: 102, x: 9, y: 3, direction: 1, skinId: 0, isNew: false, removed: false, orig: { zoneId: 102, x: 9, y: 3, direction: 1, skinId: 0 } },
    { key: 's-3', instanceId: 3, itemId: 18020001, level: 1, zoneId: 101, x: 3, y: 6, direction: 3, skinId: 0, isNew: false, removed: false, orig: { zoneId: 101, x: 3, y: 6, direction: 3, skinId: 0 } },
  ]
  const plan = planPresetSchemeMove(scheme, items, grid, cfgMap)
  assert.equal(plan.movedCount, 3)
  assert.deepEqual(plan.updates.get('s-1'), { zoneId: 102, x: 8, y: 7, direction: 2 })
  assert.deepEqual(plan.updates.get('s-2'), { zoneId: 102, x: 10, y: 7, direction: 4 })
  assert.deepEqual(plan.updates.get('s-3'), { zoneId: 101, x: 5, y: 5, direction: 1 })

  // 应用更新后校验 diff payload 保留精确 direction 与 covers
  for (const item of items) {
    const next = plan.updates.get(item.key)
    if (next)
      Object.assign(item, next)
  }
  const payload = buildLayoutChangePayload(items, [{ item_id: 180400010005, cell_ids: [30003, 30004] }])
  assert.equal(payload.updated.length, 3)
  assert.equal(payload.updated[1].placement.direction, 4)
  assert.equal(payload.covers?.length, 1)
  assert.equal(payload.covers?.[0].item_id, 180400010005)
})
