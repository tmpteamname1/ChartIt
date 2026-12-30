from datetime import timedelta
from threading import Event, Thread
from unittest.mock import patch

from django.core import mail
from django.db import IntegrityError, connection, transaction
from django.test import TestCase, TransactionTestCase
from django.utils import timezone
from rest_framework import exceptions

from accounts.models import User
from fleet.models import Category, Port, Vessel
from reservations.domain import RentalPeriod
from reservations.models import Reservation
from reservations.services import DjangoReservationRepository, ReservationService, default_service

from .models import Company
from .services import assign_owner, deactivate_company

URL = '/api/platform/companies/'
JSON = 'application/json'


def make_user(username, role=User.Role.KORISNIK, company=None, **extra):
    return User.objects.create_user(
        username=username, email=f'{username}@example.com', role=role, company=company, **extra
    )


class PlatformCompanyApiTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        fields = {'address': 'Riva 1', 'email': 't@example.com', 'phone': '021123456'}
        cls.company = Company.objects.create(name='Adria', oib='69435151530', **fields)
        cls.other = Company.objects.create(name='Bura', oib='12345678903', **fields)
        cls.admin = make_user('admin', User.Role.ADMINISTRATOR)
        cls.owner = make_user('vlasnik', User.Role.VLASNIK, cls.company)
        cls.employee = make_user('djelatnik', User.Role.DJELATNIK, cls.company)
        cls.customer = make_user('ana')

    def setUp(self):
        self.client.force_login(self.admin)
        self.detail = f'{URL}{self.company.pk}/'

    def post(self, url, data=None):
        return self.client.post(url, data or {}, content_type=JSON)

    def assign(self, email, replace=False, company=None):
        url = f'{URL}{(company or self.company).pk}/owner/'
        return self.post(
            url, {'email': email, 'replace': replace, 'expected_owner_id': self.owner.pk}
        )

    def test_stale_tab_cannot_write_or_export_another_company(self):
        other_owner = make_user('drugi', User.Role.VLASNIK, self.other)
        self.client.force_login(other_owner)
        me = self.client.get('/api/auth/me/').json()
        self.assertEqual((me['company_id'], me['company_name']), (self.other.pk, self.other.name))
        header = {'HTTP_X_CHARTIT_CONTEXT': f'{self.owner.pk}:VLASNIK:{self.company.pk}'}
        for method, path, data in [
            ('patch', 'profile', {'address': 'Pogrešna adresa'}),
            ('post', 'employees', {'email': self.customer.email}),
            ('post', 'services', {'name': 'Ručnik', 'price': '10.00'}),
            ('post', 'vessels', {'name': 'Brod'}),
        ]:
            with self.subTest(path=path):
                response = getattr(self.client, method)(
                    f'/api/company/{path}/', data, content_type=JSON, **header
                )
                self.assertEqual(response.status_code, 409)
                self.assertEqual(response.json()['code'], 'session_changed')
        response = self.client.get(
            '/api/company/statistics/export/', HTTP_ACCEPT='text/csv', **header
        )
        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.json()['code'], 'session_changed')
        self.assertFalse(Vessel.objects.exists())
        self.customer.refresh_from_db()
        self.assertIsNone(self.customer.company_id)
        self.assertEqual(
            list(Company.objects.values_list('address', flat=True)), ['Riva 1', 'Riva 1']
        )
        self.assertEqual(self.client.get('/api/auth/me/', **header).status_code, 200)
        self.assertEqual(
            self.client.get(
                '/api/company/profile/',
                HTTP_X_CHARTIT_CONTEXT=f'{other_owner.pk}:VLASNIK:{self.other.pk}',
            ).status_code,
            200,
        )

    def test_same_field_conflicts_but_independent_contact_changes_merge(self):
        response = self.client.patch(
            self.detail, {'address': 'Riva 2', 'original': {'address': 'Riva 1'}}, content_type=JSON
        )
        self.assertEqual(response.status_code, 200)
        for user, url in [(self.admin, self.detail), (self.owner, '/api/company/profile/')]:
            self.client.force_login(user)
            response = self.client.patch(
                url, {'address': 'Riva 3', 'original': {'address': 'Riva 1'}}, content_type=JSON
            )
            self.assertEqual(response.status_code, 409)
            self.assertEqual(response.json()['current'], {'address': 'Riva 2'})
            self.assertEqual(
                self.client.patch(url, {'phone': 'nije telefon'}, content_type=JSON).status_code,
                400,
            )
        response = self.client.patch(
            url,
            {'phone': '+385 (21) 123-456', 'original': {'phone': '021123456'}},
            content_type=JSON,
        )
        self.assertEqual(response.status_code, 200)
        self.company.refresh_from_db()
        self.assertEqual(self.company.address, 'Riva 2')
        self.assertEqual(self.company.phone, '+385 (21) 123-456')

    def test_stale_owner_confirmation_cannot_remove_new_owner(self):
        self.assertEqual(self.assign(self.employee.email, replace=True).status_code, 200)
        response = self.assign(self.customer.email, replace=True)
        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.json()['code'], 'owner_changed')
        self.assertEqual(self.client.get(self.detail).json()['owner']['id'], self.employee.id)
        self.assertEqual(
            self.post(
                f'{self.detail}owner/', {'email': self.customer.email, 'replace': True}
            ).status_code,
            409,
        )

    def test_owner_of_inactive_company_only_gains_access_after_activation(self):
        self.post(f'{self.detail}deactivate/')
        response = self.assign(self.employee.email, replace=True)
        self.assertEqual(response.status_code, 200)
        self.assertFalse(response.json()['is_active'])
        self.client.force_login(self.employee)
        self.assertEqual(self.client.get('/api/company/profile/').status_code, 403)
        self.client.force_login(self.admin)
        self.post(f'{self.detail}activate/')
        self.client.force_login(self.employee)
        self.assertEqual(self.client.get('/api/company/profile/').json()['id'], self.company.pk)

    def test_without_owner_combines_with_search_and_status(self):
        data = self.client.get(
            URL, {'without_owner': 'true', 'is_active': 'true', 'search': 'a'}
        ).json()
        self.assertEqual([row['id'] for row in data['results']], [self.other.pk])

    def test_reconfirm_pending_count_even_without_future_confirmations(self):
        requested, confirmed = self.make_reservations()
        confirmed.status = Reservation.Status.CANCELLED
        confirmed.save()
        data = self.client.get(self.detail).json()
        self.assertEqual((data['future_confirmed_count'], data['pending_requests_count']), (0, 1))
        with self.captureOnCommitCallbacks(execute=True):
            result = self.post(f'{self.detail}deactivate/', {'expected_pending_count': 0})
        self.assertEqual(result.status_code, 409)
        self.assertFalse(mail.outbox)
        self.company.refresh_from_db()
        self.assertTrue(self.company.is_active)
        requested.refresh_from_db()
        self.assertEqual(requested.status, Reservation.Status.REQUESTED)
        result = self.post(f'{self.detail}deactivate/', {'expected_pending_count': 1})
        self.assertEqual(result.json()['rejected_requests_count'], 1)

    def test_other_roles_get_403_and_anonymous_401(self):
        requests = [
            ('get', URL),
            ('post', URL),
            ('get', self.detail),
            ('patch', self.detail),
            ('post', f'{self.detail}owner/'),
            ('post', f'{self.detail}deactivate/'),
            ('post', f'{self.detail}activate/'),
        ]
        for user, status in ((self.customer, 403), (self.employee, 403), (self.owner, 403)):
            self.client.force_login(user)
            for method, url in requests:
                with self.subTest(user=user.username, method=method, url=url):
                    self.assertEqual(getattr(self.client, method)(url).status_code, status)
        self.client.logout()
        self.assertEqual(self.client.get(URL).status_code, 401)

    def test_list_searches_name_and_oib_and_shows_owner(self):
        for search in ('adr', '6943515'):
            with self.subTest(search=search):
                results = self.client.get(URL, {'search': search}).json()['results']
                self.assertEqual([c['name'] for c in results], ['Adria'])
                self.assertEqual(results[0]['owner']['email'], 'vlasnik@example.com')
        self.assertIsNone(self.client.get(URL, {'search': 'Bura'}).json()['results'][0]['owner'])
        self.assertEqual(self.client.get(URL, {'is_active': 'false'}).json()['count'], 0)

    def test_create_and_patch_validate_oib_and_ignore_is_active(self):
        data = {
            'name': 'Nova',
            'oib': '00000000001',
            'address': 'Obala 2',
            'email': 'n@example.com',
            'phone': '021000000',
        }
        response = self.post(URL, data)
        self.assertEqual(response.status_code, 201)
        self.assertIsNone(response.json()['owner'])

        duplicate = self.post(URL, {**data, 'oib': self.company.oib})
        self.assertEqual(duplicate.status_code, 400)
        self.assertEqual(duplicate.json()['errors']['oib'], ['Tvrtka s ovim OIB-om već postoji.'])
        self.assertEqual(self.post(URL, {**data, 'oib': '11111111111'}).status_code, 400)

        response = self.client.patch(
            self.detail, {'name': 'Adria 2', 'is_active': False}, content_type=JSON
        )
        self.assertEqual(response.status_code, 200)
        self.assertEqual((response.json()['name'], response.json()['is_active']), ('Adria 2', True))

    def test_assign_owner_errors(self):
        make_user('neaktivan', is_active=False)
        make_user('tudi', User.Role.DJELATNIK, self.other)
        cases = {
            'nitko@example.com': 'Nije pronađen aktivan korisnik s tom adresom.',
            'neaktivan@example.com': 'Nije pronađen aktivan korisnik s tom adresom.',
            'tudi@example.com': 'Korisnik već pripada drugoj tvrtki.',
            'admin@example.com': 'Administrator ne može biti vlasnik tvrtke.',
        }
        for email, message in cases.items():
            with self.subTest(email=email):
                response = self.assign(email, replace=True)
                self.assertEqual(response.status_code, 400)
                self.assertEqual(response.json()['errors']['email'], [message])

    def test_assign_owner_to_company_without_one(self):
        response = self.assign('ANA@example.com', company=self.other)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()['owner']['id'], self.customer.pk)
        self.customer.refresh_from_db()
        self.assertEqual(
            (self.customer.role, self.customer.company), (User.Role.VLASNIK, self.other)
        )

    def test_replacing_owner_needs_confirmation_and_removes_panel_access(self):
        response = self.assign(self.employee.email)
        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.json()['code'], 'owner_exists')

        self.assertEqual(self.assign(self.employee.email, replace=True).status_code, 200)
        self.owner.refresh_from_db()
        self.employee.refresh_from_db()
        self.assertEqual((self.owner.role, self.owner.company), (User.Role.KORISNIK, None))
        self.assertEqual(self.employee.role, User.Role.VLASNIK)
        self.client.force_login(self.owner)
        self.assertEqual(self.client.get('/api/company/vessels/').status_code, 403)

    def test_database_and_user_api_refuse_a_second_active_owner(self):
        with self.assertRaises(IntegrityError), transaction.atomic():
            make_user('drugi', User.Role.VLASNIK, self.company)
        old = make_user('stari', User.Role.VLASNIK, self.company, is_active=False)
        response = self.client.patch(
            f'/api/platform/users/{old.pk}/', {'is_active': True}, content_type=JSON
        )
        self.assertEqual(response.status_code, 400)
        self.assertIn('is_active', response.json()['errors'])

    def make_reservations(self):
        port = Port.objects.create(name='Split', latitude='43.5', longitude='16.4')
        vessel = Vessel.objects.create(
            company=self.company,
            category=Category.objects.create(name='Jedrilica'),
            home_port=port,
            name='Burin',
            length_m='12.00',
            max_people=6,
            cabins=3,
            year_built=2015,
            daily_price='100.00',
        )
        result = []
        for offset, status in ((10, 'REQUESTED'), (30, 'CONFIRMED')):
            start = timezone.localdate() + timedelta(days=offset)
            result.append(
                Reservation.objects.create(
                    customer=self.customer,
                    vessel=vessel,
                    pickup_port=port,
                    start_date=start,
                    end_date=start + timedelta(days=5),
                    number_of_people=2,
                    status=status,
                    daily_price='100.00',
                    total_price='500.00',
                )
            )
        return result

    def test_deactivate_rejects_requests_keeps_confirmed_and_hides_vessels(self):
        requested, confirmed = self.make_reservations()
        self.assertEqual(self.client.get(self.detail).json()['future_confirmed_count'], 1)

        with self.captureOnCommitCallbacks(execute=True):
            response = self.post(f'{self.detail}deactivate/')

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()['rejected_requests_count'], 1)
        self.assertFalse(response.json()['is_active'])
        requested.refresh_from_db()
        confirmed.refresh_from_db()
        self.assertEqual(requested.status, 'REJECTED')
        self.assertEqual(requested.status_note, 'Tvrtka više ne prima rezervacije.')
        self.assertEqual(confirmed.status, 'CONFIRMED')
        self.assertEqual([m.to for m in mail.outbox], [[self.customer.email]])
        self.assertEqual(self.client.get('/api/vessels/').json()['count'], 0)

        again = self.post(f'{self.detail}deactivate/')
        self.assertEqual((again.status_code, again.json()['rejected_requests_count']), (200, 0))

        response = self.post(f'{self.detail}activate/')
        self.assertTrue(response.json()['is_active'])
        self.assertEqual(self.client.get('/api/vessels/').json()['count'], 1)

    def test_assigning_current_owner_again_needs_replace(self):
        response = self.assign(self.owner.email)
        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.json()['code'], 'owner_exists')

        self.assertEqual(self.assign(self.owner.email, replace=True).status_code, 200)
        self.owner.refresh_from_db()
        self.assertEqual((self.owner.role, self.owner.company), (User.Role.VLASNIK, self.company))

    def test_customer_with_active_reservations_cannot_become_owner(self):
        requested, confirmed = self.make_reservations()
        for active in (requested, confirmed):
            with self.subTest(status=active.status):
                Reservation.objects.update(status='CANCELLED')
                Reservation.objects.filter(pk=active.pk).update(status=active.status)

                response = self.assign(self.customer.email, replace=True)

                self.assertEqual(response.status_code, 400)
                self.assertIn('email', response.json()['errors'])
                self.customer.refresh_from_db()
                self.owner.refresh_from_db()
                self.assertEqual(self.customer.role, User.Role.KORISNIK)
                self.assertEqual(self.owner.role, User.Role.VLASNIK)


class DeactivationConcurrencyTests(TransactionTestCase):
    """Two database connections: a vessel added and booked while the company is deactivated."""

    def test_no_request_stays_pending(self):
        company = Company.objects.create(
            name='Adria',
            oib='69435151530',
            address='Riva 1',
            email='t@example.com',
            phone='021123456',
        )
        admin = make_user('admin', User.Role.ADMINISTRATOR)
        customer = make_user('ana')
        category = Category.objects.create(name='Jedrilica')
        port = Port.objects.create(name='Split', latitude='43.5', longitude='16.4')
        start = timezone.localdate() + timedelta(days=10)
        paused, resume = Event(), Event()
        errors = []
        reject = ReservationService.reject_pending_for_company

        def reject_then_wait(*args):
            count = reject(*args)
            paused.set()  # requests are rejected, the deactivation is not committed yet
            resume.wait(10)
            return count

        def run(work):
            try:
                work()
            except Exception as exc:  # noqa: BLE001 - reported by the main thread
                errors.append(exc)
            finally:
                connection.close()

        def add_and_book():
            vessel = Vessel.objects.create(
                company=company,
                category=category,
                home_port=port,
                name='Novo',
                length_m='12.00',
                max_people=6,
                cabins=3,
                year_built=2015,
                daily_price='100.00',
            )
            try:
                default_service().create_request(
                    customer=customer,
                    vessel_id=vessel.pk,
                    period=RentalPeriod(start, start + timedelta(days=2)),
                    number_of_people=2,
                    service_ids=[],
                    expected_total='200.00',
                )
            except exceptions.ValidationError:
                pass  # refused because the company is already inactive

        with patch.object(ReservationService, 'reject_pending_for_company', reject_then_wait):
            deactivation = Thread(target=run, args=(lambda: deactivate_company(admin, company.pk),))
            booking = Thread(target=run, args=(add_and_book,))
            deactivation.start()
            self.assertTrue(paused.wait(10))
            booking.start()
            booking.join(2)  # with the fix it is still waiting for the company row
            resume.set()
            deactivation.join(10)
            booking.join(10)

        self.assertEqual(errors, [])
        company.refresh_from_db()
        self.assertFalse(company.is_active)
        self.assertFalse(Reservation.objects.filter(status='REQUESTED').exists())


class OwnerAssignmentConcurrencyTests(TransactionTestCase):
    """Two database connections: a user becomes an owner while a reservation is being saved."""

    def setUp(self):
        fields = {'address': 'Riva 1', 'email': 't@example.com', 'phone': '021123456'}
        self.company = Company.objects.create(name='Adria', oib='69435151530', **fields)
        self.other = Company.objects.create(name='Bura', oib='12345678903', **fields)
        self.employee = make_user('djelatnik', User.Role.DJELATNIK, self.company)
        self.customer = make_user('ana')
        self.vessel = Vessel.objects.create(
            company=self.company,
            category=Category.objects.create(name='Jedrilica'),
            home_port=Port.objects.create(name='Split', latitude='43.5', longitude='16.4'),
            name='Burin',
            length_m='12.00',
            max_people=6,
            cabins=3,
            year_built=2015,
            daily_price='100.00',
        )
        start = timezone.localdate() + timedelta(days=10)
        self.period = RentalPeriod(start, start + timedelta(days=2))

    def assert_assignment_sees_the_reservation(self, book):
        paused, resume = Event(), Event()
        errors = []
        save = DjangoReservationRepository.save

        def wait_then_save(*args):
            paused.set()  # the role is checked, the reservation is not saved yet
            resume.wait(10)
            save(*args)

        def run(work):
            try:
                work()
            except Exception as exc:  # noqa: BLE001 - checked by the main thread
                errors.append(exc)
            finally:
                connection.close()

        def assign():
            assign_owner(self.other.pk, self.customer.email, replace=False)

        with patch.object(DjangoReservationRepository, 'save', wait_then_save):
            booking = Thread(target=run, args=(book,))
            assignment = Thread(target=run, args=(assign,))
            booking.start()
            self.assertTrue(paused.wait(10))
            assignment.start()
            assignment.join(2)  # with the fix it is still waiting for the user row
            resume.set()
            booking.join(10)
            assignment.join(10)

        self.customer.refresh_from_db()
        self.assertEqual(self.customer.role, User.Role.KORISNIK)
        self.assertEqual(Reservation.objects.filter(customer=self.customer).count(), 1)
        self.assertEqual(len(errors), 1)
        self.assertIn('email', errors[0].detail)

    def test_customer_request(self):
        self.assert_assignment_sees_the_reservation(
            lambda: default_service().create_request(
                customer=self.customer,
                vessel_id=self.vessel.pk,
                period=self.period,
                number_of_people=2,
                service_ids=[],
                expected_total='200.00',
            )
        )

    def test_reservation_from_company_panel(self):
        self.assert_assignment_sees_the_reservation(
            lambda: default_service().create_for_customer(
                employee=self.employee,
                customer_email=self.customer.email,
                vessel_id=self.vessel.pk,
                period=self.period,
                number_of_people=2,
                service_ids=[],
            )
        )

    def test_role_changed_after_the_first_check_is_noticed(self):
        stale = User.objects.get(pk=self.customer.pk)
        assign_owner(self.other.pk, self.customer.email, replace=False)

        with self.assertRaises(exceptions.PermissionDenied):
            default_service().create_request(
                customer=stale,
                vessel_id=self.vessel.pk,
                period=self.period,
                number_of_people=2,
                service_ids=[],
                expected_total='200.00',
            )
        self.assertFalse(Reservation.objects.exists())
