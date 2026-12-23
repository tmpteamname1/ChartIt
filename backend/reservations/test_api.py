from datetime import timedelta
from decimal import Decimal

from django.db import connection
from django.test import TestCase
from django.test.utils import CaptureQueriesContext
from django.utils import timezone

from accounts.models import User
from companies.models import Company
from fleet.models import Category, Port, Service, Vessel

from .models import Reservation, SelectedService

Status = Reservation.Status


def make_user(username, role, company=None):
    return User.objects.create_user(
        username=username, email=f'{username}@example.com', role=role, company=company
    )


class CustomerApiTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.today = timezone.localdate()
        cls.company = Company.objects.create(
            name='Test d.o.o.',
            oib='12345678903',
            address='Riva 1',
            email='tvrtka@example.com',
            phone='021123456',
        )
        port = Port.objects.create(name='Split', latitude='43.508133', longitude='16.440193')
        category = Category.objects.create(name='Jedrilica')
        cls.vessel = Vessel.objects.create(
            company=cls.company,
            category=category,
            home_port=port,
            name='Burin',
            length_m='12.00',
            max_people=6,
            cabins=3,
            year_built=2015,
            daily_price='100.00',
        )
        cls.service = Service.objects.create(company=cls.company, name='Skiper', price='50.00')
        cls.customer = make_user('korisnik-a', User.Role.KORISNIK)
        cls.other_customer = make_user('korisnik-b', User.Role.KORISNIK)

    def reserve(self, customer, start_offset, nights=2, status=Status.REQUESTED):
        start = self.today + timedelta(days=start_offset)
        return Reservation.objects.create(
            customer=customer,
            vessel=self.vessel,
            pickup_port=self.vessel.home_port,
            start_date=start,
            end_date=start + timedelta(days=nights),
            number_of_people=2,
            status=status,
            daily_price='100.00',
            total_price=Decimal('100.00') * nights,
        )

    def payload(self, **overrides):
        start = self.today + timedelta(days=30)
        data = {
            'vessel': self.vessel.id,
            'start_date': start.isoformat(),
            'end_date': (start + timedelta(days=7)).isoformat(),
            'number_of_people': 4,
            'services': [self.service.id],
            'expected_total': '750.00',  # 7 x 100 + 50
        }
        data.update(overrides)
        return data

    def post_request(self, **overrides):
        return self.client.post(
            '/api/reservation-requests/',
            self.payload(**overrides),
            content_type='application/json',
        )

    # --- POST /api/reservation-requests/ ---

    def test_customer_creates_request_with_server_calculated_total(self):
        self.client.force_login(self.customer)
        response = self.post_request()
        self.assertEqual(response.status_code, 201)
        body = response.json()
        self.assertEqual(body['status'], 'REQUESTED')
        self.assertEqual(body['total_price'], '750.00')
        self.assertEqual(body['daily_price'], '100.00')
        self.assertEqual(body['pickup_port']['name'], 'Split')
        self.assertEqual(body['services'][0]['price_at_booking'], '50.00')
        self.assertEqual(Reservation.objects.get(pk=body['id']).customer, self.customer)

    def test_changed_total_returns_price_changed_and_saves_nothing(self):
        self.client.force_login(self.customer)
        response = self.post_request(expected_total='700.00')
        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.json()['code'], 'price_changed')
        self.assertEqual(response.json()['new_total'], '750.00')
        self.assertEqual(Reservation.objects.count(), 0)

    def test_taken_period_returns_period_unavailable(self):
        self.client.force_login(self.customer)
        self.assertEqual(self.post_request().status_code, 201)
        self.client.force_login(self.other_customer)
        response = self.post_request()
        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.json()['code'], 'period_unavailable')

    def test_invalid_data_returns_400_next_to_the_field(self):
        self.client.force_login(self.customer)
        response = self.post_request(number_of_people=99)
        self.assertEqual(response.status_code, 400)
        self.assertIn('number_of_people', response.json()['errors'])
        response = self.post_request(end_date=self.today.isoformat())
        self.assertEqual(response.status_code, 400)
        self.assertIn('end_date', response.json()['errors'])

    # --- uloge ---

    def test_other_roles_get_403_and_anonymous_gets_401(self):
        users = [
            make_user('djelatnik', User.Role.DJELATNIK, self.company),
            make_user('vlasnik', User.Role.VLASNIK, self.company),
            make_user('administrator', User.Role.ADMINISTRATOR),
        ]
        for user in users:
            self.client.force_login(user)
            with self.subTest(role=user.role):
                self.assertEqual(self.client.get('/api/my-reservations/').status_code, 403)
                self.assertEqual(self.post_request().status_code, 403)
        self.client.logout()
        self.assertEqual(self.client.get('/api/my-reservations/').status_code, 401)
        self.assertEqual(self.post_request().status_code, 401)

    # --- GET /api/my-reservations/ ---

    def test_list_shows_only_own_reservations_newest_first(self):
        first = self.reserve(self.customer, 10)
        second = self.reserve(self.customer, 20)
        self.reserve(self.other_customer, 40)
        self.client.force_login(self.customer)
        body = self.client.get('/api/my-reservations/').json()
        self.assertEqual(body['count'], 2)
        self.assertEqual([r['id'] for r in body['results']], [second.id, first.id])

    def test_status_filter(self):
        self.reserve(self.customer, 10)
        confirmed = self.reserve(self.customer, 20, status=Status.CONFIRMED)
        self.client.force_login(self.customer)
        body = self.client.get('/api/my-reservations/?status=CONFIRMED').json()
        self.assertEqual([r['id'] for r in body['results']], [confirmed.id])

    def test_detail_has_company_contact_and_services_even_if_company_inactive(self):
        reservation = self.reserve(self.customer, 10)
        SelectedService.objects.create(
            reservation=reservation, service=self.service, price_at_booking='50.00'
        )
        Company.objects.filter(pk=self.company.pk).update(is_active=False)  # 4.8
        self.client.force_login(self.customer)
        body = self.client.get(f'/api/my-reservations/{reservation.id}/').json()
        self.assertEqual(body['company']['email'], 'tvrtka@example.com')
        self.assertEqual(body['company']['phone'], '021123456')
        self.assertEqual(
            body['services'],
            [{'id': self.service.id, 'name': 'Skiper', 'price_at_booking': '50.00'}],
        )
        self.assertEqual(body['total_price'], '200.00')

    def test_other_customers_reservation_is_404(self):
        reservation = self.reserve(self.other_customer, 10)
        self.client.force_login(self.customer)
        self.assertEqual(
            self.client.get(f'/api/my-reservations/{reservation.id}/').status_code, 404
        )
        response = self.client.post(f'/api/my-reservations/{reservation.id}/cancel/')
        self.assertEqual(response.status_code, 404)
        reservation.refresh_from_db()
        self.assertEqual(reservation.status, Status.REQUESTED)

    def test_number_of_queries_does_not_grow_with_reservations(self):
        self.client.force_login(self.customer)
        self.reserve(self.customer, 10)
        with CaptureQueriesContext(connection) as one:
            self.client.get('/api/my-reservations/')
        for i in range(2, 11):
            reservation = self.reserve(self.customer, i * 10)
            SelectedService.objects.create(
                reservation=reservation, service=self.service, price_at_booking='50.00'
            )
        with CaptureQueriesContext(connection) as many:
            self.client.get('/api/my-reservations/')
        self.assertEqual(len(many), len(one))

    # --- can_cancel ---

    def test_can_cancel_rules(self):
        cases = [
            (self.reserve(self.customer, 5), True),  # budući zahtjev
            (self.reserve(self.customer, 15, status=Status.CONFIRMED), True),
            (self.reserve(self.customer, 1), True),  # sutra: dan prije početka
            (self.reserve(self.customer, 0, nights=1), False),  # na dan početka
            (self.reserve(self.customer, 25, status=Status.COMPLETED), False),
            (self.reserve(self.customer, 35, status=Status.CANCELLED), False),
            (self.reserve(self.customer, 45, status=Status.REJECTED), False),
        ]
        self.client.force_login(self.customer)
        for reservation, expected in cases:
            with self.subTest(status=reservation.status, start=reservation.start_date):
                body = self.client.get(f'/api/my-reservations/{reservation.id}/').json()
                self.assertEqual(body['can_cancel'], expected)

    # --- POST /api/my-reservations/<id>/cancel/ ---

    def test_customer_cancels_own_reservation(self):
        reservation = self.reserve(self.customer, 10)
        self.client.force_login(self.customer)
        response = self.client.post(
            f'/api/my-reservations/{reservation.id}/cancel/',
            {'reason': 'Promjena plana'},
            content_type='application/json',
        )
        self.assertEqual(response.status_code, 200)
        body = response.json()
        self.assertEqual(body['status'], 'CANCELLED')
        self.assertEqual(body['status_note'], 'Promjena plana')
        self.assertFalse(body['can_cancel'])

    def test_cancel_on_start_day_is_rejected_with_message(self):
        reservation = self.reserve(self.customer, 0, nights=1)
        self.client.force_login(self.customer)
        response = self.client.post(f'/api/my-reservations/{reservation.id}/cancel/')
        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.json()['code'], 'invalid_status_transition')
        self.assertEqual(
            response.json()['detail'],
            'Najam je već počeo. Za otkazivanje se obratite tvrtki.',
        )
        reservation.refresh_from_db()
        self.assertEqual(reservation.status, Status.REQUESTED)
