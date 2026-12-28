"""Company pickup and return schedule (UC-06, F-13)."""

from django.db.models import Q

from .models import Reservation

Status = Reservation.Status
RETURN_STATUSES = (Status.CONFIRMED, Status.COMPLETED)


def schedule_events(reservations, date_from, date_to):
    """Expand company-scoped reservations into events within the inclusive date range."""

    def in_period(day):
        return date_from <= day <= date_to

    pickups = Q(status=Status.CONFIRMED, start_date__range=(date_from, date_to))
    returns = Q(status__in=RETURN_STATUSES, end_date__range=(date_from, date_to))
    reservations = reservations.filter(pickups | returns).select_related(
        'vessel', 'pickup_port', 'customer'
    )

    events = []
    for reservation in reservations.order_by():  # Only the final event order matters.
        if reservation.status == Status.CONFIRMED and in_period(reservation.start_date):
            events.append(
                {'date': reservation.start_date, 'type': 'pickup', 'reservation': reservation}
            )
        if reservation.status in RETURN_STATUSES and in_period(reservation.end_date):
            events.append(
                {'date': reservation.end_date, 'type': 'return', 'reservation': reservation}
            )
    events.sort(key=lambda event: (event['date'], event['type'], event['reservation'].pk))
    return events
