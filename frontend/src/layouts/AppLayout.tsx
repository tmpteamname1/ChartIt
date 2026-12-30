import {
  Alert,
  Anchor,
  AppShell,
  Badge,
  Burger,
  Button,
  Container,
  Divider,
  Group,
  NavLink,
  Stack,
  Text,
  ThemeIcon,
  useMantineTheme,
} from '@mantine/core'
import { useDisclosure, useMediaQuery } from '@mantine/hooks'
import { IconSailboat } from '@tabler/icons-react'
import { useEffect, useLayoutEffect, useRef } from 'react'
import { Link, Outlet, useLocation, useNavigationType } from 'react-router'
import { useQuery } from '@tanstack/react-query'
import { getPendingRequestCount, reservationKeys } from '../api/reservations'
import { useAuth } from '../auth/AuthContext'
import { ROLE_LABELS } from '../auth/roles'
import styles from './AppLayout.module.css'
import AccountMenu from './AccountMenu'
import { HEADER_LINKS, currentLink, visibleFor, type NavItem } from './navigation'

function AppLayout({ sidebar = [] }: { sidebar?: NavItem[] }) {
  const [opened, { toggle, close }] = useDisclosure()
  const main = useRef<HTMLElement>(null)
  const burger = useRef<HTMLButtonElement>(null)
  const logoutWarning = useRef<HTMLDivElement>(null)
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
  const pending = useQuery({
    queryKey: reservationKeys.pendingCount(user?.id),
    queryFn: ({ signal }) => getPendingRequestCount(signal),
    enabled:
      sideLinks.some((item) => item.to === '/tvrtka/zahtjevi') &&
      !currentLink(location.pathname, '/tvrtka/zahtjevi'),
    retry: false,
    refetchInterval: 60000,
  })
  // Hide the mobile menu button when the only link is the search page already linked by the logo (#032).
  const hasMobileMenu = headerLinks.length > 1 || sideLinks.length > 0
  const mobileOpen = !desktop && hasMobileMenu && opened
  const activeSection = sideLinks.length
    ? headerLinks.find((item) => item.to !== '/' && currentLink(location.pathname, item.to))
    : undefined
  const showCompanyContext = Boolean(user?.company_name) && (sideLinks.length > 0 || mobileOpen)

  // Signing out from the catalogue can leave the viewport far below the warning.
  useLayoutEffect(() => {
    if (!logoutFailed) return
    window.scrollTo({ top: 0 })
    logoutWarning.current?.focus({ preventScroll: true })
  }, [logoutFailed])

  // Also close on history navigation, logout and rotation to a wider viewport.
  useEffect(() => {
    close()
  }, [location, desktop, user?.id, close])

  useEffect(() => {
    if (!mobileOpen) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      close()
      burger.current?.focus()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [mobileOpen, close])

  const renderNavLinks = (items: NavItem[], indented = false) =>
    items.map((item) => {
      const current = currentLink(location.pathname, item.to)
      const pendingCount =
        item.to === '/tvrtka/zahtjevi' && pending.isSuccess ? pending.data?.count : undefined
      return (
        <NavLink
          key={item.to}
          component={Link}
          to={item.to}
          label={item.label}
          rightSection={
            pendingCount != null ? (
              <Badge
                color={current ? 'white' : 'blue.7'}
                c={current ? 'blue.9' : 'white'}
                aria-label={`Na čekanju: ${pendingCount}`}
              >
                {pendingCount}
              </Badge>
            ) : undefined
          }
          aria-label={pendingCount != null ? item.label : undefined}
          aria-description={pendingCount != null ? `Na čekanju: ${pendingCount}` : undefined}
          leftSection={item.icon && <item.icon size={18} stroke={1.5} aria-hidden />}
          active={!!current}
          aria-current={current}
          fw={current ? 700 : 500}
          variant={current === 'page' ? 'filled' : 'light'}
          mih={44}
          bdrs="sm"
          pl={indented ? 'md' : undefined}
          onClick={close}
        />
      )
    })

  // On mobile, show the active panel heading as a static group label so only the destination link is blue (#033).
  const mobileTopLinks = activeSection
    ? headerLinks.filter((item) => item.to !== activeSection.to)
    : headerLinks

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
    >
      <Button
        className={styles.skip}
        onClick={() => {
          close()
          requestAnimationFrame(() => {
            main.current?.focus({ preventScroll: true })
            window.scrollTo({ top: 0 })
          })
        }}
      >
        Preskoči na sadržaj
      </Button>
      <AppShell.Header>
        <Group
          h="100%"
          px={{ base: 'xs', sm: 'md' }}
          justify="space-between"
          wrap="nowrap"
          gap="xs"
          className={styles.headerInner}
        >
          <Group gap="xs" wrap="nowrap" className={styles.brandGroup}>
            {hasMobileMenu && (
              <Burger
                ref={burger}
                opened={mobileOpen}
                onClick={toggle}
                hiddenFrom="sm"
                size="sm"
                p={0}
                style={{ display: 'grid', placeItems: 'center', flexShrink: 0 }}
                w={44}
                h={44}
                aria-label="Izbornik"
                aria-expanded={mobileOpen}
                aria-controls="app-navigation"
              />
            )}
            <Anchor
              component={Link}
              to="/"
              underline="never"
              c="blue.9"
              fw={700}
              fz="xl"
              aria-label="ChartIt – početna stranica"
              className={styles.brandLink}
              onClick={close}
            >
              <Group gap="xs" wrap="nowrap" mih={44} className={styles.brandContent}>
                <ThemeIcon size={34} radius="sm" style={{ flexShrink: 0 }}>
                  <IconSailboat size={24} stroke={1.7} aria-hidden />
                </ThemeIcon>
                <span className={styles.brandText}>ChartIt</span>
              </Group>
            </Anchor>
          </Group>

          {desktop && (
            <Group
              component="nav"
              aria-label="Glavna navigacija"
              gap={4}
              wrap="nowrap"
              className={styles.desktopNav}
            >
              {headerLinks.map((link) => {
                const current = currentLink(location.pathname, link.to)
                return (
                  <Button
                    key={link.to}
                    component={Link}
                    to={link.to}
                    aria-current={current}
                    variant={current ? 'light' : 'subtle'}
                    className={styles.headerLink}
                  >
                    {link.label}
                  </Button>
                )
              })}
            </Group>
          )}

          <div className={styles.accountSlot}>
            <AccountMenu onOpen={close} />
          </div>
        </Group>
      </AppShell.Header>

      <AppShell.Navbar
        id="app-navigation"
        p="sm"
        aria-label={desktop ? 'Bočna navigacija' : 'Glavna navigacija'}
        inert={desktop ? sideLinks.length === 0 : !mobileOpen}
        style={{ overflowY: 'auto', overscrollBehavior: 'contain' }}
      >
        <Stack gap={2}>
          {showCompanyContext && user?.company_name && (
            <div className={styles.companyContext}>
              <Text size="xs" c="dimmed" fw={600}>
                {ROLE_LABELS[user.role]}
              </Text>
              <Text size="sm" fw={700} c="blue.9" style={{ overflowWrap: 'anywhere' }}>
                {user.company_name}
              </Text>
            </div>
          )}
          {mobileOpen && renderNavLinks(mobileTopLinks)}
          {mobileOpen && sideLinks.length > 0 && (
            <>
              <Divider my="xs" />
              {activeSection && (
                <Text size="xs" tt="uppercase" fw={700} c="dimmed" px="xs" py={4}>
                  {activeSection.label}
                </Text>
              )}
            </>
          )}
          {(desktop || mobileOpen) &&
            renderNavLinks(sideLinks, mobileOpen && Boolean(activeSection))}
        </Stack>
      </AppShell.Navbar>

      <AppShell.Main ref={main} tabIndex={-1} inert={mobileOpen}>
        <Container size={sidebar.length ? 'lg' : 'xl'} px={0}>
          {logoutFailed && (
            <Alert
              ref={logoutWarning}
              tabIndex={-1}
              color="red"
              role="alert"
              title="Odjava nije potvrđena"
              mb="md"
            >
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
