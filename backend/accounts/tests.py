import importlib
import json
import threading
from datetime import date, timedelta
from decimal import Decimal
from io import StringIO

from allauth.account.models import EmailAddress
from allauth.core.context import request_context
from allauth.core.exceptions import ImmediateHttpResponse
from allauth.socialaccount.adapter import get_adapter
from allauth.socialaccount.helpers import complete_social_login
from allauth.socialaccount.models import SocialAccount, SocialLogin
from django.conf import settings
from django.contrib.auth import get_user_model
from django.contrib.auth.middleware import AuthenticationMiddleware
from django.contrib.messages.middleware import MessageMiddleware
from django.contrib.sessions.middleware import SessionMiddleware
from django.core.management import CommandError, call_command
from django.db import IntegrityError, connection, transaction
from django.test import RequestFactory, TestCase, TransactionTestCase, override_settings
from django.test.utils import CaptureQueriesContext
from django.urls import clear_url_caches, include, path
from rest_framework import generics, views
from rest_framework.response import Response
from rest_framework.test import APIClient, APITestCase

import config.urls
from companies.mixins import CompanyScopedMixin
from companies.models import Company
from fleet.models import Category, Port, Vessel
from reservations.models import Reservation

from .adapters import SocialAccountAdapter
from .permissions import IsCompanyEmployee, IsCompanyOwner, IsPlatformAdmin
from .seed import TEST_USERS
from .serializers import (
    ACTIVE_RESERVATIONS_ROLE_ERROR,
    ADMIN_DEACTIVATED_EMPLOYEE_ERROR,
    EMPLOYEE_NOT_REGISTERED_ERROR,
    EMPLOYEE_UNAVAILABLE_ERROR,
    LAST_ADMIN_ERROR,
    CompanyEmployeeSerializer,
    CompanyEmployeeUpdateSerializer,
    PlatformUserUpdateSerializer,
)

User = get_user_model()


class UserModelTests(TestCase):
    def test_new_user_gets_korisnik_role_by_default(self):
        user = User.objects.create_user(username='ana', email='ana@example.com', password='x')

        self.assertEqual(user.role, User.Role.KORISNIK)

    def test_email_is_unique(self):
        User.objects.create_user(username='ana', email='ana@example.com')

        with self.assertRaises(IntegrityError):
            User.objects.create_user(username='ana2', email='ana@example.com')

    def test_email_is_unique_regardless_of_case(self):
        User.objects.create_user(username='ana', email='ana@example.com')

        with self.assertRaises(IntegrityError):
            User.objects.create_user(username='ana2', email='Ana@Example.com')

    def test_employee_must_have_company(self):
        with self.assertRaises(IntegrityError), transaction.atomic():
            User.objects.create_user(
                username='employee',
                email='employee@example.com',
                role=User.Role.DJELATNIK,
            )

    def test_customer_cannot_have_company(self):
        company = Company.objects.create(
            name='Test Charter',
            oib='12345678901',
            address='Split',
            email='test@example.com',
            phone='+385911234567',
        )

        with self.assertRaises(IntegrityError), transaction.atomic():
            User.objects.create_user(
                username='customer',
                email='customer@example.com',
                company=company,
            )


# Views used only by the permission tests below.
def _view_with(permission_class):
    class _View(views.APIView):
        permission_classes = [permission_class]

        def get(self, request):
            return Response({})

    return _View.as_view()


class _CompanyPanelTestView(CompanyScopedMixin, generics.ListAPIView):
    queryset = User.objects.filter(role=User.Role.DJELATNIK).order_by('id')
    serializer_class = CompanyEmployeeSerializer
    permission_classes = [IsCompanyEmployee]


urlpatterns = [
    path('api/test/platform-admin/', _view_with(IsPlatformAdmin)),
    path('api/test/company-owner/', _view_with(IsCompanyOwner)),
    path('api/test/company-employee/', _view_with(IsCompanyEmployee)),
    path('api/test/company-panel/', _CompanyPanelTestView.as_view()),
    path('', include('config.urls')),
]


@override_settings(ROOT_URLCONF='accounts.tests')
class RolePermissionTests(TestCase):
    # Expected status for each endpoint and role.
    EXPECTED = {
        '/api/test/platform-admin/': {
            User.Role.KORISNIK: 403,
            User.Role.DJELATNIK: 403,
            User.Role.VLASNIK: 403,
            User.Role.ADMINISTRATOR: 200,
        },
        '/api/test/company-owner/': {
            User.Role.KORISNIK: 403,
            User.Role.DJELATNIK: 403,
            User.Role.VLASNIK: 200,
            User.Role.ADMINISTRATOR: 403,
        },
        '/api/test/company-employee/': {
            User.Role.KORISNIK: 403,
            User.Role.DJELATNIK: 200,
            User.Role.VLASNIK: 200,
            User.Role.ADMINISTRATOR: 403,
        },
    }

    @classmethod
    def setUpTestData(cls):
        company = Company.objects.create(
            name='Test Charter',
            oib='69435151530',
            address='Split',
            email='test@example.com',
            phone='+385911234567',
        )
        cls.users = {
            role: User.objects.create_user(
                username=role.lower(),
                email=f'{role.lower()}@example.com',
                role=role,
                company=company if role in (User.Role.DJELATNIK, User.Role.VLASNIK) else None,
            )
            for role in User.Role
        }

    def test_each_role_gets_expected_status(self):
        for url, expected in self.EXPECTED.items():
            for role, status in expected.items():
                with self.subTest(url=url, role=role):
                    self.client.force_login(self.users[role])

                    self.assertEqual(self.client.get(url).status_code, status)

    def test_anonymous_user_gets_401(self):
        for url in self.EXPECTED:
            with self.subTest(url=url):
                response = self.client.get(url)

                self.assertEqual(response.status_code, 401)
                self.assertEqual(response.json()['code'], 'not_authenticated')

    def test_deactivated_user_is_rejected(self):
        user = self.users[User.Role.ADMINISTRATOR]
        self.client.force_login(user)
        user.is_active = False
        user.save()

        response = self.client.get('/api/test/platform-admin/')

        # The session no longer authenticates an inactive user, so the request counts as anonymous.
        self.assertEqual(response.status_code, 401)

    def test_role_is_read_from_the_database_not_the_request(self):
        self.client.force_login(self.users[User.Role.KORISNIK])

        response = self.client.get('/api/test/platform-admin/', {'role': 'ADMINISTRATOR'})

        self.assertEqual(response.status_code, 403)


class SeedTestUsersTests(TestCase):
    def seed(self):
        call_command('seed_test_users', stdout=StringIO())

    def test_creates_a_test_user_for_each_role(self):
        self.seed()

        roles = set(User.objects.filter(username__in=TEST_USERS).values_list('role', flat=True))
        self.assertEqual(roles, set(User.Role))

    def test_staff_belong_to_test_companies(self):
        self.seed()

        users = {user.username: user for user in User.objects.select_related('company')}
        self.assertEqual(users['test-djelatnik'].company.name, 'Testna tvrtka d.o.o.')
        self.assertEqual(users['test-vlasnik'].company, users['test-djelatnik'].company)
        self.assertEqual(users['test-vlasnik-2'].company.name, 'Druga testna tvrtka d.o.o.')
        self.assertIsNone(users['test-korisnik'].company)
        self.assertIsNone(users['test-administrator'].company)

    def test_running_twice_creates_no_duplicates(self):
        self.seed()
        self.seed()

        self.assertEqual(User.objects.count(), len(TEST_USERS))
        self.assertEqual(Company.objects.count(), 2)

    def test_test_users_have_no_usable_password(self):
        self.seed()

        self.assertFalse(any(user.has_usable_password() for user in User.objects.all()))


def _reload_urls():
    # config.urls reads ENABLE_TEST_LOGIN once, when the module is imported.
    clear_url_caches()
    importlib.reload(config.urls)


class _TestLoginFlagMixin:
    enable_test_login = None

    def setUp(self):
        with self.settings(ENABLE_TEST_LOGIN=self.enable_test_login):
            _reload_urls()
        self.addCleanup(_reload_urls)


class TestLoginDisabledTests(_TestLoginFlagMixin, TestCase):
    enable_test_login = False

    def test_endpoints_do_not_exist(self):
        call_command('seed_test_users', stdout=StringIO())

        response = self.client.post('/api/auth/test-login/', {'username': 'test-administrator'})

        self.assertEqual(response.status_code, 404)
        self.assertNotIn('_auth_user_id', self.client.session)


class TestLoginEnabledTests(_TestLoginFlagMixin, TestCase):
    enable_test_login = True

    @classmethod
    def setUpTestData(cls):
        call_command('seed_test_users', stdout=StringIO())
        User.objects.create_user(username='ana', email='ana@example.com', password='x')

    def login(self, username):
        return self.client.post('/api/auth/test-login/', {'username': username})

    def test_lists_test_users(self):
        data = self.client.get('/api/auth/test-login/').json()

        self.assertEqual({user['username'] for user in data}, set(TEST_USERS))
        by_username = {user['username']: user for user in data}
        self.assertIsNotNone(by_username['test-vlasnik']['company_name'])
        self.assertNotEqual(
            by_username['test-vlasnik']['company_name'],
            by_username['test-vlasnik-2']['company_name'],
        )
        self.assertIsNone(by_username['test-korisnik']['company_name'])

    def test_head_with_valid_username_does_not_log_in(self):
        response = self.client.generic(
            'HEAD',
            '/api/auth/test-login/',
            json.dumps({'username': 'test-administrator'}),
            content_type='application/json',
        )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.content, b'')
        self.assertNotIn('_auth_user_id', self.client.session)
        self.assertEqual(self.client.get('/api/auth/me/').status_code, 401)

        get_response = self.client.get('/api/auth/test-login/')
        self.assertEqual(response['Content-Type'], get_response['Content-Type'])
        self.assertEqual(response['Content-Length'], get_response['Content-Length'])

    def test_head_with_csrf_checks_keeps_existing_session(self):
        customer = User.objects.get(username='test-korisnik')
        client = APIClient(enforce_csrf_checks=True)
        client.force_login(customer)

        response = client.generic(
            'HEAD',
            '/api/auth/test-login/',
            json.dumps({'username': 'test-administrator'}),
            content_type='application/json',
        )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.content, b'')
        self.assertEqual(client.session['_auth_user_id'], str(customer.pk))
        self.assertEqual(client.get('/api/auth/me/').json()['role'], User.Role.KORISNIK)

    def test_each_role_can_log_in(self):
        for username, (_, _, role, _) in TEST_USERS.items():
            with self.subTest(username=username):
                response = self.login(username)

                self.assertEqual(response.status_code, 200)
                self.assertEqual(response.json()['role'], role)
                self.assertEqual(
                    self.client.session['_auth_user_id'],
                    str(User.objects.get(username=username).pk),
                )

    def test_real_logout_ends_a_test_session(self):
        self.login('test-vlasnik')

        response = self.client.post('/api/auth/logout/')

        self.assertEqual(response.status_code, 204)
        self.assertNotIn('_auth_user_id', self.client.session)

    def test_real_user_cannot_be_logged_in(self):
        response = self.login('ana')

        self.assertEqual(response.status_code, 400)
        self.assertIn('username', response.json()['errors'])
        self.assertNotIn('_auth_user_id', self.client.session)


# --- Google login (django-allauth); the provider is simulated, no network ---


def make_request():
    request = RequestFactory().get('/')
    for middleware in (SessionMiddleware, AuthenticationMiddleware, MessageMiddleware):
        middleware(lambda r: None).process_request(request)
    request.session.save()
    return request


def fake_google_login(
    request, uid='123', email='ana@example.com', email_verified=True, has_email=True, **extra
):
    """Builds the login the way allauth would after Google answers (provider is simulated)."""
    data = {'email': email, 'first_name': 'Ana', 'last_name': 'Anić', **extra}
    login = SocialLogin(
        # A default that differs from KORISNIK, so the test shows that the adapter resets it.
        user=User(role=User.Role.ADMINISTRATOR),
        account=SocialAccount(provider='google', uid=uid, extra_data=data),
        email_addresses=(
            [EmailAddress(email=email, verified=email_verified, primary=True)] if has_email else []
        ),
        provider=get_adapter().get_provider(request, 'google'),
    )
    get_adapter().populate_user(request, login, data)
    return login


def google_login(request, **kwargs):
    """Runs the login with the request set as the current one, as AccountMiddleware does."""
    with request_context(request):
        return complete_social_login(request, fake_google_login(request, **kwargs))


def google_login_response(request, **kwargs):
    """Runs the login and returns the response, also when the adapter stops it."""
    try:
        return google_login(request, **kwargs)
    except ImmediateHttpResponse as exc:
        return exc.response


@override_settings(
    SOCIALACCOUNT_PROVIDERS={
        'google': {
            'APP': {'client_id': 'test-client-id', 'secret': 'test-secret', 'key': ''},
            'SCOPE': ['profile', 'email'],
        }
    }
)
class SocialLoginTests(TestCase):
    def test_adapter_is_configured(self):
        # Without SOCIALACCOUNT_ADAPTER in settings the role override would never run.
        self.assertIsInstance(get_adapter(), SocialAccountAdapter)

    def test_first_login_creates_customer(self):
        google_login(make_request())

        user = User.objects.get(email='ana@example.com')
        self.assertEqual(user.role, User.Role.KORISNIK)
        self.assertEqual((user.first_name, user.last_name), ('Ana', 'Anić'))
        self.assertTrue(SocialAccount.objects.filter(user=user, uid='123').exists())

    def test_role_from_provider_is_ignored(self):
        google_login(make_request(), role='ADMINISTRATOR')

        self.assertEqual(User.objects.get().role, User.Role.KORISNIK)

    def test_repeat_login_does_not_duplicate(self):
        for _ in range(2):
            google_login(make_request())

        self.assertEqual(User.objects.count(), 1)
        self.assertEqual(SocialAccount.objects.count(), 1)

    def test_deactivated_user_cannot_log_in(self):
        user = User.objects.create_user(
            username='ana', email='ana@example.com', password=None, is_active=False
        )
        SocialAccount.objects.create(user=user, provider='google', uid='123')
        request = make_request()

        response = google_login_response(request)

        self.assertNotIn('_auth_user_id', request.session)
        self.assertIn('greska=racun_deaktiviran', response['Location'])

    def test_existing_user_is_linked_by_verified_email(self):
        user = User.objects.create_user(username='ana', email='ana@example.com')

        google_login(make_request())

        self.assertEqual(User.objects.count(), 1)
        self.assertTrue(SocialAccount.objects.filter(user=user, uid='123').exists())

    def test_unverified_email_is_rejected(self):
        request = make_request()

        response = google_login_response(request, email_verified=False)

        self.assertEqual(User.objects.count(), 0)
        self.assertNotIn('_auth_user_id', request.session)
        self.assertIn('greska=prijava_nije_uspjela', response['Location'])

    def test_login_without_email_is_rejected(self):
        request = make_request()

        response = google_login_response(request, has_email=False)

        self.assertEqual(User.objects.count(), 0)
        self.assertNotIn('_auth_user_id', request.session)
        self.assertIn('greska=prijava_nije_uspjela', response['Location'])

    def test_deactivated_user_linked_by_email_cannot_log_in(self):
        User.objects.create_user(username='ana', email='ana@example.com', is_active=False)
        request = make_request()

        response = google_login_response(request)

        self.assertEqual(SocialAccount.objects.count(), 0)
        self.assertNotIn('_auth_user_id', request.session)
        self.assertIn('greska=racun_deaktiviran', response['Location'])


class MeEndpointTests(TestCase):
    def test_me_without_login_returns_401(self):
        self.assertEqual(self.client.get('/api/auth/me/').status_code, 401)

    def test_me_sets_csrf_cookie_for_anonymous_user(self):
        # The React app needs the token for the Google login form (#47).
        response = self.client.get('/api/auth/me/')

        self.assertIn('csrftoken', response.cookies)

    def test_me_returns_current_user(self):
        user = User.objects.create_user(
            username='ana', email='ana@example.com', first_name='Ana', last_name='Anić'
        )
        self.client.force_login(user)

        data = self.client.get('/api/auth/me/').json()

        self.assertEqual(data['email'], 'ana@example.com')
        self.assertEqual(data['role'], 'KORISNIK')
        self.assertIsNone(data['company_id'])
        self.assertIsNone(data['company_name'])

    def test_me_returns_company_for_owner(self):
        company = Company.objects.create(
            name='Adria Charter',
            oib='69435151530',
            address='Riva 1, Split',
            email='adria@example.com',
            phone='+385911234567',
        )
        owner = User.objects.create_user(
            username='vlasnik',
            email='vlasnik@example.com',
            role=User.Role.VLASNIK,
            company=company,
        )
        self.client.force_login(owner)

        data = self.client.get('/api/auth/me/').json()

        self.assertEqual(data['company_id'], company.pk)
        self.assertEqual(data['company_name'], 'Adria Charter')

    def test_logout_then_me_returns_401(self):
        self.client.force_login(User.objects.create_user(username='ana', email='ana@example.com'))

        self.assertEqual(self.client.post('/api/auth/logout/').status_code, 204)
        self.assertEqual(self.client.get('/api/auth/me/').status_code, 401)


class LocalSignupClosedTests(TestCase):
    def test_signup_endpoint_is_not_available(self):
        response = self.client.post(
            '/_allauth/browser/v1/auth/signup',
            {'email': 'x@example.com'},
            content_type='application/json',
        )

        self.assertEqual(response.status_code, 404)
        self.assertFalse(User.objects.exists())

    def test_password_request_endpoint_is_not_available(self):
        response = self.client.post(
            '/_allauth/browser/v1/auth/password/request',
            {'email': 'x@example.com'},
            content_type='application/json',
        )

        self.assertEqual(response.status_code, 404)


class PromoteAdminTests(TestCase):
    def promote(self, email):
        out = StringIO()
        call_command('promote_admin', email, stdout=out)
        return out.getvalue()

    def google_user(self, email='ana@example.com', **extra):
        user = User.objects.create_user(username=email, email=email, **extra)
        SocialAccount.objects.create(user=user, provider='google', uid=email)
        return user

    def test_promotes_user_to_administrator(self):
        user = self.google_user()

        self.promote('ana@example.com')

        user.refresh_from_db()
        self.assertEqual(user.role, User.Role.ADMINISTRATOR)

    def test_does_not_grant_django_admin_access(self):
        user = self.google_user()

        self.promote('ana@example.com')

        user.refresh_from_db()
        self.assertFalse(user.is_staff)
        self.assertFalse(user.is_superuser)

    def test_email_lookup_ignores_case(self):
        user = self.google_user()

        self.promote('ANA@Example.com')

        user.refresh_from_db()
        self.assertEqual(user.role, User.Role.ADMINISTRATOR)

    def test_unknown_email_is_an_error(self):
        with self.assertRaisesMessage(CommandError, 'ne postoji'):
            self.promote('nitko@example.com')

    def test_user_who_never_logged_in_with_google_is_rejected(self):
        user = User.objects.create_user(username='ana', email='ana@example.com')

        with self.assertRaisesMessage(CommandError, 'nikad nije prijavio'):
            self.promote('ana@example.com')

        user.refresh_from_db()
        self.assertEqual(user.role, User.Role.KORISNIK)

    def test_deactivated_user_is_rejected(self):
        user = self.google_user(is_active=False)

        with self.assertRaisesMessage(CommandError, 'deaktiviran'):
            self.promote('ana@example.com')

        user.refresh_from_db()
        self.assertEqual(user.role, User.Role.KORISNIK)

    def test_company_member_is_rejected(self):
        company = Company.objects.create(
            name='Test Charter',
            oib='69435151530',
            address='Split',
            email='test@example.com',
            phone='+385911234567',
        )
        user = self.google_user(role=User.Role.VLASNIK, company=company)

        with self.assertRaisesMessage(CommandError, 'tvrtki'):
            self.promote('ana@example.com')

        user.refresh_from_db()
        self.assertEqual(user.role, User.Role.VLASNIK)

    def test_running_twice_is_harmless(self):
        user = self.google_user()

        self.promote('ana@example.com')
        output = self.promote('ana@example.com')

        user.refresh_from_db()
        self.assertEqual(user.role, User.Role.ADMINISTRATOR)
        self.assertIn('već je ADMINISTRATOR', output)

    def test_other_users_are_not_changed(self):
        self.google_user()
        other = self.google_user(email='bruno@example.com')

        self.promote('ana@example.com')

        other.refresh_from_db()
        self.assertEqual(other.role, User.Role.KORISNIK)


class CompanyEmployeeApiTests(APITestCase):
    URL = '/api/company/employees/'

    @classmethod
    def setUpTestData(cls):
        cls.company_a = Company.objects.create(
            name='Tvrtka A',
            oib='69435151530',
            address='Riva 1, Split',
            email='tvrtka-a@example.com',
            phone='+38521000001',
        )
        cls.company_b = Company.objects.create(
            name='Tvrtka B',
            oib='12345678903',
            address='Obala 2, Zadar',
            email='tvrtka-b@example.com',
            phone='+38523000002',
        )
        cls.owner_a = cls.create_user(
            'vlasnik_a',
            role=User.Role.VLASNIK,
            company=cls.company_a,
            first_name='Ivan',
            last_name='Vlasnić',
        )
        cls.owner_b = cls.create_user(
            'vlasnik_b',
            role=User.Role.VLASNIK,
            company=cls.company_b,
            first_name='Marko',
            last_name='Babić',
        )

    @classmethod
    def create_user(
        cls,
        username,
        *,
        email=None,
        role=User.Role.KORISNIK,
        company=None,
        first_name='',
        last_name='',
        is_active=True,
    ):
        return User.objects.create_user(
            username=username,
            email=email or f'{username}@example.com',
            role=role,
            company=company,
            first_name=first_name,
            last_name=last_name,
            is_active=is_active,
        )

    def detail_url(self, employee):
        return f'{self.URL}{employee.id}/'

    def employee_ids(self, client=None):
        response = (client or self.client).get(self.URL)
        self.assertEqual(response.status_code, 200)
        return [item['id'] for item in response.json()['results']]

    # Listing & isolation

    def test_employee_search_includes_inactive_and_stays_scoped(self):
        for i in range(21):
            self.create_user(f'user{i}', role=User.Role.DJELATNIK, company=self.company_a)
        own = self.create_user(
            'zadar',
            role=User.Role.DJELATNIK,
            company=self.company_a,
            is_active=False,
            last_name='Zadar',
        )
        self.create_user(
            'zadar2', role=User.Role.DJELATNIK, company=self.company_b, is_active=False
        )
        self.client.force_login(self.owner_a)
        data = self.client.get(self.URL, {'search': 'ZADAR'}).json()
        self.assertEqual([u['id'] for u in data['results']], [own.id])
        own.deactivated_by_admin = True
        own.save()
        self.assertTrue(
            self.client.get(self.URL, {'search': own.email}).json()['results'][0][
                'deactivated_by_admin'
            ]
        )
        response = self.client.post(self.URL, {'email': own.email}, format='json')
        self.assertIn('administrator', response.json()['errors']['email'][0])

    def test_owner_sees_only_own_employees_including_inactive(self):
        active = self.create_user(
            'emp_active', role=User.Role.DJELATNIK, company=self.company_a, last_name='Anić'
        )
        inactive = self.create_user(
            'emp_inactive',
            role=User.Role.DJELATNIK,
            company=self.company_a,
            last_name='Borić',
            is_active=False,
        )
        self.create_user('emp_b', role=User.Role.DJELATNIK, company=self.company_b)
        self.create_user('korisnik', role=User.Role.KORISNIK)
        self.create_user('admin', role=User.Role.ADMINISTRATOR)
        self.client.force_login(self.owner_a)

        ids = self.employee_ids()

        self.assertEqual(ids, [active.id, inactive.id])
        self.assertNotIn(self.owner_a.id, ids)

    def test_response_fields_shape(self):
        employee = self.create_user(
            'emp_a',
            email='emp.a@example.com',
            role=User.Role.DJELATNIK,
            company=self.company_a,
            first_name='Maja',
            last_name='Radić',
            is_active=True,
        )
        self.client.force_login(self.owner_a)

        item = self.client.get(self.URL).json()['results'][0]

        self.assertEqual(
            item,
            {
                'id': employee.id,
                'first_name': 'Maja',
                'last_name': 'Radić',
                'deactivated_by_admin': False,
                'email': 'emp.a@example.com',
                'is_active': True,
            },
        )

    def test_default_ordering_by_last_name_then_first_name_and_id(self):
        first = self.create_user(
            'e1',
            role=User.Role.DJELATNIK,
            company=self.company_a,
            first_name='Ana',
            last_name='Anić',
        )
        second = self.create_user(
            'e2',
            role=User.Role.DJELATNIK,
            company=self.company_a,
            first_name='Branko',
            last_name='Anić',
        )
        third = self.create_user(
            'e3',
            role=User.Role.DJELATNIK,
            company=self.company_a,
            first_name='Bruno',
            last_name='Babić',
        )
        self.create_user(
            'e0',
            role=User.Role.DJELATNIK,
            company=self.company_a,
            first_name='Zoran',
            last_name='Zorić',
        )
        self.client.force_login(self.owner_a)

        ids = self.employee_ids()

        self.assertEqual(ids[:3], [first.id, second.id, third.id])

    def test_default_page_size_is_20(self):
        for i in range(21):
            self.create_user(
                f'emp_{i:02d}',
                role=User.Role.DJELATNIK,
                company=self.company_a,
                last_name=f'Prezime{i:02d}',
            )
        self.client.force_login(self.owner_a)

        data = self.client.get(self.URL).json()

        self.assertEqual(data['count'], 21)
        self.assertEqual(len(data['results']), 20)
        self.assertIsNotNone(data['next'])

    # Adding employees

    def test_add_employee_matches_email_case_insensitively_and_ignores_extra_fields(self):
        customer = self.create_user(
            'ana',
            email='ana@example.com',
            first_name='Ana',
            last_name='Anić',
        )
        self.client.force_login(self.owner_a)

        response = self.client.post(
            self.URL,
            {
                'email': '  ANA@EXAMPLE.COM  ',
                'company': self.company_b.id,
                'role': User.Role.ADMINISTRATOR,
            },
            format='json',
        )

        self.assertEqual(response.status_code, 201)
        self.assertEqual(
            response.json(),
            {
                'id': customer.id,
                'first_name': 'Ana',
                'last_name': 'Anić',
                'deactivated_by_admin': False,
                'email': 'ana@example.com',
                'is_active': True,
            },
        )
        customer.refresh_from_db()
        self.assertEqual(customer.role, User.Role.DJELATNIK)
        self.assertEqual(customer.company_id, self.company_a.id)

    def test_add_nonexistent_email_returns_400(self):
        self.client.force_login(self.owner_a)

        response = self.client.post(self.URL, {'email': 'nitko@example.com'}, format='json')

        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.json()['errors']['email'], [EMPLOYEE_NOT_REGISTERED_ERROR])

    def test_add_inactive_user_returns_400(self):
        inactive_customer = self.create_user('neaktivan_k', is_active=False)
        inactive_employee = self.create_user(
            'neaktivan_d',
            role=User.Role.DJELATNIK,
            company=self.company_a,
            is_active=False,
        )
        self.client.force_login(self.owner_a)

        for target in (inactive_customer, inactive_employee):
            with self.subTest(username=target.username):
                response = self.client.post(self.URL, {'email': target.email}, format='json')
                self.assertEqual(response.status_code, 400)
                self.assertEqual(
                    response.json()['errors']['email'],
                    [
                        EMPLOYEE_NOT_REGISTERED_ERROR
                        if target == inactive_customer
                        else 'Djelatnik je već na popisu. Za povratak pristupa odaberite Aktiviraj.'
                    ],
                )
                original_role, original_company_id = target.role, target.company_id
                target.refresh_from_db()
                self.assertEqual(target.role, original_role)
                self.assertEqual(target.company_id, original_company_id)

    def test_add_existing_company_member_or_admin_returns_400(self):
        same_company_employee = self.create_user(
            'emp_same', role=User.Role.DJELATNIK, company=self.company_a
        )
        other_company_employee = self.create_user(
            'emp_other', role=User.Role.DJELATNIK, company=self.company_b
        )
        admin = self.create_user('admin_user', role=User.Role.ADMINISTRATOR)
        self.client.force_login(self.owner_a)

        for target in (
            same_company_employee,
            self.owner_a,
            other_company_employee,
            self.owner_b,
            admin,
        ):
            with self.subTest(username=target.username):
                response = self.client.post(self.URL, {'email': target.email}, format='json')
                self.assertEqual(response.status_code, 400)
                self.assertEqual(response.json()['errors']['email'], [EMPLOYEE_UNAVAILABLE_ERROR])
                original_role, original_company_id = target.role, target.company_id
                target.refresh_from_db()
                self.assertEqual(target.role, original_role)
                self.assertEqual(target.company_id, original_company_id)

    def test_add_invalid_email_payload_returns_400(self):
        self.client.force_login(self.owner_a)

        for payload in ({}, {'email': ''}, {'email': 'nije-email'}):
            with self.subTest(payload=payload):
                response = self.client.post(self.URL, payload, format='json')
                self.assertEqual(response.status_code, 400)
                self.assertIn('email', response.json()['errors'])

    # Updating & deactivating

    def test_patch_updates_allowed_fields_and_ignores_readonly_fields(self):
        employee = self.create_user(
            'emp_edit',
            email='emp.edit@example.com',
            role=User.Role.DJELATNIK,
            company=self.company_a,
            first_name='Staro',
            last_name='Ime',
        )
        self.client.force_login(self.owner_a)

        response = self.client.patch(
            self.detail_url(employee),
            {
                'first_name': 'Novo',
                'last_name': 'Prezime',
                'is_active': False,
                'email': 'hacked@example.com',
                'role': User.Role.VLASNIK,
                'company': self.company_b.id,
            },
            format='json',
        )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(
            response.json(),
            {
                'id': employee.id,
                'first_name': 'Novo',
                'last_name': 'Prezime',
                'deactivated_by_admin': False,
                'email': 'emp.edit@example.com',
                'is_active': False,
            },
        )
        employee.refresh_from_db()
        self.assertEqual(employee.first_name, 'Novo')
        self.assertEqual(employee.last_name, 'Prezime')
        self.assertFalse(employee.is_active)
        self.assertEqual(employee.email, 'emp.edit@example.com')
        self.assertEqual(employee.role, User.Role.DJELATNIK)
        self.assertEqual(employee.company_id, self.company_a.id)

        reactivate = self.client.patch(
            self.detail_url(employee), {'is_active': True}, format='json'
        )
        self.assertEqual(reactivate.status_code, 200)
        self.assertTrue(reactivate.json()['is_active'])
        employee.refresh_from_db()
        self.assertTrue(employee.is_active)

    def test_patch_invalid_values_return_400(self):
        employee = self.create_user('emp_val', role=User.Role.DJELATNIK, company=self.company_a)
        self.client.force_login(self.owner_a)

        cases = [
            ({'first_name': 'a' * 151}, 'first_name'),
            ({'first_name': None}, 'first_name'),
            ({'last_name': 'b' * 151}, 'last_name'),
            ({'is_active': None}, 'is_active'),
        ]
        for payload, field in cases:
            with self.subTest(payload=payload):
                response = self.client.patch(self.detail_url(employee), payload, format='json')
                self.assertEqual(response.status_code, 400)
                self.assertIn(field, response.json()['errors'])

    def test_owner_cannot_modify_self_or_other_users(self):
        emp_b = self.create_user('emp_b', role=User.Role.DJELATNIK, company=self.company_b)
        customer = self.create_user('cust', role=User.Role.KORISNIK)
        admin = self.create_user('adm', role=User.Role.ADMINISTRATOR)
        self.client.force_login(self.owner_a)

        for target in (self.owner_a, emp_b, customer, admin):
            with self.subTest(username=target.username):
                response = self.client.patch(
                    self.detail_url(target), {'first_name': 'Promjena'}, format='json'
                )
                self.assertEqual(response.status_code, 404)
                self.assertEqual(response.json()['code'], 'not_found')
                original_name = target.first_name
                target.refresh_from_db()
                self.assertEqual(target.first_name, original_name)

    def test_put_and_delete_return_405(self):
        employee = self.create_user('emp_m', role=User.Role.DJELATNIK, company=self.company_a)
        self.client.force_login(self.owner_a)

        put = self.client.put(
            self.detail_url(employee),
            {'first_name': 'X', 'last_name': 'Y', 'is_active': False},
            format='json',
        )
        delete = self.client.delete(self.detail_url(employee))

        self.assertEqual(put.status_code, 405)
        self.assertEqual(delete.status_code, 405)
        self.assertTrue(User.objects.filter(pk=employee.pk, is_active=True).exists())

    def test_partial_update_does_not_overwrite_concurrent_deactivation(self):
        employee = self.create_user(
            'emp_stale',
            role=User.Role.DJELATNIK,
            company=self.company_a,
            first_name='Staro',
            is_active=True,
        )
        deactivate_snapshot = User.objects.get(pk=employee.pk)
        rename_snapshot = User.objects.get(pk=employee.pk)

        deactivate_serializer = CompanyEmployeeUpdateSerializer(
            deactivate_snapshot, data={'is_active': False}, partial=True
        )
        self.assertTrue(deactivate_serializer.is_valid(), deactivate_serializer.errors)
        deactivate_serializer.save()

        rename_serializer = CompanyEmployeeUpdateSerializer(
            rename_snapshot, data={'first_name': 'Ana'}, partial=True
        )
        self.assertTrue(rename_serializer.is_valid(), rename_serializer.errors)
        rename_serializer.save()

        employee.refresh_from_db()
        self.assertEqual(employee.first_name, 'Ana')
        self.assertFalse(employee.is_active)
        self.assertEqual(rename_serializer.data['first_name'], 'Ana')
        self.assertFalse(rename_serializer.data['is_active'])

    def test_patch_locks_employee_row_and_preserves_deactivation_on_rename(self):
        employee = self.create_user(
            'emp_lock',
            role=User.Role.DJELATNIK,
            company=self.company_a,
            first_name='Staro',
            is_active=True,
        )
        self.client.force_login(self.owner_a)

        deactivate = self.client.patch(
            self.detail_url(employee), {'is_active': False}, format='json'
        )
        self.assertEqual(deactivate.status_code, 200)

        with CaptureQueriesContext(connection) as queries:
            rename = self.client.patch(
                self.detail_url(employee), {'first_name': 'Ana'}, format='json'
            )

        self.assertEqual(rename.status_code, 200)
        self.assertTrue(any('FOR UPDATE' in query['sql'] for query in queries))
        self.assertEqual(rename.json()['first_name'], 'Ana')
        self.assertFalse(rename.json()['is_active'])
        employee.refresh_from_db()
        self.assertEqual(employee.first_name, 'Ana')
        self.assertFalse(employee.is_active)

        empty = self.client.patch(self.detail_url(employee), {}, format='json')
        self.assertEqual(empty.status_code, 200)
        self.assertEqual(empty.json()['first_name'], 'Ana')
        self.assertFalse(empty.json()['is_active'])

    # Deactivation history & live panel access

    def test_deactivation_preserves_company_and_reservation_history(self):
        employee = self.create_user('emp_hist', role=User.Role.DJELATNIK, company=self.company_a)
        customer = self.create_user('cust_hist', role=User.Role.KORISNIK)
        category = Category.objects.create(name='Jedrilica')
        port = Port.objects.create(
            name='Split', latitude=Decimal('43.508133'), longitude=Decimal('16.440193')
        )
        vessel = Vessel.objects.create(
            company=self.company_a,
            category=category,
            home_port=port,
            name='Bonaca',
            length_m=Decimal('12.50'),
            max_people=8,
            cabins=3,
            year_built=2020,
            daily_price=Decimal('200.00'),
        )
        start = date.today() + timedelta(days=10)
        reservation = Reservation.objects.create(
            customer=customer,
            vessel=vessel,
            pickup_port=port,
            processed_by=employee,
            start_date=start,
            end_date=start + timedelta(days=3),
            number_of_people=4,
            status=Reservation.Status.CONFIRMED,
            daily_price=Decimal('200.00'),
            total_price=Decimal('600.00'),
        )
        self.client.force_login(self.owner_a)

        response = self.client.patch(self.detail_url(employee), {'is_active': False}, format='json')

        self.assertEqual(response.status_code, 200)
        employee.refresh_from_db()
        reservation.refresh_from_db()
        self.assertFalse(employee.is_active)
        self.assertEqual(employee.company_id, self.company_a.id)
        self.assertEqual(employee.role, User.Role.DJELATNIK)
        self.assertEqual(reservation.processed_by_id, employee.id)

    @override_settings(ROOT_URLCONF='accounts.tests')
    def test_added_employee_immediately_accesses_company_panel(self):
        emp_b = self.create_user('emp_b_panel', role=User.Role.DJELATNIK, company=self.company_b)
        customer = self.create_user('novi_djelatnik', email='novi@example.com')
        employee_client = APIClient()
        employee_client.force_login(customer)
        self.assertEqual(employee_client.get('/api/test/company-panel/').status_code, 403)

        self.client.force_login(self.owner_a)
        add_response = self.client.post(self.URL, {'email': customer.email}, format='json')
        self.assertEqual(add_response.status_code, 201)

        panel_response = employee_client.get('/api/test/company-panel/')
        self.assertEqual(panel_response.status_code, 200)
        returned_ids = [item['id'] for item in panel_response.json()['results']]
        self.assertIn(customer.id, returned_ids)
        self.assertNotIn(emp_b.id, returned_ids)

        me_response = employee_client.get('/api/auth/me/')
        self.assertEqual(me_response.status_code, 200)
        self.assertEqual(me_response.json()['role'], User.Role.DJELATNIK)

    @override_settings(ROOT_URLCONF='accounts.tests')
    def test_deactivated_employee_loses_panel_access(self):
        employee = self.create_user('emp_live', role=User.Role.DJELATNIK, company=self.company_a)
        employee_client = APIClient()
        employee_client.force_login(employee)
        self.assertEqual(employee_client.get('/api/test/company-panel/').status_code, 200)

        self.client.force_login(self.owner_a)
        response = self.client.patch(self.detail_url(employee), {'is_active': False}, format='json')
        self.assertEqual(response.status_code, 200)

        # Live session auth no longer authenticates an inactive user (same as RolePermissionTests).
        self.assertEqual(employee_client.get('/api/test/company-panel/').status_code, 401)
        self.assertEqual(employee_client.get('/api/auth/me/').status_code, 401)

        # Direct permission check on IsCompanyEmployee also denies an inactive user with 403.
        employee.refresh_from_db()
        direct_client = APIClient()
        direct_client.force_authenticate(user=employee)
        self.assertEqual(direct_client.get('/api/test/company-panel/').status_code, 403)

    # Permissions, CSRF & schema

    def test_anonymous_gets_401_on_all_endpoints(self):
        employee = self.create_user('emp_anon', role=User.Role.DJELATNIK, company=self.company_a)
        candidate = self.create_user('cand_anon')

        self.assertEqual(self.client.get(self.URL).status_code, 401)
        self.assertEqual(
            self.client.post(self.URL, {'email': candidate.email}, format='json').status_code, 401
        )
        self.assertEqual(
            self.client.patch(
                self.detail_url(employee), {'first_name': 'X'}, format='json'
            ).status_code,
            401,
        )

    def test_non_owner_roles_get_403_on_all_endpoints(self):
        employee = self.create_user('emp_role', role=User.Role.DJELATNIK, company=self.company_a)
        customer = self.create_user('cust_role', role=User.Role.KORISNIK)
        admin = self.create_user('admin_role', role=User.Role.ADMINISTRATOR)
        candidate = self.create_user('cand_role')

        for user in (customer, employee, admin):
            with self.subTest(role=user.role):
                self.client.force_login(user)
                self.assertEqual(self.client.get(self.URL).status_code, 403)
                self.assertEqual(
                    self.client.post(
                        self.URL, {'email': candidate.email}, format='json'
                    ).status_code,
                    403,
                )
                self.assertEqual(
                    self.client.patch(
                        self.detail_url(employee), {'first_name': 'X'}, format='json'
                    ).status_code,
                    403,
                )

    def test_owner_of_inactive_company_gets_403_on_all_endpoints(self):
        inactive_company = Company.objects.create(
            name='Neaktivna tvrtka',
            oib='98765432106',
            address='Rijeka',
            email='neaktivna@example.com',
            phone='+38551000001',
            is_active=False,
        )
        owner = self.create_user('vlasnik_n', role=User.Role.VLASNIK, company=inactive_company)
        employee = self.create_user('emp_n', role=User.Role.DJELATNIK, company=inactive_company)
        candidate = self.create_user('cand_n')
        self.client.force_login(owner)

        self.assertEqual(self.client.get(self.URL).status_code, 403)
        self.assertEqual(
            self.client.post(self.URL, {'email': candidate.email}, format='json').status_code, 403
        )
        self.assertEqual(
            self.client.patch(
                self.detail_url(employee), {'first_name': 'X'}, format='json'
            ).status_code,
            403,
        )

    def test_owner_without_company_gets_403(self):
        user = User(username='bez_tvrtke', email='bez@example.com', role=User.Role.VLASNIK)
        self.client.force_authenticate(user=user)

        self.assertEqual(self.client.get(self.URL).status_code, 403)

    def test_csrf_required_for_post_and_patch(self):
        candidate = self.create_user('csrf_cand')
        csrf_client = APIClient(enforce_csrf_checks=True)
        csrf_client.force_login(self.owner_a)
        csrf_client.get('/api/auth/me/')
        token = csrf_client.cookies[settings.CSRF_COOKIE_NAME].value

        self.assertEqual(
            csrf_client.post(self.URL, {'email': candidate.email}, format='json').status_code, 403
        )
        created = csrf_client.post(
            self.URL,
            {'email': candidate.email},
            format='json',
            headers={'X-CSRFToken': token},
        )
        self.assertEqual(created.status_code, 201)

        detail_url = self.detail_url(candidate)
        self.assertEqual(
            csrf_client.patch(detail_url, {'first_name': 'X'}, format='json').status_code, 403
        )
        updated = csrf_client.patch(
            detail_url,
            {'first_name': 'X'},
            format='json',
            headers={'X-CSRFToken': token},
        )
        self.assertEqual(updated.status_code, 200)

    def test_schema_describes_employee_endpoints(self):
        response = self.client.get(
            '/api/schema/', headers={'Accept': 'application/vnd.oai.openapi+json'}
        )
        self.assertEqual(response.status_code, 200)
        paths = json.loads(response.content)['paths']

        self.assertIn('/api/company/employees/', paths)
        self.assertIn('get', paths['/api/company/employees/'])
        self.assertIn('post', paths['/api/company/employees/'])

        self.assertIn('/api/company/employees/{id}/', paths)
        self.assertIn('patch', paths['/api/company/employees/{id}/'])
        self.assertNotIn('put', paths['/api/company/employees/{id}/'])
        self.assertNotIn('delete', paths['/api/company/employees/{id}/'])


class PlatformUserApiTests(APITestCase):
    URL = '/api/platform/users/'

    @classmethod
    def setUpTestData(cls):
        cls.admin = User.objects.create_user(
            'admin', 'admin@example.com', role=User.Role.ADMINISTRATOR
        )
        cls.customer = User.objects.create_user(
            'customer', 'more@example.com', first_name='Ana', last_name='Horvat'
        )
        cls.inactive = User.objects.create_user(
            'inactive', 'inactive@example.com', first_name='Ana', is_active=False
        )
        cls.owner = User.objects.create_user(
            'owner',
            'owner@example.com',
            role=User.Role.VLASNIK,
            first_name='Ana',
            company=Company.objects.create(name='Tvrtka A', oib='69435151530'),
        )
        cls.employee = User.objects.create_user(
            'employee',
            'employee@example.com',
            role=User.Role.DJELATNIK,
            company=Company.objects.create(name='Tvrtka B', oib='12345678903'),
        )

    def setUp(self):
        self.client.force_login(self.admin)

    def patch_user(self, user, **data):
        return self.client.patch(f'{self.URL}{user.pk}/', data, format='json')

    def test_activity_change_checks_role_under_lock(self):
        self.inactive.role = User.Role.ADMINISTRATOR
        self.inactive.save()
        response = self.patch_user(self.inactive, is_active=True, expected_role='KORISNIK')
        self.assertEqual(response.status_code, 409)
        self.inactive.refresh_from_db()
        self.assertFalse(self.inactive.is_active)

    def test_role_change_returns_409_when_user_became_owner(self):
        target = User.objects.create_user('became_owner', 'became.owner@example.com')
        target.role = User.Role.VLASNIK
        target.company = Company.objects.create(name='Tvrtka C', oib='36088071057')
        target.save(update_fields=['role', 'company'])
        response = self.patch_user(target, role='ADMINISTRATOR', expected_role='KORISNIK')
        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.json()['code'], 'role_changed')
        target.refresh_from_db()
        self.assertEqual(target.role, User.Role.VLASNIK)

    def test_company_role_and_activity_filters_combine(self):
        response = self.client.get(
            self.URL, {'company': self.owner.company_id, 'role': 'VLASNIK', 'is_active': 'true'}
        )
        self.assertEqual([u['id'] for u in response.json()['results']], [self.owner.id])

    def test_list_includes_inactive_accounts_and_multiple_companies(self):
        response = self.client.get(self.URL)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data['count'], 5)
        users = {u['id']: u for u in response.data['results']}
        self.assertFalse(users[self.inactive.pk]['is_active'])
        self.assertEqual(
            users[self.customer.pk],
            {
                'id': self.customer.pk,
                'first_name': 'Ana',
                'last_name': 'Horvat',
                'email': 'more@example.com',
                'role': 'KORISNIK',
                'company': None,
                'is_active': True,
            },
        )
        for user in (self.owner, self.employee):
            self.assertEqual(
                users[user.pk]['company'],
                {
                    'id': user.company_id,
                    'name': user.company.name,
                },
            )

        page = self.client.get(self.URL, {'page_size': 2}).data
        self.assertEqual(page['count'], 5)
        self.assertIsNotNone(page['next'])
        self.assertIsNone(page['previous'])
        self.assertEqual(page['results'], response.data['results'][:2])

    def test_search_and_filters_can_be_combined(self):
        for params, expected in [
            ({'search': 'hOrV'}, [self.customer]),
            ({'search': 'MORE@'}, [self.customer]),
            ({'search': 'ana'}, [self.customer, self.inactive, self.owner]),
            ({'role': 'VLASNIK'}, [self.owner]),
            ({'is_active': 'false'}, [self.inactive]),
            ({'search': 'ana', 'role': 'KORISNIK', 'is_active': 'true'}, [self.customer]),
        ]:
            with self.subTest(params=params):
                response = self.client.get(self.URL, params)
                self.assertEqual(response.status_code, 200)
                self.assertCountEqual(
                    [u['id'] for u in response.data['results']], [u.pk for u in expected]
                )

    def test_role_changes_apply_to_an_existing_session_on_the_next_request(self):
        session = APIClient()
        session.force_login(self.customer)
        self.assertEqual(session.get(self.URL).status_code, 403)
        for role, status_code in [('ADMINISTRATOR', 200), ('KORISNIK', 403)]:
            response = self.patch_user(self.customer, role=role)
            self.assertEqual(response.status_code, 200)
            self.assertEqual(response.data['role'], role)
            self.assertEqual(session.get(self.URL).status_code, status_code)
            self.assertEqual(session.get('/api/auth/me/').data['role'], role)

    def test_company_members_lose_access_but_keep_their_role_and_company(self):
        for user in (self.owner, self.employee):
            with self.subTest(role=user.role):
                session = APIClient()
                session.force_login(user)
                self.assertEqual(session.get('/api/auth/me/').status_code, 200)
                response = self.patch_user(user, is_active=False)
                self.assertEqual(response.status_code, 200)
                self.assertFalse(response.data['is_active'])
                self.assertEqual(response.data['company']['id'], user.company_id)
                self.assertIn(session.get('/api/auth/me/').status_code, (401, 403))
                saved = User.objects.get(pk=user.pk)
                self.assertEqual(saved.role, user.role)
                self.assertEqual(saved.company_id, user.company_id)
                self.assertFalse(saved.is_active)

    def test_can_reactivate_and_promote_without_editing_identity_or_django_permissions(self):
        response = self.patch_user(
            self.inactive,
            role='ADMINISTRATOR',
            is_active=True,
            first_name='Drugo',
            last_name='Ime',
            email='new@example.com',
            company=self.owner.company_id,
            is_staff=True,
            is_superuser=True,
        )
        self.assertEqual(response.status_code, 200)
        self.inactive.refresh_from_db()
        self.assertTrue(self.inactive.is_active)
        self.assertEqual(self.inactive.role, User.Role.ADMINISTRATOR)
        self.assertEqual(self.inactive.first_name, 'Ana')
        self.assertEqual(self.inactive.last_name, '')
        self.assertEqual(self.inactive.email, 'inactive@example.com')
        self.assertIsNone(self.inactive.company_id)
        self.assertFalse(self.inactive.is_staff)
        self.assertFalse(self.inactive.is_superuser)

    def test_company_roles_cannot_be_assigned_or_changed_even_with_a_status_update(self):
        for user, role in [
            (self.customer, 'VLASNIK'),
            (self.customer, 'DJELATNIK'),
            (self.customer, 'UNKNOWN'),
            (self.owner, 'KORISNIK'),
            (self.employee, 'ADMINISTRATOR'),
        ]:
            with self.subTest(user=user, role=role):
                response = self.patch_user(user, role=role, is_active=False)
                self.assertEqual(response.status_code, 400)
                self.assertEqual(
                    response.data['errors']['role'],
                    ['Vlasnika dodjeljuje obrazac tvrtke, a djelatnika vlasnik u panelu tvrtke.'],
                )
                saved = User.objects.get(pk=user.pk)
                self.assertEqual(saved.role, user.role)
                self.assertTrue(saved.is_active)

    def test_admin_cannot_demote_or_deactivate_self(self):
        for data in [
            {'role': 'KORISNIK'},
            {'is_active': False},
            {'role': 'KORISNIK', 'is_active': False},
        ]:
            with self.subTest(data=data):
                response = self.patch_user(self.admin, **data)
                self.assertEqual(response.status_code, 400)
                self.assertEqual(set(response.data['errors']), set(data))
                self.admin.refresh_from_db()
                self.assertTrue(self.admin.is_active)
                self.assertEqual(self.admin.role, User.Role.ADMINISTRATOR)

    def test_empty_or_invalid_patch_does_not_change_role(self):
        for data in [
            {},
            {'email': 'new@example.com'},
            {'role': 'ADMINISTRATOR', 'is_active': None},
        ]:
            with self.subTest(data=data):
                response = self.patch_user(self.customer, **data)
                self.assertEqual(response.status_code, 400)
                self.customer.refresh_from_db()
                self.assertEqual(self.customer.role, User.Role.KORISNIK)
                self.assertEqual(self.customer.email, 'more@example.com')

    def test_patch_requires_csrf_token(self):
        client = APIClient(enforce_csrf_checks=True)
        client.force_login(self.admin)
        url = f'{self.URL}{self.customer.pk}/'
        data = {'role': 'ADMINISTRATOR'}
        self.assertEqual(client.patch(url, data, format='json').status_code, 403)
        client.get('/api/auth/me/')
        token = client.cookies[settings.CSRF_COOKIE_NAME].value
        response = client.patch(url, data, format='json', HTTP_X_CSRFTOKEN=token)
        self.assertEqual(response.status_code, 200)

    def test_both_endpoints_require_platform_admin(self):
        self.client.logout()
        self.assertEqual(self.client.get(self.URL).status_code, 401)
        self.assertEqual(self.patch_user(self.admin, is_active=False).status_code, 401)
        for user in (self.customer, self.owner, self.employee):
            with self.subTest(role=user.role):
                self.client.force_login(user)
                self.assertEqual(self.client.get(self.URL).status_code, 403)
                self.assertEqual(self.patch_user(self.admin, is_active=False).status_code, 403)

    def test_no_create_replace_or_delete_and_missing_user_returns_404(self):
        self.assertEqual(self.client.post(self.URL, {}).status_code, 405)
        url = f'{self.URL}{self.customer.pk}/'
        self.assertEqual(self.client.put(url, {}).status_code, 405)
        self.assertEqual(self.client.delete(url).status_code, 405)
        self.assertEqual(self.client.patch(f'{self.URL}0/', {'is_active': False}).status_code, 404)

    def test_schema_describes_filters_and_patch(self):
        response = self.client.get(
            '/api/schema/', headers={'Accept': 'application/vnd.oai.openapi+json'}
        )
        paths = json.loads(response.content)['paths']
        params = paths[self.URL]['get']['parameters']
        self.assertTrue({'search', 'role', 'is_active'} <= {p['name'] for p in params})
        self.assertEqual(set(paths[self.URL + '{id}/']), {'patch'})

    def _create_reservation(self, customer, status):
        category, _ = Category.objects.get_or_create(name='Jedrilica')
        port, _ = Port.objects.get_or_create(
            name='Split',
            defaults={'latitude': Decimal('43.508133'), 'longitude': Decimal('16.440193')},
        )
        vessel, _ = Vessel.objects.get_or_create(
            company=self.owner.company,
            name='Maestral',
            defaults={
                'category': category,
                'home_port': port,
                'length_m': Decimal('11.00'),
                'max_people': 6,
                'cabins': 2,
                'year_built': 2021,
                'daily_price': Decimal('150.00'),
            },
        )
        offset = Reservation.objects.count() * 10 + 5
        start = date.today() + timedelta(days=offset)
        return Reservation.objects.create(
            customer=customer,
            vessel=vessel,
            pickup_port=port,
            start_date=start,
            end_date=start + timedelta(days=2),
            number_of_people=2,
            status=status,
            daily_price=Decimal('150.00'),
            total_price=Decimal('300.00'),
        )

    def test_admin_deactivation_cannot_be_overridden_by_company_owner(self):
        owner_client = APIClient()
        owner_client.force_login(self.owner)
        company_employee = User.objects.create_user(
            'company_emp',
            'company-emp@example.com',
            role=User.Role.DJELATNIK,
            company=self.owner.company,
            first_name='Staro',
        )
        employee_url = f'/api/company/employees/{company_employee.pk}/'

        admin_deactivate = self.patch_user(company_employee, is_active=False)
        self.assertEqual(admin_deactivate.status_code, 200)
        company_employee.refresh_from_db()
        self.assertFalse(company_employee.is_active)
        self.assertTrue(company_employee.deactivated_by_admin)

        for payload in ({'is_active': True}, {'first_name': 'Novo', 'is_active': True}):
            with self.subTest(payload=payload):
                blocked = owner_client.patch(employee_url, payload, format='json')
                self.assertEqual(blocked.status_code, 400)
                self.assertEqual(
                    blocked.data['errors']['is_active'], [ADMIN_DEACTIVATED_EMPLOYEE_ERROR]
                )
                company_employee.refresh_from_db()
                self.assertFalse(company_employee.is_active)
                self.assertEqual(company_employee.first_name, 'Staro')
                self.assertTrue(company_employee.deactivated_by_admin)

        rename = owner_client.patch(employee_url, {'first_name': 'Novo'}, format='json')
        self.assertEqual(rename.status_code, 200)
        company_employee.refresh_from_db()
        self.assertEqual(company_employee.first_name, 'Novo')
        self.assertFalse(company_employee.is_active)
        self.assertTrue(company_employee.deactivated_by_admin)

        admin_reactivate = self.patch_user(company_employee, is_active=True)
        self.assertEqual(admin_reactivate.status_code, 200)
        company_employee.refresh_from_db()
        self.assertTrue(company_employee.is_active)
        self.assertFalse(company_employee.deactivated_by_admin)

        owner_deactivate = owner_client.patch(employee_url, {'is_active': False}, format='json')
        self.assertEqual(owner_deactivate.status_code, 200)
        owner_reactivate = owner_client.patch(employee_url, {'is_active': True}, format='json')
        self.assertEqual(owner_reactivate.status_code, 200)

        owner_client.patch(employee_url, {'is_active': False}, format='json')
        admin_confirm_deactivation = self.patch_user(company_employee, is_active=False)
        self.assertEqual(admin_confirm_deactivation.status_code, 200)
        company_employee.refresh_from_db()
        self.assertTrue(company_employee.deactivated_by_admin)
        blocked_again = owner_client.patch(employee_url, {'is_active': True}, format='json')
        self.assertEqual(blocked_again.status_code, 400)
        self.assertEqual(
            blocked_again.data['errors']['is_active'], [ADMIN_DEACTIVATED_EMPLOYEE_ERROR]
        )

        final_reactivate = self.patch_user(company_employee, is_active=True)
        self.assertEqual(final_reactivate.status_code, 200)
        company_employee.refresh_from_db()
        self.assertTrue(company_employee.is_active)
        self.assertFalse(company_employee.deactivated_by_admin)

    def test_patch_locks_active_admins_and_target_row(self):
        with CaptureQueriesContext(connection) as queries:
            response = self.patch_user(self.customer, is_active=False)
        self.assertEqual(response.status_code, 200)
        sql_statements = [query['sql'] for query in queries]
        self.assertTrue(any('FOR UPDATE' in sql for sql in sql_statements))
        self.assertTrue(any('FOR UPDATE OF "accounts_user"' in sql for sql in sql_statements))

    def test_last_active_admin_cannot_be_demoted_or_deactivated(self):
        other_user = User.objects.create_user('other_actor', 'other-actor@example.com')
        request = RequestFactory().patch(f'{self.URL}{self.admin.pk}/')
        request.user = other_user

        demote = PlatformUserUpdateSerializer(
            self.admin,
            data={'role': User.Role.KORISNIK},
            partial=True,
            context={'request': request},
        )
        self.assertFalse(demote.is_valid())
        self.assertEqual(demote.errors['role'], [LAST_ADMIN_ERROR])

        deactivate = PlatformUserUpdateSerializer(
            self.admin,
            data={'is_active': False},
            partial=True,
            context={'request': request},
        )
        self.assertFalse(deactivate.is_valid())
        self.assertEqual(deactivate.errors['is_active'], [LAST_ADMIN_ERROR])

    def test_inactive_admin_can_be_demoted_and_second_active_admin_allows_change(self):
        inactive_admin = User.objects.create_user(
            'inactive_admin',
            'inactive-admin@example.com',
            role=User.Role.ADMINISTRATOR,
            is_active=False,
        )
        demote_inactive = self.patch_user(inactive_admin, role=User.Role.KORISNIK)
        self.assertEqual(demote_inactive.status_code, 200)
        self.assertEqual(demote_inactive.data['role'], User.Role.KORISNIK)

        second_admin = User.objects.create_user(
            'second_admin', 'second-admin@example.com', role=User.Role.ADMINISTRATOR
        )
        demote_second = self.patch_user(second_admin, role=User.Role.KORISNIK)
        self.assertEqual(demote_second.status_code, 200)
        self.assertEqual(demote_second.data['role'], User.Role.KORISNIK)

        third_admin = User.objects.create_user(
            'third_admin', 'third-admin@example.com', role=User.Role.ADMINISTRATOR
        )
        deactivate_third = self.patch_user(third_admin, is_active=False)
        self.assertEqual(deactivate_third.status_code, 200)
        self.assertFalse(deactivate_third.data['is_active'])

    def test_customer_with_active_reservations_cannot_become_admin(self):
        for status in (Reservation.Status.REQUESTED, Reservation.Status.CONFIRMED):
            with self.subTest(status=status):
                customer = User.objects.create_user(
                    f'cust_{status.lower()}', f'cust-{status.lower()}@example.com'
                )
                self._create_reservation(customer, status)
                response = self.patch_user(customer, role=User.Role.ADMINISTRATOR)
                self.assertEqual(response.status_code, 400)
                self.assertEqual(response.data['errors']['role'], [ACTIVE_RESERVATIONS_ROLE_ERROR])
                customer.refresh_from_db()
                self.assertEqual(customer.role, User.Role.KORISNIK)

                if status == Reservation.Status.REQUESTED:
                    deactivated = self.patch_user(customer, is_active=False)
                    self.assertEqual(deactivated.status_code, 200)
                    customer.refresh_from_db()
                    self.assertFalse(customer.is_active)

    def test_customer_with_only_finished_reservations_can_become_admin(self):
        customer = User.objects.create_user('cust_done', 'cust-done@example.com')
        for status in (
            Reservation.Status.REJECTED,
            Reservation.Status.CANCELLED,
            Reservation.Status.COMPLETED,
        ):
            self._create_reservation(customer, status)
        response = self.patch_user(customer, role=User.Role.ADMINISTRATOR)
        self.assertEqual(response.status_code, 200)
        customer.refresh_from_db()
        self.assertEqual(customer.role, User.Role.ADMINISTRATOR)


class PlatformUserConcurrentAdminTests(TransactionTestCase):
    URL = '/api/platform/users/'

    def setUp(self):
        self.admin_1 = User.objects.create_user(
            'admin_1', 'admin1@example.com', role=User.Role.ADMINISTRATOR
        )
        self.admin_2 = User.objects.create_user(
            'admin_2', 'admin2@example.com', role=User.Role.ADMINISTRATOR
        )

    def _run_concurrent_patch(self, payload):
        client_1 = APIClient()
        client_2 = APIClient()
        client_1.force_login(self.admin_1)
        client_2.force_login(self.admin_2)
        barrier = threading.Barrier(2)
        results = []

        def send(client, target):
            try:
                barrier.wait()
                response = client.patch(f'{self.URL}{target.pk}/', payload, format='json')
                results.append(response.status_code)
            except Exception as exc:  # noqa: BLE001 - reported in assertion
                results.append(repr(exc))
            finally:
                connection.close()

        threads = [
            threading.Thread(target=send, args=(client_1, self.admin_2)),
            threading.Thread(target=send, args=(client_2, self.admin_1)),
        ]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join(timeout=30)
        return results

    def test_concurrent_mutual_demotion_keeps_one_active_admin(self):
        results = self._run_concurrent_patch({'role': User.Role.KORISNIK})
        self.assertEqual(results.count(200), 1, results)
        other_status = [code for code in results if code != 200]
        self.assertEqual(len(other_status), 1, results)
        self.assertIn(other_status[0], (401, 403), results)
        self.assertEqual(
            User.objects.filter(role=User.Role.ADMINISTRATOR, is_active=True).count(), 1
        )

    def test_concurrent_mutual_deactivation_keeps_one_active_admin(self):
        results = self._run_concurrent_patch({'is_active': False})
        self.assertEqual(results.count(200), 1, results)
        other_status = [code for code in results if code != 200]
        self.assertEqual(len(other_status), 1, results)
        self.assertIn(other_status[0], (401, 403), results)
        self.assertEqual(
            User.objects.filter(role=User.Role.ADMINISTRATOR, is_active=True).count(), 1
        )
