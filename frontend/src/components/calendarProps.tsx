import { IconCalendar } from '@tabler/icons-react'
import 'dayjs/locale/hr'
import styles from './Calendar.module.css'

// Props shared by date inputs and inline calendars. An inline DatePicker must use only these,
// because Mantine passes input props it does not know (label, clearable…) to the root element.
export const inlineCalendarProps = {
  locale: 'hr',
  ariaLabels: {
    previousMonth: 'Prethodni mjesec',
    nextMonth: 'Sljedeći mjesec',
    previousYear: 'Prethodna godina',
    nextYear: 'Sljedeća godina',
    previousDecade: 'Prethodno desetljeće',
    nextDecade: 'Sljedeće desetljeće',
  },
  classNames: {
    day: styles.day,
    calendarHeaderControl: styles.control,
    calendarHeaderLevel: styles.control,
  },
}

// Day and header sizes in Calendar.module.css apply only inside this dropdown class.
export const calendarDropdownClass = styles.calendar

export function calendarProps(label: string, mobile: boolean, withinPortal = true) {
  return {
    ...inlineCalendarProps,
    label,
    valueFormat: 'D. M. YYYY.',
    placeholder: 'Odaberite datum',
    clearable: true,
    leftSection: <IconCalendar size={18} aria-hidden />,
    withCellSpacing: !mobile,
    popoverProps: {
      withinPortal,
      // Mantine's generated target id is replaced by the input's own id.
      attributes: { dropdown: { 'aria-labelledby': undefined, 'aria-label': label } },
      classNames: { dropdown: calendarDropdownClass },
      transitionProps: { duration: 0 },
      middlewares: { shift: { crossAxis: true } },
    },
    rightSectionWidth: 44,
  }
}
