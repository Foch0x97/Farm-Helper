import type { CommerceItemDto, MallGoodsDto } from '@/stores/commerce'

export interface RestaurantMallCurrencies {
  foodCoin?: number | null
  chefTicket?: number | null
  diamond?: number | null
  clockSeconds?: number | null
}

export interface RestaurantMallHelpers {
  itemIcon: (id: number, fallback?: string) => string
  formatClockDuration: (seconds: unknown) => string
  canBuy?: (item: any) => boolean
}

function resolveCurrencyBalance(
  item: any,
  currencies: RestaurantMallCurrencies | null | undefined,
): number | null {
  const direct = item?.price?.balance
  if (direct !== null && direct !== undefined && direct !== '' && Number.isFinite(Number(direct)))
    return Math.max(0, Number(direct))
  if (!currencies)
    return null
  const priceId = Number(item?.price?.id || 0)
  const map: Record<number, number | null | undefined> = {
    1034: currencies.foodCoin,
    1036: currencies.chefTicket,
    1004: currencies.diamond,
    1035: currencies.clockSeconds,
  }
  const fallback = map[priceId]
  if (fallback === null || fallback === undefined || !Number.isFinite(Number(fallback)))
    return null
  return Math.max(0, Number(fallback))
}

export function canBuyRestaurantMallItem(item: any): boolean {
  if (!item || item.soldOut || !item.isAvailable || item.adOnly || item.shareOnly || item.insufficientBalance || item.isOwned)
    return false
  return true
}

export function toRestaurantPurchaseDialogGoods(
  item: any,
  currencies: RestaurantMallCurrencies | null | undefined,
  helpers: RestaurantMallHelpers,
): MallGoodsDto {
  const goodsId = Number(item?.goodsId || 0)
  const priceId = Number(item?.price?.id || 0)
  const rawPrice = Math.max(0, Number(item?.price?.count || 0))
  const discountPrice = item?.discountPrice != null && Number(item.discountPrice) > 0
    ? Number(item.discountPrice)
    : null
  const effectivePrice = discountPrice ?? rawPrice
  const isFree = Boolean(item?.isFree) || effectivePrice === 0
  const balance = resolveCurrencyBalance(item, currencies)
  const limitCount = Math.max(0, Number(item?.limitCount || 0))
  const boughtCount = Math.max(0, Number(item?.boughtCount || 0))
  const hasLimit = limitCount > 0
  const remaining = hasLimit ? Math.max(0, limitCount - boughtCount) : null

  const rawRewards: any[] = Array.isArray(item?.rewards) ? item.rewards : []
  const rewards: CommerceItemDto[] = rawRewards.length
    ? rawRewards.map((r) => {
        const id = Number(r?.id || 0)
        const count = Number(r?.count || 0)
        return {
          id,
          count,
          ...(id === 1035 ? { displayCount: helpers.formatClockDuration(count) } : {}),
          name: String(r?.name || `道具 #${id}`),
          image: helpers.itemIcon(id, r?.image),
          rarity: 0,
        }
      })
    : [{
        id: goodsId,
        count: 1,
        name: String(item?.name || `商品 #${goodsId}`),
        image: '/restaurant/ui/icon_rt_coin.png',
        rarity: 0,
      }]

  const purchasable = (helpers.canBuy ?? canBuyRestaurantMallItem)(item)

  return {
    id: goodsId,
    name: String(item?.name || rewards[0]?.name || `商品 #${goodsId}`),
    type: Number(item?.slotType || 8),
    rewards,
    price: {
      id: priceId,
      count: effectivePrice,
      name: String(item?.price?.name || '消耗'),
      image: helpers.itemIcon(priceId, item?.price?.image),
      rarity: 0,
      balance,
    },
    originalPrice: discountPrice !== null && rawPrice > discountPrice ? rawPrice : null,
    isFree,
    limit: hasLimit
      ? {
          type: Number(item?.limitType || 1),
          bought: boughtCount,
          max: limitCount,
          remaining,
        }
      : null,
    isLimited: hasLimit,
    batchMax: isFree && !hasLimit ? 1 : 999,
    discountText: String(item?.discountText || ''),
    isDiscounted: Boolean(item?.isDiscounted) || (discountPrice !== null && rawPrice > discountPrice),
    discountEndTime: 0,
    available: purchasable,
    purchasable,
    unavailableReason: String(item?.unavailableReason || ''),
  }
}
