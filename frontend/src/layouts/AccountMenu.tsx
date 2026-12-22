import {
  Avatar,
  Button,
  Group,
  Menu,
  Stack,
  Text,
  UnstyledButton,
  VisuallyHidden,
} from '@mantine/core'
import { IconChevronDown, IconLogout } from '@tabler/icons-react'
import { useState } from 'react'
import { Link, useLocation, useMatch, useNavigate } from 'react-router'
import { useAuth } from '../auth/AuthContext'
import { ROLE_LABELS } from '../auth/roles'

function AccountMenu({ onOpen }: { onOpen?: () => void }) {
  const { status, user, logout } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const onLoginPage = useMatch('/prijava')
  const [pending, setPending] = useState(false)

  // Nothing until the login state is known, so "Prijava" never flashes for a logged-in user.
  if (status === 'loading') return null

  if (!user) {
    return (
      <Button
        component={Link}
        to="/prijava"
        state={onLoginPage ? location.state : null}
        aria-current={onLoginPage ? 'page' : undefined}
        variant="default"
      >
        Prijava
      </Button>
    )
  }

  const onLogout = async () => {
    if (pending) return
    setPending(true)
    let logoutFailed = false
    try {
      await logout()
    } catch {
      // AuthProvider cleared local data, but the server session may still be active.
      logoutFailed = true
    } finally {
      setPending(false)
    }
    // Leave the protected route before its anonymous redirect can take over.
    void navigate('/', { replace: true, flushSync: true, state: { logoutFailed } })
  }

  return (
    <Menu position="bottom-end" width={240} onOpen={onOpen}>
      <Menu.Target>
        <UnstyledButton mih={44} miw={44} disabled={pending} aria-busy={pending}>
          <VisuallyHidden>Izbornik računa</VisuallyHidden>
          <Group gap="xs" wrap="nowrap" justify="center">
            <Avatar name={user.name} color="blue" aria-hidden />
            <Stack gap={0} visibleFrom="sm" maw={180}>
              <Text size="sm" fw={600} truncate>
                {user.name}
              </Text>
              <Text size="xs" c="dimmed">
                {ROLE_LABELS[user.role]}
              </Text>
            </Stack>
            <IconChevronDown size={16} aria-hidden />
          </Group>
        </UnstyledButton>
      </Menu.Target>
      <Menu.Dropdown>
        <Menu.Label>
          <Text size="sm" fw={600} c="dark" style={{ overflowWrap: 'anywhere' }}>
            {user.name}
          </Text>
          <Text size="xs" c="dimmed">
            {ROLE_LABELS[user.role]}
          </Text>
        </Menu.Label>
        <Menu.Divider />
        <Menu.Item mih={44} leftSection={<IconLogout size={18} aria-hidden />} onClick={onLogout}>
          Odjava
        </Menu.Item>
      </Menu.Dropdown>
    </Menu>
  )
}

export default AccountMenu
