import { Text } from '@mantine/core'
import { IconSailboat } from '@tabler/icons-react'
import { useState } from 'react'
import styles from './VesselCard.module.css'

export function VesselImage({
  src,
  name,
  lazy,
  onError,
}: {
  src: string | null
  name: string
  lazy?: boolean
  onError?: () => void
}) {
  const [failed, setFailed] = useState(false)
  if (!src || failed) {
    return (
      <div className={styles.placeholder}>
        <IconSailboat aria-hidden="true" size={38} stroke={1.4} />
        <Text size="xs">Fotografija nije dostupna</Text>
      </div>
    )
  }
  return (
    <img
      src={src}
      loading={lazy ? 'lazy' : 'eager'}
      alt={`Fotografija plovila ${name}`}
      className={styles.image}
      onError={() => {
        setFailed(true)
        onError?.()
      }}
    />
  )
}
