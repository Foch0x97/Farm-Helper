export function formatFarmBucket(item?: { hoursText?: string, count?: number | string }) {
  if (item?.hoursText)
    return item.hoursText.replace('小时', 'h')
  return `${((Number(item?.count) || 0) / 3600).toFixed(1)}h`
}
