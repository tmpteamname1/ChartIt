import csv
from contextlib import closing
from datetime import date
from io import StringIO

from django.db import connection
from django.test import TestCase, TransactionTestCase
from rest_framework.test import APIClient

from accounts.models import User
from companies.models import Company
from fleet.models import Category, Port, Service, Vessel

from .models import Reservation, SelectedService
from .statistics import company_statistics
from .test_api import make_user

Status = Reservation.Status
URL = '/api/company/statistics/'
EXPORT = URL + 'export/'
PERIOD = {'from': '2027-06-10', 'to': '2027-06-14'}


class StatisticsFixtures:
    @classmethod
    def setUpTestData(cls):
        cls.company = Company.objects.create(name='A', oib='12345678903', email='a@example.com')
        cls.other = Company.objects.create(name='B', oib='98765432106', email='b@example.com')
        cls.owner = make_user('owner', User.Role.VLASNIK, cls.company)
        cls.customer = make_user('customer', User.Role.KORISNIK)
        cls.port = Port.objects.create(name='Split', latitude=43, longitude=16)
        cls.category = Category.objects.create(name='Jedrilica')
        cls.boat = cls.vessel(cls.company, 'Burin')
        cls.service = Service.objects.create(company=cls.company, name='Čišćenje; "plus"', price=5)

    @classmethod
    def vessel(cls, company, name, **kwargs):
        return Vessel.objects.create(
            company=company,
            name=name,
            category=cls.category,
            home_port=cls.port,
            length_m=10,
            max_people=5,
            cabins=2,
            year_built=2020,
            daily_price=100,
            **kwargs,
        )

    def setUp(self):
        self.client.force_login(self.owner)

    def reserve(self, start, end, status=Status.CONFIRMED, vessel=None):
        return Reservation.objects.create(
            customer=self.customer,
            vessel=vessel or self.boat,
            pickup_port=self.port,
            start_date=date(2027, 6, start),
            end_date=date(2027, 6, end),
            status=status,
            daily_price=100,
            total_price='105.25',
            number_of_people=1,
        )


class StatisticsTests(StatisticsFixtures, TestCase):
    def test_company_status_price_and_period_boundaries(self):
        second = self.vessel(self.company, 'Jugo')
        self.vessel(self.company, 'Maestral', is_active=False)
        self.reserve(8, 11)
        self.reserve(11, 13, Status.COMPLETED)
        self.reserve(14, 17)
        self.reserve(10, 15, vessel=self.vessel(self.other, 'Bura'))
        for status in (Status.REJECTED, Status.CANCELLED, Status.REQUESTED):
            self.reserve(10, 15, status, second)
        self.boat.daily_price = 999
        self.boat.save()
        # 1 + 2 + 1 dan od 10. U prihod ulaze samo dva najma započeta u razdoblju.
        self.assertEqual(
            self.client.get(URL, {**PERIOD, 'company': self.other.pk}).json(),
            {
                **PERIOD,
                'active_vessels': 2,
                'occupied_days': 4,
                'period_days': 5,
                'occupancy_percent': 40,
                'reservation_count': 2,
                'revenue': '210.50',
                'categories': [{'name': 'Jedrilica', 'count': 2}],
                'services': [],
            },
        )

    def test_deactivated_vessel_keeps_history_but_does_not_affect_occupancy(self):
        retired = self.vessel(self.company, 'Maestral', is_active=False)
        booking = self.reserve(10, 15, Status.COMPLETED, retired)
        SelectedService.objects.create(
            reservation=booking, service=self.service, price_at_booking=5
        )
        self.reserve(10, 12, Status.COMPLETED)
        report = self.client.get(URL, PERIOD).json()
        self.assertEqual(report['occupancy_percent'], 40)
        self.assertEqual(report['reservation_count'], 2)
        self.assertEqual(report['revenue'], '210.50')
        self.assertEqual(report['categories'], [{'name': 'Jedrilica', 'count': 2}])
        self.assertEqual(report['services'], [{'name': self.service.name, 'count': 1}])
        rows = self.csv_rows()
        self.assertEqual(
            rows[1:4],
            [
                ['Zauzetost plovila (%)', '40'],
                ['Početci najma', '2'],
                ['Ugovorena vrijednost (EUR)', '210,50'],
            ],
        )
        self.boat.is_active = False
        self.boat.save()
        self.assertEqual(
            self.client.get(URL, PERIOD).json(),
            {**report, 'occupancy_percent': 0, 'active_vessels': 0, 'occupied_days': 0},
        )

    def test_separate_services_with_identical_names(self):
        second = Service.objects.create(company=self.company, name=self.service.name, price=15)
        first_booking = self.reserve(10, 11)
        second_booking = self.reserve(11, 12)
        for booking, service in [
            (first_booking, self.service),
            (first_booking, second),
            (second_booking, second),
        ]:
            SelectedService.objects.create(
                reservation=booking, service=service, price_at_booking=service.price
            )
        report = self.client.get(URL, PERIOD).json()
        self.assertEqual(
            report['services'],
            [
                {'name': self.service.name, 'count': 2},
                {'name': self.service.name, 'count': 1},
            ],
        )
        self.assertEqual(self.csv_rows()[6:8], [[self.service.name, '2'], [self.service.name, '1']])

    def csv_rows(self):
        response = self.client.get(EXPORT, PERIOD)
        return list(csv.reader(StringIO(response.content.decode('utf-8-sig')), delimiter=';'))

    def test_csv_matches_json(self):
        extra = Service.objects.create(company=self.company, name='=1+2', price=1)
        for day in (10, 12):
            booking = self.reserve(day, day + 1)
            SelectedService.objects.create(
                reservation=booking, service=self.service, price_at_booking=5
            )
        SelectedService.objects.create(reservation=booking, service=extra, price_at_booking=1)
        report = self.client.get(URL, PERIOD).json()
        self.assertEqual(
            report['services'],
            [{'name': self.service.name, 'count': 2}, {'name': extra.name, 'count': 1}],
        )
        response = self.client.get(EXPORT, PERIOD, HTTP_ACCEPT='text/csv')
        self.assertEqual(response['Content-Type'], 'text/csv; charset=utf-8')
        self.assertEqual(
            response['Content-Disposition'],
            'attachment; filename="statistika-2027-06-10-2027-06-14.csv"',
        )
        self.assertTrue(response.content.startswith(b'\xef\xbb\xbf'))
        rows = list(csv.reader(StringIO(response.content.decode('utf-8-sig')), delimiter=';'))
        self.assertEqual(
            rows[:11],
            [
                ['Pokazatelj', 'Vrijednost'],
                ['Zauzetost plovila (%)', str(report['occupancy_percent'])],
                ['Početci najma', str(report['reservation_count'])],
                ['Ugovorena vrijednost (EUR)', report['revenue'].replace('.', ',')],
                [],
                ['Usluga', 'Broj odabira'],
                [self.service.name, '2'],
                ["'=1+2", '1'],
                [],
                ['Kategorija', 'Broj rezervacija'],
                ['Jedrilica', '2'],
            ],
        )

    def test_week_inside_rental_explains_occupancy_in_both_formats(self):
        for i in range(5):
            self.vessel(self.company, f'Brod {i}')
        self.reserve(8, 20)
        self.company.name = ' =Brodska tvrtka'
        self.company.save()
        week = {**PERIOD, 'to': '2027-06-16'}
        report = self.client.get(URL, week).json()
        self.assertEqual(report['reservation_count'], 0)
        self.assertEqual(report['occupancy_percent'], 17)
        self.assertEqual(report['occupied_days'], 7)
        response = self.client.get(EXPORT, week)
        rows = list(csv.reader(StringIO(response.content.decode('utf-8-sig')), delimiter=';'))
        self.assertIn(['Tvrtka', "' =Brodska tvrtka"], rows)
        self.assertIn(['Od', week['from']], rows)
        self.assertIn(['Do (uključivo)', week['to']], rows)
        self.assertIn(['Zauzeti dani plovila', '7'], rows)
        self.assertIn(['Ukupni dani plovila', '42'], rows)
        self.assertIn(['Početci najma', '0'], rows)

    def test_empty_and_no_active_vessels(self):
        self.reserve(8, 10)
        self.reserve(15, 16)
        Vessel.objects.update(is_active=False)
        self.assertEqual(
            self.client.get(URL, PERIOD).json(),
            {
                **PERIOD,
                'active_vessels': 0,
                'occupied_days': 0,
                'period_days': 5,
                'occupancy_percent': 0,
                'reservation_count': 0,
                'revenue': '0.00',
                'categories': [],
                'services': [],
            },
        )

    def test_query_count_and_full_overlap(self):
        def report():
            with self.assertNumQueries(1):
                return company_statistics(self.company, date(2027, 6, 10), date(2027, 6, 14))

        report()
        self.reserve(9, 16)
        for day in range(10, 15):
            self.reserve(day, day + 1, vessel=self.vessel(self.company, f'Brod {day}'))
        self.assertEqual(report()['occupancy_percent'], 33)

    def test_overlapping_rentals_count_each_day_once_per_vessel(self):
        self.reserve(10, 15, Status.COMPLETED)
        self.reserve(12, 15)
        report = self.client.get(URL, PERIOD).json()
        self.assertEqual(report['occupancy_percent'], 100)
        self.assertEqual(report['reservation_count'], 2)
        self.assertEqual(report['revenue'], '210.50')
        # Drugo plovilo ima dva odvojena najma. Unutar razdoblja zauzeto je 5 + 2 dana.
        second = self.vessel(self.company, 'Jugo')
        self.reserve(8, 11, Status.COMPLETED, second)
        self.reserve(14, 17, Status.COMPLETED, second)
        self.assertEqual(self.client.get(URL, PERIOD).json()['occupancy_percent'], 70)
        self.assertEqual(self.csv_rows()[1], ['Zauzetost plovila (%)', '70'])

    def test_deactivated_service_keeps_historical_selections(self):
        booking = self.reserve(10, 11, Status.COMPLETED)
        SelectedService.objects.create(
            reservation=booking, service=self.service, price_at_booking=5
        )
        self.service.is_active = False
        self.service.save()
        self.assertEqual(
            self.client.get(URL, PERIOD).json()['services'],
            [{'name': self.service.name, 'count': 1}],
        )
        self.assertEqual(self.csv_rows()[6], [self.service.name, '1'])

    def test_return_day_is_free(self):
        self.reserve(9, 10)
        self.assertEqual(self.client.get(URL, PERIOD).json()['occupancy_percent'], 0)
        for day in range(10, 15):
            self.reserve(day, day + 1)
        self.assertEqual(self.client.get(URL, PERIOD).json()['occupancy_percent'], 100)

    def test_validation(self):
        for url in (URL, EXPORT):
            for params, field in [
                ({'to': PERIOD['to']}, 'from'),
                ({**PERIOD, 'from': 'invalid'}, 'from'),
                ({**PERIOD, 'to': '2027-06-09'}, 'to'),
                ({**PERIOD, 'to': '2028-06-10'}, 'to'),
            ]:
                response = self.client.get(url, params)
                self.assertEqual(response.status_code, 400)
                self.assertIn(field, response.json()['errors'])
            if url == EXPORT:
                self.assertIn('from', self.client.get(url, HTTP_ACCEPT='text/csv').json()['errors'])
            for end in ('2027-06-10', '2028-06-09'):
                self.assertEqual(self.client.get(url, {**PERIOD, 'to': end}).status_code, 200)

    def test_login_required(self):
        self.client.logout()
        for url in (URL, EXPORT):
            self.assertEqual(self.client.get(url, PERIOD).status_code, 401)

    def test_owner_without_company_is_denied(self):
        # Baza zabranjuje vlasnika bez tvrtke pa provjeravamo dozvolu bez spremanja.
        client = APIClient()
        client.force_authenticate(user=User(role=User.Role.VLASNIK, company=None))
        for url in (URL, EXPORT):
            self.assertEqual(client.get(url, PERIOD).status_code, 403)

    def test_only_active_company_owner(self):
        employee = make_user('staff', User.Role.DJELATNIK, self.company)
        admin = make_user('admin', User.Role.ADMINISTRATOR)
        for user in (employee, self.customer, admin, self.owner):
            if user == self.owner:
                self.company.is_active = False
                self.company.save()
            self.client.force_login(user)
            for url in (URL, EXPORT):
                self.assertEqual(self.client.get(url, PERIOD).status_code, 403)


class StatisticsSnapshotTests(StatisticsFixtures, TransactionTestCase):
    def setUp(self):
        self.setUpTestData()
        super().setUp()

    def read_during_update(self, url, update, params):
        # Druga veza potvrđuje promjenu nakon čitanja kapaciteta, prije obrade rezultata.
        updated = False

        def after_capacity(execute, sql, args, many, context):
            nonlocal updated
            result = execute(sql, args, many, context)
            if not updated and 'from fleet_vessel' in sql.lower().replace('"', ''):
                with closing(connection.copy()) as writer:
                    with writer.cursor() as cursor:
                        cursor.execute(update, params)
                        self.assertEqual(cursor.rowcount, 1)
                    writer.commit()
                updated = True
            return result

        with connection.execute_wrapper(after_capacity):
            response = self.client.get(url, PERIOD)
        self.assertEqual(response.status_code, 200)
        self.assertTrue(updated)
        return response

    def test_reactivation_during_export(self):
        other = self.vessel(self.company, 'Jugo', is_active=False)
        self.reserve(10, 15)
        self.reserve(10, 15, vessel=other)
        response = self.read_during_update(
            EXPORT, 'UPDATE fleet_vessel SET is_active = TRUE WHERE id = %s', [other.pk]
        )
        rows = list(csv.reader(StringIO(response.content.decode('utf-8-sig')), delimiter=';'))
        self.assertEqual(rows[1], ['Zauzetost plovila (%)', '100'])
        other.refresh_from_db()
        self.assertTrue(other.is_active)

    def test_confirmation_during_report(self):
        booking = self.reserve(10, 15, Status.REQUESTED)
        SelectedService.objects.create(
            reservation=booking, service=self.service, price_at_booking=5
        )
        response = self.read_during_update(
            URL,
            'UPDATE reservations_reservation SET status = %s WHERE id = %s',
            [Status.CONFIRMED, booking.pk],
        )
        self.assertEqual(
            response.json(),
            {
                **PERIOD,
                'active_vessels': 1,
                'occupied_days': 0,
                'period_days': 5,
                'reservation_count': 0,
                'revenue': '0.00',
                'occupancy_percent': 0,
                'services': [],
                'categories': [],
            },
        )
        self.assertEqual(
            self.client.get(URL, PERIOD).json(),
            {
                **PERIOD,
                'active_vessels': 1,
                'occupied_days': 5,
                'period_days': 5,
                'reservation_count': 1,
                'revenue': '105.25',
                'occupancy_percent': 100,
                'services': [{'name': self.service.name, 'count': 1}],
                'categories': [{'name': self.category.name, 'count': 1}],
            },
        )
