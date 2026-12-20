import {
  Alert,
  Anchor,
  AppShell,
  Burger,
  Button,
  Container,
  Divider,
  Group,
  NavLink,
  ThemeIcon,
  useMantineTheme,
} from '@mantine/core'
import { useDisclosure, useMediaQuery } from '@mantine/hooks'
import { IconSailboat } from '@tabler/icons-react'
import { useEffect, useRef } from 'react'
import { Link, Outlet, useLocation, useNavigationType } from 'react-router'
import { useAuth } from '../auth/AuthContext'
import AccountMenu from './AccountMenu'
import { HEADER_LINKS, currentLink, visibleFor, type NavItem } from './navigation'

function AppLayout({ sidebar = [] }: { sidebar?: NavItem[] }) {
  const [opened, { toggle, close }] = useDisclosure()
  const burger = useRef<HTMLButtonElement>(null)
  const { breakpoints } = useMantineTheme()
  const desktop = useMediaQuery(`(min-width: ${breakpoints.sm})`, undefined, {
    getInitialValueInEffect: false,
  })
  const { user } = useAuth()
  const location = useLocation()
  const navigationType = useNavigationType()
  const logoutFailed =
    navigationType === 'REPLACE' &&
    !user &&
    (location.state as { logoutFailed?: boolean } | null)?.logoutFailed
  const headerLinks = visibleFor(HEADER_LINKS, user?.role)
  const sideLinks = visibleFor(sidebar, user?.role)
  const mobileOpen = !desktop && opened

  // Also close on history navigation, logout and rotation to a wider viewport.
  useEffect(() => {
    close()
  }, [location, desktop, user?.id, close])

  const renderNavLinks = (items: NavItem[]) =>
    items.map((item) => {
      const current = currentLink(location.pathname, item.to)
      return (
        <NavLink
          key={item.to}
          component={Link}
          to={item.to}
          label={item.label}
          leftSection={item.icon && <item.icon size={18} stroke={1.5} aria-hidden />}
          active={!!current}
          aria-current={current}
          fw={current ? 700 : 500}
          variant={current === 'page' ? 'filled' : 'light'}
          mih={44}
          bdrs="sm"
          onClick={close}
        />
      )
    })

  return (
    <AppShell
      header={{ height: 60 }}
      navbar={{
        width: 240,
        breakpoint: 'sm',
        collapsed: { mobile: !mobileOpen, desktop: sideLinks.length === 0 },
      }}
      padding="md"
      transitionDuration={0}
      onKeyDown={(event) => {
        if (mobileOpen && event.key === 'Escape' && !event.defaultPrevented) {
          close()
          burger.current?.focus()
        }
      }}
    >
      <AppShell.Header>
        <Group
          h="100%"
          px={{ base: 'xs', sm: 'md' }}
          justify="space-between"
          wrap="nowrap"
          gap="xs"
        >
          <Group gap="xs" wrap="nowrap">
            <Burger
              ref={burger}
              opened={mobileOpen}
              onClick={toggle}
              hiddenFrom="sm"
              size="sm"
              p={0}
              style={{ display: 'grid', placeItems: 'center' }}
              w={44}
              h={44}
              aria-label="Izbornik"
              aria-expanded={mobileOpen}
              aria-controls="app-navigation"
            />
            <Anchor
              component={Link}
              to="/"
              underline="never"
              c="blue.9"
              fw={700}
              fz="xl"
              onClick={close}
            >
              <Group gap="xs" wrap="nowrap" mih={44}>
                <ThemeIcon size={34} radius="sm">
                  <IconSailboat size={24} stroke={1.7} aria-hidden />
                </ThemeIcon>
                ChartIt
              </Group>
            </Anchor>
          </Group>

          {desktop && (
            <Group component="nav" aria-label="Glavna navigacija" gap={4} wrap="nowrap">
              {headerLinks.map((link) => {
                const current = currentLink(location.pathname, link.to)
                return (
                  <Button
                    key={link.to}
                    component={Link}
                    to={link.to}
                    aria-current={current}
                    variant={current ? 'light' : 'subtle'}
                  >
                    {link.label}
                  </Button>
                )
              })}
            </Group>
          )}

          <AccountMenu />
        </Group>
      </AppShell.Header>

      <AppShell.Navbar
        id="app-navigation"
        p="sm"
        aria-label={desktop ? 'Bočna navigacija' : 'Glavna navigacija'}
        inert={desktop ? sideLinks.length === 0 : !mobileOpen}
        style={{ overflowY: 'auto', overscrollBehavior: 'contain' }}
      >
        <div>
          {mobileOpen && renderNavLinks(headerLinks)}
          {mobileOpen && sideLinks.length > 0 && <Divider my="sm" />}
          {(desktop || mobileOpen) && renderNavLinks(sideLinks)}
        </div>
      </AppShell.Navbar>

      <AppShell.Main inert={mobileOpen}>
        <Container size={sidebar.length ? 'lg' : 'xl'} px={0}>
          {logoutFailed && (
            <Alert color="red" role="alert" title="Odjava nije potvrđena" mb="md">
              Ponovno učitajte stranicu i provjerite jeste li odjavljeni.
            </Alert>
          )}
          <Outlet />
        </Container>
      </AppShell.Main>
    </AppShell>
  )
}

export default AppLayout
