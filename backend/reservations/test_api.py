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
            'expected_customer_id': self.customer.pk,
            'expected_offer': {
                'vessel_name': 'Burin',
                'pickup_port': self.vessel.home_port_id,
                'port_name': 'Split',
                'daily_price': '100.00',
                'services': [
                    {'id': self.service.id, 'name': 'Skiper', 'description': '', 'price': '50.00'}
                ],
            },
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

    def test_offer_errors_are_lists_of_messages(self):
        self.client.force_login(self.customer)
        data = self.payload()
        del data['expected_offer']['services'][0]['description']
        response = self.post_request(**data)
        self.assertEqual(response.status_code, 400)
        errors = response.json()['errors']
        self.assertIn('expected_offer.services.0.description', errors)
        for messages in errors.values():
            self.assertIsInstance(messages, list)
            self.assertTrue(messages)
            self.assertTrue(all(isinstance(message, str) for message in messages))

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

    def test_request_requires_the_account_that_reviewed_it(self):
        self.client.force_login(self.other_customer)
        data = self.payload()
        del data['expected_customer_id']
        missing = self.client.post(
            '/api/reservation-requests/', data, content_type='application/json'
        )
        self.assertEqual(missing.status_code, 400)
        self.assertIn('expected_customer_id', missing.json()['errors'])
        stale = self.post_request()
        self.assertEqual(stale.status_code, 409)
        self.assertEqual(stale.json()['code'], 'account_changed')
        self.assertFalse(Reservation.objects.exists())
        self.assertFalse(SelectedService.objects.exists())
        fresh = self.post_request(expected_customer_id=self.other_customer.pk)
        self.assertEqual(fresh.status_code, 201)
        self.assertEqual(Reservation.objects.get().customer, self.other_customer)

    def test_changed_total_returns_price_changed_and_saves_nothing(self):
        self.client.force_login(self.customer)
        response = self.post_request(expected_total='700.00')
        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.json()['code'], 'price_changed')
        self.assertEqual(response.json()['new_total'], '750.00')
        self.assertEqual(Reservation.objects.count(), 0)

    def test_changed_offer_is_rejected_even_at_same_total(self):
        self.client.force_login(self.customer)
        other = Port.objects.create(name='Pula', latitude='44.86', longitude='13.84')
        for change in [{'home_port': other}, {'name': 'Maestral'}, {'daily_price': '101.00'}]:
            with self.subTest(change=change):
                Vessel.objects.filter(pk=self.vessel.pk).update(**change)
                if 'daily_price' in change:
                    Service.objects.filter(pk=self.service.pk).update(price='43.00')
                response = self.post_request()
                self.assertEqual(response.status_code, 409)
                self.assertEqual(response.json()['code'], 'offer_changed')
                self.vessel.save()
                self.service.save()
        for change in [{'name': 'Ručnici'}, {'description': 'Druga usluga'}]:
            Service.objects.filter(pk=self.service.pk).update(**change)
            self.assertEqual(self.post_request().json()['code'], 'offer_changed')
            self.service.save()
        self.assertFalse(Reservation.objects.exists())
        self.assertFalse(SelectedService.objects.exists())
        self.assertEqual(self.post_request(expected_offer=None).status_code, 400)

    def test_renamed_catalogue_does_not_change_history(self):
        self.client.force_login(self.customer)
        booking = self.post_request().json()
        Vessel.objects.filter(pk=self.vessel.pk).update(name='Novo ime')
        Port.objects.filter(pk=self.vessel.home_port_id).update(name='Druga luka')
        Service.objects.filter(pk=self.service.pk).update(name='Novo', price='99.00')
        saved = self.client.get(f'/api/my-reservations/{booking["id"]}/').json()
        self.assertEqual(saved['vessel']['name'], 'Burin')
        self.assertEqual(saved['vessel']['current_name'], 'Novo ime')
        self.assertEqual(saved['pickup_port'], booking['pickup_port'])
        self.assertEqual(saved['services'], booking['services'])
        self.assertEqual(saved['total_price'], booking['total_price'])

    def test_today_precedes_next_and_past(self):
        past = self.reserve(self.customer, -8, status=Status.COMPLETED)
        future = self.reserve(self.customer, 8)
        now = self.reserve(self.customer, -1, status=Status.CONFIRMED)
        self.client.force_login(self.customer)
        data = self.client.get('/api/my-reservations/').json()
        self.assertEqual([r['id'] for r in data['results']], [now.pk, future.pk, past.pk])

    def test_taken_period_returns_period_unavailable(self):
        self.client.force_login(self.customer)
        self.assertEqual(self.post_request().status_code, 201)
        self.client.force_login(self.other_customer)
        response = self.post_request(expected_customer_id=self.other_customer.pk)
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

    def test_list_shows_only_own_reservations_next_first(self):
        first = self.reserve(self.customer, 10)
        second = self.reserve(self.customer, 20)
        self.reserve(self.other_customer, 40)
        self.client.force_login(self.customer)
        body = self.client.get('/api/my-reservations/').json()
        self.assertEqual(body['count'], 2)
        self.assertEqual([r['id'] for r in body['results']], [first.id, second.id])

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
            {'reason': 'Promjena plana', 'expected_status': 'REQUESTED'},
            content_type='application/json',
        )
        self.assertEqual(response.status_code, 200)
        body = response.json()
        self.assertEqual(body['status'], 'CANCELLED')
        self.assertEqual(body['status_note'], 'Promjena plana')
        self.assertFalse(body['can_cancel'])

    def test_withdrawal_cannot_cancel_a_confirmed_reservation(self):
        reservation = self.reserve(self.customer, 10, status=Status.CONFIRMED)
        self.client.force_login(self.customer)
        url = f'/api/my-reservations/{reservation.id}/cancel/'
        for payload in [{}, {'expected_status': 'CANCELLED'}]:
            self.assertEqual(
                self.client.post(url, payload, content_type='application/json').status_code, 400
            )
        response = self.client.post(
            url, {'expected_status': 'REQUESTED'}, content_type='application/json'
        )
        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.json()['current_status'], 'CONFIRMED')
        reservation.refresh_from_db()
        self.assertEqual(reservation.status, Status.CONFIRMED)
        self.assertFalse(reservation.withdrawn)
        response = self.client.post(
            url, {'expected_status': 'CONFIRMED'}, content_type='application/json'
        )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()['status'], 'CANCELLED')
        self.assertFalse(response.json()['withdrawn'])

    def test_cancel_on_start_day_is_rejected_with_message(self):
        reservation = self.reserve(self.customer, 0, nights=1)
        self.client.force_login(self.customer)
        response = self.client.post(
            f'/api/my-reservations/{reservation.id}/cancel/',
            {'expected_status': 'REQUESTED'},
            content_type='application/json',
        )
        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.json()['code'], 'invalid_status_transition')
        self.assertEqual(
            response.json()['detail'],
            'Počelo je ugovoreno razdoblje. Za otkaz se obratite tvrtki.',
        )
        reservation.refresh_from_db()
        self.assertEqual(reservation.status, Status.REQUESTED)
