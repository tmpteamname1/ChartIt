import { Checkbox, Text } from '@mantine/core'
import { useState } from 'react'
import type { VesselService } from '../api/reservations'
import { formatPrice } from '../utils/format'
import styles from './ServiceChoices.module.css'

const DESCRIPTION_COLLAPSE_LENGTH = 140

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
  const [expandedIds, setExpandedIds] = useState<number[]>([])

  const toggleExpanded = (serviceId: number) => {
    setExpandedIds((current) =>
      current.includes(serviceId)
        ? current.filter((item) => item !== serviceId)
        : [...current, serviceId],
    )
  }

  return (
    <>
      <Text size="sm" c="dimmed" mb={4}>
        Usluge nisu obvezne. Cijene vrijede za cijeli najam.
      </Text>
      {services.map((service) => {
        const description = service.description?.trim() ?? ''
        const isLong = description.length > DESCRIPTION_COLLAPSE_LENGTH
        const isExpanded = expandedIds.includes(service.id)
        return (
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
                <span className={styles.serviceMain}>
                  <span className={styles.serviceName}>{service.name}</span>
                  {description && (
                    <span className={styles.serviceDescription}>
                      <span
                        className={isLong && !isExpanded ? styles.clampedDescription : undefined}
                      >
                        {description}
                      </span>
                      {isLong && (
                        <button
                          type="button"
                          className={styles.moreButton}
                          aria-expanded={isExpanded}
                          onClick={(event) => {
                            event.preventDefault()
                            event.stopPropagation()
                            toggleExpanded(service.id)
                          }}
                          onKeyDown={(event) => {
                            if (event.key === ' ' || event.key === 'Enter') {
                              event.stopPropagation()
                            }
                          }}
                        >
                          {isExpanded ? 'Manje' : 'Više'}
                        </button>
                      )}
                    </span>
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
        )
      })}
    </>
  )
}
