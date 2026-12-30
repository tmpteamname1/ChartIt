"""Entering vessel unavailability periods in the company panel (UC-09, F-04, F-10)."""

from datetime import timedelta

from django.db import transaction
from django.utils import timezone
from rest_framework import exceptions

from config.api import DomainError
from reservations.domain import ACTIVE_STATUSES
from reservations.models import Reservation

from .models import Unavailability, Vessel

# How far ahead the public list of busy periods reaches by default and at maximum.
BUSY_PERIODS_HORIZON = timedelta(days=365)
BUSY_PERIODS_MAX_HORIZON = timedelta(days=365 * 5)


def add_unavailability(company_id, vessel_id, start_date, end_date, reason=''):
    """Save an unavailability period for a vessel of the company with company_id.

    The database prevents overlaps only between reservations (ADR-03), so the vessel row is
    locked first, the same way the reservation service does before saving a reservation
    (DjangoFleetCatalog.get_vessel_for_update, #155). A concurrent reservation request for
    the same vessel then waits for this transaction and sees the new period, and vice versa.
    """
    with transaction.atomic():
        # of=('self',) locks only the vessel row. Another company's vessel is a 404 (ADR-02).
        vessel = (
            Vessel.objects.select_for_update(of=('self',))
            .filter(pk=vessel_id, company_id=company_id)
            .first()
        )
        if vessel is None:
            raise exceptions.NotFound()

        # Half-open intervals [start, end) overlap if each starts before the other ends (4.7).
        overlapping = {'start_date__lt': end_date, 'end_date__gt': start_date}
        reservation = (
            Reservation.objects.filter(vessel=vessel, status__in=ACTIVE_STATUSES, **overlapping)
            .order_by('start_date')
            .first()
        )
        if reservation is not None:
            raise DomainError(
                f'Termin se preklapa s rezervacijom #R-{reservation.pk:04d}.',
                'period_unavailable',
                reservation={
                    'id': reservation.pk,
                    'start_date': reservation.start_date.isoformat(),
                    'end_date': reservation.end_date.isoformat(),
                },
            )
        if Unavailability.objects.filter(vessel=vessel, **overlapping).exists():
            raise exceptions.ValidationError(
                {'start_date': ['Razdoblje se preklapa s postojećom nedostupnošću.']}
            )

        return Unavailability.objects.create(
            vessel=vessel, start_date=start_date, end_date=end_date, reason=reason
        )


def busy_periods(vessel_id, until=None):
    """Periods in which the vessel is taken, from today up to a year ahead (or until).

    Returns only the dates: the result is public, so it must not tell a reservation from an
    unavailability, or carry the status, the customer or the reason. A period that is still
    running keeps its real start date.
    """
    today = timezone.localdate()  # Europe/Zagreb
    end_limit = today + BUSY_PERIODS_HORIZON
    if until is not None and until > end_limit:
        end_limit = min(until, today + BUSY_PERIODS_MAX_HORIZON)
    # Half-open intervals: a period ending today no longer occupies anything.
    in_window = {
        'vessel_id': vessel_id,
        'end_date__gt': today,
        'start_date__lte': end_limit,
    }
    reservations, unavailabilities = (
        queryset.filter(**in_window).order_by().values('start_date', 'end_date')
        for queryset in (
            Reservation.objects.filter(status__in=ACTIVE_STATUSES),
            Unavailability.objects.all(),
        )
    )
    return reservations.union(unavailabilities, all=True).order_by('start_date', 'end_date')
