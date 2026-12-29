import { Checkbox, Text } from '@mantine/core'
import type { VesselService } from '../api/reservations'
import { formatPrice } from '../utils/format'
import styles from './ServiceChoices.module.css'

export function ServiceChoices({
  services,
  ids,
  disabled,
  errorId,
  hideSelectedPrices,
  onChange,
}: {
  services: VesselService[]
  ids: number[]
  disabled?: boolean
  errorId?: string
  hideSelectedPrices: boolean
  onChange: (ids: number[]) => void
}) {
  return (
    <>
      <Text size="sm" c="dimmed" mb={4}>
        Usluge nisu obvezne. Cijene vrijede za cijeli najam.
      </Text>
      {services.map((service) => (
        <Checkbox
          key={service.id}
          disabled={disabled}
          checked={ids.includes(service.id)}
          classNames={{
            body: styles.serviceRow,
            inner: styles.serviceCheck,
            input: styles.serviceInput,
            label: styles.service,
          }}
          styles={{ labelWrapper: { flex: 1, minWidth: 0 } }}
          aria-invalid={!!errorId}
          aria-describedby={errorId}
          label={
            <>
              <span>
                {service.name}
                {service.description && (
                  <Text component="span" display="block" mt={4} size="xs" c="dimmed">
                    {service.description}
                  </Text>
                )}
              </span>
              {!(hideSelectedPrices && ids.includes(service.id)) && (
                <span className={styles.price}>{formatPrice(service.price)}</span>
              )}
            </>
          }
          onChange={(event) =>
            onChange(
              event.currentTarget.checked
                ? [...ids, service.id]
                : ids.filter((key) => key !== service.id),
            )
          }
        />
      ))}
    </>
  )
}
