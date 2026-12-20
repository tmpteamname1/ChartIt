import { Card, SimpleGrid, Skeleton, Stack, Text } from '@mantine/core'

import styles from './VesselCard.module.css'

export function VesselListSkeleton({ count }: { count: number }) {
  return (
    <Stack gap="sm" role="status" aria-live="polite">
      <Text c="dimmed" size="sm">
        Učitavanje rezultata…
      </Text>
      <SimpleGrid cols={{ base: 1, sm: 2, lg: 3 }} aria-hidden="true">
        {Array.from({ length: count }, (_, index) => (
          <Card key={index} padding={0}>
            <Skeleton className={styles.media} radius={0} />
            <Stack p="md" gap="sm">
              <Skeleton height={18} mt="md" width="65%" />
              <Skeleton height={14} mt="sm" />
              <Skeleton height={14} width="45%" />
              <Skeleton height={16} width="55%" />
              <Skeleton height={23} mt="md" width="40%" />
            </Stack>
          </Card>
        ))}
      </SimpleGrid>
    </Stack>
  )
}
