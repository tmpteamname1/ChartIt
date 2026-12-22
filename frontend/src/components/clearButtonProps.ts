export function clearButtonProps(label: string) {
  return {
    'aria-label': label,
    'aria-hidden': false,
    tabIndex: 0,
    style: { minWidth: 44, minHeight: 44 },
  }
}
