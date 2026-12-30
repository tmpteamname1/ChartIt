"""Reservation business rules (docs 4.3.2, state diagram 4-5).

Nothing here touches the database: the functions work on unsaved or already loaded model
instances, so the rules can be tested on their own. ReservationService (services.py) loads,
locks and saves the objects around them.

The reservation status is changed only by the transition functions in this module (4.6).
"""

from dataclasses import dataclass
from datetime import date
from decimal import Decimal

from django.utils import timezone

from .exceptions import InvalidStatusTransition, invalid
from .models import Reservation, SelectedService

Status = Reservation.Status

# Statuses that occupy the vessel's dates (same condition as the exclusion constraint).
ACTIVE_STATUSES = (Status.REQUESTED, Status.CONFIRMED)


def _max_value(field_name):
    field = Reservation._meta.get_field(field_name)
    whole_digits = field.max_digits - field.decimal_places
    return Decimal(10) ** whole_digits - Decimal(1).scaleb(-field.decimal_places)


# Largest total the total_price column can store (99999999.99).
MAX_TOTAL_PRICE = _max_value('total_price')


@dataclass(frozen=True)
class RentalPeriod:
    """Half-open interval [start_date, end_date): end_date is the return day (4.7)."""

    start_date: date
    end_date: date

    def __post_init__(self):
        if self.start_date >= self.end_date:
            raise invalid('end_date', 'Kraj najma mora biti nakon početka.')

    def days(self):
        return (self.end_date - self.start_date).days

    def overlaps(self, other):
        return self.start_date < other.end_date and other.start_date < self.end_date

    def ensure_not_in_past(self, today):
        """Checked only when a reservation is created; existing ones may lie in the past."""
        if self.start_date < today:
            raise invalid('start_date', 'Početak najma ne može biti u prošlosti.')


def price_rental(vessel, period, service_ids, services):
    """The only place that calculates the amount, used by saving and by the quote (ADR-04).

    `services` are the services found for the unique `service_ids`. Returns the daily price,
    the unsaved selected services and the total.
    """
    found_ids = {service.pk for service in services}
    if found_ids != set(service_ids) or any(
        not service.is_active or service.company_id != vessel.company_id for service in services
    ):
        raise invalid('services', 'Odabrana usluga nije dostupna za ovo plovilo.')

    selected = [
        SelectedService(service=service, price_at_booking=service.price) for service in services
    ]
    daily_price = Decimal(vessel.daily_price)
    total = daily_price * period.days() + sum(
        (Decimal(item.price_at_booking) for item in selected), Decimal(0)
    )
    if total > MAX_TOTAL_PRICE:
        # A very long period or a very high daily price; the column can't store it.
        raise invalid(
            'non_field_errors',
            'Ukupni iznos rezervacije prelazi najveći dopušteni iznos. Odaberite kraće razdoblje.',
        )
    return daily_price, selected, total


def build_reservation(
    *,
    customer,
    vessel,
    period,
    number_of_people,
    service_ids,
    services,
    status,
    processed_by=None,
):
    """Check the rules shared by every way of creating a reservation and copy the prices.

    `vessel` is the locked vessel (or None if it doesn't exist), `services` the services
    found for the unique `service_ids`. Returns an unsaved reservation and its unsaved
    selected services (ADR-04).
    """
    if vessel is None or not vessel.is_active or not vessel.company.is_active:
        raise invalid('vessel', 'Plovilo nije dostupno za rezervaciju.')

    if not 1 <= number_of_people <= vessel.max_people:
        raise invalid('number_of_people', f'Broj osoba mora biti između 1 i {vessel.max_people}.')

    daily_price, selected, total = price_rental(vessel, period, service_ids, services)
    reservation = Reservation(
        customer=customer,
        vessel=vessel,
        pickup_port=vessel.home_port,  # always the vessel's home port
        start_date=period.start_date,
        end_date=period.end_date,
        number_of_people=number_of_people,
        status=status,
        daily_price=daily_price,
        total_price=total,
        processed_by=processed_by,
    )
    return reservation, selected


def confirm(reservation, employee):
    if reservation.status != Status.REQUESTED:
        raise InvalidStatusTransition(
            'Rezervaciju više nije moguće potvrditi.',
            current_status=reservation.status,
            withdrawn=reservation.withdrawn,
        )
    reservation.status = Status.CONFIRMED
    reservation.processed_by = employee


def reject(reservation, employee, reason):
    reason = (reason or '').strip()
    if not reason:
        raise invalid('reason', 'Unesite razlog odbijanja.')
    if reservation.status != Status.REQUESTED:
        raise InvalidStatusTransition(
            'Rezervaciju više nije moguće odbiti.',
            current_status=reservation.status,
            withdrawn=reservation.withdrawn,
        )
    reservation.status = Status.REJECTED
    reservation.processed_by = employee
    reservation.status_note = reason


def can_customer_cancel(reservation, today):
    """A customer cancels at the latest on the day before the rental starts (F-05, F-12).

    The API returns this as `can_cancel`, so the client and the server use the same rule.
    """
    return (
        reservation.status in ACTIVE_STATUSES
        and reservation.picked_up_at is None
        and today < reservation.start_date
    )


def _check_cancel_status(reservation, expected_status):
    # The caller has locked this row. A withdrawal must never turn into a cancellation.
    if expected_status is not None and reservation.status != expected_status:
        message = {
            Status.CONFIRMED: 'Tvrtka je u međuvremenu potvrdila zahtjev. Rezervacija nije otkazana.',
            Status.REJECTED: 'Tvrtka je u međuvremenu odbila zahtjev.',
            Status.CANCELLED: 'Zahtjev je već povučen.'
            if reservation.withdrawn
            else 'Rezervacija je već otkazana.',
            Status.COMPLETED: 'Najam je već završen.',
        }.get(reservation.status, 'Status se promijenio. Ponovno provjerite rezervaciju.')
        raise InvalidStatusTransition(
            message,
            current_status=reservation.status,
            withdrawn=reservation.withdrawn,
        )


def cancel_by_customer(reservation, today, reason='', *, expected_status=None):
    _check_cancel_status(reservation, expected_status)
    if not can_customer_cancel(reservation, today):
        if reservation.status in ACTIVE_STATUSES:
            raise InvalidStatusTransition(
                'Počelo je ugovoreno razdoblje. Za otkaz se obratite tvrtki.'
            )
        raise InvalidStatusTransition('Rezervaciju više nije moguće otkazati.')
    reservation.withdrawn = reservation.status == Status.REQUESTED
    _cancel(reservation, reason)


def can_staff_cancel(reservation):
    """Employees and owners cancel an active reservation until the pickup is recorded."""
    return reservation.status in ACTIVE_STATUSES and reservation.picked_up_at is None


def cancel_by_staff(reservation, reason='', *, expected_status=None):
    """Employees and owners cancel until the pickup is recorded (UC-05, 4a)."""
    _check_cancel_status(reservation, expected_status)
    if reservation.status not in ACTIVE_STATUSES:
        raise InvalidStatusTransition('Rezervaciju više nije moguće otkazati.')
    if reservation.picked_up_at is not None:
        raise InvalidStatusTransition(
            'Plovilo je već preuzeto, pa rezervaciju više nije moguće otkazati.'
        )
    _cancel(reservation, reason)


def _cancel(reservation, reason):
    reservation.status = Status.CANCELLED
    reservation.status_note = (reason or '').strip()


def record_pickup(reservation, at, *, already_out=False):
    if reservation.status != Status.CONFIRMED:
        raise InvalidStatusTransition('Preuzimanje je moguće samo za potvrđenu rezervaciju.')
    if reservation.picked_up_at is not None:
        raise InvalidStatusTransition('Preuzimanje je već evidentirano.')
    if timezone.localdate(at) < reservation.start_date:
        raise InvalidStatusTransition('Preuzimanje je moguće od početka najma.')
    if already_out:
        raise InvalidStatusTransition(
            'Plovilo je već preuzeto. Najprije evidentirajte povrat prethodnog najma.'
        )
    reservation.picked_up_at = at


def record_return(reservation, at):
    if reservation.status != Status.CONFIRMED:
        raise InvalidStatusTransition('Povrat je moguć samo za potvrđenu rezervaciju.')
    if reservation.picked_up_at is None:
        raise InvalidStatusTransition('Povrat nije moguće evidentirati prije preuzimanja.')
    if timezone.localdate(at) < reservation.start_date or at < reservation.picked_up_at:
        raise InvalidStatusTransition('Provjerite datum početka najma i vrijeme preuzimanja.')
    reservation.status = Status.COMPLETED
    reservation.returned_at = at
