import { Card, SimpleGrid, Skeleton, Stack, Text } from '@mantine/core'

export function VesselListSkeleton({ count }: { count: number }) {
  return (
    <Stack gap="sm" role="status" aria-live="polite">
      <Text c="dimmed" size="sm">
        Učitavanje rezultata…
      </Text>
      <SimpleGrid cols={{ base: 1, sm: 2, lg: 3 }} aria-hidden="true">
        {Array.from({ length: count }, (_, index) => (
          <Card key={index} padding="sm">
            <Skeleton height={180} radius="sm" />
            <Skeleton height={18} mt="md" width="65%" />
            <Skeleton height={14} mt="sm" />
            <Skeleton height={14} mt="xs" width="45%" />
          </Card>
        ))}
      </SimpleGrid>
    </Stack>
  )
}
