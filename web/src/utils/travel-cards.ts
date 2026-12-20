export function cardOrderReason(mode: 'request' | 'gift', card: any, quota: any): string {
  if (mode === 'gift') {
    if (Number(card?.count || 0) <= 1)
      return '仅有一张收藏卡，没有可赠送的多余明信片'
    if (quota && Number(quota.giveLeft) <= 0)
      return '今日赠送次数已用完'
  }
  else {
    if (card?.owned)
      return '已收藏该明信片'
    if (quota && Number(quota.askLeft) <= 0)
      return '今日索要次数已用完'
  }
  return ''
}

export function holderRequestReason(holder: { count: number, tradeable?: boolean }): string {
  if (Number(holder.count) <= 0)
    return '好友未持有这张明信片'
  return holder.tradeable === false ? '好友暂无可赠送的明信片' : ''
}
