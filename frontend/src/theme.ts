import {
  Alert,
  AppShell,
  type CSSVariablesResolver,
  Button,
  Card,
  Input,
  Modal,
  NumberInput,
  Pagination,
  Skeleton,
  Table,
  createTheme,
} from '@mantine/core'

import styles from './theme.module.css'

const paginationLabels = {
  first: 'Prva stranica',
  previous: 'Prethodna stranica',
  next: 'Sljedeća stranica',
  last: 'Zadnja stranica',
}

const fontFamily = 'system-ui, "Segoe UI", Roboto, sans-serif'

export const theme = createTheme({
  primaryColor: 'blue',
  primaryShade: { light: 7, dark: 5 },
  colors: {
    blue: [
      '#eef8ff',
      '#d8efff',
      '#b0defb',
      '#7cc7f4',
      '#43abe6',
      '#208ecc',
      '#0875b3',
      '#075f94',
      '#084e79',
      '#0b3959',
    ],
  },
  fontFamily,
  headings: {
    fontFamily,
    fontWeight: '700',
    sizes: {
      h1: { fontSize: 'clamp(1.625rem, 3vw, 2.125rem)', lineHeight: '1.2' },
      h2: { fontSize: 'clamp(1.375rem, 2.5vw, 1.625rem)', lineHeight: '1.3' },
      h3: { fontSize: '1.125rem', lineHeight: '1.4' },
    },
  },
  spacing: { xs: '0.5rem', sm: '0.75rem', md: '1rem', lg: '1.5rem', xl: '2rem' },
  defaultRadius: 'sm',
  radius: { sm: '0.5rem', md: '0.875rem', lg: '1.25rem' },
  shadows: {
    xs: '0 2px 6px rgb(11 57 89 / 7%)',
    md: '0 8px 32px rgb(11 57 89 / 14%)',
  },
  respectReducedMotion: true,
  components: {
    AppShell: AppShell.extend({ styles: { main: { backgroundColor: 'var(--chartit-canvas)' } } }),
    Alert: Alert.extend({ classNames: { root: styles.alert, title: styles.alertTitle } }),
    Button: Button.extend({
      defaultProps: { mih: 44 },
      classNames: { root: styles.button, label: styles.buttonLabel },
    }),
    NumberInput: NumberInput.extend({ defaultProps: { hideControls: true } }),
    Input: Input.extend({ styles: { input: { minHeight: 44 } } }),
    Card: Card.extend({ defaultProps: { radius: 'md', withBorder: true, shadow: 'xs' } }),
    Table: Table.extend({ defaultProps: { horizontalSpacing: 'sm', verticalSpacing: 'sm' } }),
    Modal: Modal.extend({
      defaultProps: {
        radius: 'md',
        shadow: 'md',
        centered: true,
        attributes: { header: { role: 'presentation' } },
      },
    }),
    Skeleton: Skeleton.extend({ classNames: { root: styles.skeleton } }),
    Pagination: Pagination.extend({
      classNames: { root: styles.pagination, items: styles.pages, label: styles.pageLabel },
      defaultProps: {
        radius: 'sm',
        size: 'xl',
        layout: 'responsive',
        formatLabel: ({ page, totalPages }) => `${page} / ${totalPages}`,
        getItemProps: (page) => ({ 'aria-label': `Stranica ${page}` }),
        getControlProps: (control) => ({ 'aria-label': paginationLabels[control] }),
      },
    }),
  },
})

export const cssVariablesResolver: CSSVariablesResolver = () => ({
  variables: {},
  light: {
    '--chartit-canvas': '#f5f8fb',
    '--mantine-color-error': 'var(--mantine-color-red-9)',
    '--mantine-color-text': '#132e43',
    '--mantine-color-dimmed': '#4d6173',
    '--mantine-color-placeholder': '#586c7e',
    '--mantine-color-anchor': 'var(--mantine-color-blue-7)',
  },
  dark: {},
})
