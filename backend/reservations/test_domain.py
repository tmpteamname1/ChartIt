"""Reservation rules without the database (domain.py)."""

from datetime import date, datetime
from decimal import Decimal

from django.test import SimpleTestCase
from django.utils import timezone
from rest_framework.exceptions import ValidationError

from accounts.models import User
from companies.models import Company
from fleet.models import Port, Service, Vessel

from . import domain
from .domain import RentalPeriod
from .exceptions import InvalidStatusTransition
from .models import Reservation

Status = Reservation.Status
NOW = timezone.make_aware(datetime(2027, 7, 1, 9, 0))
ALL_STATUSES = list(Status)


def make_vessel(**kwargs):
    company = kwargs.pop('company', None) or Company(pk=1, name='Tvrtka', is_active=True)
    fields = {
        'pk': 1,
        'company': company,
        'home_port': Port(pk=7, name='Split'),
        'name': 'Bura',
        'max_people': 6,
        'daily_price': Decimal('100.00'),
        'is_active': True,
    }
    fields.update(kwargs)
    return Vessel(**fields)


def make_reservation(status=Status.REQUESTED, start=date(2027, 7, 10), picked_up_at=None):
    return Reservation(
        pk=1,
        start_date=start,
        end_date=date(2027, 7, 17),
        status=status,
        picked_up_at=picked_up_at,
        number_of_people=2,
        daily_price=Decimal('100.00'),
        total_price=Decimal('700.00'),
    )


def field_errors(cm):
    return cm.exception.detail


class RentalPeriodTests(SimpleTestCase):
    def test_days(self):
        self.assertEqual(RentalPeriod(date(2027, 7, 1), date(2027, 7, 8)).days(), 7)

    def test_end_must_be_after_start(self):
        for end in (date(2027, 7, 1), date(2027, 6, 30)):
            with self.assertRaises(ValidationError) as cm:
                RentalPeriod(date(2027, 7, 1), end)
            self.assertIn('end_date', field_errors(cm))

    def test_overlaps_half_open(self):
        july = RentalPeriod(date(2027, 7, 1), date(2027, 7, 8))
        self.assertTrue(july.overlaps(RentalPeriod(date(2027, 7, 7), date(2027, 7, 9))))
        self.assertTrue(july.overlaps(RentalPeriod(date(2027, 7, 2), date(2027, 7, 3))))
        self.assertTrue(july.overlaps(RentalPeriod(date(2027, 6, 1), date(2027, 8, 1))))
        # the return day is free for the next rental
        self.assertFalse(july.overlaps(RentalPeriod(date(2027, 7, 8), date(2027, 7, 15))))
        self.assertFalse(july.overlaps(RentalPeriod(date(2027, 6, 24), date(2027, 7, 1))))

    def test_is_immutable(self):
        period = RentalPeriod(date(2027, 7, 1), date(2027, 7, 8))
        with self.assertRaises(AttributeError):
            period.start_date = date(2027, 7, 2)

    def test_start_in_past_rejected(self):
        period = RentalPeriod(date(2027, 7, 1), date(2027, 7, 8))
        period.ensure_not_in_past(date(2027, 7, 1))  # today is allowed
        with self.assertRaises(ValidationError) as cm:
            period.ensure_not_in_past(date(2027, 7, 2))
        self.assertIn('start_date', field_errors(cm))


class BuildReservationTests(SimpleTestCase):
    def setUp(self):
        self.vessel = make_vessel()
        self.skipper = Service(pk=3, company=self.vessel.company, price=Decimal('150.00'))
        self.towels = Service(pk=5, company=self.vessel.company, price=Decimal('0.10'))
        self.customer = User(pk=10, role=User.Role.KORISNIK)
        self.period = RentalPeriod(date(2027, 7, 1), date(2027, 7, 8))

    def build(self, vessel=None, number_of_people=4, services=None, service_ids=None):
        services = [self.skipper, self.towels] if services is None else services
        return domain.build_reservation(
            customer=self.customer,
            vessel=vessel or self.vessel,
            period=self.period,
            number_of_people=number_of_people,
            service_ids=[s.pk for s in services] if service_ids is None else service_ids,
            services=services,
            status=Status.REQUESTED,
        )

    def assert_invalid(self, field, **kwargs):
        with self.assertRaises(ValidationError) as cm:
            self.build(**kwargs)
        self.assertIn(field, field_errors(cm))

    def test_total_and_copied_prices(self):
        reservation, selected = self.build()
        # 100.00 × 7 + 150.00 + 0.10, exactly (no float rounding)
        self.assertEqual(reservation.total_price, Decimal('850.10'))
        self.assertIsInstance(reservation.total_price, Decimal)
        self.assertEqual(reservation.daily_price, Decimal('100.00'))
        self.assertEqual(
            [(s.service, s.price_at_booking) for s in selected],
            [(self.skipper, Decimal('150.00')), (self.towels, Decimal('0.10'))],
        )
        self.assertEqual(reservation.status, Status.REQUESTED)

    def test_total_limit(self):
        # total_price has max_digits=10: 99 999 999.99 fits, one cent more doesn't
        self.period = RentalPeriod(date(2027, 7, 1), date(2027, 7, 3))
        vessel = make_vessel(daily_price=Decimal('49999999.99'))
        self.towels.price = Decimal('0.01')
        reservation, _ = self.build(vessel=vessel, services=[self.towels])
        self.assertEqual(reservation.total_price, Decimal('99999999.99'))

        self.towels.price = Decimal('0.02')
        self.assert_invalid('non_field_errors', vessel=vessel, services=[self.towels])

    def test_total_limit_long_period(self):
        self.period = RentalPeriod(date(2027, 7, 1), date(9999, 12, 31))
        self.assert_invalid('non_field_errors')

    def test_pickup_port_is_home_port(self):
        reservation, _ = self.build()
        self.assertEqual(reservation.pickup_port_id, 7)
        self.assertIs(reservation.pickup_port, reservation.vessel.home_port)

    def test_without_services(self):
        reservation, selected = self.build(services=[])
        self.assertEqual(reservation.total_price, Decimal('700.00'))
        self.assertEqual(selected, [])

    def test_capacity(self):
        self.build(number_of_people=1)
        self.build(number_of_people=6)
        self.assert_invalid('number_of_people', number_of_people=0)
        self.assert_invalid('number_of_people', number_of_people=7)

    def test_inactive_vessel(self):
        self.assert_invalid('vessel', vessel=make_vessel(is_active=False))

    def test_vessel_of_inactive_company(self):
        company = Company(pk=1, name='Tvrtka', is_active=False)
        self.assert_invalid('vessel', vessel=make_vessel(company=company))

    def test_inactive_service(self):
        self.skipper.is_active = False
        self.assert_invalid('services')

    def test_service_of_other_company(self):
        self.skipper.company = Company(pk=2, name='Druga', is_active=True)
        self.assert_invalid('services')

    def test_missing_service(self):
        self.assert_invalid('services', services=[self.skipper], service_ids=[3, 99])


class TransitionTests(SimpleTestCase):
    employee = User(pk=20, role=User.Role.DJELATNIK)

    def assert_unchanged_on_error(self, action, status, picked_up_at=None):
        reservation = make_reservation(status, picked_up_at=picked_up_at)
        with self.assertRaises(InvalidStatusTransition):
            action(reservation)
        self.assertEqual(reservation.status, status)
        self.assertEqual(reservation.picked_up_at, picked_up_at)
        self.assertIsNone(reservation.returned_at)
        self.assertIsNone(reservation.processed_by)
        self.assertEqual(reservation.status_note, '')

    def test_confirm(self):
        reservation = make_reservation(Status.REQUESTED)
        domain.confirm(reservation, self.employee)
        self.assertEqual(reservation.status, Status.CONFIRMED)
        self.assertEqual(reservation.processed_by, self.employee)

    def test_confirm_only_from_requested(self):
        for status in ALL_STATUSES:
            if status != Status.REQUESTED:
                with self.subTest(status=status):
                    self.assert_unchanged_on_error(
                        lambda r: domain.confirm(r, self.employee), status
                    )

    def test_reject(self):
        reservation = make_reservation(Status.REQUESTED)
        domain.reject(reservation, self.employee, '  Plovilo je na servisu. ')
        self.assertEqual(reservation.status, Status.REJECTED)
        self.assertEqual(reservation.processed_by, self.employee)
        self.assertEqual(reservation.status_note, 'Plovilo je na servisu.')

    def test_reject_only_from_requested(self):
        for status in ALL_STATUSES:
            if status != Status.REQUESTED:
                with self.subTest(status=status):
                    self.assert_unchanged_on_error(
                        lambda r: domain.reject(r, self.employee, 'Razlog'), status
                    )

    def test_reject_requires_reason(self):
        reservation = make_reservation(Status.REQUESTED)
        with self.assertRaises(ValidationError) as cm:
            domain.reject(reservation, self.employee, '   ')
        self.assertIn('reason', field_errors(cm))
        self.assertEqual(reservation.status, Status.REQUESTED)

    def test_customer_cancel_from_requested_and_confirmed(self):
        for status in (Status.REQUESTED, Status.CONFIRMED):
            with self.subTest(status=status):
                reservation = make_reservation(status)
                domain.cancel_by_customer(reservation, date(2027, 7, 1), 'Promjena planova')
                self.assertEqual(reservation.status, Status.CANCELLED)
                self.assertEqual(reservation.status_note, 'Promjena planova')

    def test_customer_cancel_deadline(self):
        # start 10.7.: the day before passes, the start day doesn't
        reservation = make_reservation(Status.CONFIRMED)
        self.assertTrue(domain.can_customer_cancel(reservation, date(2027, 7, 9)))
        self.assertFalse(domain.can_customer_cancel(reservation, date(2027, 7, 10)))

        domain.cancel_by_customer(reservation, date(2027, 7, 9))
        self.assertEqual(reservation.status, Status.CANCELLED)

        on_start_day = make_reservation(Status.CONFIRMED)
        with self.assertRaisesMessage(InvalidStatusTransition, 'Počelo je ugovoreno razdoblje'):
            domain.cancel_by_customer(on_start_day, date(2027, 7, 10))
        self.assertEqual(on_start_day.status, Status.CONFIRMED)

    def test_customer_cancel_final_states(self):
        for status in (Status.REJECTED, Status.CANCELLED, Status.COMPLETED):
            with self.subTest(status=status):
                self.assertFalse(
                    domain.can_customer_cancel(make_reservation(status), date(2027, 7, 1))
                )
                self.assert_unchanged_on_error(
                    lambda r: domain.cancel_by_customer(r, date(2027, 7, 1)), status
                )

    def test_staff_cancel_before_pickup(self):
        for status in (Status.REQUESTED, Status.CONFIRMED):
            with self.subTest(status=status):
                # also on or after the start day, as long as the vessel isn't picked up
                reservation = make_reservation(status, start=date(2027, 6, 1))
                domain.cancel_by_staff(reservation, 'Kvar motora')
                self.assertEqual(reservation.status, Status.CANCELLED)
                self.assertEqual(reservation.status_note, 'Kvar motora')

    def test_staff_cancel_after_pickup_rejected(self):
        self.assert_unchanged_on_error(
            lambda r: domain.cancel_by_staff(r), Status.CONFIRMED, picked_up_at=NOW
        )

    def test_staff_cancel_final_states(self):
        for status in (Status.REJECTED, Status.CANCELLED, Status.COMPLETED):
            with self.subTest(status=status):
                self.assert_unchanged_on_error(lambda r: domain.cancel_by_staff(r), status)

    def test_record_pickup(self):
        reservation = make_reservation(Status.CONFIRMED, start=NOW.date())
        domain.record_pickup(reservation, NOW)
        self.assertEqual(reservation.status, Status.CONFIRMED)
        self.assertEqual(reservation.picked_up_at, NOW)

    def test_first_local_day_of_rental(self):
        reservation = make_reservation(Status.CONFIRMED, start=date(2027, 7, 2))
        with self.assertRaises(InvalidStatusTransition):
            domain.record_pickup(reservation, NOW)
        self.assertIsNone(reservation.picked_up_at)
        # 22:00 UTC is midnight in Zagreb in July.
        at = datetime.fromisoformat('2027-07-01T22:00:00+00:00')
        domain.record_pickup(reservation, at)
        self.assertEqual(reservation.picked_up_at, at)

    def test_record_pickup_rejected(self):
        self.assert_unchanged_on_error(
            lambda r: domain.record_pickup(r, NOW), Status.CONFIRMED, picked_up_at=NOW
        )
        for status in ALL_STATUSES:
            if status != Status.CONFIRMED:
                with self.subTest(status=status):
                    self.assert_unchanged_on_error(lambda r: domain.record_pickup(r, NOW), status)

    def test_record_return(self):
        reservation = make_reservation(Status.CONFIRMED, start=NOW.date(), picked_up_at=NOW)
        domain.record_return(reservation, NOW)
        self.assertEqual(reservation.status, Status.COMPLETED)
        self.assertEqual(reservation.returned_at, NOW)

    def test_record_return_without_pickup_rejected(self):
        self.assert_unchanged_on_error(lambda r: domain.record_return(r, NOW), Status.CONFIRMED)

    def test_record_return_rejected_in_other_states(self):
        for status in ALL_STATUSES:
            if status != Status.CONFIRMED:
                with self.subTest(status=status):
                    self.assert_unchanged_on_error(lambda r: domain.record_return(r, NOW), status)
