from django.contrib.admin.sites import AdminSite
from django.contrib.auth import get_user_model
from django.core.exceptions import ValidationError
from django.db import IntegrityError, transaction
from django.db.models.deletion import ProtectedError
from django.test import TestCase
from rest_framework.test import APITestCase

from .admin import CompanyAdmin
from .models import Company
from .serializers import COMPANY_MISMATCH_ERROR

User = get_user_model()

VALID_OIB = '69435151530'
OTHER_VALID_OIB = '12345678903'


def company_data(**overrides):
    data = {
        'name': 'Test Charter',
        'oib': VALID_OIB,
        'address': 'Riva 1, 21000 Split',
        'email': 'test@example.com',
        'phone': '+385911234567',
    }
    data.update(overrides)
    return data


def build_company(**overrides):
    """Nespremljena tvrtka, za testove s full_clean()."""
    return Company(**company_data(**overrides))


def create_company(**overrides):
    return Company.objects.create(**company_data(**overrides))


class CompanyModelTests(TestCase):
    def test_company_string_representation(self):
        company = build_company(name='Adria Charter')

        self.assertEqual(str(company), 'Adria Charter')

    def test_company_is_active_by_default(self):
        company = create_company()

        self.assertTrue(company.is_active)

    def test_companies_are_ordered_by_name(self):
        create_company(name='Zeta', oib=VALID_OIB)
        create_company(name='Alfa', oib=OTHER_VALID_OIB)

        names = list(Company.objects.values_list('name', flat=True))

        self.assertEqual(names, ['Alfa', 'Zeta'])


class CompanyOibTests(TestCase):
    def assertOibRejected(self, oib):
        with self.assertRaises(ValidationError) as ctx:
            build_company(oib=oib).full_clean()

        self.assertIn('oib', ctx.exception.message_dict)

    def test_valid_oib_passes_validation(self):
        build_company().full_clean()

    def test_oib_must_have_exactly_11_digits(self):
        for oib in ['12345', '1234567890', '123456789012', '']:
            with self.subTest(oib=oib):
                self.assertOibRejected(oib)

    def test_oib_cannot_contain_letters_or_spaces(self):
        for oib in ['6943515153A', '69435 51530', '6943515153-']:
            with self.subTest(oib=oib):
                self.assertOibRejected(oib)

    def test_oib_with_wrong_check_digit_is_rejected(self):
        self.assertOibRejected('12345678901')

    def test_all_zero_oib_is_rejected(self):
        self.assertOibRejected('00000000000')

    def test_non_ascii_digit_is_rejected_without_crashing(self):
        # '²'.isdigit() je True, a int('²') bi bacio ValueError.
        self.assertOibRejected('6943515153²')

    def test_oib_is_unique_in_validation(self):
        create_company(oib=VALID_OIB)

        with self.assertRaises(ValidationError) as ctx:
            build_company(name='Druga tvrtka', oib=VALID_OIB).full_clean()

        self.assertIn('oib', ctx.exception.message_dict)

    def test_oib_is_unique_in_database(self):
        create_company(oib=VALID_OIB)

        with self.assertRaises(IntegrityError), transaction.atomic():
            create_company(name='Druga tvrtka', oib=VALID_OIB)


class CompanyUserRelationTests(TestCase):
    def test_user_can_be_created_without_company(self):
        user = User.objects.create_user(username='ana', email='ana@example.com')

        self.assertIsNone(user.company)

    def test_company_lists_its_employees(self):
        company = create_company()
        user = User.objects.create_user(
            username='ana',
            email='ana@example.com',
            company=company,
            role=User.Role.DJELATNIK,
        )

        self.assertEqual(list(company.employees.all()), [user])

    def test_company_cannot_be_deleted_if_it_has_employees(self):
        company = create_company()
        User.objects.create_user(
            username='ana',
            email='ana@example.com',
            password='test123',
            role=User.Role.DJELATNIK,
            company=company,
        )

        with self.assertRaises(ProtectedError):
            company.delete()

        self.assertTrue(Company.objects.filter(pk=company.pk).exists())

    def test_company_without_employees_can_be_deleted(self):
        company = create_company()

        company.delete()

        self.assertFalse(Company.objects.exists())


class UserCompanyChoicesTests(TestCase):
    def validate_company_choice(self, company):
        user = User(username='ana', email='ana@example.com', company=company)
        field = User._meta.get_field('company')
        field.validate(company.pk, user)

    def test_active_company_is_a_valid_choice(self):
        company = create_company()

        self.validate_company_choice(company)

    def test_inactive_company_is_not_a_valid_choice(self):
        company = create_company(is_active=False)

        with self.assertRaises(ValidationError):
            self.validate_company_choice(company)


class CompanyAdminTests(TestCase):
    def setUp(self):
        self.model_admin = CompanyAdmin(Company, AdminSite())

    def test_companies_cannot_be_deleted_in_admin(self):
        company = create_company()

        self.assertFalse(self.model_admin.has_delete_permission(None))
        self.assertFalse(self.model_admin.has_delete_permission(None, company))

    def test_deactivate_action_deactivates_selected_companies(self):
        first = create_company(oib=VALID_OIB)
        second = create_company(name='Druga tvrtka', oib=OTHER_VALID_OIB)

        self.model_admin.deactivate(None, Company.objects.all())

        first.refresh_from_db()
        second.refresh_from_db()
        self.assertFalse(first.is_active)
        self.assertFalse(second.is_active)


class PublicCompanyApiTests(APITestCase):
    def test_list_public_without_login(self):
        create_company()

        response = self.client.get('/api/companies/')

        self.assertEqual(response.status_code, 200)

    def test_inactive_company_not_in_list(self):
        create_company(name='Aktivna', oib=VALID_OIB)
        create_company(name='Neaktivna', oib=OTHER_VALID_OIB, is_active=False)

        response = self.client.get('/api/companies/')

        names = [c['name'] for c in response.json()['results']]
        self.assertEqual(names, ['Aktivna'])

    def test_inactive_company_detail_returns_404(self):
        company = create_company(is_active=False)

        response = self.client.get(f'/api/companies/{company.id}/')

        self.assertEqual(response.status_code, 404)
        self.assertEqual(response.json()['code'], 'not_found')

    def test_oib_not_in_response(self):
        company = create_company()

        response = self.client.get(f'/api/companies/{company.id}/')

        self.assertEqual(response.status_code, 200)
        self.assertNotIn('oib', response.json())


class CompanyProfileApiTests(APITestCase):
    url = '/api/company/profile/'

    @classmethod
    def setUpTestData(cls):
        cls.company = create_company()
        cls.owner = User.objects.create_user(
            username='owner', email='owner@example.com', role=User.Role.VLASNIK, company=cls.company
        )

    def test_owner_only_reads_and_updates_own_company(self):
        other = create_company(name='Druga tvrtka', oib=OTHER_VALID_OIB, phone='222')
        self.client.force_login(self.owner)

        response = self.client.get(self.url, {'company': other.id})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), company_data(id=self.company.id))

        response = self.client.patch(
            self.url, {'id': other.id, 'company': other.id, 'phone': '111'}, format='json'
        )
        self.assertEqual(response.status_code, 400)
        self.assertEqual(
            response.json()['errors'],
            {'id': [COMPANY_MISMATCH_ERROR], 'company': [COMPANY_MISMATCH_ERROR]},
        )
        self.company.refresh_from_db()
        other.refresh_from_db()
        self.assertEqual(self.company.phone, company_data()['phone'])
        self.assertEqual(other.phone, '222')

        response = self.client.patch(self.url, {'phone': '111'}, format='json')
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), company_data(id=self.company.id, phone='111'))
        self.company.refresh_from_db()
        other.refresh_from_db()
        self.assertEqual(self.company.phone, '111')
        self.assertEqual(other.phone, '222')

    def test_patch_rejects_mismatched_company_identifiers_without_existence_check(self):
        other = create_company(name='Druga tvrtka', oib=OTHER_VALID_OIB, phone='222')
        self.client.force_login(self.owner)

        payload_cases = [
            ({'id': other.id + 9999, 'phone': '111'}, 'id'),
            ({'company': other.id + 9999, 'phone': '111'}, 'company'),
            ({'company_id': other.id, 'phone': '111'}, 'company_id'),
            ({'id': True, 'phone': '111'}, 'id'),
            ({'company': 'abc', 'phone': '111'}, 'company'),
            ({'id': None, 'phone': '111'}, 'id'),
        ]
        for payload, field in payload_cases:
            with self.subTest(payload=payload):
                response = self.client.patch(self.url, payload, format='json')
                self.assertEqual(response.status_code, 400)
                self.assertEqual(response.json()['errors'], {field: [COMPANY_MISMATCH_ERROR]})
                self.company.refresh_from_db()
                self.assertEqual(self.company.phone, company_data()['phone'])

        query_response = self.client.patch(
            f'{self.url}?company={other.id}', {'phone': '111'}, format='json'
        )
        self.assertEqual(query_response.status_code, 400)
        self.assertEqual(query_response.json()['errors'], {'company': [COMPANY_MISMATCH_ERROR]})
        self.company.refresh_from_db()
        self.assertEqual(self.company.phone, company_data()['phone'])

        own_response = self.client.patch(
            self.url, {'id': self.company.id, 'phone': '333'}, format='json'
        )
        self.assertEqual(own_response.status_code, 200)
        self.company.refresh_from_db()
        self.assertEqual(self.company.phone, '333')

    def test_contact_changes_are_public_but_identity_and_status_are_protected(self):
        self.client.force_login(self.owner)
        contact = {'address': 'Riva 2, Zadar', 'email': 'info@example.com', 'phone': '+38523123456'}
        data = {**contact, 'name': 'Novi naziv', 'oib': OTHER_VALID_OIB, 'is_active': False}

        response = self.client.patch(self.url, data, format='json')

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), company_data(id=self.company.id, **contact))
        self.company.refresh_from_db()
        self.assertEqual(self.company.oib, VALID_OIB)
        self.client.logout()
        public = self.client.get(f'/api/companies/{self.company.id}/')
        self.assertEqual(public.status_code, 200)
        self.assertEqual(public.json(), {'id': self.company.id, 'name': 'Test Charter', **contact})

    def test_invalid_email_prevents_the_entire_update(self):
        self.client.force_login(self.owner)
        response = self.client.patch(self.url, {'email': 'invalid', 'phone': '111'}, format='json')

        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.json()['errors'], {'email': ['Unesite valjanu adresu e-pošte.']})
        self.company.refresh_from_db()
        self.assertEqual(self.company.phone, company_data()['phone'])

    def test_contact_fields_cannot_be_cleared(self):
        self.client.force_login(self.owner)
        for value in ('', '   ', None):
            with self.subTest(value=value):
                data = dict.fromkeys(['address', 'email', 'phone'], value)
                response = self.client.patch(self.url, data, format='json')
                self.assertEqual(response.status_code, 400)
                self.assertEqual(
                    response.json()['errors'],
                    {field: ['Ovo polje ne smije biti prazno.'] for field in data},
                )

    def assert_profile_denied(self, status):
        self.assertEqual(self.client.get(self.url).status_code, status)
        response = self.client.patch(self.url, {'phone': '111'}, format='json')
        self.assertEqual(response.status_code, status)

    def test_anonymous_access_requires_login(self):
        self.assert_profile_denied(401)

    def test_non_owners_are_forbidden(self):
        for role in (User.Role.DJELATNIK, User.Role.KORISNIK, User.Role.ADMINISTRATOR):
            with self.subTest(role=role):
                user = User.objects.create_user(
                    username=role,
                    email=f'{role}@example.com',
                    role=role,
                    company=self.company if role == User.Role.DJELATNIK else None,
                )
                self.client.force_login(user)
                self.assert_profile_denied(403)

    def test_inactive_company_is_forbidden(self):
        self.client.force_login(self.owner)
        self.company.is_active = False
        self.company.save(update_fields=['is_active'])
        self.assert_profile_denied(403)
