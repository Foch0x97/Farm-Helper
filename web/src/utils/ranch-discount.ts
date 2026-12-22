/**
 * 计算折扣展示文案（如“8折”“7.5折”）。
 * 仅当折后价严格小于原价且二者均大于 0 时返回文案，否则返回空字符串。
 */
export function formatDiscountLabel(originalCount: unknown, currentCount: unknown): string {
  const orig = Number(originalCount)
  const curr = Number(currentCount)
  if (!Number.isFinite(orig) || !Number.isFinite(curr) || orig <= 0 || curr <= 0 || curr >= orig)
    return ''
  const fold = Math.round((curr / orig) * 100) / 10
  if (fold <= 0 || fold >= 10)
    return ''
  const text = Number.isInteger(fold) ? String(fold) : fold.toFixed(1).replace(/\.0$/, '')
  return `${text}折`
}
