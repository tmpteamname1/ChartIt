import {
  Avatar,
  Button,
  Divider,
  Group,
  Popover,
  Stack,
  Text,
  UnstyledButton,
  VisuallyHidden,
} from '@mantine/core'
import { IconChevronDown, IconLogout } from '@tabler/icons-react'
import { useEffect, useRef, useState } from 'react'
import { Link, useLocation, useMatch, useNavigate } from 'react-router'
import { useAuth } from '../auth/AuthContext'
import { ROLE_LABELS } from '../auth/roles'
import {
  getActivePublicSelection,
  notifySelectionStorageError,
  savePublicSelection,
} from '../utils/reservationDraft'
import styles from './AppLayout.module.css'

function AccountMenu({ onOpen }: { onOpen?: () => void }) {
  const { status, user, logout } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const onLoginPage = useMatch('/prijava')
  const [opened, setOpened] = useState(false)
  const [pending, setPending] = useState(false)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const logoutRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!opened) return
    const frame = requestAnimationFrame(() => logoutRef.current?.focus())
    return () => cancelAnimationFrame(frame)
  }, [opened])

  // Nothing until the login state is known, so "Prijava" never flashes for a logged-in user.
  if (status === 'loading') return null

  if (!user) {
    // Do not show an active link to the login page while already on it (#165).
    if (onLoginPage) return null
    // Keep search dates for the results link but resume the edited selection after OAuth.
    const params = new URLSearchParams(location.search)
    const vesselMatch = location.pathname.match(/^\/plovila\/([1-9]\d*)\/?$/)
    const vesselId = vesselMatch ? Number(vesselMatch[1]) : null
    if (vesselId !== null) params.set('resume', '1')
    const navState = location.state as { originSearch?: unknown } | null
    const stateOriginSearch =
      typeof navState?.originSearch === 'string' && navState.originSearch.trim()
        ? navState.originSearch.trim()
        : ''
    const from =
      location.pathname !== '/' ? location.pathname + (params.size ? '?' + params : '') : undefined
    return (
      <Button
        component={Link}
        to="/prijava"
        state={
          from
            ? { from, ...(stateOriginSearch ? { originSearch: stateOriginSearch } : {}) }
            : stateOriginSearch
              ? { originSearch: stateOriginSearch }
              : null
        }
        variant="default"
        className={styles.loginButton}
        onClick={(event) => {
          if (
            vesselId === null ||
            event.button !== 0 ||
            event.ctrlKey ||
            event.metaKey ||
            event.shiftKey ||
            event.altKey
          ) {
            return
          }
          const active = getActivePublicSelection(vesselId)
          if (!active) return
          const hasSelection = Boolean(active.start_date) || active.services.length > 0
          if (hasSelection && !savePublicSelection(active)) {
            event.preventDefault()
            notifySelectionStorageError(vesselId)
            return
          }
          const originSearch = stateOriginSearch || active.originSearch || ''
          event.preventDefault()
          void navigate('/prijava', {
            state: from
              ? { from, ...(originSearch ? { originSearch } : {}) }
              : originSearch
                ? { originSearch }
                : null,
          })
        }}
      >
        Prijava
      </Button>
    )
  }

  const closeMenu = (restoreFocus = false) => {
    setOpened(false)
    if (restoreFocus) requestAnimationFrame(() => triggerRef.current?.focus())
  }

  const onLogout = async () => {
    if (pending) return
    setPending(true)
    setOpened(false)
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
    <Popover
      opened={opened}
      onChange={(next) => {
        setOpened(next)
        if (next) onOpen?.()
      }}
      position="bottom-end"
      width={260}
      withinPortal={false}
      trapFocus={false}
      middlewares={{ flip: true, shift: { padding: 8 } }}
      shadow="md"
      radius="md"
    >
      <Popover.Target>
        <UnstyledButton
          ref={triggerRef}
          className={styles.accountTrigger}
          mih={44}
          miw={44}
          disabled={pending}
          aria-busy={pending}
          aria-expanded={opened}
          aria-haspopup="dialog"
          onClick={() => {
            const next = !opened
            setOpened(next)
            if (next) onOpen?.()
          }}
          onKeyDown={(event) => {
            if (event.key === 'ArrowDown' && !opened) {
              event.preventDefault()
              setOpened(true)
              onOpen?.()
            } else if (event.key === 'Escape' && opened) {
              event.preventDefault()
              closeMenu(true)
            }
          }}
        >
          <VisuallyHidden>Izbornik računa</VisuallyHidden>
          <Group gap="xs" wrap="nowrap" justify="center">
            <Avatar name={user.name} color="blue" aria-hidden />
            <Stack gap={0} visibleFrom="sm" maw={200} className={styles.accountIdentity}>
              <Text size="sm" fw={600} truncate>
                {user.name}
              </Text>
              <Text size="xs" c="dimmed" truncate>
                {user.company_name
                  ? `${ROLE_LABELS[user.role]} · ${user.company_name}`
                  : ROLE_LABELS[user.role]}
              </Text>
            </Stack>
            <IconChevronDown size={16} aria-hidden />
          </Group>
        </UnstyledButton>
      </Popover.Target>
      <Popover.Dropdown
        className={styles.accountDropdown}
        p="xs"
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.preventDefault()
            closeMenu(true)
          }
        }}
        onBlur={(event) => {
          const next = event.relatedTarget as Node | null
          if (next && !event.currentTarget.contains(next) && !triggerRef.current?.contains(next)) {
            setOpened(false)
          }
        }}
      >
        <Stack gap="xs">
          <div className={styles.accountSummary}>
            <Text size="sm" fw={600} c="dark" style={{ overflowWrap: 'anywhere' }}>
              {user.name}
            </Text>
            <Text size="xs" c="dimmed" style={{ overflowWrap: 'anywhere' }}>
              {ROLE_LABELS[user.role]}
            </Text>
            {user.company_name && (
              <Text size="xs" fw={600} c="blue.9" mt={2} style={{ overflowWrap: 'anywhere' }}>
                {user.company_name}
              </Text>
            )}
          </div>
          <Divider />
          <Button
            ref={logoutRef}
            variant="subtle"
            color="dark"
            fullWidth
            justify="start"
            mih={44}
            leftSection={<IconLogout size={18} aria-hidden />}
            onClick={onLogout}
          >
            Odjava
          </Button>
        </Stack>
      </Popover.Dropdown>
    </Popover>
  )
}

export default AccountMenu
