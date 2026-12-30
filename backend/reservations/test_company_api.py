import threading
from datetime import timedelta
from decimal import Decimal
from io import StringIO

from django.core.management import CommandError, call_command
from django.db import connection
from django.test import Client, TestCase, TransactionTestCase
from django.test.utils import CaptureQueriesContext
from django.utils import timezone

from accounts.models import User
from companies.models import Company
from fleet.models import Category, Port, Service, Vessel

from .models import Reservation, SelectedService

Status = Reservation.Status
BASE = '/api/company/reservations/'
VESSELS = '/api/company/reservation-vessels/'
SCHEDULE = '/api/company/schedule/'
NOT_A_CUSTOMER = 'Rezervacija se može stvoriti samo za korisnički račun.'


def make_user(username, role, company=None, **extra):
    return User.objects.create_user(
        username=username, email=f'{username}@example.com', role=role, company=company, **extra
    )


def make_company(name, oib, email):
    return Company.objects.create(
        name=name, oib=oib, address='Riva 1', email=email, phone='021123456'
    )


class CompanyReservationApiTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.today = timezone.localdate()
        cls.company = make_company('Tvrtka A d.o.o.', '12345678903', 'a@example.com')
        cls.other_company = make_company('Tvrtka B d.o.o.', '98765432106', 'b@example.com')
        cls.port = Port.objects.create(name='Split', latitude='43.508133', longitude='16.440193')
        cls.category = Category.objects.create(name='Jedrilica')
        cls.vessel = cls.make_vessel(cls.company, 'Burin')
        cls.second_vessel = cls.make_vessel(cls.company, 'Jugo')
        cls.other_vessel = cls.make_vessel(cls.other_company, 'Bura')
        cls.service = Service.objects.create(company=cls.company, name='Skiper', price='50.00')

        Role = User.Role
        cls.owner = make_user('vlasnik-a', Role.VLASNIK, cls.company)
        cls.employee = make_user(
            'djelatnik-a', Role.DJELATNIK, cls.company, first_name='Ana', last_name='Anić'
        )
        cls.second_employee = make_user(
            'djelatnik-a2', Role.DJELATNIK, cls.company, first_name='Marko', last_name='Marić'
        )
        cls.other_owner = make_user('vlasnik-b', Role.VLASNIK, cls.other_company)
        cls.customer = make_user('korisnik-a', Role.KORISNIK, first_name='Iva', last_name='Ivić')
        cls.other_customer = make_user('korisnik-b', Role.KORISNIK)
        cls.administrator = make_user('administrator', Role.ADMINISTRATOR)

    @classmethod
    def make_vessel(cls, company, name):
        return Vessel.objects.create(
            company=company,
            category=cls.category,
            home_port=cls.port,
            name=name,
            length_m='12.00',
            max_people=6,
            cabins=3,
            year_built=2015,
            daily_price='100.00',
        )

    def reserve(
        self, vessel, start_offset, nights=2, status=Status.REQUESTED, customer=None, **extra
    ):
        start = self.today + timedelta(days=start_offset)
        return Reservation.objects.create(
            customer=customer or self.customer,
            vessel=vessel,
            pickup_port=vessel.home_port,
            start_date=start,
            end_date=start + timedelta(days=nights),
            number_of_people=2,
            status=status,
            daily_price='100.00',
            total_price=Decimal('100.00') * nights,
            **extra,
        )

    def post(self, url, data=None):
        return self.client.post(url, data or {}, content_type='application/json')

    def create_payload(self, **overrides):
        start = self.today + timedelta(days=30)
        data = {
            'customer_email': self.customer.email,
            'expected_customer_id': self.customer.pk,
            'vessel': self.vessel.id,
            'start_date': start.isoformat(),
            'end_date': (start + timedelta(days=7)).isoformat(),
            'number_of_people': 4,
            'services': [self.service.id],
            'expected_offer': {
                'vessel_name': 'Burin',
                'pickup_port': self.vessel.home_port_id,
                'port_name': 'Split',
                'daily_price': '100.00',
                'services': [
                    {'id': self.service.id, 'name': 'Skiper', 'description': '', 'price': '50.00'}
                ],
            },
            'expected_total': '750.00',
        }
        data.update(overrides)
        return data

    def ids(self, response):
        return [item['id'] for item in response.json()['results']]

    def test_reservation_vessels_are_active_scoped_and_available_before_first_booking(self):
        inactive = self.make_vessel(self.company, 'A')
        inactive.is_active = False
        inactive.save(update_fields=['is_active'])
        for user in (self.employee, self.owner):
            self.client.force_login(user)
            response = self.client.get(
                VESSELS, {'company': self.other_company.pk, 'page_size': 1, 'ordering': '-name'}
            )
            self.assertEqual(response.status_code, 200)
            rows = response.json()
            self.assertEqual([row['id'] for row in rows], [self.vessel.pk, self.second_vessel.pk])
            self.assertEqual(
                rows[0],
                {
                    'id': self.vessel.pk,
                    'name': 'Burin',
                    'daily_price': '100.00',
                    'max_people': 6,
                    'home_port': {'id': self.port.pk, 'name': 'Split'},
                },
            )
        self.client.force_login(self.other_owner)
        self.assertEqual(
            [row['id'] for row in self.client.get(VESSELS).json()], [self.other_vessel.pk]
        )

    def test_history_options_include_only_own_retired_vessels(self):
        Vessel.objects.filter(pk__in=[self.vessel.pk, self.other_vessel.pk]).update(is_active=False)
        self.client.force_login(self.employee)
        history = self.client.get(VESSELS, {'include_inactive': 'true'}).json()
        self.assertEqual([row['id'] for row in history], [self.vessel.pk, self.second_vessel.pk])
        active = self.client.get(VESSELS).json()
        self.assertEqual([row['id'] for row in active], [self.second_vessel.pk])

    def test_reservation_vessels_require_active_company_staff(self):
        self.assertEqual(self.client.get(VESSELS).status_code, 401)
        for user in (self.customer, self.administrator):
            self.client.force_login(user)
            self.assertEqual(self.client.get(VESSELS).status_code, 403)
        self.client.force_login(self.employee)
        self.assertEqual(self.client.post(VESSELS, {}).status_code, 405)
        self.company.is_active = False
        self.company.save(update_fields=['is_active'])
        self.assertEqual(self.client.get(VESSELS).status_code, 403)

    # --- popis i filteri ---

    def test_list_shows_only_own_company_reservations(self):
        first = self.reserve(self.vessel, 10)
        second = self.reserve(self.second_vessel, 20)
        self.reserve(self.other_vessel, 15)
        self.client.force_login(self.owner)
        response = self.client.get(BASE)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()['count'], 2)
        self.assertEqual(self.ids(response), [first.id, second.id])

    def test_default_ordering_is_start_date_and_can_be_changed(self):
        late = self.reserve(self.vessel, 30)
        early = self.reserve(self.vessel, 10)
        middle = self.reserve(self.vessel, 20)
        self.client.force_login(self.owner)
        self.assertEqual(self.ids(self.client.get(BASE)), [early.id, middle.id, late.id])
        response = self.client.get(BASE + '?ordering=-start_date')
        self.assertEqual(self.ids(response), [late.id, middle.id, early.id])
        response = self.client.get(BASE + '?ordering=created_at')
        self.assertEqual(self.ids(response), [late.id, early.id, middle.id])

    def test_status_and_vessel_filters(self):
        self.reserve(self.vessel, 10)
        confirmed = self.reserve(self.vessel, 20, status=Status.CONFIRMED)
        on_second = self.reserve(self.second_vessel, 10)
        self.client.force_login(self.owner)
        response = self.client.get(BASE + '?status=CONFIRMED')
        self.assertEqual(self.ids(response), [confirmed.id])
        response = self.client.get(f'{BASE}?vessel={self.second_vessel.id}')
        self.assertEqual(self.ids(response), [on_second.id])
        self.assertEqual(self.client.get(BASE + '?status=NEPOSTOJI').status_code, 400)

    def test_vessel_filter_cannot_reach_other_company(self):
        self.reserve(self.other_vessel, 10)
        self.client.force_login(self.owner)
        response = self.client.get(f'{BASE}?vessel={self.other_vessel.id}')
        self.assertEqual(response.json()['count'], 0)

    def test_start_date_filters(self):
        ten = self.reserve(self.vessel, 10)
        twenty = self.reserve(self.vessel, 20)
        thirty = self.reserve(self.vessel, 30)
        self.client.force_login(self.owner)
        from_date = (self.today + timedelta(days=15)).isoformat()
        to_date = (self.today + timedelta(days=25)).isoformat()
        response = self.client.get(f'{BASE}?start_date_from={from_date}')
        self.assertEqual(self.ids(response), [twenty.id, thirty.id])
        response = self.client.get(f'{BASE}?start_date_to={to_date}')
        self.assertEqual(self.ids(response), [ten.id, twenty.id])
        response = self.client.get(f'{BASE}?start_date_from={from_date}&start_date_to={to_date}')
        self.assertEqual(self.ids(response), [twenty.id])

    # --- detalji ---

    def test_detail_has_customer_and_processed_by(self):
        confirmed = self.reserve(
            self.vessel, 10, status=Status.CONFIRMED, processed_by=self.employee
        )
        requested = self.reserve(self.vessel, 20)
        SelectedService.objects.create(
            reservation=confirmed, service=self.service, price_at_booking='50.00'
        )
        self.client.force_login(self.owner)
        body = self.client.get(f'{BASE}{confirmed.id}/').json()
        self.assertEqual(
            body['customer'],
            {
                'id': self.customer.id,
                'first_name': 'Iva',
                'last_name': 'Ivić',
                'email': 'korisnik-a@example.com',
            },
        )
        self.assertEqual(body['processed_by'], {'first_name': 'Ana', 'last_name': 'Anić'})
        self.assertEqual(body['services'][0]['name'], 'Skiper')
        self.assertEqual(body['vessel']['name'], 'Burin')
        body = self.client.get(f'{BASE}{requested.id}/').json()
        self.assertIsNone(body['processed_by'])

    def test_other_companys_reservation_is_404_everywhere(self):
        reservation = self.reserve(self.other_vessel, 10)
        self.client.force_login(self.owner)
        response = self.client.get(f'{BASE}{reservation.id}/')
        self.assertEqual(response.status_code, 404)
        self.assertEqual(response.json()['code'], 'not_found')
        for action in ('confirm', 'reject', 'cancel', 'pickup', 'return'):
            with self.subTest(action=action):
                response = self.post(f'{BASE}{reservation.id}/{action}/', {'reason': 'Razlog'})
                self.assertEqual(response.status_code, 404)
        reservation.refresh_from_db()
        self.assertEqual(reservation.status, Status.REQUESTED)

    # --- uloge ---

    def test_owner_and_employee_have_the_same_rights(self):
        for offset, user in ((10, self.owner), (20, self.employee)):
            reservation = self.reserve(self.vessel, offset)
            self.client.force_login(user)
            with self.subTest(role=user.role):
                self.assertEqual(self.client.get(BASE).status_code, 200)
                response = self.post(f'{BASE}{reservation.id}/confirm/')
                self.assertEqual(response.status_code, 200)
                self.assertEqual(response.json()['status'], 'CONFIRMED')

    def test_customer_and_administrator_get_403(self):
        reservation = self.reserve(self.vessel, 10)
        for user in (self.customer, self.administrator):
            self.client.force_login(user)
            with self.subTest(role=user.role):
                self.assertEqual(self.client.get(BASE).status_code, 403)
                self.assertEqual(self.client.get(f'{BASE}{reservation.id}/').status_code, 403)
                self.assertEqual(self.post(BASE, self.create_payload()).status_code, 403)
                for action in ('confirm', 'reject', 'cancel', 'pickup', 'return'):
                    response = self.post(f'{BASE}{reservation.id}/{action}/', {'reason': 'x'})
                    self.assertEqual(response.status_code, 403)
        reservation.refresh_from_db()
        self.assertEqual(reservation.status, Status.REQUESTED)
        self.assertEqual(Reservation.objects.count(), 1)

    def test_anonymous_gets_401(self):
        reservation = self.reserve(self.vessel, 10)
        self.assertEqual(self.client.get(BASE).status_code, 401)
        for action in ('confirm', 'pickup', 'return'):
            with self.subTest(action=action):
                self.assertEqual(self.post(f'{BASE}{reservation.id}/{action}/').status_code, 401)

    def test_staff_of_inactive_company_gets_403(self):
        reservation = self.reserve(self.vessel, 10, status=Status.CONFIRMED)
        Company.objects.filter(pk=self.company.pk).update(is_active=False)
        self.client.force_login(self.owner)
        self.assertEqual(self.client.get(BASE).status_code, 403)
        self.assertEqual(self.get_schedule(self.owner, 10, 12).status_code, 403)
        for action in ('pickup', 'return'):
            with self.subTest(action=action):
                self.assertEqual(self.post(f'{BASE}{reservation.id}/{action}/').status_code, 403)

    # --- confirm ---

    def test_confirm_sets_status_and_processed_by(self):
        reservation = self.reserve(self.vessel, 10)
        self.client.force_login(self.employee)
        response = self.post(f'{BASE}{reservation.id}/confirm/')
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()['status'], 'CONFIRMED')
        self.assertEqual(
            response.json()['processed_by'], {'first_name': 'Ana', 'last_name': 'Anić'}
        )
        reservation.refresh_from_db()
        self.assertEqual(reservation.status, Status.CONFIRMED)
        self.assertEqual(reservation.processed_by, self.employee)

    def test_second_employee_confirming_the_same_request_gets_409(self):
        reservation = self.reserve(self.vessel, 10)
        self.client.force_login(self.employee)
        self.assertEqual(self.post(f'{BASE}{reservation.id}/confirm/').status_code, 200)
        self.client.force_login(self.second_employee)
        response = self.post(f'{BASE}{reservation.id}/confirm/')
        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.json()['code'], 'invalid_status_transition')
        reservation.refresh_from_db()
        self.assertEqual(reservation.status, Status.CONFIRMED)
        self.assertEqual(reservation.processed_by, self.employee)

    def test_confirm_of_rejected_request_gets_409(self):
        reservation = self.reserve(self.vessel, 10, status=Status.REJECTED)
        self.client.force_login(self.employee)
        response = self.post(f'{BASE}{reservation.id}/confirm/')
        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.json()['code'], 'invalid_status_transition')

    # --- reject ---

    def test_reject_saves_reason(self):
        reservation = self.reserve(self.vessel, 10)
        self.client.force_login(self.employee)
        response = self.post(f'{BASE}{reservation.id}/reject/', {'reason': 'Plovilo je u servisu'})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()['status'], 'REJECTED')
        self.assertEqual(response.json()['status_note'], 'Plovilo je u servisu')
        reservation.refresh_from_db()
        self.assertEqual(reservation.status, Status.REJECTED)
        self.assertEqual(reservation.processed_by, self.employee)

    def test_reject_requires_reason(self):
        reservation = self.reserve(self.vessel, 10)
        self.client.force_login(self.employee)
        for payload in ({}, {'reason': ''}, {'reason': '   '}):
            with self.subTest(payload=payload):
                response = self.post(f'{BASE}{reservation.id}/reject/', payload)
                self.assertEqual(response.status_code, 400)
                self.assertIn('reason', response.json()['errors'])
        reservation.refresh_from_db()
        self.assertEqual(reservation.status, Status.REQUESTED)

    def test_reject_after_another_employee_confirmed_gets_409(self):
        reservation = self.reserve(self.vessel, 10)
        self.client.force_login(self.employee)
        self.assertEqual(self.post(f'{BASE}{reservation.id}/confirm/').status_code, 200)
        self.client.force_login(self.second_employee)
        response = self.post(f'{BASE}{reservation.id}/reject/', {'reason': 'Prekasno'})
        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.json()['code'], 'invalid_status_transition')
        reservation.refresh_from_db()
        self.assertEqual(reservation.status, Status.CONFIRMED)

    def test_overdue_unreturned_rental_precedes_future_bookings_on_both_lists(self):
        late = self.reserve(self.vessel, -7, status=Status.CONFIRMED, picked_up_at=timezone.now())
        for offset in range(1, 67, 3):
            self.reserve(self.vessel, offset, status=Status.CONFIRMED)
        self.client.force_login(self.owner)
        self.assertEqual(self.ids(self.client.get(BASE))[0], late.pk)
        self.client.force_login(self.customer)
        self.assertEqual(self.ids(self.client.get('/api/my-reservations/'))[0], late.pk)

    def test_customer_lookup_must_still_match_when_booking(self):
        self.client.force_login(self.employee)
        payload = self.create_payload()
        email = payload['customer_email']
        lookup = self.client.get('/api/company/customers/lookup/', {'email': email}).json()
        self.assertEqual(lookup['id'], payload['expected_customer_id'])
        User.objects.filter(pk=self.customer.pk).update(email='nova@example.com')
        User.objects.filter(pk=self.other_customer.pk).update(email=email)
        response = self.post(BASE, payload)
        self.assertEqual(response.status_code, 400)
        self.assertIn('customer_email', response.json()['errors'])
        del payload['expected_customer_id']
        self.assertEqual(self.post(BASE, payload).status_code, 400)
        self.assertFalse(Reservation.objects.exists())

    def test_staff_must_reopen_cancellation_after_confirmation(self):
        booking = self.reserve(self.vessel, 7)
        url = f'{BASE}{booking.pk}/'
        self.client.force_login(self.employee)
        old = self.client.get(url).json()['status']
        self.client.force_login(self.second_employee)
        self.assertEqual(self.post(url + 'confirm/').status_code, 200)
        self.client.force_login(self.employee)
        self.assertEqual(self.post(url + 'cancel/').status_code, 400)
        response = self.post(url + 'cancel/', {'expected_status': old})
        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.json()['current_status'], 'CONFIRMED')
        booking.refresh_from_db()
        self.assertEqual(booking.status, Status.CONFIRMED)
        self.assertEqual(
            self.post(url + 'cancel/', {'expected_status': 'CONFIRMED'}).status_code, 200
        )

    # --- cancel ---

    def test_staff_cancels_confirmed_reservation(self):
        reservation = self.reserve(self.vessel, 10, status=Status.CONFIRMED)
        self.client.force_login(self.owner)
        response = self.post(
            f'{BASE}{reservation.id}/cancel/',
            {'expected_status': 'CONFIRMED', 'reason': 'Kvar na plovilu'},
        )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()['status'], 'CANCELLED')
        self.assertEqual(response.json()['status_note'], 'Kvar na plovilu')

    def test_cancel_of_cancelled_reservation_gets_409(self):
        reservation = self.reserve(self.vessel, 10, status=Status.CANCELLED)
        self.client.force_login(self.owner)
        response = self.post(
            f'{BASE}{reservation.id}/cancel/', {'expected_status': 'CONFIRMED', 'reason': 'Opet'}
        )
        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.json()['code'], 'invalid_status_transition')

    def test_can_cancel_rules_for_staff(self):
        started = self.reserve(
            self.second_vessel, -3, nights=5, status=Status.CONFIRMED, picked_up_at=timezone.now()
        )
        cases = [
            (self.reserve(self.vessel, 5), True),
            (self.reserve(self.vessel, 15, status=Status.CONFIRMED), True),
            (self.reserve(self.vessel, 0, nights=1, status=Status.CONFIRMED), True),  # dan početka
            (started, False),  # preuzimanje je evidentirano
            (self.reserve(self.vessel, 25, status=Status.COMPLETED), False),
            (self.reserve(self.vessel, 35, status=Status.CANCELLED), False),
            (self.reserve(self.vessel, 45, status=Status.REJECTED), False),
        ]
        self.client.force_login(self.owner)
        for reservation, expected in cases:
            with self.subTest(status=reservation.status, start=reservation.start_date):
                body = self.client.get(f'{BASE}{reservation.id}/').json()
                self.assertEqual(body['can_cancel'], expected)

    def test_staff_can_cancel_on_start_day_without_reason(self):
        reservation = self.reserve(self.vessel, 0, nights=1, status=Status.CONFIRMED)
        self.client.force_login(self.employee)
        response = self.post(f'{BASE}{reservation.id}/cancel/', {'expected_status': 'CONFIRMED'})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()['status'], 'CANCELLED')
        self.assertEqual(response.json()['status_note'], '')

    def test_cancel_after_pickup_gets_409_and_changes_nothing(self):
        reservation = self.reserve(
            self.vessel, -1, nights=3, status=Status.CONFIRMED, picked_up_at=timezone.now()
        )
        self.client.force_login(self.employee)
        response = self.post(
            f'{BASE}{reservation.id}/cancel/',
            {'expected_status': 'CONFIRMED', 'reason': 'Prekasno'},
        )
        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.json()['code'], 'invalid_status_transition')
        reservation.refresh_from_db()
        self.assertEqual(reservation.status, Status.CONFIRMED)

    # --- pickup and return ---

    def test_future_rental_stays_booked_even_with_an_old_invalid_pickup(self):
        self.client.force_login(self.owner)
        reservation = self.reserve(self.vessel, 1, status=Status.CONFIRMED)
        url = f'{BASE}{reservation.id}/'
        self.assertEqual(self.post(url + 'pickup/').status_code, 409)
        reservation.refresh_from_db()
        self.assertIsNone(reservation.picked_up_at)
        reservation.picked_up_at = timezone.now()
        reservation.save()
        self.assertEqual(self.post(url + 'return/').status_code, 409)
        reservation.refresh_from_db()
        self.assertEqual(reservation.status, Status.CONFIRMED)
        self.assertIsNone(reservation.returned_at)

    def test_review_and_correct_legacy_pickup_without_releasing_either_rental(self):
        today = self.reserve(self.vessel, 0, nights=1, status=Status.CONFIRMED)
        at = timezone.now()
        future = self.reserve(self.vessel, 1, status=Status.CONFIRMED, picked_up_at=at)
        self.client.force_login(self.owner)
        pickup = f'{BASE}{today.pk}/pickup/'
        self.assertEqual(self.post(pickup).status_code, 409)
        report = StringIO()
        call_command('check_early_pickups', stdout=report)
        self.assertIn(f'ID={future.pk} ', report.getvalue())
        self.assertIn(at.isoformat(), report.getvalue())
        with self.assertRaises(CommandError):
            call_command(
                'check_early_pickups',
                clear=future.pk,
                expected_pickup=(at - timedelta(seconds=1)).isoformat(),
            )
        future.refresh_from_db()
        self.assertEqual(future.picked_up_at, at)
        call_command(
            'check_early_pickups',
            clear=future.pk,
            expected_pickup=at.isoformat(),
            stdout=StringIO(),
        )
        future.refresh_from_db()
        self.assertIsNone(future.picked_up_at)
        self.assertEqual(future.status, Status.CONFIRMED)
        self.assertEqual(self.post(pickup).status_code, 200)
        self.assertEqual(self.post(f'{BASE}{future.pk}/pickup/').status_code, 409)
        today.refresh_from_db()
        with self.assertRaises(CommandError):
            call_command(
                'check_early_pickups',
                clear=today.pk,
                expected_pickup=today.picked_up_at.isoformat(),
            )
        self.assertEqual(self.post(f'{BASE}{today.pk}/return/').status_code, 200)
        periods = self.client.get(f'/api/vessels/{self.vessel.pk}/busy-periods/').json()
        self.assertIn(
            {'start_date': future.start_date.isoformat(), 'end_date': future.end_date.isoformat()},
            periods,
        )

    def test_turnaround_requires_return_but_not_a_day_between_rentals(self):
        earlier = self.reserve(
            self.vessel, -2, status=Status.CONFIRMED, picked_up_at=timezone.now()
        )
        later = self.reserve(self.vessel, 0, status=Status.CONFIRMED)
        other = self.reserve(self.second_vessel, 0, status=Status.CONFIRMED)
        self.client.force_login(self.employee)
        self.assertEqual(self.post(f'{BASE}{later.id}/pickup/').status_code, 409)
        self.assertEqual(self.post(f'{BASE}{other.id}/pickup/').status_code, 200)
        self.client.force_login(self.owner)
        self.assertEqual(self.post(f'{BASE}{earlier.id}/return/').status_code, 200)
        self.assertEqual(self.post(f'{BASE}{later.id}/pickup/').status_code, 200)

    def test_pickup_time_is_set_by_server(self):
        reservation = self.reserve(self.vessel, 0, nights=3, status=Status.CONFIRMED)
        self.client.force_login(self.employee)
        before = timezone.now()
        response = self.post(
            f'{BASE}{reservation.id}/pickup/', {'picked_up_at': '2000-01-01T00:00:00Z'}
        )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()['status'], 'CONFIRMED')
        self.assertFalse(response.json()['can_cancel'])
        self.assertIsNotNone(response.json()['picked_up_at'])
        reservation.refresh_from_db()
        self.assertGreaterEqual(reservation.picked_up_at, before)

    def test_return_after_pickup_completes_reservation(self):
        reservation = self.reserve(self.vessel, -2, status=Status.CONFIRMED)
        self.client.force_login(self.owner)
        pickup = self.post(f'{BASE}{reservation.id}/pickup/')
        self.assertEqual(pickup.status_code, 200)
        before = timezone.now()
        response = self.post(
            f'{BASE}{reservation.id}/return/', {'returned_at': '2000-01-01T00:00:00Z'}
        )
        self.assertEqual(response.status_code, 200)
        body = response.json()
        self.assertEqual(body['status'], 'COMPLETED')
        self.assertEqual(body['picked_up_at'], pickup.json()['picked_up_at'])
        self.assertIsNotNone(body['returned_at'])
        reservation.refresh_from_db()
        self.assertEqual(reservation.status, Status.COMPLETED)
        self.assertGreaterEqual(reservation.returned_at, before)
        schedule = self.get_schedule(self.employee, -2, 0)
        self.assertEqual(self.schedule_pairs(schedule), [(self.day(0), 'return')])
        self.assertEqual(schedule.json()[0]['reservation']['returned_at'], body['returned_at'])

    def test_return_without_pickup_gets_409_and_changes_nothing(self):
        reservation = self.reserve(self.vessel, 0, nights=3, status=Status.CONFIRMED)
        self.client.force_login(self.employee)
        response = self.post(f'{BASE}{reservation.id}/return/')
        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.json()['code'], 'invalid_status_transition')
        reservation.refresh_from_db()
        self.assertEqual(reservation.status, Status.CONFIRMED)
        self.assertIsNone(reservation.returned_at)

    def test_second_pickup_gets_409_and_keeps_first_time(self):
        picked_up_at = timezone.now() - timedelta(hours=2)
        reservation = self.reserve(
            self.vessel, -1, nights=3, status=Status.CONFIRMED, picked_up_at=picked_up_at
        )
        self.client.force_login(self.employee)
        response = self.post(f'{BASE}{reservation.id}/pickup/')
        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.json()['code'], 'invalid_status_transition')
        reservation.refresh_from_db()
        self.assertEqual(reservation.picked_up_at, picked_up_at)

    def test_second_return_gets_409_and_keeps_status(self):
        now = timezone.now()
        reservation = self.reserve(
            self.vessel, -3, nights=3, status=Status.COMPLETED, picked_up_at=now, returned_at=now
        )
        self.client.force_login(self.employee)
        response = self.post(f'{BASE}{reservation.id}/return/')
        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.json()['code'], 'invalid_status_transition')
        reservation.refresh_from_db()
        self.assertEqual(reservation.status, Status.COMPLETED)
        self.assertEqual(reservation.returned_at, now)

    def test_pickup_of_unconfirmed_request_gets_409(self):
        reservation = self.reserve(self.vessel, 0, nights=3)
        self.client.force_login(self.employee)
        response = self.post(f'{BASE}{reservation.id}/pickup/')
        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.json()['code'], 'invalid_status_transition')
        reservation.refresh_from_db()
        self.assertIsNone(reservation.picked_up_at)

    # --- nova rezervacija ---

    def test_offer_errors_are_lists_of_messages(self):
        self.client.force_login(self.employee)
        data = self.create_payload()
        del data['expected_offer']['services'][0]['description']
        response = self.client.post(BASE, data, content_type='application/json')
        self.assertEqual(response.status_code, 400)
        errors = response.json()['errors']
        self.assertIn('expected_offer.services.0.description', errors)
        for messages in errors.values():
            self.assertIsInstance(messages, list)
            self.assertTrue(messages)
            self.assertTrue(all(isinstance(message, str) for message in messages))

    def test_employee_creates_confirmed_reservation_for_customer(self):
        self.client.force_login(self.employee)
        response = self.post(BASE, self.create_payload())
        self.assertEqual(response.status_code, 201)
        body = response.json()
        self.assertEqual(body['status'], 'CONFIRMED')
        self.assertEqual(body['total_price'], '750.00')  # 7 x 100 + 50
        self.assertEqual(body['customer']['email'], self.customer.email)
        self.assertEqual(body['processed_by'], {'first_name': 'Ana', 'last_name': 'Anić'})
        reservation = Reservation.objects.get(pk=body['id'])
        self.assertEqual(reservation.customer, self.customer)
        self.assertEqual(reservation.vessel.company, self.company)

    def test_created_reservation_appears_in_customers_reservations(self):
        self.client.force_login(self.employee)
        created = self.post(BASE, self.create_payload()).json()
        self.client.force_login(self.customer)
        body = self.client.get('/api/my-reservations/').json()
        self.assertEqual([item['id'] for item in body['results']], [created['id']])
        self.assertEqual(body['results'][0]['status'], 'CONFIRMED')

    def test_staff_must_review_price_and_terms_before_confirmation(self):
        self.client.force_login(self.owner)
        payload = self.create_payload()
        Vessel.objects.filter(pk=self.vessel.pk).update(daily_price='120.00')
        response = self.post(BASE, payload)
        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.json()['new_total'], '890.00')
        payload['expected_total'] = '890.00'
        self.assertEqual(self.post(BASE, payload).json()['code'], 'offer_changed')
        self.assertFalse(Reservation.objects.exists())
        self.assertFalse(SelectedService.objects.exists())
        payload['expected_offer']['daily_price'] = '120.00'
        self.assertEqual(self.post(BASE, payload).status_code, 201)

    def test_search_is_scoped_before_pagination(self):
        self.client.force_login(self.employee)
        other = self.reserve(self.other_vessel, 5)
        first = self.reserve(self.vessel, -10, status=Status.COMPLETED)
        last = self.reserve(self.vessel, 5, status=Status.CONFIRMED)
        self.assertEqual(self.ids(self.client.get(BASE, {'search': f'#{first.pk}'})), [first.pk])
        self.assertEqual(self.ids(self.client.get(BASE, {'search': other.pk})), [])
        self.assertEqual(
            self.ids(self.client.get(BASE, {'search': 'iva ivi'})), [last.pk, first.pk]
        )
        self.assertEqual(self.ids(self.client.get(BASE, {'search': '9' * 40})), [])

    def test_search_trims_input_and_matches_only_displayed_emails(self):
        self.client.force_login(self.employee)
        named = self.reserve(self.vessel, 4)
        unnamed = self.reserve(self.vessel, 10, customer=self.other_customer)
        self.reserve(self.other_vessel, 10, customer=self.other_customer)
        for value, expected in [
            (f'  #{named.pk}  ', [named.pk]),
            ('  iva  ', [named.pk]),
            ('   ', [named.pk, unnamed.pk]),
            (self.other_customer.email, [unnamed.pk]),
            (self.customer.email, []),
        ]:
            with self.subTest(value=value):
                self.assertEqual(self.ids(self.client.get(BASE, {'search': value})), expected)

    def test_staff_can_match_renamed_vessel_and_port_to_schedule(self):
        booking = self.reserve(self.vessel, 5, status=Status.CONFIRMED)
        Vessel.objects.filter(pk=self.vessel.pk).update(name='Maestral')
        Port.objects.filter(pk=self.port.pk).update(name='Nova luka')
        self.client.force_login(self.employee)
        data = self.client.get(f'{BASE}{booking.pk}/').json()
        self.assertEqual(data['vessel']['name'], 'Burin')
        self.assertEqual(data['vessel']['current_name'], 'Maestral')
        self.assertEqual(data['pickup_port']['name'], 'Split')
        self.assertEqual(data['pickup_port']['current_name'], 'Nova luka')

    def test_withdrawn_request_conflict_reports_the_actual_state(self):
        reservation = self.reserve(self.vessel, 7)
        self.client.force_login(self.customer)
        self.assertEqual(
            self.post(
                f'/api/my-reservations/{reservation.id}/cancel/', {'expected_status': 'REQUESTED'}
            ).status_code,
            200,
        )
        self.client.force_login(self.employee)
        for action in ['confirm', 'reject']:
            response = self.post(f'{BASE}{reservation.id}/{action}/', {'reason': 'Razlog'})
            self.assertEqual(response.status_code, 409)
            self.assertEqual(response.json()['current_status'], 'CANCELLED')
            self.assertTrue(response.json()['withdrawn'])

    def test_pending_count_is_company_scoped(self):
        pending = self.reserve(self.vessel, 7)
        self.reserve(self.other_vessel, 7)
        self.reserve(self.second_vessel, 7, status=Status.CONFIRMED)
        url = BASE + 'pending-count/'
        self.client.force_login(self.customer)
        self.assertEqual(self.client.get(url).status_code, 403)
        self.client.force_login(self.employee)
        self.assertEqual(self.client.get(url).json(), {'count': 1})
        self.assertEqual(self.post(f'{BASE}{pending.id}/confirm/').status_code, 200)
        self.assertEqual(self.client.get(url).json(), {'count': 0})

    def test_company_in_body_is_ignored(self):
        self.client.force_login(self.employee)
        response = self.post(BASE, self.create_payload(company=self.other_company.id))
        self.assertEqual(response.status_code, 201)
        reservation = Reservation.objects.get(pk=response.json()['id'])
        self.assertEqual(reservation.vessel.company, self.company)

    def test_other_companys_vessel_gets_400_on_vessel(self):
        self.client.force_login(self.employee)
        payload = self.create_payload(vessel=self.other_vessel.id, company=self.other_company.id)
        response = self.post(BASE, payload)
        self.assertEqual(response.status_code, 400)
        self.assertIn('vessel', response.json()['errors'])
        self.assertEqual(Reservation.objects.count(), 0)

    def test_unknown_or_inactive_customer_gets_400_on_customer_email(self):
        self.client.force_login(self.employee)
        response = self.post(BASE, self.create_payload(customer_email='nitko@example.com'))
        self.assertEqual(response.status_code, 400)
        self.assertIn('customer_email', response.json()['errors'])
        User.objects.filter(pk=self.customer.pk).update(is_active=False)
        response = self.post(BASE, self.create_payload())
        self.assertEqual(response.status_code, 400)
        self.assertIn('customer_email', response.json()['errors'])
        self.assertEqual(Reservation.objects.count(), 0)

    def test_account_that_is_not_a_customer_gets_400_with_message(self):
        self.client.force_login(self.employee)
        for user in (self.second_employee, self.other_owner, self.administrator):
            with self.subTest(role=user.role):
                response = self.post(BASE, self.create_payload(customer_email=user.email))
                self.assertEqual(response.status_code, 400)
                self.assertEqual(response.json()['errors']['customer_email'], [NOT_A_CUSTOMER])
        self.assertEqual(Reservation.objects.count(), 0)

    def test_taken_period_gets_409(self):
        self.client.force_login(self.employee)
        self.assertEqual(self.post(BASE, self.create_payload()).status_code, 201)
        response = self.post(
            BASE,
            self.create_payload(
                customer_email=self.other_customer.email,
                expected_customer_id=self.other_customer.pk,
            ),
        )
        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.json()['code'], 'period_unavailable')

    def test_invalid_data_gets_400_next_to_the_field(self):
        self.client.force_login(self.employee)
        response = self.post(BASE, self.create_payload(number_of_people=99))
        self.assertEqual(response.status_code, 400)
        self.assertIn('number_of_people', response.json()['errors'])
        response = self.post(BASE, self.create_payload(end_date=self.today.isoformat()))
        self.assertEqual(response.status_code, 400)
        self.assertIn('end_date', response.json()['errors'])
        payload = self.create_payload()
        del payload['customer_email']
        response = self.post(BASE, payload)
        self.assertEqual(response.status_code, 400)
        self.assertIn('customer_email', response.json()['errors'])

    # --- broj upita ---

    def test_number_of_queries_does_not_grow_with_reservations(self):
        self.client.force_login(self.owner)
        self.reserve(self.vessel, 10, status=Status.CONFIRMED, processed_by=self.employee)
        with CaptureQueriesContext(connection) as one:
            self.assertEqual(self.client.get(BASE).status_code, 200)
        for i in range(2, 11):
            reservation = self.reserve(
                self.vessel,
                i * 10,
                status=Status.CONFIRMED,
                customer=self.other_customer,
                processed_by=self.second_employee,
            )
            SelectedService.objects.create(
                reservation=reservation, service=self.service, price_at_booking='50.00'
            )
        with CaptureQueriesContext(connection) as many:
            response = self.client.get(BASE)
        self.assertEqual(response.json()['count'], 10)
        self.assertEqual(len(many), len(one))

    # --- schedule ---

    def day(self, offset):
        return str(self.today + timedelta(days=offset))

    def schedule_client(self, user):
        client = Client()
        client.force_login(user)
        return client

    def get_schedule(self, user, start_offset, end_offset):
        params = {'from': self.day(start_offset), 'to': self.day(end_offset)}
        return self.schedule_client(user).get(SCHEDULE, params)

    def schedule_pairs(self, response):
        return [(event['date'], event['type']) for event in response.json()]

    def test_event_has_the_shape_the_frontend_expects(self):
        reservation = self.reserve(self.vessel, 11, status=Status.CONFIRMED)
        response = self.get_schedule(self.employee, 10, 12)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(
            response.json(),
            [
                {
                    'date': self.day(11),
                    'type': 'pickup',
                    'reservation': {
                        'id': reservation.id,
                        'status': 'CONFIRMED',
                        'start_date': self.day(11),
                        'end_date': self.day(13),
                        'number_of_people': 2,
                        'picked_up_at': None,
                        'returned_at': None,
                        'vessel': {
                            'id': self.vessel.id,
                            'name': 'Burin',
                            'home_port': {'id': self.port.id, 'name': 'Split'},
                        },
                        'customer': {
                            'first_name': 'Iva',
                            'last_name': 'Ivić',
                            'email': 'korisnik-a@example.com',
                        },
                    },
                }
            ],
        )

    def test_reservation_inside_period_gives_pickup_and_return(self):
        reservation = self.reserve(self.vessel, 11, status=Status.CONFIRMED)
        response = self.get_schedule(self.employee, 10, 16)
        self.assertEqual(
            self.schedule_pairs(response), [(self.day(11), 'pickup'), (self.day(13), 'return')]
        )
        ids = {event['reservation']['id'] for event in response.json()}
        self.assertEqual(ids, {reservation.id})

    def test_same_day_return_and_next_pickup_keep_their_booked_ports(self):
        ending = self.reserve(self.vessel, 10, status=Status.CONFIRMED)
        new_port = Port.objects.create(name='Zadar', latitude='44.1194', longitude='15.2314')
        self.vessel.home_port = new_port
        self.vessel.save(update_fields=['home_port'])
        starting = self.reserve(self.vessel, 12, status=Status.CONFIRMED)

        response = self.get_schedule(self.employee, 12, 12)
        self.assertEqual(response.status_code, 200)
        self.assertCountEqual(
            [
                (
                    event['type'],
                    event['reservation']['id'],
                    event['reservation']['vessel']['home_port'],
                )
                for event in response.json()
            ],
            [
                ('return', ending.id, {'id': self.port.id, 'name': 'Split'}),
                ('pickup', starting.id, {'id': new_port.id, 'name': 'Zadar'}),
            ],
        )

    def test_started_before_period_has_only_return_event(self):
        reservation = self.reserve(
            self.vessel, 8, nights=3, status=Status.CONFIRMED, picked_up_at=timezone.now()
        )
        response = self.get_schedule(self.employee, 10, 16)
        self.assertEqual(self.schedule_pairs(response), [(self.day(11), 'return')])
        event = response.json()[0]
        self.assertEqual(event['reservation']['id'], reservation.id)
        self.assertIsNotNone(event['reservation']['picked_up_at'])

    def test_completed_reservation_has_only_return_event(self):
        now = timezone.now()
        reservation = self.reserve(
            self.vessel, 11, status=Status.COMPLETED, picked_up_at=now, returned_at=now
        )
        response = self.get_schedule(self.employee, 10, 16)
        self.assertEqual(self.schedule_pairs(response), [(self.day(13), 'return')])
        event = response.json()[0]
        self.assertEqual(event['reservation']['id'], reservation.id)
        self.assertEqual(event['reservation']['status'], 'COMPLETED')
        self.assertIsNotNone(event['reservation']['returned_at'])

    def test_unconfirmed_reservations_are_not_in_schedule(self):
        self.reserve(self.vessel, 10, nights=1, status=Status.REQUESTED)
        self.reserve(self.vessel, 12, nights=1, status=Status.REJECTED)
        self.reserve(self.vessel, 14, nights=1, status=Status.CANCELLED)
        response = self.get_schedule(self.employee, 9, 16)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), [])

    def test_boundary_days_are_included_and_neighbouring_days_are_not(self):
        # Insert in reverse order to check that the response is sorted by date.
        self.reserve(self.second_vessel, 17, nights=1, status=Status.CONFIRMED)
        self.reserve(self.second_vessel, 14, status=Status.CONFIRMED)
        self.reserve(self.vessel, 10, nights=1, status=Status.CONFIRMED)
        self.reserve(self.vessel, 8, nights=1, status=Status.CONFIRMED)
        response = self.get_schedule(self.employee, 10, 16)
        self.assertEqual(
            self.schedule_pairs(response),
            [
                (self.day(10), 'pickup'),
                (self.day(11), 'return'),
                (self.day(14), 'pickup'),
                (self.day(16), 'return'),
            ],
        )

    def test_schedule_contains_only_events_of_own_company(self):
        own = self.reserve(self.vessel, 11, status=Status.CONFIRMED)
        other = self.reserve(self.other_vessel, 11, status=Status.CONFIRMED)
        cases = [(self.employee, own), (self.owner, own), (self.other_owner, other)]
        for user, expected in cases:
            with self.subTest(user=user.username):
                response = self.get_schedule(user, 10, 16)
                ids = {event['reservation']['id'] for event in response.json()}
                self.assertEqual(ids, {expected.id})

    def test_invalid_period_gets_400_on_field_to(self):
        cases = {'početak nakon kraja': (12, 10), 'dulje od 31 dan': (10, 41)}
        for name, (start, end) in cases.items():
            with self.subTest(name):
                response = self.get_schedule(self.employee, start, end)
                self.assertEqual(response.status_code, 400)
                self.assertIn('to', response.json()['errors'])

    def test_period_of_31_days_is_allowed(self):
        self.assertEqual(self.get_schedule(self.employee, 10, 40).status_code, 200)

    def test_missing_or_malformed_dates_get_400(self):
        client = self.schedule_client(self.employee)
        for params in ({}, {'from': self.day(10)}, {'from': 'x', 'to': self.day(12)}):
            with self.subTest(params=params):
                self.assertEqual(client.get(SCHEDULE, params).status_code, 400)

    def test_schedule_is_only_for_company_staff(self):
        for user in (self.employee, self.owner):
            with self.subTest(user=user.username):
                self.assertEqual(self.get_schedule(user, 10, 16).status_code, 200)
        for user in (self.customer, self.administrator):
            with self.subTest(user=user.username):
                self.assertEqual(self.get_schedule(user, 10, 16).status_code, 403)

    def test_anonymous_schedule_gets_401(self):
        response = Client().get(SCHEDULE, {'from': self.day(10), 'to': self.day(16)})
        self.assertEqual(response.status_code, 401)

    def test_schedule_schema_has_only_the_two_required_date_parameters(self):
        operation = self.client.get('/api/schema/').data['paths'][SCHEDULE]['get']
        self.assertCountEqual(
            [
                (param['name'], param['required'], param['schema'].get('format'))
                for param in operation['parameters']
            ],
            [('from', True, 'date'), ('to', True, 'date')],
        )
        response = operation['responses']['200']['content']['application/json']
        self.assertEqual(response['schema']['type'], 'array')

    def test_full_schedule_is_unpaginated_with_constant_query_count(self):
        client = self.schedule_client(self.employee)
        params = {'from': self.day(10), 'to': self.day(20)}
        self.reserve(self.vessel, 11, status=Status.CONFIRMED)
        with CaptureQueriesContext(connection) as few:
            self.assertEqual(client.get(SCHEDULE, params).status_code, 200)
        # Include more than the default page of 20 events, with same-day handovers.
        for offset in range(10, 20):
            self.reserve(self.second_vessel, offset, nights=1, status=Status.CONFIRMED)
        with CaptureQueriesContext(connection) as many:
            response = client.get(SCHEDULE, params)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(len(response.json()), 22)
        self.assertEqual(len(many), len(few))


class ConcurrentCompanyReservationTests(TransactionTestCase):
    """Dva djelatnika istodobno obrađuju isti zahtjev: uspije jedan (UC-12, 3a)."""

    def setUp(self):
        company = make_company('Tvrtka A d.o.o.', '12345678903', 'a@example.com')
        port = Port.objects.create(name='Split', latitude='43.508133', longitude='16.440193')
        vessel = Vessel.objects.create(
            company=company,
            category=Category.objects.create(name='Jedrilica'),
            home_port=port,
            name='Burin',
            length_m='12.00',
            max_people=6,
            cabins=3,
            year_built=2015,
            daily_price='100.00',
        )
        self.employees = [
            make_user('djelatnik-a', User.Role.DJELATNIK, company),
            make_user('djelatnik-b', User.Role.DJELATNIK, company),
        ]
        start = timezone.localdate() + timedelta(days=10)
        self.reservation = Reservation.objects.create(
            customer=make_user('korisnik-a', User.Role.KORISNIK),
            vessel=vessel,
            pickup_port=port,
            start_date=start,
            end_date=start + timedelta(days=2),
            number_of_people=2,
            daily_price='100.00',
            total_price='200.00',
        )

    def run_concurrently(self, calls, reservation_ids=None):
        """Svaki poziv (djelatnik, radnja, tijelo) ide u svojoj dretvi s vlastitim klijentom."""
        barrier = threading.Barrier(len(calls))
        results = {}

        def send(employee, client, action, payload):
            reservation_id = (reservation_ids or {}).get(employee.pk, self.reservation.id)
            try:
                barrier.wait(timeout=10)
                response = client.post(
                    f'{BASE}{reservation_id}/{action}/',
                    payload,
                    content_type='application/json',
                )
                results[employee.pk] = (response.status_code, response.json().get('code'))
            except Exception as exc:  # noqa: BLE001 - reported in the assertion below
                results[employee.pk] = (None, repr(exc))
            finally:
                connection.close()  # each thread has its own connection

        threads = []
        for employee, action, payload in calls:
            client = Client()
            client.force_login(employee)
            threads.append(threading.Thread(target=send, args=(employee, client, action, payload)))
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join(timeout=30)
        return results

    def assert_exactly_one_succeeds(self, calls):
        results = self.run_concurrently(calls)
        winners = [pk for pk, result in results.items() if result[0] == 200]
        losers = [result for result in results.values() if result[0] != 200]
        self.assertEqual(len(winners), 1, results)
        self.assertEqual(losers, [(409, 'invalid_status_transition')])
        self.reservation.refresh_from_db()
        return winners[0]

    def assert_single_decision(self, calls):
        winner = self.assert_exactly_one_succeeds(calls)
        winning_action = {employee.pk: action for employee, action, _ in calls}[winner]
        expected = {'confirm': Status.CONFIRMED, 'reject': Status.REJECTED}[winning_action]
        self.assertEqual(self.reservation.status, expected)
        self.assertEqual(self.reservation.processed_by_id, winner)

    def test_confirm_and_reject_at_the_same_time(self):
        self.assert_single_decision(
            [
                (self.employees[0], 'confirm', {}),
                (self.employees[1], 'reject', {'reason': 'Plovilo je u servisu'}),
            ]
        )

    def test_two_confirmations_at_the_same_time(self):
        self.assert_single_decision(
            [
                (self.employees[0], 'confirm', {}),
                (self.employees[1], 'confirm', {}),
            ]
        )

    def test_concurrent_pickups_of_two_rentals_on_one_vessel(self):
        today = timezone.localdate()
        self.reservation.status = Status.CONFIRMED
        self.reservation.start_date = today - timedelta(days=2)
        self.reservation.end_date = today
        self.reservation.save()
        later = Reservation.objects.get(pk=self.reservation.pk)
        later.pk = None
        later.start_date = today
        later.end_date = today + timedelta(days=2)
        later.save()
        results = self.run_concurrently(
            [(user, 'pickup', {}) for user in self.employees],
            {self.employees[1].pk: later.pk},
        )
        self.assertCountEqual(results.values(), [(200, None), (409, 'invalid_status_transition')])
        self.assertEqual(Reservation.objects.filter(picked_up_at__isnull=False).count(), 1)

    def test_concurrent_pickups_and_returns_each_succeed_once(self):
        self.reservation.status = Status.CONFIRMED
        self.reservation.start_date = timezone.localdate()
        self.reservation.save(update_fields=['status', 'start_date'])

        self.assert_exactly_one_succeeds([(user, 'pickup', {}) for user in self.employees])
        self.assertEqual(self.reservation.status, Status.CONFIRMED)
        picked_up_at = self.reservation.picked_up_at
        self.assertIsNotNone(picked_up_at)
        self.assertIsNone(self.reservation.returned_at)

        self.assert_exactly_one_succeeds([(user, 'return', {}) for user in self.employees])
        self.assertEqual(self.reservation.status, Status.COMPLETED)
        self.assertEqual(self.reservation.picked_up_at, picked_up_at)
        self.assertIsNotNone(self.reservation.returned_at)
