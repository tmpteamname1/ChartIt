import { useRef } from 'react'

export function useClearableField<T extends HTMLElement>(label: string) {
  const ref = useRef<T>(null)
  return {
    ref,
    clearButtonProps: {
      'aria-label': label,
      'aria-hidden': false,
      tabIndex: 0,
      size: 'xl',
      iconSize: 18,
      // The clear button disappears on activation. Keep keyboard focus in the field.
      onClickCapture: () => ref.current?.focus(),
      // The full hit area reaches the input border. Keep it clickable without painting over it.
      style: { background: 'transparent', pointerEvents: 'auto' as const },
    },
  }
}
