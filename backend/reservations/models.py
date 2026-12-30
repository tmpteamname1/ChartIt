from django.conf import settings
from django.contrib.postgres.constraints import ExclusionConstraint
from django.contrib.postgres.fields import DateRangeField, RangeBoundary, RangeOperators
from django.db import models
from django.db.models import F, Func, Q


class DateRange(Func):
    """SQL daterange(start, end, bounds), used as an expression in the exclusion constraint."""

    function = 'daterange'
    output_field = DateRangeField()


class ReservationStatus(models.TextChoices):
    # Module level (not nested in Reservation) because the class body of Meta below
    # cannot see names of the enclosing class. Use it as Reservation.Status elsewhere.
    REQUESTED = 'REQUESTED', 'Zahtjev'
    CONFIRMED = 'CONFIRMED', 'Potvrđena'
    REJECTED = 'REJECTED', 'Odbijena'
    CANCELLED = 'CANCELLED', 'Otkazana'
    COMPLETED = 'COMPLETED', 'Završeni najam'


class Reservation(models.Model):
    """Reservation of a vessel for a period (ER diagram, 4.3.1).

    Status changes go through the reservation service only, never directly (4.6).
    """

    Status = ReservationStatus

    customer = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        verbose_name='korisnik',
        on_delete=models.PROTECT,
        related_name='reservations',
    )
    vessel = models.ForeignKey(
        'fleet.Vessel',
        verbose_name='plovilo',
        on_delete=models.PROTECT,
        related_name='reservations',
    )
    pickup_port = models.ForeignKey(
        'fleet.Port',
        verbose_name='luka preuzimanja',
        on_delete=models.PROTECT,
        related_name='pickup_reservations',
    )
    vessel_name_at_booking = models.CharField('naziv plovila pri rezerviranju', max_length=255)
    port_name_at_booking = models.CharField('luka pri rezerviranju', max_length=100)
    # Employee or owner who confirmed or rejected the request; empty until then.
    processed_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        verbose_name='obradio',
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name='processed_reservations',
    )
    # Half-open interval [start_date, end_date): end_date is the day the vessel is returned
    # and the first day it can be rented again (4.7).
    start_date = models.DateField('početak')
    end_date = models.DateField('kraj')
    number_of_people = models.PositiveSmallIntegerField('broj osoba')
    status = models.CharField(
        'status', max_length=20, choices=Status.choices, default=Status.REQUESTED
    )
    # Amounts in euros, stored at booking time so later price changes don't affect them.
    daily_price = models.DecimalField('dnevna cijena (EUR)', max_digits=10, decimal_places=2)
    total_price = models.DecimalField('ukupna cijena (EUR)', max_digits=10, decimal_places=2)
    withdrawn = models.BooleanField('povučen zahtjev', default=False)
    status_note = models.TextField('napomena uz status', blank=True)
    created_at = models.DateTimeField('stvoreno', auto_now_add=True)
    picked_up_at = models.DateTimeField('preuzeto', null=True, blank=True)
    returned_at = models.DateTimeField('vraćeno', null=True, blank=True)

    class Meta:
        ordering = ['-created_at']
        verbose_name = 'rezervacija'
        verbose_name_plural = 'rezervacije'
        constraints = [
            # ADR-03: the database, not the application, guarantees no double booking.
            # Only REQUESTED and CONFIRMED block the vessel; rejected, cancelled and
            # completed reservations don't.
            ExclusionConstraint(
                name='reservations_reservation_no_vessel_overlap',
                expressions=[
                    ('vessel', RangeOperators.EQUAL),
                    (
                        DateRange(
                            'start_date',
                            'end_date',
                            RangeBoundary(inclusive_lower=True, inclusive_upper=False),
                        ),
                        RangeOperators.OVERLAPS,
                    ),
                ],
                condition=Q(status__in=[ReservationStatus.REQUESTED, ReservationStatus.CONFIRMED]),
            ),
            models.CheckConstraint(
                condition=Q(start_date__lt=F('end_date')),
                name='reservations_reservation_start_before_end',
            ),
            models.CheckConstraint(
                condition=Q(number_of_people__gte=1),
                name='reservations_reservation_people_gte_1',
            ),
            models.CheckConstraint(
                condition=Q(daily_price__gte=0),
                name='reservations_reservation_daily_price_gte_0',
            ),
            models.CheckConstraint(
                condition=Q(total_price__gte=0),
                name='reservations_reservation_total_price_gte_0',
            ),
        ]
        indexes = [
            models.Index(fields=['vessel', 'start_date'], name='res_vessel_start_idx'),
            models.Index(fields=['customer', '-created_at'], name='res_customer_created_idx'),
            models.Index(fields=['status'], name='res_status_idx'),
        ]

    def save(self, *args, **kwargs):
        if self._state.adding:
            self.vessel_name_at_booking = self.vessel.name
            self.port_name_at_booking = self.pickup_port.name
        super().save(*args, **kwargs)

    def __str__(self):
        return f'{self.vessel_name_at_booking}: {self.start_date} – {self.end_date}'


class SelectedService(models.Model):
    """Additional service chosen for a reservation, with the price valid at booking time."""

    reservation = models.ForeignKey(
        Reservation,
        verbose_name='rezervacija',
        on_delete=models.PROTECT,
        related_name='selected_services',
    )
    service = models.ForeignKey(
        'fleet.Service',
        verbose_name='usluga',
        on_delete=models.PROTECT,
        related_name='selected_services',
    )
    name_at_booking = models.CharField('naziv pri rezerviranju', max_length=255)
    # Copy of Service.price so that later price list changes don't alter old reservations.
    price_at_booking = models.DecimalField(
        'cijena pri rezervaciji (EUR)', max_digits=10, decimal_places=2
    )

    class Meta:
        verbose_name = 'odabrana usluga'
        verbose_name_plural = 'odabrane usluge'
        constraints = [
            models.UniqueConstraint(
                fields=['reservation', 'service'],
                name='reservations_selectedservice_unique_service',
            ),
            models.CheckConstraint(
                condition=Q(price_at_booking__gte=0),
                name='reservations_selectedservice_price_gte_0',
            ),
        ]

    def save(self, *args, **kwargs):
        if self._state.adding:
            self.name_at_booking = self.service.name
        super().save(*args, **kwargs)

    def __str__(self):
        return f'{self.name_at_booking} ({self.reservation_id})'
