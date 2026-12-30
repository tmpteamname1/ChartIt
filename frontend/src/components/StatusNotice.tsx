import { Alert } from '@mantine/core'
import { IconCircleCheck, IconInfoCircle } from '@tabler/icons-react'
import type { ReactNode } from 'react'

interface StatusNoticeProps {
  title?: string
  children: ReactNode
  tone?: 'success' | 'info'
  onClose?: () => void
  noticeRef?: React.Ref<HTMLDivElement>
}

// Unified short confirmation/status banner so notices of equal importance share style and dismissal (#035).
export function StatusNotice({
  title,
  children,
  tone = 'success',
  onClose,
  noticeRef,
}: StatusNoticeProps) {
  const isSuccess = tone === 'success'
  return (
    <Alert
      ref={noticeRef}
      tabIndex={noticeRef ? -1 : undefined}
      role="status"
      aria-live="polite"
      color={isSuccess ? 'teal' : 'blue'}
      title={title}
      icon={isSuccess ? <IconCircleCheck aria-hidden /> : <IconInfoCircle aria-hidden />}
      withCloseButton={Boolean(onClose)}
      closeButtonLabel="Zatvori obavijest"
      onClose={onClose}
      p="sm"
    >
      {children}
    </Alert>
  )
}
