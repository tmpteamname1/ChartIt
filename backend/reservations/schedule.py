"""Raspored preuzimanja i povrata plovila tvrtke (UC-06, F-13)."""

from django.db.models import Q

from .models import Reservation

Status = Reservation.Status
RETURN_STATUSES = (Status.CONFIRMED, Status.COMPLETED)


def schedule_events(company, date_from, date_to):
    """Događaji tvrtke u razdoblju [date_from, date_to] (oba dana uključena), po datumu.

    Preuzimanje: potvrđena rezervacija s početkom u razdoblju. Povrat: potvrđena ili završena
    rezervacija s krajem u razdoblju (kraj je dan povrata, 4.7). Rezervacija koja počinje i
    završava u razdoblju daje dva događaja.
    """

    def in_period(day):
        return date_from <= day <= date_to

    pickups = Q(status=Status.CONFIRMED, start_date__range=(date_from, date_to))
    returns = Q(status__in=RETURN_STATUSES, end_date__range=(date_from, date_to))
    reservations = Reservation.objects.filter(pickups | returns, vessel__company=company)
    reservations = reservations.select_related('vessel__home_port', 'customer')

    events = []
    for reservation in reservations:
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
