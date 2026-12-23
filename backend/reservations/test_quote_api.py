from datetime import timedelta

from django.test import TestCase, TransactionTestCase
from django.utils import timezone

from accounts.models import User
from companies.models import Company
from fleet.models import Category, Port, Service, Unavailability, Vessel

from .domain import RentalPeriod
from .models import Reservation
from .services import CUSTOMER_NOT_REGISTERED_ERROR, NOT_A_CUSTOMER_ERROR, default_service

QUOTE_URL = '/api/reservation-quotes/'
LOOKUP_URL = '/api/company/customers/lookup/'


def make_company(name, oib):
    return Company.objects.create(
        name=name, oib=oib, address='Riva 1', email='tvrtka@example.com', phone='021123456'
    )


def make_user(username, role=User.Role.KORISNIK, company=None, **extra):
    return User.objects.create_user(
        username=username,
        email=f'{username}@example.com',
        role=role,
        company=company,
        **extra,
    )


class QuoteApiTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.company = make_company('Test d.o.o.', '12345678903')
        cls.port = Port.objects.create(name='Split', latitude='43.508133', longitude='16.440193')
        cls.vessel = Vessel.objects.create(
            company=cls.company,
            category=Category.objects.create(name='Jedrilica'),
            home_port=cls.port,
            name='Burin',
            length_m='12.00',
            max_people=6,
            cabins=3,
            year_built=2015,
            daily_price='150.00',
        )
        cls.skipper = Service.objects.create(company=cls.company, name='Skiper', price='100.00')
        cls.cleaning = Service.objects.create(company=cls.company, name='Čišćenje', price='20.00')
        cls.customer = make_user('ana')

    def setUp(self):
        self.start = timezone.localdate() + timedelta(days=30)
        self.end = self.start + timedelta(days=7)

    def quote(self, **overrides):
        params = {
            'vessel': self.vessel.pk,
            'start_date': self.start.isoformat(),
            'end_date': self.end.isoformat(),
            'services': f'{self.skipper.pk},{self.cleaning.pk}',
        }
        params.update(overrides)
        return self.client.get(QUOTE_URL, params)

    def test_anonymous_gets_quote_and_nothing_is_saved(self):
        response = self.quote()
        self.assertEqual(response.status_code, 200)
        self.assertEqual(
            response.json(),
            {
                'available': True,
                'days': 7,
                'daily_price': '150.00',
                'services_total': '120.00',
                'total': '1170.00',
            },
        )
        self.assertEqual(Reservation.objects.count(), 0)

    def test_quote_without_services(self):
        body = self.quote(services='').json()
        self.assertEqual((body['services_total'], body['total']), ('0.00', '1050.00'))

    def test_quoted_total_equals_saved_total(self):
        body = self.quote().json()
        # price_changed would be raised if the two calculations differed
        reservation = default_service().create_request(
            customer=self.customer,
            vessel_id=self.vessel.pk,
            period=RentalPeriod(self.start, self.end),
            number_of_people=4,
            service_ids=[self.skipper.pk, self.cleaning.pk],
            expected_total=body['total'],
        )
        reservation.refresh_from_db()
        self.assertEqual(f'{reservation.total_price:.2f}', body['total'])
        self.assertEqual(f'{reservation.daily_price:.2f}', body['daily_price'])

    def test_overlap_with_active_reservation_is_unavailable_but_priced(self):
        reservation = Reservation.objects.create(
            customer=self.customer,
            vessel=self.vessel,
            pickup_port=self.port,
            start_date=self.start,
            end_date=self.end,
            number_of_people=2,
            daily_price='150.00',
            total_price='1050.00',
        )
        for status in (Reservation.Status.REQUESTED, Reservation.Status.CONFIRMED):
            with self.subTest(status=status):
                Reservation.objects.filter(pk=reservation.pk).update(status=status)
                body = self.quote().json()
                self.assertFalse(body['available'])
                self.assertEqual(body['total'], '1170.00')
        Reservation.objects.filter(pk=reservation.pk).update(status=Reservation.Status.CANCELLED)
        self.assertTrue(self.quote().json()['available'])

    def test_overlap_with_unavailability_is_unavailable(self):
        Unavailability.objects.create(
            vessel=self.vessel,
            start_date=self.start + timedelta(days=2),
            end_date=self.start + timedelta(days=3),
        )
        body = self.quote().json()
        self.assertFalse(body['available'])
        self.assertEqual(body['total'], '1170.00')

    def test_inactive_vessel_or_company_is_404(self):
        self.assertEqual(self.quote(vessel=999999).status_code, 404)
        Company.objects.filter(pk=self.company.pk).update(is_active=False)
        self.assertEqual(self.quote().status_code, 404)
        Company.objects.filter(pk=self.company.pk).update(is_active=True)
        Vessel.objects.filter(pk=self.vessel.pk).update(is_active=False)
        self.assertEqual(self.quote().status_code, 404)

    def test_invalid_input_is_400_next_to_the_field(self):
        other = Service.objects.create(
            company=make_company('Druga d.o.o.', '00000000001'), name='Tuđa', price='1.00'
        )
        inactive = Service.objects.create(
            company=self.company, name='Stara', price='1.00', is_active=False
        )
        yesterday = timezone.localdate() - timedelta(days=1)
        cases = [
            ('start_date', {'start_date': 'abc'}),
            ('start_date', {'start_date': yesterday.isoformat()}),
            ('end_date', {'end_date': self.start.isoformat()}),
            ('services', {'services': str(other.pk)}),
            ('services', {'services': str(inactive.pk)}),
            ('services', {'services': '3,x'}),
            ('services', {'services': '9' * 30}),
            ('vessel', {'vessel': '9' * 30}),
        ]
        for field, overrides in cases:
            with self.subTest(overrides=overrides):
                response = self.quote(**overrides)
                self.assertEqual(response.status_code, 400)
                self.assertIn(field, response.json()['errors'])


class CustomerLookupApiTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.company = make_company('Test d.o.o.', '12345678903')
        cls.employee = make_user('djelatnik', User.Role.DJELATNIK, cls.company)
        cls.owner = make_user('vlasnik', User.Role.VLASNIK, cls.company)
        cls.customer = make_user('ana', first_name='Ana', last_name='Kovač')
        make_user('neaktivan', is_active=False)

    def lookup(self, email):
        return self.client.get(LOOKUP_URL, {'email': email})

    def assert_email_error(self, email, message):
        response = self.lookup(email)
        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.json()['errors'], {'email': [message]})

    def test_staff_finds_customer_case_insensitively(self):
        for user in (self.employee, self.owner):
            with self.subTest(role=user.role):
                self.client.force_login(user)
                response = self.lookup('ANA@Example.com')
                self.assertEqual(response.status_code, 200)
                self.assertEqual(
                    response.json(),
                    {
                        'id': self.customer.pk,
                        'first_name': 'Ana',
                        'last_name': 'Kovač',
                        'email': 'ana@example.com',
                    },
                )

    def test_unknown_or_inactive_account(self):
        self.client.force_login(self.employee)
        for email in ('nitko@example.com', 'neaktivan@example.com', 'an@example.com'):
            with self.subTest(email=email):
                self.assert_email_error(email, CUSTOMER_NOT_REGISTERED_ERROR)

    def test_other_role(self):
        self.client.force_login(self.employee)
        self.assert_email_error('vlasnik@example.com', NOT_A_CUSTOMER_ERROR)
        self.assert_email_error('djelatnik@example.com', NOT_A_CUSTOMER_ERROR)

    def test_anonymous_401_customer_403(self):
        self.assertEqual(self.lookup('ana@example.com').status_code, 401)
        self.client.force_login(self.customer)
        self.assertEqual(self.lookup('ana@example.com').status_code, 403)

    def test_inactive_company_403(self):
        Company.objects.filter(pk=self.company.pk).update(is_active=False)
        self.client.force_login(self.employee)
        self.assertEqual(self.lookup('ana@example.com').status_code, 403)


class QuoteOutsideTransactionTests(TransactionTestCase):
    """TestCase wraps every test in a transaction, which hides row locks taken without one."""

    def test_quote_with_services(self):
        company = make_company('Test d.o.o.', '12345678903')
        vessel = Vessel.objects.create(
            company=company,
            category=Category.objects.create(name='Jedrilica'),
            home_port=Port.objects.create(name='Split', latitude='43.5', longitude='16.4'),
            name='Burin',
            length_m='12.00',
            max_people=6,
            cabins=3,
            year_built=2015,
            daily_price='150.00',
        )
        skipper = Service.objects.create(company=company, name='Skiper', price='100.00')
        start = timezone.localdate() + timedelta(days=30)

        response = self.client.get(
            QUOTE_URL,
            {
                'vessel': vessel.pk,
                'start_date': start.isoformat(),
                'end_date': (start + timedelta(days=7)).isoformat(),
                'services': str(skipper.pk),
            },
        )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()['total'], '1150.00')
