import { Button, Group, Modal, Text } from '@mantine/core'
import { useBeforeUnload, useBlocker } from 'react-router'

export function UnsavedChanges({
  isDirty,
  photos = false,
}: {
  isDirty: () => boolean
  photos?: boolean
}) {
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      currentLocation.pathname !== nextLocation.pathname && isDirty(),
  )
  useBeforeUnload((event) => {
    if (isDirty()) {
      event.preventDefault()
      event.returnValue = true
    }
  })
  return (
    <Modal
      opened={blocker.state === 'blocked'}
      onClose={() => blocker.reset?.()}
      title="Odbaciti nespremljene promjene?"
      withCloseButton={false}
    >
      <Text>
        Odlaskom gubite izmjene u obrascu.{photos && ' Spremljene promjene fotografija ostaju.'}
      </Text>
      <Group mt="md" justify="flex-end">
        <Button data-autofocus variant="default" onClick={() => blocker.reset?.()}>
          Ostani
        </Button>
        <Button color="red.9" onClick={() => blocker.proceed?.()}>
          Odbaci i izađi
        </Button>
      </Group>
    </Modal>
  )
}
