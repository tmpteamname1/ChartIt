"""Application service for reservations (docs 4.3.2, 4.6 "Injektiranje ovisnosti").

ReservationService runs every reservation use case in a transaction and delegates the rules
to domain.py. It receives storage, the fleet catalogue and notifications through the
interfaces below, so tests can replace them with in-memory fakes. Views get a service with
the Django implementations from default_service().

The views check the role first (accounts.permissions); the service checks it again and
makes sure the reservation belongs to the actor (customer) or the actor's company (staff).
"""

import logging
from dataclasses import dataclass
from decimal import Decimal
from typing import Protocol

from django.db import IntegrityError, transaction
from django.utils import timezone
from rest_framework import exceptions

from accounts.models import User
from fleet.models import Service, Unavailability, Vessel

from . import domain
from .domain import ACTIVE_STATUSES, RentalPeriod
from .exceptions import OfferChanged, PeriodUnavailable, PriceChanged, invalid
from .models import Reservation
from .notifications import EmailReservationNotifier

logger = logging.getLogger(__name__)

Status = Reservation.Status
STAFF_ROLES = (User.Role.DJELATNIK, User.Role.VLASNIK)
OVERLAP_CONSTRAINT = 'reservations_reservation_no_vessel_overlap'

# UC-05, 2b and 2c.
CUSTOMER_NOT_REGISTERED_ERROR = (
    'Korisnik s tom adresom nije registriran. Osoba se prvo mora prijaviti Google računom.'
)
NOT_A_CUSTOMER_ERROR = 'Rezervacija se može stvoriti samo za korisnički račun.'


@dataclass(frozen=True)
class Quote:
    """Price and availability of a period, calculated without saving anything."""

    available: bool
    days: int
    daily_price: Decimal
    services_total: Decimal
    total: Decimal


class ReservationRepository(Protocol):
    def get_for_update(self, reservation_id) -> Reservation:
        """Return the reservation locked until the end of the transaction, or raise NotFound."""

    def pending_for_company(self, company_id) -> list[Reservation]:
        """Requests waiting on the company's vessels, locked until the end of the transaction."""

    def has_open_pickup(self, vessel_id, *, excluding) -> bool:
        """Whether the vessel is still out on another rental."""

    def has_conflict(self, vessel_id, period: RentalPeriod) -> bool:
        """Whether an active reservation or an unavailability period overlaps the period."""

    def save(self, reservation: Reservation, selected_services=()) -> None:
        """Save the reservation; raise PeriodUnavailable if the dates are taken (ADR-03)."""


class FleetCatalog(Protocol):
    def get_vessel(self, vessel_id) -> Vessel | None:
        """Return the vessel with its company, without locking it."""

    def get_vessel_for_update(self, vessel_id) -> Vessel | None:
        """Return the vessel with its company, locked until the end of the transaction."""

    def get_services(self, service_ids) -> list[Service]:
        """Like find_services, without locking the rows."""

    def find_services(self, service_ids) -> list[Service]:
        """Return the existing services among the ids, of any company and state, locked until commit."""


class CustomerDirectory(Protocol):
    def find_by_email(self, email) -> User | None:
        """Return the user with the e-mail address (case-insensitive) or None."""

    def get_for_update(self, user_id) -> User:
        """Return the user as stored now, locked until the end of the transaction."""


class ReservationNotifier(Protocol):
    def notify_confirmed(self, reservation: Reservation) -> None: ...

    def notify_rejected(self, reservation: Reservation) -> None: ...

    def notify_cancelled(self, reservation: Reservation, by_customer: bool) -> None:
        """by_customer: cancelled by the customer (True) or by the company (False)."""


class ReservationService:
    def __init__(self, repository, catalog, customers, notifier, now=timezone.now):
        self.repository = repository
        self.catalog = catalog
        self.customers = customers
        self.notifier = notifier
        self.now = now  # replaceable in tests

    def today(self):
        return timezone.localdate(self.now())  # Europe/Zagreb (TIME_ZONE)

    # Previews before sending or saving (no locks, nothing is saved)

    def quote(self, vessel_id, period, service_ids):
        """The amount create_* would save now. The check on saving stays authoritative (ADR-03)."""
        vessel = self.catalog.get_vessel(vessel_id)
        if vessel is None or not vessel.is_active or not vessel.company.is_active:
            raise exceptions.NotFound()
        period.ensure_not_in_past(self.today())
        service_ids = list(dict.fromkeys(service_ids))
        daily_price, selected, total = domain.price_rental(
            vessel, period, service_ids, self.catalog.get_services(service_ids)
        )
        return Quote(
            available=not self.repository.has_conflict(vessel.pk, period),
            days=period.days(),
            daily_price=daily_price,
            services_total=sum((item.price_at_booking for item in selected), Decimal(0)),
            total=total,
        )

    def find_customer(self, employee, email, field='email'):
        """The account a panel reservation can be created for; errors are put next to `field`."""
        _require_staff(employee)
        customer = self.customers.find_by_email(email)
        _require_customer(customer, field)
        return customer

    # Creating reservations

    def create_request(
        self,
        customer,
        vessel_id,
        period,
        number_of_people,
        service_ids,
        expected_total,
        expected_offer=None,
    ):
        """Customer's reservation request (UC-02). Check the offer again under the catalogue locks."""
        _require_role(customer, (User.Role.KORISNIK,))
        with transaction.atomic():
            # The role may have changed since the request started. The row stays locked
            # until commit, so it can't change while the reservation is being saved.
            customer = self.customers.get_for_update(customer.pk)
            _require_role(customer, (User.Role.KORISNIK,))
            reservation, selected = self._build(
                customer, vessel_id, period, number_of_people, service_ids, Status.REQUESTED
            )
            _check_offer(reservation, selected, expected_total, expected_offer)
            self.repository.save(reservation, selected)
        return reservation

    def create_for_customer(
        self,
        employee,
        customer_email,
        vessel_id,
        period,
        number_of_people,
        service_ids,
        expected_total=None,
        expected_offer=None,
        expected_customer_id=None,
    ):
        """Confirmed reservation entered in the company panel for a customer (UC-05, 3a)."""
        customer = self.find_customer(employee, customer_email, field='customer_email')

        with transaction.atomic():
            # Checked again on the locked row, as in create_request.
            customer = self.customers.get_for_update(customer.pk)
            _require_customer(customer, 'customer_email')
            if (expected_customer_id is not None and customer.pk != expected_customer_id) or (
                customer.email.casefold() != customer_email.strip().casefold()
            ):
                raise invalid(
                    'customer_email',
                    'Podaci korisnika su se promijenili. Ponovno provjerite adresu.',
                )
            reservation, selected = self._build(
                customer,
                vessel_id,
                period,
                number_of_people,
                service_ids,
                Status.CONFIRMED,
                processed_by=employee,
                company_id=employee.company_id,
            )
            _check_offer(reservation, selected, expected_total, expected_offer)
            self.repository.save(reservation, selected)
            self._notify(self.notifier.notify_confirmed, reservation)
        return reservation

    def _build(
        self,
        customer,
        vessel_id,
        period,
        number_of_people,
        service_ids,
        status,
        processed_by=None,
        company_id=None,
    ):
        period.ensure_not_in_past(self.today())
        # The vessel row stays locked until commit, so concurrent requests for the same
        # vessel run one after another and the second one sees the first (ADR-03).
        vessel = self.catalog.get_vessel_for_update(vessel_id)
        if vessel is not None and company_id is not None and vessel.company_id != company_id:
            raise invalid('vessel', 'Plovilo ne pripada vašoj tvrtki.')
        service_ids = list(dict.fromkeys(service_ids))  # a service can be chosen only once
        reservation, selected = domain.build_reservation(
            customer=customer,
            vessel=vessel,
            period=period,
            number_of_people=number_of_people,
            service_ids=service_ids,
            services=self._find_services(service_ids),
            status=status,
            processed_by=processed_by,
        )
        # Before the price check: a new total doesn't help if the dates are taken.
        if self.repository.has_conflict(vessel.pk, period):
            raise PeriodUnavailable()
        return reservation, selected

    def _find_services(self, service_ids):
        return self.catalog.find_services(service_ids) if service_ids else []

    # Status transitions (state diagram 4-5)

    def confirm(self, employee, reservation_id):
        with transaction.atomic():
            reservation = self._load_for_staff(employee, reservation_id)
            domain.confirm(reservation, employee)
            self.repository.save(reservation)
            self._notify(self.notifier.notify_confirmed, reservation)
        return reservation

    def reject(self, employee, reservation_id, reason):
        with transaction.atomic():
            reservation = self._load_for_staff(employee, reservation_id)
            domain.reject(reservation, employee, reason)
            self.repository.save(reservation)
            self._notify(self.notifier.notify_rejected, reservation)
        return reservation

    def reject_pending_for_company(self, admin, company_id, reason):
        """Reject every waiting request when a company is deactivated (UC-15). Returns the count."""
        _require_role(admin, (User.Role.ADMINISTRATOR,))
        with transaction.atomic():
            pending = self.repository.pending_for_company(company_id)
            for reservation in pending:
                domain.reject(reservation, admin, reason)
                self.repository.save(reservation)
                self._notify(self.notifier.notify_rejected, reservation)
        return len(pending)

    def cancel(self, actor, reservation_id, reason='', *, expected_status=None):
        """Customers cancel their own reservations, staff those of their company's vessels."""
        with transaction.atomic():
            by_customer = actor.role == User.Role.KORISNIK
            if by_customer:
                reservation = self._load_for_customer(actor, reservation_id)
                domain.cancel_by_customer(
                    reservation, self.today(), reason, expected_status=expected_status
                )
            else:
                reservation = self._load_for_staff(actor, reservation_id)
                domain.cancel_by_staff(reservation, reason, expected_status=expected_status)
            self.repository.save(reservation)
            # The e-mail says who cancelled (#160); processed_by doesn't change on cancel.
            self._notify(self.notifier.notify_cancelled, reservation, by_customer)
        return reservation

    def record_pickup(self, employee, reservation_id):
        with transaction.atomic():
            reservation = self._load_for_staff(employee, reservation_id)
            # Adjacent rentals lock different reservations. Serialize their pickups on
            # the same vessel, then read the latest committed handoff on that vessel.
            self.catalog.get_vessel_for_update(reservation.vessel_id)
            already_out = self.repository.has_open_pickup(
                reservation.vessel_id, excluding=reservation.pk
            )
            domain.record_pickup(reservation, self.now(), already_out=already_out)
            self.repository.save(reservation)
        return reservation

    def record_return(self, employee, reservation_id):
        with transaction.atomic():
            reservation = self._load_for_staff(employee, reservation_id)
            domain.record_return(reservation, self.now())
            self.repository.save(reservation)
        return reservation

    def _load_for_customer(self, customer, reservation_id):
        _require_role(customer, (User.Role.KORISNIK,))
        # Locked, so a concurrent transition waits and then sees the new status (UC-12, 3a).
        reservation = self.repository.get_for_update(reservation_id)
        if reservation.customer_id != customer.pk:
            raise exceptions.NotFound()  # another customer's reservation looks like a missing one
        return reservation

    def _load_for_staff(self, employee, reservation_id):
        _require_staff(employee)
        reservation = self.repository.get_for_update(reservation_id)
        if reservation.vessel.company_id != employee.company_id:
            raise exceptions.NotFound()  # another company's reservation is 404 (ADR-02)
        return reservation

    def _notify(self, send, reservation, *args):
        # Only after commit, so a rolled-back change sends nothing. robust: a failed send is
        # logged and doesn't affect the saved change (UC-05, 5a).
        transaction.on_commit(lambda: send(reservation, *args), robust=True)


def _check_offer(reservation, selected, expected_total, expected_offer):
    # Both POST serializers require these fields. Internal callers can book at current terms.
    if expected_total is not None and reservation.total_price != Decimal(expected_total):
        raise PriceChanged(reservation.total_price)
    if expected_offer is None:
        return
    services = [
        {
            'id': item.service_id,
            'name': item.service.name,
            'description': item.service.description,
            'price': item.price_at_booking,
        }
        for item in selected
    ]
    if (
        expected_offer['vessel_name'] != reservation.vessel.name
        or expected_offer['pickup_port'] != reservation.pickup_port_id
        or expected_offer['port_name'] != reservation.pickup_port.name
        or expected_offer['daily_price'] != reservation.daily_price
        or sorted(expected_offer['services'], key=lambda item: item['id']) != services
    ):
        raise OfferChanged()


def _require_role(user, roles):
    if not (user.is_active and user.role in roles):
        raise exceptions.PermissionDenied()


def _require_customer(user, field):
    if user is None or not user.is_active:
        raise invalid(field, CUSTOMER_NOT_REGISTERED_ERROR)
    if user.role != User.Role.KORISNIK:
        raise invalid(field, NOT_A_CUSTOMER_ERROR)


def _require_staff(user):
    _require_role(user, STAFF_ROLES)
    if user.company_id is None or not user.company.is_active:
        raise exceptions.PermissionDenied()


# Django implementations


class DjangoReservationRepository:
    def get_for_update(self, reservation_id):
        try:
            return (
                Reservation.objects.select_for_update(of=('self',))
                .select_related('vessel')
                .get(pk=reservation_id)
            )
        except Reservation.DoesNotExist:
            raise exceptions.NotFound() from None

    def pending_for_company(self, company_id):
        return list(
            Reservation.objects.select_for_update(of=('self',))
            .select_related('vessel')
            .filter(vessel__company_id=company_id, status=Status.REQUESTED)
            .order_by('pk')
        )

    def has_open_pickup(self, vessel_id, *, excluding):
        return (
            Reservation.objects.filter(
                vessel_id=vessel_id, picked_up_at__isnull=False, returned_at__isnull=True
            )
            .exclude(pk=excluding)
            .exists()
        )

    def has_conflict(self, vessel_id, period):
        overlapping = {
            'vessel_id': vessel_id,
            'start_date__lt': period.end_date,
            'end_date__gt': period.start_date,
        }
        return (
            Reservation.objects.filter(status__in=ACTIVE_STATUSES, **overlapping).exists()
            or Unavailability.objects.filter(**overlapping).exists()
        )

    def save(self, reservation, selected_services=()):
        try:
            with transaction.atomic():  # savepoint, so the outer transaction stays usable
                reservation.save()
                for item in selected_services:
                    item.reservation = reservation
                    item.save()
        except IntegrityError as exc:
            # The exclusion constraint is the last line of defence against double booking
            # (ADR-03) and gives the same error as the overlap check.
            diag = getattr(exc.__cause__, 'diag', None)
            if getattr(diag, 'constraint_name', None) == OVERLAP_CONSTRAINT:
                raise PeriodUnavailable() from exc
            raise


class DjangoFleetCatalog:
    def get_vessel(self, vessel_id):
        return Vessel.objects.select_related('company').filter(pk=vessel_id).first()

    def get_vessel_for_update(self, vessel_id):
        # No company join: vessel.company is read after the lock is acquired, so a booking that waited
        # for a company deactivation sees that the company is inactive.
        return (
            Vessel.objects.select_for_update()
            .select_related('home_port')
            .filter(pk=vessel_id)
            .first()
        )

    def get_services(self, service_ids):
        return list(Service.objects.filter(pk__in=service_ids).order_by('pk'))

    def find_services(self, service_ids):
        # Lock in deterministic pk order to serialize against concurrent service deactivation
        # or price changes without deadlocking concurrent bookings.
        return list(Service.objects.select_for_update().filter(pk__in=service_ids).order_by('pk'))


class DjangoCustomerDirectory:
    def find_by_email(self, email):
        return User.objects.filter(email__iexact=(email or '').strip()).first()

    def get_for_update(self, user_id):
        # no_key: rows that only point to the user, such as reservations, are not blocked.
        return User.objects.select_for_update(no_key=True).get(pk=user_id)


def default_service():
    return ReservationService(
        repository=DjangoReservationRepository(),
        catalog=DjangoFleetCatalog(),
        customers=DjangoCustomerDirectory(),
        notifier=EmailReservationNotifier(),
    )
