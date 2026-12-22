export function clearButtonProps(label: string) {
  return {
    'aria-label': label,
    'aria-hidden': false,
    tabIndex: 0,
    size: 'xl',
    iconSize: 18,
    // The full hit area reaches the input border. Keep it clickable without painting over it.
    style: { background: 'transparent', pointerEvents: 'auto' as const },
  }
}
