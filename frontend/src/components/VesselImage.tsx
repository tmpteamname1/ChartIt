import { Text } from '@mantine/core'
import { IconSailboat } from '@tabler/icons-react'
import { useState } from 'react'
import styles from './VesselCard.module.css'

export function VesselImage({ src, name }: { src: string | null; name: string }) {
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
      alt={`Fotografija plovila ${name}`}
      className={styles.image}
      onError={() => setFailed(true)}
    />
  )
}
