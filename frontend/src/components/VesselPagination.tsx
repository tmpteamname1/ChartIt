import { Pagination, type PaginationProps } from '@mantine/core'
import { useMediaQuery } from '@mantine/hooks'

export function VesselPagination(props: PaginationProps) {
  const mobile = useMediaQuery('(width < 48em)', undefined, { getInitialValueInEffect: false })
  return <Pagination {...props} siblings={mobile ? 0 : 1} />
}
