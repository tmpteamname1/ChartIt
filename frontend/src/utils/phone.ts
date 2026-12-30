export function phoneHref(value: string) {
  const digits = value.replace(/\D/g, '')
  if (digits.length < 3 || !/^\+?[0-9 ()./-]+$/.test(value)) return undefined
  return 'tel:' + (value.startsWith('+') ? '+' : '') + digits
}
