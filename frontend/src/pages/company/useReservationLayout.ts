import { useElementSize } from '@mantine/hooks'

// Account for the sidebar and for users enlarging the text independently of the viewport.
export function useReservationLayout(minTableWidth: number) {
  const { ref, width } = useElementSize<HTMLDivElement>()
  const rem = parseFloat(getComputedStyle(document.documentElement).fontSize)
  const available = width / rem
  return {
    ref,
    measured: width > 0,
    table: available >= minTableWidth,
    columns: available >= 29 ? 2 : 1,
  }
}
