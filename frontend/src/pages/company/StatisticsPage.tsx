import {
  Alert,
  Button,
  Card,
  Container,
  SimpleGrid,
  Stack,
  Table,
  Text,
  Title,
} from '@mantine/core'
import { DatePickerInput } from '@mantine/dates'
import { useMediaQuery } from '@mantine/hooks'
import { IconDownload } from '@tabler/icons-react'
import { useMutation, useQuery } from '@tanstack/react-query'
import dayjs from 'dayjs'
import { useEffect, useId, useRef, useState } from 'react'
import { useSearchParams } from 'react-router'
import {
  downloadStatisticsCsv,
  getCompanyStatistics,
  type CompanyStatistics,
} from '../../api/statistics'
import { calendarProps } from '../../components/calendarProps'
import { LoadError } from '../../components/LoadError'
import PageLoader, { PausedLoad } from '../../components/PageLoader'
import { formatDate, formatDateRange, formatPrice } from '../../utils/format'
import { todayInZagreb } from '../../utils/rentalPeriod'
import styles from './StatisticsPage.module.css'

type Period = Pick<CompanyStatistics, 'from' | 'to'>

function periodError(from: string, to: string) {
  if (!from || !to) return
  if (to < from) return 'Završni datum mora biti jednak početnom datumu ili kasniji.'
  // Both endpoints count towards the 366-day limit.
  if (dayjs(to).diff(from, 'day') >= 366) return 'Odaberite razdoblje od najviše 366 dana.'
}

function PopularityTable({
  title,
  nameLabel,
  countLabel,
  rows,
}: {
  title: string
  nameLabel: string
  countLabel: string
  rows: CompanyStatistics['services']
}) {
  const id = useId()
  const maximum = rows[0]?.count ?? 1
  return (
    <Card p="md">
      <Title id={id} order={2} size="h3" mb="sm">
        {title}
      </Title>
      {rows.length === 0 ? (
        <Text c="dimmed">Nema podataka za najmove koji počinju u razdoblju.</Text>
      ) : (
        <div className={styles.tableFrame} role="region" aria-labelledby={id}>
          <Table aria-labelledby={id}>
            <Table.Thead>
              <Table.Tr>
                <Table.Th scope="col">{nameLabel}</Table.Th>
                <Table.Th scope="col" ta="right" w="38%">
                  {countLabel}
                </Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {rows.map(({ name, count }, index) => (
                <Table.Tr key={`${index}-${name}`}>
                  <Table.Td>
                    {name}
                    <div
                      aria-hidden
                      className={styles.bar}
                      style={{ width: `${(100 * count) / maximum}%` }}
                    />
                  </Table.Td>
                  <Table.Td ta="right">{count}</Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </div>
      )}
    </Card>
  )
}

function Results({ report }: { report: CompanyStatistics }) {
  const metrics = [
    ['Zauzetost plovila', `${report.occupancy_percent} %`],
    ['Početci najma', String(report.reservation_count)],
    ['Ugovorena vrijednost', formatPrice(report.revenue)],
  ]
  return (
    <>
      <Card className={styles.metrics}>
        {metrics.map(([label, value]) => (
          <div key={label}>
            <Text c="dimmed" fw={500}>
              {label}
            </Text>
            <Text size="xl" fw={700}>
              {value}
            </Text>
          </div>
        ))}
      </Card>
      <Stack gap="xs">
        <Text size="sm">
          {report.active_vessels ? (
            <>
              Zauzeto je{' '}
              <b>
                {report.occupied_days} od {report.active_vessels * report.period_days}
              </b>{' '}
              dana plovila ({report.active_vessels} u ponudi × {report.period_days} dana). Računaju
              se i ranije započeti najmovi, bez dana povrata.
            </>
          ) : (
            'Nema plovila u ponudi pa je zauzetost 0 %.'
          )}
        </Text>
        {report.reservation_count ? (
          <>
            <Text size="sm">
              Broj i vrijednost obuhvaćaju potvrđene i završene najmove s početkom u razdoblju.
              Jedan najam može uključiti više usluga.
            </Text>
            <Text size="sm" c="dimmed">
              Kod jednakog broja odabira ili rezervacija poredak je po nazivu.
            </Text>
          </>
        ) : (
          <Text size="sm">
            Nijedan potvrđeni ili završeni najam ne počinje u ovom razdoblju pa je ugovorena
            vrijednost za nove najmove 0 €.
          </Text>
        )}
      </Stack>
      {report.reservation_count > 0 && (
        <SimpleGrid cols={{ base: 1, md: 2 }}>
          <PopularityTable
            title="Popularnost usluga"
            nameLabel="Usluga"
            countLabel="Broj odabira"
            rows={report.services}
          />
          <PopularityTable
            title="Najpopularnije kategorije plovila"
            nameLabel="Kategorija"
            countLabel="Broj rezervacija"
            rows={report.categories}
          />
        </SimpleGrid>
      )}
    </>
  )
}

async function exportCsv({ from, to, signal }: Period & { signal: AbortSignal }) {
  const blob = await downloadStatisticsCsv(from, to, signal)
  if (signal.aborted) return
  const link = document.createElement('a')
  link.download = `statistika-${from}-${to}.csv`
  link.href = URL.createObjectURL(blob)
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 1000)
}

function openCalendar(field: HTMLButtonElement | null) {
  field?.focus()
  if (field && field.getAttribute('aria-expanded') !== 'true') field.click()
}

function StatisticsReport({ from, to }: Period) {
  const [, setParams] = useSearchParams()
  const mobile = useMediaQuery('(width < 48em)', undefined, { getInitialValueInEffect: false })
  const start = useRef<HTMLButtonElement>(null)
  const end = useRef<HTMLButtonElement>(null)
  const [draftFrom, setDraftFrom] = useState(from)
  const [draftTo, setDraftTo] = useState(to)
  const startDate = draftFrom || draftTo || todayInZagreb()
  const endDate = draftTo || startDate
  const sharedError = useId()
  const fromError = !draftFrom && 'Odaberite početni datum.'
  const toError = !draftTo ? 'Odaberite završni datum.' : periodError(draftFrom, draftTo)
  const tooLong = Boolean(draftFrom && draftTo && draftFrom <= draftTo && toError)
  const query = useQuery({
    queryKey: ['companyStatistics', from, to],
    queryFn: ({ signal }) => getCompanyStatistics(from, to, signal),
    enabled: Boolean(from && to) && !periodError(from, to),
    retry: false,
  })
  const csv = useMutation({ mutationFn: exportCsv, networkMode: 'always' })
  const exportController = useRef<AbortController | null>(null)
  useEffect(() => () => exportController.current?.abort(), [from, to])
  const report = query.data
  const changed = from !== draftFrom || to !== draftTo
  const empty = report && !report.reservation_count && !report.occupied_days

  return (
    <Stack gap="lg">
      <Title order={1}>Statistika</Title>
      <form
        className={styles.filters}
        onSubmit={(event) => {
          event.preventDefault()
          if (fromError || toError) {
            const field = fromError ? start : end
            field.current?.focus()
            return
          }
          setParams({ from: draftFrom, to: draftTo })
        }}
      >
        <DatePickerInput
          {...calendarProps('Od', mobile)}
          clearable={false}
          ref={start}
          value={draftFrom || null}
          defaultDate={startDate}
          getDayProps={(date) => ({ 'data-autofocus': date === startDate || undefined })}
          onChange={(value) => {
            if (!value) return
            setDraftFrom(value)
            openCalendar(end.current)
          }}
          error={fromError || tooLong}
          attributes={tooLong ? { input: { 'aria-describedby': sharedError } } : undefined}
        />
        <DatePickerInput
          {...calendarProps('Do', mobile)}
          clearable={false}
          ref={end}
          value={draftTo || null}
          defaultDate={endDate}
          getDayProps={(date) => ({ 'data-autofocus': date === endDate || undefined })}
          onChange={(value) => {
            if (!value) return
            setDraftTo(value)
            end.current?.focus()
          }}
          error={tooLong ? true : toError}
          attributes={tooLong ? { input: { 'aria-describedby': sharedError } } : undefined}
        />
        <Button type="submit">Prikaži razdoblje</Button>
        <Button
          className={styles.export}
          variant="light"
          leftSection={<IconDownload size={18} aria-hidden />}
          disabled={changed || !report || empty || query.isError || query.isPaused}
          loading={csv.isPending}
          onClick={() => {
            exportController.current = new AbortController()
            csv.mutate({ from, to, signal: exportController.current.signal })
          }}
        >
          Izvezi CSV
        </Button>
      </form>
      {tooLong && (
        <Text id={sharedError} c="red.9" role="alert">
          {toError}
        </Text>
      )}
      {(!from || !to) && (
        <Alert color="orange" role="alert">
          Poveznica ne sadrži valjano razdoblje. Provjerite datume i odaberite „Prikaži razdoblje”.
        </Alert>
      )}
      {csv.isError && (
        <Alert color="red" role="alert">
          Preuzimanje nije uspjelo. Ponovno odaberite „Izvezi CSV”.
        </Alert>
      )}
      {report && changed && (
        <Text role="status">
          Prikazano razdoblje je {formatDateRange(from, to)} Prije izvoza primijenite nove datume.
        </Text>
      )}
      {query.isPaused ? (
        <PausedLoad />
      ) : query.isLoading ? (
        <PageLoader />
      ) : query.isError ? (
        <LoadError retry={query.refetch} pending={query.isFetching} />
      ) : empty ? (
        <Card p="lg">
          <Stack gap="sm" align="start">
            <Text fw={600} role="status">
              Nema podataka za odabrano razdoblje.
            </Text>
            <Text c="dimmed">Odaberite drugo razdoblje za prikaz statistike.</Text>
            <Button variant="light" onClick={() => openCalendar(start.current)}>
              Odaberi drugo razdoblje
            </Button>
          </Stack>
        </Card>
      ) : (
        report && <Results report={report} />
      )}
    </Stack>
  )
}

function readPeriod(params: URLSearchParams): Period {
  if (params.has('from') || params.has('to')) {
    const from = params.get('from') ?? ''
    const to = params.get('to') ?? ''
    return { from: formatDate(from) ? from : '', to: formatDate(to) ? to : '' }
  }

  const month = dayjs(todayInZagreb())
  return {
    from: month.startOf('month').format('YYYY-MM-DD'),
    to: month.endOf('month').format('YYYY-MM-DD'),
  }
}

export default function StatisticsPage() {
  const [params] = useSearchParams()
  return (
    <Container size="xl" px={0} style={{ overflowWrap: 'anywhere' }}>
      <StatisticsReport key={params.toString()} {...readPeriod(params)} />
    </Container>
  )
}
