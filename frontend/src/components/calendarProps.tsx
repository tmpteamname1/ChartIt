import { IconCalendar } from '@tabler/icons-react'
import 'dayjs/locale/hr'
import styles from './Calendar.module.css'

export function calendarProps(label: string, mobile: boolean, withinPortal = true) {
  return {
    label,
    locale: 'hr',
    valueFormat: 'D. M. YYYY.',
    placeholder: 'Odaberite datum',
    clearable: true,
    leftSection: <IconCalendar size={18} aria-hidden />,
    ariaLabels: {
      previousMonth: 'Prethodni mjesec',
      nextMonth: 'Sljedeći mjesec',
      previousYear: 'Prethodna godina',
      nextYear: 'Sljedeća godina',
      previousDecade: 'Prethodno desetljeće',
      nextDecade: 'Sljedeće desetljeće',
    },
    withCellSpacing: !mobile,
    popoverProps: {
      withinPortal,
      // Mantine's generated target id is replaced by the input's own id.
      attributes: { dropdown: { 'aria-labelledby': undefined, 'aria-label': label } },
      classNames: { dropdown: styles.calendar },
      transitionProps: { duration: 0 },
      middlewares: { shift: { crossAxis: true } },
    },
    rightSectionWidth: 44,
    classNames: {
      day: styles.day,
      calendarHeaderControl: styles.control,
      calendarHeaderLevel: styles.control,
    },
  }
}
