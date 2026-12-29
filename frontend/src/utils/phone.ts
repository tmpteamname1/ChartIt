export function phoneHref(value: string) {
  const trimmed = value.trim()
  const digits = trimmed.replace(/\D/g, '')
  if (digits.length < 3 || !/^\+?[0-9 ()./-]+$/.test(trimmed)) return undefined
  return 'tel:' + (trimmed.startsWith('+') ? '+' : '') + digits
}
