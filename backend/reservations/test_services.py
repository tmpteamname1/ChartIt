"""ReservationService with in-memory fakes and with the Django implementations."""

import threading
from datetime import UTC, date, datetime
from decimal import Decimal

from django.db import connection, transaction
from django.test import TestCase, TransactionTestCase
from django.utils import timezone
from rest_framework.exceptions import NotFound, PermissionDenied, ValidationError

from accounts.models import User
from companies.models import Company
from fleet.models import Category, Port, Service, Unavailability, Vessel

from .domain import RentalPeriod
from .exceptions import InvalidStatusTransition, PeriodUnavailable, PriceChanged
from .models import Reservation, SelectedService
from .services import (
    DjangoCustomerDirectory,
    DjangoFleetCatalog,
    DjangoReservationRepository,
    ReservationService,
    default_service,
)

Status = Reservation.Status
NOW = timezone.make_aware(datetime(2027, 6, 1, 10, 0))  # today is 1.6.2027
JULY = RentalPeriod(date(2027, 7, 1), date(2027, 7, 8))


# In-memory fakes of the service interfaces


class FakeRepository:
    def __init__(self):
        self.reservations = {}
        self.selected = {}
        self.conflict = False

    def get_for_update(self, reservation_id):
        if reservation_id not in self.reservations:
            raise NotFound()
        return self.reservations[reservation_id]

    def has_open_pickup(self, vessel_id, *, excluding):
        return any(
            r.pk != excluding and r.vessel_id == vessel_id and r.picked_up_at and not r.returned_at
            for r in self.reservations.values()
        )

    def has_conflict(self, vessel_id, period):
        return self.conflict

    def save(self, reservation, selected_services=()):
        if reservation.pk is None:
            reservation.pk = len(self.reservations) + 1
            self.selected[reservation.pk] = list(selected_services)
        self.reservations[reservation.pk] = reservation


class FakeCatalog:
    def __init__(self, vessels, services):
        self.vessels = {v.pk: v for v in vessels}
        self.services = {s.pk: s for s in services}

    def get_vessel_for_update(self, vessel_id):
        return self.vessels.get(vessel_id)

    def find_services(self, service_ids):
        return [self.services[pk] for pk in service_ids if pk in self.services]


class FakeCustomers:
    def __init__(self, users):
        self.users = {u.email.lower(): u for u in users}

    def find_by_email(self, email):
        return self.users.get(email.lower())

    def get_for_update(self, user_id):
        return next(u for u in self.users.values() if u.pk == user_id)


class FakeNotifier:
    def __init__(self):
        self.sent = []

    def notify_confirmed(self, reservation):
        self.sent.append(('confirmed', reservation.pk))

    def notify_rejected(self, reservation):
        self.sent.append(('rejected', reservation.pk))

    def notify_cancelled(self, reservation, by_customer):
        self.sent.append(('cancelled', reservation.pk, 'customer' if by_customer else 'company'))


class FailingNotifier(FakeNotifier):
    def notify_confirmed(self, reservation):
        raise ConnectionError('SMTP not available')


def user(pk, role, company=None, email=None, is_active=True):
    return User(
        pk=pk,
        username=f'user{pk}',
        email=email or f'user{pk}@example.com',
        role=role,
        company=company,
        is_active=is_active,
    )


class FakeServiceTests(TestCase):
    """Rules and transitions through the service, without the database or HTTP."""

    def setUp(self):
        self.company = Company(pk=1, name='Jadran', is_active=True)
        self.other_company = Company(pk=2, name='Druga', is_active=True)
        self.vessel = Vessel(
            pk=12,
            company=self.company,
            home_port=Port(pk=7, name='Split'),
            name='Bura',
            max_people=6,
            daily_price=Decimal('100.00'),
            is_active=True,
        )
        self.other_vessel = Vessel(
            pk=13,
            company=self.other_company,
            home_port=Port(pk=7, name='Split'),
            name='Jugo',
            max_people=6,
            daily_price=Decimal('80.00'),
            is_active=True,
        )
        self.skipper = Service(pk=3, company=self.company, price=Decimal('150.00'), is_active=True)
        self.towels = Service(pk=5, company=self.company, price=Decimal('0.10'), is_active=True)

        self.customer = user(10, User.Role.KORISNIK, email='ana@example.com')
        self.other_customer = user(11, User.Role.KORISNIK)
        self.inactive_customer = user(12, User.Role.KORISNIK, is_active=False)
        self.employee = user(20, User.Role.DJELATNIK, self.company)
        self.owner = user(21, User.Role.VLASNIK, self.company)
        self.other_employee = user(22, User.Role.DJELATNIK, self.other_company)
        self.admin = user(30, User.Role.ADMINISTRATOR)

        self.repository = FakeRepository()
        self.notifier = FakeNotifier()
        self.service = self.make_service(self.notifier)

    def make_service(self, notifier):
        return ReservationService(
            repository=self.repository,
            catalog=FakeCatalog([self.vessel, self.other_vessel], [self.skipper, self.towels]),
            customers=FakeCustomers(
                [self.customer, self.inactive_customer, self.employee, self.admin]
            ),
            notifier=notifier,
            now=lambda: NOW,
        )

    def request(self, expected_total='850.10', **kwargs):
        args = {
            'customer': self.customer,
            'vessel_id': 12,
            'period': JULY,
            'number_of_people': 4,
            'service_ids': [3, 5],
            'expected_total': expected_total,
        }
        args.update(kwargs)
        return self.service.create_request(**args)

    def existing(self, status=Status.REQUESTED, picked_up_at=None, start=date(2027, 7, 1)):
        reservation = Reservation(
            customer=self.customer,
            vessel=self.vessel,
            pickup_port_id=7,
            start_date=start,
            end_date=date(2027, 7, 8),
            number_of_people=2,
            status=status,
            picked_up_at=picked_up_at,
            daily_price=Decimal('100.00'),
            total_price=Decimal('700.00'),
        )
        self.repository.save(reservation)
        return reservation

    def assert_field_error(self, field, call):
        with self.assertRaises(ValidationError) as cm:
            call()
        self.assertIn(field, cm.exception.detail)

    # create_request

    def test_create_request(self):
        with self.captureOnCommitCallbacks(execute=True):
            reservation = self.request()
        saved = self.repository.reservations[reservation.pk]
        self.assertEqual(saved.status, Status.REQUESTED)
        self.assertEqual(saved.total_price, Decimal('850.10'))
        self.assertEqual(saved.daily_price, Decimal('100.00'))
        self.assertEqual(saved.customer, self.customer)
        self.assertIsNone(saved.processed_by)
        self.assertEqual(
            [s.price_at_booking for s in self.repository.selected[reservation.pk]],
            [Decimal('150.00'), Decimal('0.10')],
        )
        self.assertEqual(self.notifier.sent, [])  # a new request sends no notification

    def test_expected_total_as_decimal(self):
        self.request(expected_total=Decimal('850.1'))
        self.assertEqual(len(self.repository.reservations), 1)

    def test_price_changed(self):
        # e.g. the owner raised the daily price after the customer reviewed the total
        self.vessel.daily_price = Decimal('120.00')
        with self.assertRaises(PriceChanged) as cm:
            self.request(expected_total='850.10')
        self.assertEqual(cm.exception.get_codes(), 'price_changed')
        self.assertEqual(cm.exception.status_code, 409)
        self.assertEqual(cm.exception.extra, {'new_total': '990.10'})
        self.assertEqual(self.repository.reservations, {})

    def test_service_price_changed(self):
        self.skipper.price = Decimal('175.50')
        with self.assertRaises(PriceChanged) as cm:
            self.request()
        self.assertEqual(cm.exception.extra['new_total'], '875.60')
        self.assertEqual(self.repository.reservations, {})

    def test_period_unavailable(self):
        self.repository.conflict = True
        with self.assertRaises(PeriodUnavailable) as cm:
            self.request()
        self.assertEqual(cm.exception.get_codes(), 'period_unavailable')
        self.assertEqual(str(cm.exception.detail), 'Plovilo nije dostupno u odabranom terminu.')
        self.assertEqual(self.repository.reservations, {})

    def test_period_unavailable_before_price_changed(self):
        self.repository.conflict = True
        with self.assertRaises(PeriodUnavailable):
            self.request(expected_total='1.00')

    def test_start_in_past(self):
        past = RentalPeriod(date(2027, 5, 31), date(2027, 6, 3))
        self.assert_field_error('start_date', lambda: self.request(period=past))

    def test_start_today_allowed(self):
        today = RentalPeriod(date(2027, 6, 1), date(2027, 6, 2))
        self.request(period=today, service_ids=[], expected_total='100.00')
        self.assertEqual(len(self.repository.reservations), 1)

    def test_invalid_data(self):
        self.assert_field_error('vessel', lambda: self.request(vessel_id=999))
        self.assert_field_error('number_of_people', lambda: self.request(number_of_people=7))
        self.assert_field_error('services', lambda: self.request(service_ids=[3, 999]))
        self.assertEqual(self.repository.reservations, {})

    def test_duplicate_services_counted_once(self):
        reservation = self.request(service_ids=[3, 3, 5])
        self.assertEqual(len(self.repository.selected[reservation.pk]), 2)

    def test_only_customers_create_requests(self):
        for actor in (self.employee, self.admin, self.inactive_customer):
            with self.subTest(role=actor.role), self.assertRaises(PermissionDenied):
                self.request(customer=actor)

    # create_for_customer

    def create_for_customer(self, employee=None, email='ana@example.com', vessel_id=12):
        return self.service.create_for_customer(
            employee or self.employee, email, vessel_id, JULY, 4, [3]
        )

    def test_create_for_customer(self):
        with self.captureOnCommitCallbacks(execute=True):
            reservation = self.create_for_customer(email='ANA@example.com')
        self.assertEqual(reservation.status, Status.CONFIRMED)
        self.assertEqual(reservation.processed_by, self.employee)
        self.assertEqual(reservation.customer, self.customer)
        self.assertEqual(reservation.total_price, Decimal('850.00'))
        self.assertEqual(self.notifier.sent, [('confirmed', reservation.pk)])

    def test_create_for_customer_by_owner(self):
        self.assertEqual(self.create_for_customer(self.owner).status, Status.CONFIRMED)

    def test_create_for_customer_invalid_email(self):
        for email in ('nema@example.com', 'user12@example.com', 'user20@example.com'):
            with self.subTest(email=email):
                self.assert_field_error(
                    'customer_email', lambda e=email: self.create_for_customer(email=e)
                )
        self.assertEqual(self.repository.reservations, {})

    def test_create_for_customer_staff_email_message(self):
        with self.assertRaises(ValidationError) as cm:
            self.create_for_customer(email='user20@example.com')
        self.assertEqual(
            cm.exception.detail['customer_email'],
            ['Rezervacija se može stvoriti samo za korisnički račun.'],
        )

    def test_create_for_customer_vessel_of_other_company(self):
        self.assert_field_error('vessel', lambda: self.create_for_customer(vessel_id=13))

    def test_create_for_customer_period_unavailable(self):
        self.repository.conflict = True
        with self.captureOnCommitCallbacks(execute=True), self.assertRaises(PeriodUnavailable):
            self.create_for_customer()
        self.assertEqual(self.notifier.sent, [])

    def test_total_over_limit(self):
        # 2 days × 50 000 000.00 doesn't fit in total_price: 400, nothing saved or sent
        self.vessel.daily_price = Decimal('50000000.00')
        two_days = RentalPeriod(date(2027, 7, 1), date(2027, 7, 3))
        with self.captureOnCommitCallbacks(execute=True):
            self.assert_field_error(
                'non_field_errors',
                lambda: self.request(
                    period=two_days, service_ids=[], expected_total='100000000.00'
                ),
            )
            # a different expected_total doesn't turn it into price_changed
            self.assert_field_error(
                'non_field_errors',
                lambda: self.request(period=two_days, service_ids=[], expected_total='1.00'),
            )
            self.assert_field_error(
                'non_field_errors',
                lambda: self.service.create_for_customer(
                    self.employee, 'ana@example.com', 12, two_days, 4, []
                ),
            )
        self.assertEqual(self.repository.reservations, {})
        self.assertEqual(self.notifier.sent, [])

    def test_total_at_limit(self):
        self.vessel.daily_price = Decimal('49999999.99')
        self.towels.price = Decimal('0.01')
        two_days = RentalPeriod(date(2027, 7, 1), date(2027, 7, 3))
        reservation = self.request(period=two_days, service_ids=[5], expected_total='99999999.99')
        self.assertEqual(reservation.total_price, Decimal('99999999.99'))

    def test_create_for_customer_requires_staff(self):
        for actor in (self.customer, self.admin):
            with self.subTest(role=actor.role), self.assertRaises(PermissionDenied):
                self.create_for_customer(actor)

    # Transitions

    def test_confirm(self):
        reservation = self.existing()
        with self.captureOnCommitCallbacks(execute=True):
            self.service.confirm(self.employee, reservation.pk)
        self.assertEqual(reservation.status, Status.CONFIRMED)
        self.assertEqual(reservation.processed_by, self.employee)
        self.assertEqual(self.notifier.sent, [('confirmed', reservation.pk)])

    def test_second_confirm_rejected(self):
        # two employees process the same request: the second one gets an error (UC-12, 3a)
        reservation = self.existing()
        self.service.confirm(self.employee, reservation.pk)
        with self.assertRaises(InvalidStatusTransition) as cm:
            self.service.reject(self.owner, reservation.pk, 'Kasno')
        self.assertEqual(cm.exception.get_codes(), 'invalid_status_transition')
        self.assertEqual(reservation.status, Status.CONFIRMED)
        self.assertEqual(reservation.processed_by, self.employee)

    def test_reject(self):
        reservation = self.existing()
        with self.captureOnCommitCallbacks(execute=True):
            self.service.reject(self.owner, reservation.pk, 'Servis')
        self.assertEqual(reservation.status, Status.REJECTED)
        self.assertEqual(reservation.status_note, 'Servis')
        self.assertEqual(self.notifier.sent, [('rejected', reservation.pk)])

    def test_other_company_gets_404(self):
        reservation = self.existing()
        actions = [
            lambda: self.service.confirm(self.other_employee, reservation.pk),
            lambda: self.service.reject(self.other_employee, reservation.pk, 'x'),
            lambda: self.service.cancel(self.other_employee, reservation.pk),
            lambda: self.service.record_pickup(self.other_employee, reservation.pk),
            lambda: self.service.record_return(self.other_employee, reservation.pk),
        ]
        for action in actions:
            with self.assertRaises(NotFound):
                action()
        self.assertEqual(reservation.status, Status.REQUESTED)

    def test_missing_reservation_gets_404(self):
        with self.assertRaises(NotFound):
            self.service.confirm(self.employee, 999)

    def test_staff_actions_require_staff(self):
        reservation = self.existing()
        for actor in (self.customer, self.admin):
            with self.subTest(role=actor.role), self.assertRaises(PermissionDenied):
                self.service.confirm(actor, reservation.pk)

    def test_admin_cannot_cancel(self):
        reservation = self.existing()
        with self.assertRaises(PermissionDenied):
            self.service.cancel(self.admin, reservation.pk)
        self.assertEqual(reservation.status, Status.REQUESTED)

    def test_staff_of_inactive_company(self):
        reservation = self.existing()
        self.company.is_active = False
        with self.assertRaises(PermissionDenied):
            self.service.confirm(self.employee, reservation.pk)
        with self.assertRaises(PermissionDenied):
            self.create_for_customer()
        self.assertEqual(reservation.status, Status.REQUESTED)

    def test_customer_cancel(self):
        reservation = self.existing(Status.CONFIRMED)
        with self.captureOnCommitCallbacks(execute=True):
            self.service.cancel(self.customer, reservation.pk, 'Bolest')
        self.assertEqual(reservation.status, Status.CANCELLED)
        self.assertEqual(reservation.status_note, 'Bolest')
        self.assertEqual(self.notifier.sent, [('cancelled', reservation.pk, 'customer')])

    def test_customer_cancel_deadline(self):
        # today is 1.6.: a rental starting 2.6. can still be cancelled, one starting today can't
        tomorrow = self.existing(Status.CONFIRMED, start=date(2027, 6, 2))
        self.service.cancel(self.customer, tomorrow.pk)
        self.assertEqual(tomorrow.status, Status.CANCELLED)

        today = self.existing(Status.CONFIRMED, start=date(2027, 6, 1))
        with self.assertRaises(InvalidStatusTransition):
            self.service.cancel(self.customer, today.pk)
        self.assertEqual(today.status, Status.CONFIRMED)

    def test_today_is_zagreb_date(self):
        # 31.5. 22:30 UTC is already 1.6. 00:30 in Zagreb (CEST)
        late = datetime(2027, 5, 31, 22, 30, tzinfo=UTC)
        self.service.now = lambda: late
        self.assertEqual(self.service.today(), date(2027, 6, 1))
        # so a rental starting 31.5. is in the past ...
        past = RentalPeriod(date(2027, 5, 31), date(2027, 6, 3))
        self.assert_field_error('start_date', lambda: self.request(period=past))
        # ... and one starting 1.6. can no longer be cancelled by the customer
        starts_today = self.existing(Status.CONFIRMED, start=date(2027, 6, 1))
        with self.assertRaises(InvalidStatusTransition):
            self.service.cancel(self.customer, starts_today.pk)

    def test_customer_cannot_cancel_others_reservation(self):
        reservation = self.existing()
        with self.assertRaises(NotFound):
            self.service.cancel(self.other_customer, reservation.pk)
        self.assertEqual(reservation.status, Status.REQUESTED)

    def test_staff_cancel_before_and_after_pickup(self):
        # on the start day, before pickup: allowed for staff
        waiting = self.existing(Status.CONFIRMED, start=date(2027, 6, 1))
        with self.captureOnCommitCallbacks(execute=True):
            self.service.cancel(self.employee, waiting.pk, 'Kvar')
        self.assertEqual(waiting.status, Status.CANCELLED)
        self.assertEqual(self.notifier.sent, [('cancelled', waiting.pk, 'company')])

        picked_up = self.existing(Status.CONFIRMED, picked_up_at=NOW)
        with self.assertRaises(InvalidStatusTransition):
            self.service.cancel(self.owner, picked_up.pk)
        self.assertEqual(picked_up.status, Status.CONFIRMED)

    def test_pickup_and_return(self):
        reservation = self.existing(Status.CONFIRMED, start=NOW.date())
        with self.captureOnCommitCallbacks(execute=True):
            self.service.record_pickup(self.employee, reservation.pk)
            self.assertEqual(reservation.picked_up_at, NOW)
            with self.assertRaises(InvalidStatusTransition):
                self.service.record_pickup(self.employee, reservation.pk)  # double click

            self.service.record_return(self.owner, reservation.pk)
        self.assertEqual(reservation.status, Status.COMPLETED)
        self.assertEqual(reservation.returned_at, NOW)
        self.assertEqual(self.notifier.sent, [])

    def test_return_without_pickup_rejected(self):
        reservation = self.existing(Status.CONFIRMED)
        with self.assertRaises(InvalidStatusTransition):
            self.service.record_return(self.employee, reservation.pk)
        self.assertEqual(reservation.status, Status.CONFIRMED)

    # Notifications only after commit

    def test_no_notification_before_commit(self):
        reservation = self.existing()
        with self.captureOnCommitCallbacks() as callbacks:
            self.service.confirm(self.employee, reservation.pk)
            self.assertEqual(self.notifier.sent, [])
        self.assertEqual(len(callbacks), 1)
        self.assertEqual(self.notifier.sent, [])  # not executed: the test never committed

    def test_no_notification_on_rollback(self):
        reservation = self.existing()
        with (
            self.captureOnCommitCallbacks(execute=True) as callbacks,
            self.assertRaises(RuntimeError),
            transaction.atomic(),
        ):
            self.service.confirm(self.employee, reservation.pk)
            raise RuntimeError('rollback after the service call')
        self.assertEqual(callbacks, [])
        self.assertEqual(self.notifier.sent, [])

    def test_failed_notification_keeps_change(self):
        service = self.make_service(FailingNotifier())
        reservation = self.existing()
        with (
            self.assertLogs(level='ERROR'),  # robust=True: logged, not raised
            self.captureOnCommitCallbacks(execute=True),
        ):
            service.confirm(self.employee, reservation.pk)
        self.assertEqual(reservation.status, Status.CONFIRMED)


class DjangoFixtureMixin:
    """Two companies with a vessel each, saved in the database."""

    def make_data(self):
        self.company = Company.objects.create(
            name='Jadran d.o.o.',
            oib='69435151530',
            address='Split',
            email='jadran@example.com',
            phone='+38521000000',
        )
        self.port = Port.objects.create(name='Split', latitude='43.5', longitude='16.4')
        self.category = Category.objects.create(name='Jedrilica')
        self.vessel = Vessel.objects.create(
            company=self.company,
            category=self.category,
            home_port=self.port,
            name='Bura',
            length_m='10.50',
            max_people=6,
            cabins=3,
            year_built=2018,
            daily_price='100.00',
        )
        self.skipper = Service.objects.create(company=self.company, name='Skiper', price='150.00')
        self.customer = User.objects.create_user(username='ana', email='ana@example.com')
        self.other_customer = User.objects.create_user(username='ivo', email='ivo@example.com')
        self.employee = User.objects.create_user(
            username='djelatnik',
            email='djelatnik@example.com',
            role=User.Role.DJELATNIK,
            company=self.company,
        )

    def make_service(self, repository=None):
        return ReservationService(
            repository=repository or DjangoReservationRepository(),
            catalog=DjangoFleetCatalog(),
            customers=DjangoCustomerDirectory(),
            notifier=FakeNotifier(),
            now=lambda: NOW,
        )


class NoCheckRepository(DjangoReservationRepository):
    """Skips the overlap check, as if another transaction committed right after it."""

    def has_conflict(self, vessel_id, period):
        return False


class DjangoServiceTests(DjangoFixtureMixin, TestCase):
    def setUp(self):
        self.make_data()
        self.service = self.make_service()

    def request(self, period=JULY, customer=None):
        total = Decimal('100.00') * period.days() + Decimal('150.00')
        return self.service.create_request(
            customer or self.customer, self.vessel.pk, period, 4, [self.skipper.pk], total
        )

    def test_create_request_saves_reservation_and_services(self):
        reservation = self.request()
        reservation.refresh_from_db()
        self.assertEqual(reservation.status, Status.REQUESTED)
        self.assertEqual(reservation.total_price, Decimal('850.00'))
        self.assertEqual(reservation.pickup_port, self.port)
        self.assertEqual(
            list(SelectedService.objects.values_list('service_id', 'price_at_booking')),
            [(self.skipper.pk, Decimal('150.00'))],
        )

    def test_overlap_with_active_reservation(self):
        self.request()
        with self.assertRaises(PeriodUnavailable):
            self.request(RentalPeriod(date(2027, 7, 7), date(2027, 7, 10)), self.other_customer)
        # the return day is free for the next rental
        self.request(RentalPeriod(date(2027, 7, 8), date(2027, 7, 10)), self.other_customer)

    def test_cancelled_reservation_frees_period(self):
        reservation = self.request()
        self.service.cancel(self.customer, reservation.pk)
        self.request(customer=self.other_customer)
        self.assertEqual(Reservation.objects.filter(status=Status.REQUESTED).count(), 1)

    def test_overlap_with_unavailability(self):
        Unavailability.objects.create(
            vessel=self.vessel, start_date=date(2027, 7, 5), end_date=date(2027, 7, 6)
        )
        with self.assertRaises(PeriodUnavailable):
            self.request()
        self.assertFalse(Reservation.objects.exists())
        # the day the unavailability ends is free
        self.request(RentalPeriod(date(2027, 7, 6), date(2027, 7, 8)))

    def test_integrity_error_becomes_period_unavailable(self):
        self.request()
        service = self.make_service(NoCheckRepository())
        with self.assertRaises(PeriodUnavailable):
            service.create_request(
                self.other_customer, self.vessel.pk, JULY, 4, [], Decimal('700.00')
            )
        self.assertEqual(Reservation.objects.count(), 1)

    def test_too_long_period_is_400_not_data_error(self):
        # without the limit check PostgreSQL raised DataError (numeric field overflow) -> 500
        endless = RentalPeriod(date(2027, 7, 1), date(9999, 12, 31))
        with self.assertRaises(ValidationError) as cm:
            self.request(endless)
        self.assertIn('non_field_errors', cm.exception.detail)
        with self.assertRaises(ValidationError):
            self.service.create_for_customer(
                self.employee, 'ana@example.com', self.vessel.pk, endless, 2, []
            )
        self.assertFalse(Reservation.objects.exists())

    def test_transitions_are_saved(self):
        reservation = self.request(RentalPeriod(NOW.date(), date(2027, 6, 8)))
        self.service.confirm(self.employee, reservation.pk)
        self.service.record_pickup(self.employee, reservation.pk)
        self.service.record_return(self.employee, reservation.pk)
        reservation.refresh_from_db()
        self.assertEqual(reservation.status, Status.COMPLETED)
        self.assertEqual(reservation.processed_by, self.employee)
        self.assertEqual(reservation.picked_up_at, NOW)
        self.assertEqual(reservation.returned_at, NOW)

    def test_create_for_customer(self):
        reservation = self.service.create_for_customer(
            self.employee, 'ANA@example.com', self.vessel.pk, JULY, 2, []
        )
        reservation.refresh_from_db()
        self.assertEqual(reservation.status, Status.CONFIRMED)
        self.assertEqual(reservation.customer, self.customer)

    def test_default_service(self):
        self.assertIsInstance(default_service().repository, DjangoReservationRepository)


class ConcurrentRequestTests(DjangoFixtureMixin, TransactionTestCase):
    """Two simultaneous requests for the same dates: exactly one succeeds (F-04, NF-01)."""

    def setUp(self):
        self.make_data()

    def run_concurrently(self, repository):
        service = self.make_service(repository)
        customers = [self.customer, self.other_customer]
        barrier = threading.Barrier(len(customers))
        results = []

        def send(customer):
            try:
                barrier.wait()
                service.create_request(
                    customer, self.vessel.pk, JULY, 4, [self.skipper.pk], Decimal('850.00')
                )
                results.append('ok')
            except PeriodUnavailable:
                results.append('period_unavailable')
            except Exception as exc:  # noqa: BLE001 - reported in the assertion below
                results.append(repr(exc))
            finally:
                connection.close()  # each thread has its own connection

        threads = [threading.Thread(target=send, args=(c,)) for c in customers]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join(timeout=30)
        return sorted(results)

    def test_exactly_one_succeeds(self):
        results = self.run_concurrently(DjangoReservationRepository())
        self.assertEqual(results, ['ok', 'period_unavailable'])
        self.assertEqual(Reservation.objects.count(), 1)

    def test_exactly_one_succeeds_without_overlap_check(self):
        # the database constraint alone also stops the second request (ADR-03)
        results = self.run_concurrently(NoCheckRepository())
        self.assertEqual(results, ['ok', 'period_unavailable'])
        self.assertEqual(Reservation.objects.count(), 1)
