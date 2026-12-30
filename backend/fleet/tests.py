import json
import tempfile
from datetime import date, timedelta
from decimal import Decimal
from io import BytesIO, StringIO
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.core.exceptions import ValidationError
from django.core.files.storage import default_storage
from django.core.files.uploadedfile import SimpleUploadedFile
from django.core.management import call_command
from django.core.management.base import CommandError
from django.db import IntegrityError, connection, transaction
from django.db.models.deletion import ProtectedError
from django.test import TestCase, override_settings
from django.test.utils import CaptureQueriesContext
from django.utils import timezone
from PIL import Image
from rest_framework import exceptions, serializers
from rest_framework.request import Request
from rest_framework.test import APIClient, APIRequestFactory, APITestCase

from accounts.models import User
from companies.models import Company
from companies.serializers import COMPANY_MISMATCH_ERROR
from reservations.domain import RentalPeriod
from reservations.models import Reservation
from reservations.services import default_service

from .filters import StableOrderingFilter
from .images import make_thumbnail
from .models import Category, Photo, Port, Service, Unavailability, Vessel
from .serializers import (
    CompanyServiceSerializer,
    PlatformCategorySerializer,
    PlatformPortSerializer,
)
from .views import VesselViewSet


class CategoryTests(TestCase):
    def test_str_returns_name(self):
        self.assertEqual(str(Category(name='Jedrilica')), 'Jedrilica')

    def test_duplicate_name_rejected(self):
        Category.objects.create(name='Jedrilica')
        # atomic - kod greške, promjene u bazi se ponište tako da se test nastavi normalno
        with self.assertRaises(IntegrityError), transaction.atomic():
            Category.objects.create(name='Jedrilica')

    def test_duplicate_name_rejected_case_insensitive(self):
        Category.objects.create(name='Jedrilica')
        with self.assertRaises(IntegrityError), transaction.atomic():
            Category.objects.create(name='jedrilica')

    def test_duplicate_name_with_spaces_rejected(self):
        Category.objects.create(name='Jedrilica')
        with self.assertRaises(IntegrityError), transaction.atomic():
            Category.objects.create(name=' Jedrilica ')

    def test_ordering_by_name(self):
        Category.objects.create(name='Katamaran')
        Category.objects.create(name='Jedrilica')
        names = list(Category.objects.values_list('name', flat=True))
        self.assertEqual(names, ['Jedrilica', 'Katamaran'])


class PortTests(TestCase):
    def make_port(self, name='Split', lat='43.508133', lon='16.440193'):
        return Port(name=name, latitude=Decimal(lat), longitude=Decimal(lon))

    def test_valid_port_passes_validation(self):
        self.make_port().full_clean()  # full_clean() sam pokreće validatore

    def test_latitude_above_range_rejected(self):
        with self.assertRaises(ValidationError):
            self.make_port(lat='90.5').full_clean()

    def test_latitude_below_range_rejected(self):
        with self.assertRaises(ValidationError):
            self.make_port(lat='-90.5').full_clean()

    def test_longitude_above_range_rejected(self):
        with self.assertRaises(ValidationError):
            self.make_port(lon='180.5').full_clean()

    def test_longitude_below_range_rejected(self):
        with self.assertRaises(ValidationError):
            self.make_port(lon='-180.5').full_clean()

    def test_latitude_out_of_range_rejected_by_database(self):
        # baza mora odbiti krive koordinate i bez full_clean()
        with self.assertRaises(IntegrityError), transaction.atomic():
            self.make_port(lat='123').save()

    def test_longitude_out_of_range_rejected_by_database(self):
        with self.assertRaises(IntegrityError), transaction.atomic():
            self.make_port(lon='500').save()

    def test_duplicate_name_rejected(self):
        self.make_port().save()
        with self.assertRaises(IntegrityError), transaction.atomic():
            self.make_port().save()

    def test_duplicate_name_rejected_case_insensitive(self):
        self.make_port().save()
        with self.assertRaises(IntegrityError), transaction.atomic():
            self.make_port(name='split').save()

    def test_coordinates_keep_precision(self):
        self.make_port().save()
        port = Port.objects.get(name='Split')
        self.assertEqual(port.latitude, Decimal('43.508133'))
        self.assertEqual(port.longitude, Decimal('16.440193'))


class PublicApiTests(APITestCase):
    def test_categories_public_sorted_not_paginated(self):
        Category.objects.create(name='Katamaran')
        Category.objects.create(name='Jedrilica')

        response = self.client.get('/api/categories/')

        self.assertEqual(response.status_code, 200)
        self.assertEqual([c['name'] for c in response.json()], ['Jedrilica', 'Katamaran'])
        self.assertEqual(set(response.json()[0]), {'id', 'name'})

    def test_ports_public_sorted_with_coordinates(self):
        Port.objects.create(
            name='Zadar', latitude=Decimal('44.119371'), longitude=Decimal('15.231365')
        )
        Port.objects.create(
            name='Split', latitude=Decimal('43.508133'), longitude=Decimal('16.440193')
        )
        Port.objects.create(
            name='Pula', latitude=Decimal('44.866623'), longitude=Decimal('13.849578')
        )

        response = self.client.get('/api/ports/')

        self.assertEqual(response.status_code, 200)
        data = response.json()
        self.assertEqual([p['name'] for p in data], ['Pula', 'Split', 'Zadar'])
        self.assertEqual(set(data[0]), {'id', 'name', 'latitude', 'longitude'})


class VesselTests(TestCase):
    def setUp(self):
        self.company = Company.objects.create(
            name='Adria Charter',
            oib='69435151530',
            address='Riva 1, Split',
            email='info@adria.example',
            phone='+385911234567',
        )
        self.category = Category.objects.create(name='Jedrilica')
        self.port = Port.objects.create(
            name='Split', latitude=Decimal('43.508133'), longitude=Decimal('16.440193')
        )

    def make_vessel(self, **overrides):
        data = {
            'company': self.company,
            'category': self.category,
            'home_port': self.port,
            'name': 'Bonaca',
            'length_m': Decimal('12.50'),
            'max_people': 8,
            'cabins': 3,
            'year_built': 2015,
            'daily_price': Decimal('250.00'),
        }
        data.update(overrides)
        return Vessel(**data)

    def create_vessel(self, **overrides):
        vessel = self.make_vessel(**overrides)
        vessel.save()
        return vessel

    def test_str_shows_name_and_company(self):
        self.assertEqual(str(self.make_vessel()), 'Bonaca (Adria Charter)')

    def test_is_active_by_default(self):
        self.assertTrue(self.create_vessel().is_active)

    def test_description_and_equipment_can_be_blank(self):
        self.make_vessel(description='', equipment='').full_clean()

    def test_ordering_by_name(self):
        self.create_vessel(name='Zeta')
        self.create_vessel(name='Alfa')
        names = list(Vessel.objects.values_list('name', flat=True))
        self.assertEqual(names, ['Alfa', 'Zeta'])

    def test_negative_price_rejected_by_database(self):
        with self.assertRaises(IntegrityError), transaction.atomic():
            self.create_vessel(daily_price=Decimal('-0.01'))

    def test_zero_price_allowed(self):
        self.create_vessel(daily_price=Decimal('0.00'))

    def test_zero_max_people_rejected_by_database(self):
        with self.assertRaises(IntegrityError), transaction.atomic():
            self.create_vessel(max_people=0)

    def test_zero_length_rejected_by_database(self):
        with self.assertRaises(IntegrityError), transaction.atomic():
            self.create_vessel(length_m=Decimal('0.00'))

    def test_year_built_before_1900_rejected(self):
        with self.assertRaises(ValidationError) as ctx:
            self.make_vessel(year_built=1899).full_clean()
        self.assertIn('year_built', ctx.exception.message_dict)

    def test_year_built_in_future_rejected(self):
        with self.assertRaises(ValidationError) as ctx:
            self.make_vessel(year_built=date.today().year + 1).full_clean()
        self.assertIn('year_built', ctx.exception.message_dict)

    def test_year_built_current_year_allowed(self):
        self.make_vessel(year_built=date.today().year).full_clean()

    def test_company_with_vessels_cannot_be_deleted(self):
        self.create_vessel()
        with self.assertRaises(ProtectedError):
            self.company.delete()

    def test_category_with_vessels_cannot_be_deleted(self):
        self.create_vessel()
        with self.assertRaises(ProtectedError):
            self.category.delete()

    def test_port_with_vessels_cannot_be_deleted(self):
        self.create_vessel()
        with self.assertRaises(ProtectedError):
            self.port.delete()

    def test_related_name_vessels(self):
        vessel = self.create_vessel()
        self.assertEqual(list(self.company.vessels.all()), [vessel])
        self.assertEqual(list(self.category.vessels.all()), [vessel])
        self.assertEqual(list(self.port.vessels.all()), [vessel])


class ServiceTests(TestCase):
    def setUp(self):
        self.company = Company.objects.create(
            name='Adria Charter',
            oib='69435151530',
            address='Riva 1, Split',
            email='info@adria.example',
            phone='+385911234567',
        )

    def create_service(self, **overrides):
        data = {'company': self.company, 'name': 'Skiper', 'price': Decimal('1200.00')}
        data.update(overrides)
        return Service.objects.create(**data)

    def test_str_shows_name_and_company(self):
        self.assertEqual(str(self.create_service()), 'Skiper (Adria Charter)')

    def test_is_active_by_default(self):
        self.assertTrue(self.create_service().is_active)

    def test_description_can_be_blank(self):
        Service(company=self.company, name='Skiper', price=Decimal('1.00')).full_clean()

    def test_ordering_by_name(self):
        self.create_service(name='Završno čišćenje')
        self.create_service(name='Posteljina')
        names = list(Service.objects.values_list('name', flat=True))
        self.assertEqual(names, ['Posteljina', 'Završno čišćenje'])

    def test_negative_price_rejected_by_database(self):
        with self.assertRaises(IntegrityError), transaction.atomic():
            self.create_service(price=Decimal('-0.01'))

    def test_zero_price_allowed(self):
        self.create_service(price=Decimal('0.00'))

    def test_company_with_services_cannot_be_deleted(self):
        self.create_service()
        with self.assertRaises(ProtectedError):
            self.company.delete()


class UnavailabilityTests(TestCase):
    def setUp(self):
        company = Company.objects.create(
            name='Adria Charter',
            oib='69435151530',
            address='Riva 1, Split',
            email='info@adria.example',
            phone='+385911234567',
        )
        self.vessel = Vessel.objects.create(
            company=company,
            category=Category.objects.create(name='Jedrilica'),
            home_port=Port.objects.create(
                name='Split', latitude=Decimal('43.508133'), longitude=Decimal('16.440193')
            ),
            name='Bonaca',
            length_m=Decimal('12.50'),
            max_people=8,
            cabins=3,
            year_built=2015,
            daily_price=Decimal('250.00'),
        )
        self.start = date(2027, 6, 1)

    def make_period(self, days=7, **overrides):
        data = {
            'vessel': self.vessel,
            'start_date': self.start,
            'end_date': self.start + timedelta(days=days),
        }
        data.update(overrides)
        return Unavailability(**data)

    def test_reason_can_be_blank(self):
        self.make_period(reason='').full_clean()

    def test_one_day_period_allowed(self):
        self.make_period(days=1).save()

    def test_ordering_by_start_date(self):
        later = self.make_period(start_date=date(2027, 8, 1), end_date=date(2027, 8, 5))
        later.save()
        earlier = self.make_period()
        earlier.save()
        self.assertEqual(list(Unavailability.objects.all()), [earlier, later])

    def test_end_equal_to_start_rejected_by_database(self):
        with self.assertRaises(IntegrityError), transaction.atomic():
            self.make_period(days=0).save()

    def test_end_before_start_rejected_by_database(self):
        with self.assertRaises(IntegrityError), transaction.atomic():
            self.make_period(days=-1).save()

    def test_end_not_after_start_rejected_by_validation(self):
        for days in (0, -1):
            with self.subTest(days=days), self.assertRaises(ValidationError) as ctx:
                self.make_period(days=days).full_clean()
            self.assertIn('end_date', ctx.exception.message_dict)

    def test_vessel_with_unavailability_cannot_be_deleted(self):
        self.make_period().save()
        with self.assertRaises(ProtectedError):
            self.vessel.delete()


@override_settings(
    STORAGES={
        'default': {'BACKEND': 'django.core.files.storage.FileSystemStorage'},
        'staticfiles': {'BACKEND': 'django.contrib.staticfiles.storage.StaticFilesStorage'},
    }
)
class VesselAdminTests(TestCase):
    def setUp(self):
        User = get_user_model()
        admin = User.objects.create_superuser('admin', 'admin@example.com', 'x')
        self.client.force_login(admin)

    def test_changelist_and_add_form_load(self):
        for url in (
            '/admin/fleet/vessel/',
            '/admin/fleet/vessel/add/',
            '/admin/fleet/service/',
            '/admin/fleet/service/add/',
            '/admin/fleet/unavailability/',
            '/admin/fleet/unavailability/add/',
        ):
            with self.subTest(url=url):
                self.assertEqual(self.client.get(url, secure=True).status_code, 200)


def make_image_file(name='photo.jpg', size=(2000, 1000), fmt='JPEG'):
    """Testna slika izrađena u kodu, bez datoteka u repozitoriju."""
    buffer = BytesIO()
    Image.new('RGB', size).save(buffer, format=fmt)
    return SimpleUploadedFile(name, buffer.getvalue())


class MakeThumbnailTests(TestCase):
    def open_result(self, result):
        result.seek(0)
        return Image.open(BytesIO(result.read()))

    def test_thumbnail_is_webp_with_longer_side_800_and_same_ratio(self):
        result = make_thumbnail(make_image_file(size=(2000, 1000)))

        image = self.open_result(result)
        self.assertEqual(image.format, 'WEBP')
        self.assertEqual(image.size, (800, 400))
        self.assertTrue(result.name.endswith('.webp'))

    def test_small_image_is_not_enlarged(self):
        result = make_thumbnail(make_image_file(size=(300, 200)))

        self.assertEqual(self.open_result(result).size, (300, 200))


class PhotoTests(TestCase):
    def setUp(self):
        # Datoteke iz testova idu u privremenu mapu, ne u backend/media.
        media_root = tempfile.TemporaryDirectory()
        self.addCleanup(media_root.cleanup)
        media_override = override_settings(MEDIA_ROOT=media_root.name)
        media_override.enable()
        self.addCleanup(media_override.disable)

        company = Company.objects.create(
            name='Test Charter',
            oib='69435151530',
            address='Riva 1, Split',
            email='test@example.com',
            phone='+385911234567',
        )
        category = Category.objects.create(name='Jedrilica')
        port = Port.objects.create(
            name='Split', latitude=Decimal('43.508133'), longitude=Decimal('16.440193')
        )
        self.vessel = Vessel.objects.create(
            company=company,
            category=category,
            home_port=port,
            name='Adria',
            length_m=Decimal(12),
            max_people=8,
            cabins=3,
            year_built=2020,
            daily_price=Decimal(250),
        )

    def make_photo(self, **kwargs):
        return Photo.objects.create(vessel=self.vessel, image=make_image_file(), **kwargs)

    def test_saving_photo_creates_thumbnail(self):
        photo = self.make_photo()

        self.assertTrue(photo.thumbnail.name.endswith('.webp'))
        self.assertTrue(default_storage.exists(photo.image.name))
        self.assertTrue(default_storage.exists(photo.thumbnail.name))
        self.assertTrue(photo.image.name.startswith(f'vessels/{self.vessel.id}/'))

    def test_changing_only_sort_order_does_not_recreate_thumbnail(self):
        photo = Photo.objects.get(pk=self.make_photo().pk)
        thumbnail_name = photo.thumbnail.name

        with patch('fleet.models.make_thumbnail') as mocked:
            photo.sort_order = 5
            photo.save()

        mocked.assert_not_called()
        photo.refresh_from_db()
        self.assertEqual(photo.thumbnail.name, thumbnail_name)
        self.assertEqual(photo.sort_order, 5)

    def test_deleting_photo_deletes_files(self):
        photo = self.make_photo()
        image_name, thumbnail_name = photo.image.name, photo.thumbnail.name

        with self.captureOnCommitCallbacks(execute=True):
            photo.delete()

        self.assertFalse(default_storage.exists(image_name))
        self.assertFalse(default_storage.exists(thumbnail_name))

    def test_deleting_vessel_deletes_photo_files(self):
        photo = self.make_photo()
        image_name, thumbnail_name = photo.image.name, photo.thumbnail.name

        with self.captureOnCommitCallbacks(execute=True):
            self.vessel.delete()

        self.assertFalse(default_storage.exists(image_name))
        self.assertFalse(default_storage.exists(thumbnail_name))

    def test_photos_are_ordered_by_sort_order(self):
        second = self.make_photo(sort_order=2)
        first = self.make_photo(sort_order=1)

        self.assertEqual(list(self.vessel.photos.all()), [first, second])

    def test_non_image_extension_is_rejected(self):
        photo = Photo(vessel=self.vessel, image=make_image_file('photo.gif', fmt='GIF'))

        with self.assertRaises(ValidationError):
            photo.full_clean()

    def test_replacing_image_deletes_old_files(self):
        photo = Photo.objects.get(pk=self.make_photo().pk)
        old_image, old_thumbnail = photo.image.name, photo.thumbnail.name

        photo.image = make_image_file('new.jpg')
        photo.save()

        self.assertFalse(default_storage.exists(old_image))
        self.assertFalse(default_storage.exists(old_thumbnail))
        self.assertTrue(default_storage.exists(photo.image.name))


class SeedCatalogTests(TestCase):
    def setUp(self):
        media_root = tempfile.TemporaryDirectory()
        self.addCleanup(media_root.cleanup)
        media_override = override_settings(MEDIA_ROOT=media_root.name, DEBUG=True)
        media_override.enable()
        self.addCleanup(media_override.disable)

    def run_seed(self, *args):
        call_command('seed_catalog', *args, stdout=StringIO())

    def counts(self):
        return (
            Company.objects.count(),
            Port.objects.count(),
            Category.objects.count(),
            Vessel.objects.count(),
            Photo.objects.count(),
            Service.objects.count(),
            Unavailability.objects.count(),
        )

    def test_creates_catalog(self):
        self.run_seed()

        self.assertEqual(self.counts()[:4], (3, 6, 4, 15))
        self.assertGreaterEqual(Photo.objects.count(), 15)
        self.assertEqual(Vessel.objects.filter(is_active=False).count(), 1)
        for company in Company.objects.all():
            self.assertEqual(company.services.count(), 3)
        period = Unavailability.objects.get()
        self.assertGreater(period.start_date, date.today())

    def test_second_run_creates_no_duplicates(self):
        self.run_seed()
        first = self.counts()

        self.run_seed()

        self.assertEqual(self.counts(), first)

    def test_fills_new_fields_of_existing_vessels_without_overwriting_changes(self):
        self.run_seed()
        Vessel.objects.update(manufacturer='', model_name='', berths=None)
        Vessel.objects.filter(name='Jugo').update(manufacturer='Ručno')
        Vessel.objects.filter(name='Burin').update(model_name='Ručni model')

        self.run_seed()

        bonaca = Vessel.objects.get(name='Bonaca')
        self.assertEqual(
            (bonaca.manufacturer, bonaca.model_name, bonaca.berths), ('Bavaria', 'Cruiser 41', 8)
        )
        self.assertEqual(Vessel.objects.get(name='Jugo').manufacturer, 'Ručno')
        burin = Vessel.objects.get(name='Burin')
        self.assertEqual((burin.manufacturer, burin.model_name), ('', 'Ručni model'))
        self.assertFalse(Vessel.objects.exclude(name='Burin').filter(manufacturer='').exists())

    def test_reset_recreates_catalog(self):
        self.run_seed()
        first = self.counts()

        self.run_seed('--reset')

        self.assertEqual(self.counts(), first)

    @override_settings(DEBUG=False)
    def test_refuses_without_force_when_debug_is_off(self):
        with self.assertRaises(CommandError):
            self.run_seed()

        self.assertEqual(self.counts(), (0, 0, 0, 0, 0, 0, 0))

    @override_settings(DEBUG=False)
    def test_refuses_with_force_on_local_storage_when_debug_is_off(self):
        with self.assertRaises(CommandError):
            self.run_seed('--force')

        self.assertEqual(self.counts(), (0, 0, 0, 0, 0, 0, 0))


class VesselApiTestCase(APITestCase):
    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        cls._media = tempfile.TemporaryDirectory()
        cls.addClassCleanup(cls._media.cleanup)
        override = override_settings(MEDIA_ROOT=cls._media.name)
        override.enable()
        cls.addClassCleanup(override.disable)

    def setUp(self):
        self.company = self.make_company('Adria Charter', '69435151530')
        self.category = Category.objects.create(name='Jedrilica')
        self.port = Port.objects.create(
            name='Split', latitude=Decimal('43.508133'), longitude=Decimal('16.440193')
        )
        self.counter = 0

    def make_company(self, name, oib, **kwargs):
        return Company.objects.create(
            name=name,
            oib=oib,
            address='Riva 1, Split',
            email='info@example.com',
            phone='+385911234567',
            **kwargs,
        )

    def make_vessel(self, **overrides):
        self.counter += 1
        data = {
            'company': self.company,
            'category': self.category,
            'home_port': self.port,
            'name': f'Plovilo {self.counter:02d}',
            'length_m': Decimal('12.50'),
            'max_people': 8,
            'cabins': 3,
            'year_built': 2015,
            'daily_price': Decimal('150.00'),
        }
        data.update(overrides)
        return Vessel.objects.create(**data)

    def make_photo(self, vessel, **kwargs):
        return Photo.objects.create(vessel=vessel, image=make_image_file(size=(100, 50)), **kwargs)


class PlatformCatalogApiTests(VesselApiTestCase):
    categories = '/api/platform/categories/'
    ports = '/api/platform/ports/'

    def setUp(self):
        super().setUp()
        self.category_url = f'{self.categories}{self.category.pk}/'
        self.port_url = f'{self.ports}{self.port.pk}/'
        admin = User.objects.create_user(
            username='admin', email='admin@example.com', role=User.Role.ADMINISTRATOR
        )
        self.client.force_login(admin)

    def test_only_platform_admin_can_access_catalog(self):
        self.client.logout()
        for role, company in (
            (None, None),
            (User.Role.KORISNIK, None),
            (User.Role.DJELATNIK, self.company),
            (User.Role.VLASNIK, self.company),
        ):
            if role:
                user = User.objects.create_user(
                    username=role, email=f'{role}@example.com', role=role, company=company
                )
                self.client.force_login(user)
            for url, detail in ((self.categories, self.category_url), (self.ports, self.port_url)):
                for method, path in (
                    ('get', url),
                    ('post', url),
                    ('get', detail),
                    ('patch', detail),
                    ('delete', detail),
                ):
                    with self.subTest(role=role, method=method, path=path):
                        response = getattr(self.client, method)(path)
                        self.assertEqual(response.status_code, 403 if role else 401)

    def test_create_list_and_delete_unused_entries(self):
        for url, data in (
            (self.categories, {'name': 'Brod'}),
            (self.ports, {'name': 'Pula', 'latitude': '-90.000000', 'longitude': '180.000000'}),
        ):
            with self.subTest(url=url):
                response = self.client.post(url, {**data, 'vessel_count': 99}, format='json')
                self.assertEqual(response.status_code, 201)
                pk = response.json()['id']
                expected = {'id': pk, **data, 'vessel_count': 0}
                self.assertEqual(response.json(), expected)
                self.assertEqual(self.client.get(url).json()[0], expected)
                detail = f'{url}{pk}/'
                self.assertEqual(self.client.get(detail).json(), expected)
                self.assertEqual(self.client.put(detail, data, format='json').status_code, 405)
                self.assertEqual(self.client.delete(detail).status_code, 204)
                self.assertEqual(self.client.get(detail).status_code, 404)

    def test_patch_preserves_links_and_counts_all_vessels_across_companies(self):
        vessel = self.make_vessel()
        other = self.make_company('Tvrtka B', '12345678903')
        self.make_vessel(company=other, is_active=False)
        for url, detail, name in (
            (self.categories, self.category_url, 'JEDRILICA'),
            (self.ports, self.port_url, 'Split Centar'),
        ):
            with self.subTest(url=url):
                self.assertEqual(self.client.get(url).json()[0]['vessel_count'], 2)
                response = self.client.patch(
                    detail, {'name': name, 'vessel_count': 0}, format='json'
                )
                self.assertEqual(response.status_code, 200)
                self.assertEqual(response.json()['vessel_count'], 2)
                self.assertEqual(self.client.get(detail).json(), response.json())
        vessel.refresh_from_db()
        self.assertEqual(vessel.category.name, 'JEDRILICA')
        self.assertEqual(vessel.home_port.name, 'Split Centar')
        self.assertEqual(self.client.get(self.port_url).json()['latitude'], '43.508133')

    def test_duplicate_names_on_create_and_patch(self):
        for url, name, extra, message in (
            (self.categories, ' jedrilica ', {}, 'Kategorija s tim nazivom već postoji.'),
            (
                self.ports,
                'SPLIT',
                {'latitude': '0', 'longitude': '0'},
                'Luka s tim nazivom već postoji.',
            ),
        ):
            with self.subTest(url=url):
                created = self.client.post(url, {'name': 'Drugi', **extra}, format='json')
                detail = f'{url}{created.json()["id"]}/'
                for response in (
                    self.client.post(url, {'name': name, **extra}, format='json'),
                    self.client.patch(detail, {'name': name}, format='json'),
                ):
                    self.assertEqual(response.status_code, 400)
                    self.assertEqual(response.json()['code'], 'invalid')
                    self.assertEqual(response.json()['errors'], {'name': [message]})

    def test_name_taken_between_validation_and_save_is_still_a_field_error(self):
        for serializer_class, extra in (
            (PlatformCategorySerializer, {}),
            (PlatformPortSerializer, {'latitude': '0', 'longitude': '0'}),
        ):
            with self.subTest(serializer=serializer_class):
                first = serializer_class(data={'name': 'Novi', **extra})
                second = serializer_class(data={'name': 'NOVI', **extra})
                first.is_valid(raise_exception=True)
                second.is_valid(raise_exception=True)
                first.save()
                with self.assertRaises(serializers.ValidationError) as error:
                    second.save()
                self.assertEqual(error.exception.detail, {'name': [second.duplicate_message]})

    def test_patch_one_coordinate_updates_public_port_without_exposing_count(self):
        response = self.client.patch(self.port_url, {'longitude': '-180'}, format='json')
        self.assertEqual(response.status_code, 200)
        expected = {
            'id': self.port.pk,
            'name': 'Split',
            'latitude': '43.508133',
            'longitude': '-180.000000',
        }
        self.assertEqual(response.json(), {**expected, 'vessel_count': 0})
        self.assertEqual(self.client.get(f'/api/ports/{self.port.pk}/').json(), expected)

    def test_port_coordinate_ranges_on_create_and_patch(self):
        for response in (
            self.client.post(
                self.ports,
                {'name': 'Pula', 'latitude': '-90.000001', 'longitude': '181'},
                format='json',
            ),
            self.client.patch(
                self.port_url, {'latitude': '91', 'longitude': '-180.000001'}, format='json'
            ),
        ):
            self.assertEqual(response.status_code, 400)
            self.assertEqual(response.json()['code'], 'invalid')
            self.assertEqual(
                response.json()['errors'],
                {
                    'latitude': ['Geografska širina mora biti između -90 i 90.'],
                    'longitude': ['Geografska dužina mora biti između -180 i 180.'],
                },
            )
        self.port.refresh_from_db()
        self.assertEqual(self.port.latitude, Decimal('43.508133'))
        self.assertEqual(self.port.longitude, Decimal('16.440193'))

    def test_delete_used_entries_returns_reason_and_preserves_records(self):
        self.make_vessel(is_active=False)
        for count, noun in ((1, 'plovilo'), (4, 'plovila')):
            if count == 4:
                for _ in range(3):
                    self.make_vessel()
            for detail, label in ((self.category_url, 'Kategoriju'), (self.port_url, 'Luku')):
                with self.subTest(detail=detail, count=count):
                    response = self.client.delete(detail)
                    self.assertEqual(response.status_code, 400)
                    self.assertEqual(response.json()['code'], 'in_use')
                    self.assertIsNone(response.json()['errors'])
                    self.assertEqual(
                        response.json()['detail'],
                        f'{label} koristi {count} {noun} pa se ne može obrisati.',
                    )
                    self.assertEqual(self.client.get(detail).json()['vessel_count'], count)


class VesselListApiTests(VesselApiTestCase):
    URL = '/api/vessels/'

    def get(self, **params):
        response = self.client.get(self.URL, params)
        self.assertEqual(response.status_code, 200)
        return response.json()

    def names(self, **params):
        return [item['name'] for item in self.get(**params)['results']]

    # Oblik odgovora

    def test_endpoint_is_public_and_paginated(self):
        self.make_vessel()

        data = self.get()

        self.assertEqual(set(data), {'count', 'next', 'previous', 'results'})
        self.assertEqual(data['count'], 1)

    def test_card_fields(self):
        vessel = self.make_vessel(name='Bonaca')

        card = self.get()['results'][0]

        self.assertEqual(
            card,
            {
                'id': vessel.id,
                'name': 'Bonaca',
                'category': {'id': self.category.id, 'name': 'Jedrilica'},
                'home_port': {'id': self.port.id, 'name': 'Split'},
                'company': {'id': self.company.id, 'name': 'Adria Charter'},
                'max_people': 8,
                'cabins': 3,
                'length_m': '12.50',
                'daily_price': '150.00',
                'thumbnail': None,
            },
        )

    def test_default_page_size_is_20(self):
        for _ in range(21):
            self.make_vessel()

        data = self.get()

        self.assertEqual(data['count'], 21)
        self.assertEqual(len(data['results']), 20)
        self.assertIsNotNone(data['next'])

    # Vidljivost

    def test_inactive_vessel_is_hidden(self):
        self.make_vessel(name='Aktivno')
        self.make_vessel(name='Neaktivno', is_active=False)

        self.assertEqual(self.names(), ['Aktivno'])

    def test_vessel_of_inactive_company_is_hidden(self):
        inactive = self.make_company('Zatvorena', '12345678903', is_active=False)
        self.make_vessel(name='Aktivno')
        self.make_vessel(name='Tuđe', company=inactive)

        self.assertEqual(self.names(), ['Aktivno'])

    # Filtri

    def test_filter_by_port(self):
        other = Port.objects.create(
            name='Zadar', latitude=Decimal('44.1'), longitude=Decimal('15.2')
        )
        self.make_vessel(name='Split')
        self.make_vessel(name='Zadar', home_port=other)

        self.assertEqual(self.names(port=other.id), ['Zadar'])

    def test_filter_by_category(self):
        other = Category.objects.create(name='Katamaran')
        self.make_vessel(name='Jedrilica')
        self.make_vessel(name='Katamaran', category=other)

        self.assertEqual(self.names(category=other.id), ['Katamaran'])

    def test_filter_by_company(self):
        other = self.make_company('Druga tvrtka', '12345678903')
        self.make_vessel(name='Moje')
        self.make_vessel(name='Tuđe', company=other)

        self.assertEqual(self.names(company=other.id), ['Tuđe'])

    def test_filter_by_people_is_minimum_capacity(self):
        self.make_vessel(name='Za 4', max_people=4)
        self.make_vessel(name='Za 8', max_people=8)
        self.make_vessel(name='Za 12', max_people=12)

        self.assertEqual(self.names(people=8), ['Za 12', 'Za 8'])

    def test_filter_by_min_price(self):
        self.make_vessel(name='Jeftino', daily_price=Decimal(100))
        self.make_vessel(name='Skupo', daily_price=Decimal(300))

        self.assertEqual(self.names(min_price=200), ['Skupo'])

    def test_filter_by_max_price(self):
        self.make_vessel(name='Jeftino', daily_price=Decimal(100))
        self.make_vessel(name='Skupo', daily_price=Decimal(300))

        self.assertEqual(self.names(max_price=200), ['Jeftino'])

    def test_price_range_is_inclusive(self):
        self.make_vessel(name='A', daily_price=Decimal(100))
        self.make_vessel(name='B', daily_price=Decimal(200))
        self.make_vessel(name='C', daily_price=Decimal(300))

        self.assertEqual(self.names(min_price=100, max_price=200), ['A', 'B'])

    def test_filters_combine(self):
        self.make_vessel(name='Pogodak', max_people=8, daily_price=Decimal(150))
        self.make_vessel(name='Premalo osoba', max_people=2, daily_price=Decimal(150))
        self.make_vessel(name='Preskupo', max_people=8, daily_price=Decimal(900))

        self.assertEqual(self.names(people=6, max_price=200), ['Pogodak'])

    def test_invalid_filter_value_returns_400(self):
        response = self.client.get(self.URL, {'port': 'abc'})

        self.assertEqual(response.status_code, 400)

    # Pretraga i sortiranje

    def test_search_by_name_ignores_case(self):
        self.make_vessel(name='Bonaca')
        self.make_vessel(name='Maestral')

        self.assertEqual(self.names(search='bona'), ['Bonaca'])

    def test_search_by_name_ignores_croatian_diacritics(self):
        self.make_vessel(name='Župa')
        self.make_vessel(name='Čiovo')
        self.make_vessel(name='Maestral')

        self.assertEqual(self.names(search='zupa'), ['Župa'])
        self.assertEqual(self.names(search='ciovo'), ['Čiovo'])
        self.assertEqual(self.names(search='ČIOVO'), ['Čiovo'])
        self.assertEqual(self.names(search='c i o v o'), ['Čiovo'])
        self.assertEqual(self.names(search='žup'), ['Župa'])

    def test_ordering_by_name_uses_croatian_collation(self):
        for name in ('Zaton', 'Čiovo', 'Dobra', 'Crikvenica', 'Šibenka', 'Split', 'Trogir'):
            self.make_vessel(name=name)

        self.assertEqual(
            self.names(ordering='name'),
            ['Crikvenica', 'Čiovo', 'Dobra', 'Split', 'Šibenka', 'Trogir', 'Zaton'],
        )
        self.assertEqual(
            self.names(ordering='-name'),
            ['Zaton', 'Trogir', 'Šibenka', 'Split', 'Dobra', 'Čiovo', 'Crikvenica'],
        )

    def test_default_ordering_is_by_name(self):
        self.make_vessel(name='Zeta')
        self.make_vessel(name='Alfa')

        self.assertEqual(self.names(), ['Alfa', 'Zeta'])

    def test_ordering_by_daily_price(self):
        self.make_vessel(name='Skupo', daily_price=Decimal(300))
        self.make_vessel(name='Jeftino', daily_price=Decimal(100))

        self.assertEqual(self.names(ordering='daily_price'), ['Jeftino', 'Skupo'])
        self.assertEqual(self.names(ordering='-daily_price'), ['Skupo', 'Jeftino'])

    def test_ordering_by_length(self):
        self.make_vessel(name='Dugo', length_m=Decimal(20))
        self.make_vessel(name='Kratko', length_m=Decimal(8))

        self.assertEqual(self.names(ordering='length_m'), ['Kratko', 'Dugo'])
        self.assertEqual(self.names(ordering='-length_m'), ['Dugo', 'Kratko'])

    def test_ordering_by_name(self):
        self.make_vessel(name='Alfa')
        self.make_vessel(name='Zeta')

        self.assertEqual(self.names(ordering='-name'), ['Zeta', 'Alfa'])

    # Minijatura

    def test_thumbnail_is_full_url_of_first_photo_by_sort_order(self):
        vessel = self.make_vessel()
        self.make_photo(vessel, sort_order=5)
        first = self.make_photo(vessel, sort_order=1)

        thumbnail = self.get()['results'][0]['thumbnail']

        self.assertEqual(thumbnail, 'http://testserver' + first.thumbnail.url)
        self.assertTrue(thumbnail.endswith('.webp'))

    # Broj upita

    def test_query_count_does_not_depend_on_number_of_vessels(self):
        for _ in range(2):
            self.make_photo(self.make_vessel())
        with self.assertNumQueries(3):  # count, plovila, fotografije
            self.client.get(self.URL)

        for _ in range(18):
            self.make_photo(self.make_vessel())
        with self.assertNumQueries(3):
            self.client.get(self.URL)

    def test_ordering_by_equal_price_has_stable_pagination(self):
        # 21 plovila iste cijene, pa se po cijeni ne mogu razlikovati
        for _ in range(21):
            self.make_vessel(daily_price=Decimal('150.00'))

        page1 = self.get(ordering='daily_price')
        page2 = self.get(ordering='daily_price', page=2)

        ids1 = [v['id'] for v in page1['results']]
        ids2 = [v['id'] for v in page2['results']]
        self.assertEqual(len(ids1), 20)
        self.assertEqual(len(ids2), 1)
        self.assertFalse(set(ids1) & set(ids2))  # stranice se ne preklapaju
        self.assertEqual(len(set(ids1 + ids2)), 21)  # nijedno plovilo ne nedostaje

    def test_ordering_always_ends_with_id(self):
        # Ne ovisi o redoslijedu koji baza vrati, pa pada bez StableOrderingFilter-a
        view = VesselViewSet()
        for param, expected in [
            ('daily_price', ['daily_price', 'id']),
            ('-length_m', ['-length_m', 'id']),
            ('name', ['name', 'id']),
        ]:
            with self.subTest(ordering=param):
                request = Request(APIRequestFactory().get(self.URL, {'ordering': param}))
                ordering = StableOrderingFilter().get_ordering(request, Vessel.objects.all(), view)
                self.assertEqual(ordering, expected)


class VesselDetailApiTests(VesselApiTestCase):
    def url(self, vessel):
        return f'/api/vessels/{vessel.id}/'

    def assert_not_found(self, response):
        """404 u formatu greške API-ja (docs 4.9)."""
        self.assertEqual(response.status_code, 404)
        body = response.json()
        self.assertEqual(set(body), {'detail', 'code', 'errors'})
        self.assertEqual(body['code'], 'not_found')
        self.assertIsNone(body['errors'])
        self.assertTrue(body['detail'])

    def test_detail_is_public_and_has_all_fields(self):
        vessel = self.make_vessel(
            name='Bonaca',
            manufacturer='Bavaria',
            model_name='Cruiser 41',
            berths=8,
            description='Opis',
            equipment='GPS, bimini',
            year_built=2018,
        )

        response = self.client.get(self.url(vessel))

        self.assertEqual(response.status_code, 200)
        self.assertEqual(
            response.json(),
            {
                'id': vessel.id,
                'name': 'Bonaca',
                'category': {'id': self.category.id, 'name': 'Jedrilica'},
                'home_port': {
                    'id': self.port.id,
                    'name': 'Split',
                    'latitude': '43.508133',
                    'longitude': '16.440193',
                },
                'company': {
                    'id': self.company.id,
                    'name': 'Adria Charter',
                    'address': 'Riva 1, Split',
                    'email': 'info@example.com',
                    'phone': '+385911234567',
                },
                'max_people': 8,
                'cabins': 3,
                'length_m': '12.50',
                'daily_price': '150.00',
                'thumbnail': None,
                'manufacturer': 'Bavaria',
                'model_name': 'Cruiser 41',
                'berths': 8,
                'description': 'Opis',
                'equipment': 'GPS, bimini',
                'year_built': 2018,
                'photos': [],
            },
        )

    def test_photos_are_ordered_by_sort_order_with_full_urls(self):
        vessel = self.make_vessel()
        third = self.make_photo(vessel, sort_order=3)
        first = self.make_photo(vessel, sort_order=1)
        second = self.make_photo(vessel, sort_order=2)

        data = self.client.get(self.url(vessel)).json()

        self.assertEqual([p['id'] for p in data['photos']], [first.id, second.id, third.id])
        self.assertEqual(data['photos'][0]['image'], 'http://testserver' + first.image.url)
        self.assertEqual(data['photos'][0]['thumbnail'], 'http://testserver' + first.thumbnail.url)
        self.assertEqual(data['thumbnail'], data['photos'][0]['thumbnail'])

    def test_inactive_vessel_returns_404(self):
        vessel = self.make_vessel(is_active=False)

        self.assert_not_found(self.client.get(self.url(vessel)))

    def test_vessel_of_inactive_company_returns_404(self):
        inactive = self.make_company('Zatvorena', '12345678903', is_active=False)
        vessel = self.make_vessel(company=inactive)

        self.assert_not_found(self.client.get(self.url(vessel)))

    def test_missing_vessel_returns_404(self):
        self.assert_not_found(self.client.get('/api/vessels/999999/'))

    def test_query_count_does_not_depend_on_number_of_photos(self):
        vessel = self.make_vessel()
        self.make_photo(vessel)
        with self.assertNumQueries(2):  # plovilo, fotografije
            self.client.get(self.url(vessel))

        for _ in range(5):
            self.make_photo(vessel)
        with self.assertNumQueries(2):
            self.client.get(self.url(vessel))


class CompanyVesselApiTests(VesselApiTestCase):
    URL = '/api/company/vessels/'

    def setUp(self):
        super().setUp()  # self.company je tvrtka A
        self.company_b = self.make_company('Tvrtka B', '12345678903')
        self.owner_a = self.make_user('vlasnik_a', User.Role.VLASNIK, self.company)
        self.owner_b = self.make_user('vlasnik_b', User.Role.VLASNIK, self.company_b)

    def make_user(self, username, role, company=None):
        return User.objects.create_user(
            username=username,
            email=f'{username}@example.com',
            password='x',
            role=role,
            company=company,
        )

    def names(self):
        response = self.client.get(self.URL)
        self.assertEqual(response.status_code, 200)
        return [item['name'] for item in response.json()['results']]

    # Izolacija po tvrtki

    def test_owner_sees_only_own_vessels_including_inactive(self):
        self.make_vessel(name='A aktivno')
        self.make_vessel(name='A neaktivno', is_active=False)
        self.make_vessel(name='B aktivno', company=self.company_b)
        self.client.force_login(self.owner_a)

        self.assertEqual(self.names(), ['A aktivno', 'A neaktivno'])

    def test_other_company_vessel_returns_404(self):
        foreign = self.make_vessel(company=self.company_b)
        self.client.force_login(self.owner_a)

        response = self.client.get(f'{self.URL}{foreign.id}/')

        self.assertEqual(response.status_code, 404)
        body = response.json()
        self.assertEqual(set(body), {'detail', 'code', 'errors'})
        self.assertEqual(body['code'], 'not_found')

    def test_own_inactive_vessel_detail_is_available(self):
        vessel = self.make_vessel(is_active=False)
        self.client.force_login(self.owner_a)

        response = self.client.get(f'{self.URL}{vessel.id}/')

        self.assertEqual(response.status_code, 200)
        self.assertFalse(response.json()['is_active'])

    # Oblik odgovora

    def test_fields(self):
        vessel = self.make_vessel(name='Bonaca', description='Opis', equipment='GPS')
        self.client.force_login(self.owner_a)

        item = self.client.get(self.URL).json()['results'][0]

        self.assertEqual(
            item,
            {
                'id': vessel.id,
                'name': 'Bonaca',
                'manufacturer': '',
                'model_name': '',
                'description': 'Opis',
                'equipment': 'GPS',
                'category': {'id': self.category.id, 'name': 'Jedrilica'},
                'home_port': {'id': self.port.id, 'name': 'Split'},
                'length_m': '12.50',
                'max_people': 8,
                'cabins': 3,
                'berths': None,
                'year_built': 2015,
                'daily_price': '150.00',
                'is_active': True,
            },
        )

    def test_default_ordering_by_name(self):
        self.make_vessel(name='Zeta')
        self.make_vessel(name='Alfa')
        self.client.force_login(self.owner_a)

        self.assertEqual(self.names(), ['Alfa', 'Zeta'])

    def test_default_page_size_is_20(self):
        for _ in range(21):
            self.make_vessel()
        self.client.force_login(self.owner_a)

        data = self.client.get(self.URL).json()

        self.assertEqual(data['count'], 21)
        self.assertEqual(len(data['results']), 20)
        self.assertIsNotNone(data['next'])

    # Dopuštenja

    def test_anonymous_gets_401(self):
        self.assertEqual(self.client.get(self.URL).status_code, 401)

    def test_customer_gets_403(self):
        self.client.force_login(self.make_user('korisnik', User.Role.KORISNIK))

        self.assertEqual(self.client.get(self.URL).status_code, 403)

    def test_employee_gets_403(self):
        self.client.force_login(self.make_user('djelatnik', User.Role.DJELATNIK, self.company))

        self.assertEqual(self.client.get(self.URL).status_code, 403)

    def test_owner_without_company_gets_403(self):
        # Baza to ne dopušta (CheckConstraint), pa koristimo nespremljenog korisnika.
        user = User(username='bez_tvrtke', email='x@example.com', role=User.Role.VLASNIK)
        self.client.force_authenticate(user=user)

        self.assertEqual(self.client.get(self.URL).status_code, 403)

    def test_owner_of_inactive_company_gets_403(self):
        Company.objects.filter(pk=self.company_b.pk).update(is_active=False)
        self.client.force_login(self.owner_b)

        self.assertEqual(self.client.get(self.URL).status_code, 403)

    # Broj upita

    def test_query_count_does_not_depend_on_number_of_vessels(self):
        self.client.force_login(self.owner_a)
        for _ in range(2):
            self.make_vessel()
        with self.assertNumQueries(5):  # sesija, korisnik, tvrtka, count, plovila
            self.client.get(self.URL)

        for _ in range(18):
            self.make_vessel()
        with self.assertNumQueries(5):
            self.client.get(self.URL)

    # Stvaranje plovila

    def payload(self, **overrides):
        data = {
            'name': 'Novo',
            'description': 'Opis',
            'equipment': 'GPS',
            'category': self.category.id,
            'home_port': self.port.id,
            'length_m': '11.50',
            'max_people': 6,
            'cabins': 2,
            'year_built': 2020,
            'daily_price': '200.00',
        }
        data.update(overrides)
        return data

    def post(self, **overrides):
        return self.client.post(self.URL, self.payload(**overrides), format='json')

    def test_owner_creates_vessel_for_own_company(self):
        self.client.force_login(self.owner_a)

        response = self.post()

        self.assertEqual(response.status_code, 201)
        vessel = Vessel.objects.get(pk=response.json()['id'])
        self.assertEqual(vessel.company, self.company)
        self.assertTrue(vessel.is_active)
        self.assertEqual(response.json()['name'], 'Novo')

    def test_company_in_body_is_ignored(self):
        self.client.force_login(self.owner_a)

        response = self.post(company=self.company_b.id, is_active=False)

        self.assertEqual(response.status_code, 201)
        vessel = Vessel.objects.get(pk=response.json()['id'])
        self.assertEqual(vessel.company, self.company)
        self.assertTrue(vessel.is_active)

    def test_created_vessel_is_visible_in_panel_and_public_list(self):
        self.client.force_login(self.owner_a)
        self.post(name='Vidljivo')

        self.assertIn('Vidljivo', self.names())
        public = self.client.get('/api/vessels/').json()['results']
        self.assertIn('Vidljivo', [v['name'] for v in public])

    def test_invalid_input_returns_400_with_field_error(self):
        self.client.force_login(self.owner_a)
        cases = {
            'daily_price': '-1',
            'max_people': 0,
            'length_m': '0',
            'category': 999999,
            'home_port': 999999,
            'cabins': -1,
            'year_built': 3000,
        }
        for field, value in cases.items():
            with self.subTest(field=field):
                response = self.post(**{field: value})

                self.assertEqual(response.status_code, 400)
                self.assertIn(field, response.json()['errors'])

    def test_missing_required_field_returns_400(self):
        self.client.force_login(self.owner_a)
        data = self.payload()
        del data['name']

        response = self.client.post(self.URL, data, format='json')

        self.assertEqual(response.status_code, 400)
        self.assertIn('name', response.json()['errors'])

    def test_create_anonymous_gets_401(self):
        self.assertEqual(self.post().status_code, 401)

    def test_create_customer_gets_403(self):
        self.client.force_login(self.make_user('korisnik', User.Role.KORISNIK))

        self.assertEqual(self.post().status_code, 403)

    def test_create_employee_gets_403(self):
        self.client.force_login(self.make_user('djelatnik', User.Role.DJELATNIK, self.company))

        self.assertEqual(self.post().status_code, 403)

    def test_post_without_csrf_token_is_rejected(self):
        client = APIClient(enforce_csrf_checks=True)
        client.force_login(self.owner_a)

        response = client.post(self.URL, self.payload(), format='json')

        self.assertEqual(response.status_code, 403)

    def test_create_accepts_manufacturer_model_and_berths(self):
        self.client.force_login(self.owner_a)

        response = self.post(manufacturer='Bavaria', model_name='Cruiser 41', berths=8)

        self.assertEqual(response.status_code, 201)
        vessel = Vessel.objects.get(pk=response.json()['id'])
        self.assertEqual(
            (vessel.manufacturer, vessel.model_name, vessel.berths), ('Bavaria', 'Cruiser 41', 8)
        )

    def test_create_without_new_fields_leaves_them_empty(self):
        self.client.force_login(self.owner_a)

        data = self.post().json()

        self.assertEqual((data['manufacturer'], data['model_name'], data['berths']), ('', '', None))

    # Izmjena i deaktivacija plovila

    def detail_url(self, vessel):
        return f'{self.URL}{vessel.id}/'

    def patch(self, vessel, data, client=None):
        expected = {}
        for key in data.keys() - {'is_active', 'company', 'expected'}:
            value = getattr(vessel, key)
            if key in ('category', 'home_port'):
                value = value.pk
            elif key in ('daily_price', 'length_m'):
                value = format(Decimal(value), '.2f')
            expected[key] = value
        return (client or self.client).patch(
            self.detail_url(vessel), {'expected': expected, **data}, format='json'
        )

    def test_edit_checks_original_values_only_for_changed_fields(self):
        vessel = self.make_vessel(name='Bura')
        self.client.force_login(self.owner_a)
        url = self.detail_url(vessel)
        self.assertEqual(
            self.client.patch(url, {'daily_price': '99.00'}, format='json').status_code, 400
        )
        self.assertEqual(self.patch(vessel, {'daily_price': '175.00'}).status_code, 200)
        self.assertEqual(self.patch(vessel, {'name': 'Jugo'}).status_code, 200)
        conflict = self.patch(vessel, {'daily_price': '180.00', 'cabins': 4})
        self.assertEqual(conflict.status_code, 409)
        self.assertEqual(conflict.json()['current'], {'daily_price': '175.00'})
        vessel.refresh_from_db()
        self.assertEqual(vessel.name, 'Jugo')
        self.assertEqual(vessel.daily_price, Decimal('175.00'))
        self.assertNotEqual(vessel.cabins, 4)
        self.assertEqual(self.patch(vessel, {'daily_price': '180.00'}).status_code, 200)

    def test_change_to_new_port_and_category_returns_their_current_names(self):
        vessel = self.make_vessel()
        self.client.force_login(self.owner_a)
        port = Port.objects.create(name='Luka Krk', latitude='45.0', longitude='14.5')
        category = Category.objects.create(name='Trimaran')
        Vessel.objects.filter(pk=vessel.pk).update(home_port=port, category=category)
        response = self.patch(
            vessel, {'home_port': vessel.home_port_id, 'category': vessel.category_id}
        )
        self.assertEqual(response.status_code, 409)
        self.assertEqual(
            response.json()['current'], {'home_port': port.pk, 'category': category.pk}
        )
        self.assertEqual(
            response.json()['current_labels'], {'home_port': 'Luka Krk', 'category': 'Trimaran'}
        )

    def test_search_filters_own_fleet_before_pagination(self):
        self.client.force_login(self.owner_a)
        for i in range(21):
            self.make_vessel(name=f'Adria {i}')
        self.make_vessel(name='Zadnji val', is_active=False)
        self.make_vessel(name='Zadnji val', company=self.company_b)
        result = self.client.get(self.URL, {'search': 'zadnji'}).json()
        self.assertEqual(result['count'], 1)
        self.assertEqual(result['results'][0]['name'], 'Zadnji val')

    def test_search_is_literal_and_does_not_hide_vessel_details_or_unavailability(self):
        self.client.force_login(self.owner_a)
        vessel = self.make_vessel(name='Bura, 42')
        self.make_vessel(name='Bura 42')
        result = self.client.get(self.URL, {'search': '  bura, 42  '}).json()
        self.assertEqual([item['id'] for item in result['results']], [vessel.pk])
        for url in (self.detail_url(vessel), self.detail_url(vessel) + 'unavailabilities/'):
            self.assertEqual(self.client.get(url, {'search': 'Jugo'}).status_code, 200)

    def test_name_limit_is_localized(self):
        self.client.force_login(self.owner_a)
        self.assertEqual(self.post(name='A' * 255).status_code, 201)
        error = self.post(name='A' * 256)
        self.assertEqual(error.status_code, 400)
        self.assertEqual(error.json()['errors']['name'], ['Unesite najviše 255 znakova.'])

    def test_partial_update_changes_only_sent_fields(self):
        vessel = self.make_vessel(name='Bonaca', description='Opis')
        self.client.force_login(self.owner_a)

        response = self.patch(
            vessel, {'daily_price': '199.90', 'manufacturer': 'Bavaria', 'berths': 6}
        )

        self.assertEqual(response.status_code, 200)
        data = response.json()
        self.assertEqual(data['daily_price'], '199.90')
        self.assertEqual(data['manufacturer'], 'Bavaria')
        self.assertEqual(data['berths'], 6)
        self.assertEqual(data['category'], {'id': self.category.id, 'name': 'Jedrilica'})
        vessel.refresh_from_db()
        self.assertEqual(vessel.daily_price, Decimal('199.90'))
        self.assertEqual(vessel.name, 'Bonaca')
        self.assertEqual(vessel.description, 'Opis')
        self.assertEqual(vessel.max_people, 8)

    def test_partial_update_response_has_fleet_shape(self):
        vessel = self.make_vessel()
        self.client.force_login(self.owner_a)

        data = self.patch(vessel, {'name': 'Novo ime'}).json()

        listed = self.client.get(self.detail_url(vessel)).json()
        listed.pop('photos')  # detalj uz oblik popisa vraća fotografije, PATCH ne
        self.assertEqual(data, listed)

    def test_partial_update_changes_category_and_port(self):
        category = Category.objects.create(name='Katamaran')
        port = Port.objects.create(
            name='Zadar', latitude=Decimal('44.1'), longitude=Decimal('15.2')
        )
        vessel = self.make_vessel()
        self.client.force_login(self.owner_a)

        response = self.patch(vessel, {'category': category.id, 'home_port': port.id})

        self.assertEqual(response.status_code, 200)
        vessel.refresh_from_db()
        self.assertEqual((vessel.category, vessel.home_port), (category, port))

    def test_berths_can_be_cleared(self):
        vessel = self.make_vessel(berths=6)
        self.client.force_login(self.owner_a)

        response = self.patch(vessel, {'berths': None})

        self.assertEqual(response.status_code, 200)
        vessel.refresh_from_db()
        self.assertIsNone(vessel.berths)

    def test_partial_update_invalid_input_returns_400_with_field_error(self):
        vessel = self.make_vessel()
        self.client.force_login(self.owner_a)
        cases = {
            'daily_price': '-1',
            'max_people': 0,
            'length_m': '0',
            'category': 999999,
            'home_port': 999999,
            'cabins': -1,
            'berths': -1,
            'year_built': 3000,
            'name': '',
            'manufacturer': 'x' * 101,
            'model_name': 'x' * 101,
        }
        for field, value in cases.items():
            with self.subTest(field=field):
                response = self.patch(vessel, {field: value})

                self.assertEqual(response.status_code, 400)
                self.assertIn(field, response.json()['errors'])
        vessel.refresh_from_db()
        self.assertEqual(vessel.daily_price, Decimal('150.00'))

    def test_partial_update_ignores_company_in_body(self):
        vessel = self.make_vessel()
        self.client.force_login(self.owner_a)

        response = self.patch(vessel, {'company': self.company_b.id, 'name': 'Novo'})

        self.assertEqual(response.status_code, 200)
        vessel.refresh_from_db()
        self.assertEqual(vessel.company, self.company)
        self.assertEqual(vessel.name, 'Novo')

    def test_partial_update_of_other_company_vessel_returns_404(self):
        foreign = self.make_vessel(company=self.company_b, name='Tuđe')
        self.client.force_login(self.owner_a)

        response = self.patch(foreign, {'name': 'Oteto', 'is_active': False})

        self.assertEqual(response.status_code, 404)
        self.assertEqual(response.json()['code'], 'not_found')
        foreign.refresh_from_db()
        self.assertEqual(foreign.name, 'Tuđe')
        self.assertTrue(foreign.is_active)

    def test_partial_update_anonymous_gets_401(self):
        vessel = self.make_vessel()

        self.assertEqual(self.patch(vessel, {'name': 'X'}).status_code, 401)

    def test_partial_update_customer_gets_403(self):
        vessel = self.make_vessel()
        self.client.force_login(self.make_user('korisnik', User.Role.KORISNIK))

        self.assertEqual(self.patch(vessel, {'name': 'X'}).status_code, 403)

    def test_partial_update_employee_gets_403(self):
        vessel = self.make_vessel()
        self.client.force_login(self.make_user('djelatnik', User.Role.DJELATNIK, self.company))

        response = self.patch(vessel, {'daily_price': '1.00'})

        self.assertEqual(response.status_code, 403)
        vessel.refresh_from_db()
        self.assertEqual(vessel.daily_price, Decimal('150.00'))

    def test_patch_without_csrf_token_is_rejected(self):
        vessel = self.make_vessel()
        client = APIClient(enforce_csrf_checks=True)
        client.force_login(self.owner_a)

        self.assertEqual(self.patch(vessel, {'name': 'X'}, client=client).status_code, 403)

    def test_put_and_delete_return_405(self):
        vessel = self.make_vessel()
        self.client.force_login(self.owner_a)

        put = self.client.put(self.detail_url(vessel), self.payload(), format='json')
        delete = self.client.delete(self.detail_url(vessel))

        self.assertEqual(put.status_code, 405)
        self.assertEqual(delete.status_code, 405)
        self.assertTrue(Vessel.objects.filter(pk=vessel.pk).exists())

    def test_deactivated_vessel_leaves_public_offer_and_activation_returns_it(self):
        vessel = self.make_vessel(name='Bonaca')
        self.client.force_login(self.owner_a)

        response = self.patch(vessel, {'is_active': False})

        self.assertEqual(response.status_code, 200)
        self.assertFalse(response.json()['is_active'])
        public = self.client.get('/api/vessels/').json()['results']
        self.assertNotIn('Bonaca', [v['name'] for v in public])
        self.assertEqual(self.client.get(f'/api/vessels/{vessel.id}/').status_code, 404)
        self.assertIn('Bonaca', self.names())  # still in the company's fleet

        self.patch(vessel, {'is_active': True})

        public = self.client.get('/api/vessels/').json()['results']
        self.assertIn('Bonaca', [v['name'] for v in public])
        self.assertEqual(self.client.get(f'/api/vessels/{vessel.id}/').status_code, 200)

    def make_reservation(self, vessel, status):
        customer, _ = User.objects.get_or_create(
            username='korisnik',
            defaults={'email': 'korisnik@example.com', 'role': User.Role.KORISNIK},
        )
        start = date.today() + timedelta(days=10 + 10 * Reservation.objects.count())
        return Reservation.objects.create(
            customer=customer,
            vessel=vessel,
            pickup_port=self.port,
            start_date=start,
            end_date=start + timedelta(days=7),
            number_of_people=4,
            status=status,
            daily_price='150.00',
            total_price='1050.00',
        )

    def test_deactivation_keeps_existing_reservations(self):
        vessel = self.make_vessel()
        requested = self.make_reservation(vessel, Reservation.Status.REQUESTED)
        confirmed = self.make_reservation(vessel, Reservation.Status.CONFIRMED)
        self.client.force_login(self.owner_a)

        self.assertEqual(self.patch(vessel, {'is_active': False}).status_code, 200)

        requested.refresh_from_db()
        confirmed.refresh_from_db()
        self.assertEqual(requested.status, Reservation.Status.REQUESTED)
        self.assertEqual(confirmed.status, Reservation.Status.CONFIRMED)

    def test_daily_price_change_does_not_change_existing_reservation(self):
        vessel = self.make_vessel()
        reservation = self.make_reservation(vessel, Reservation.Status.CONFIRMED)
        self.client.force_login(self.owner_a)

        self.assertEqual(self.patch(vessel, {'daily_price': '300.00'}).status_code, 200)

        reservation.refresh_from_db()
        self.assertEqual(reservation.daily_price, Decimal('150.00'))
        self.assertEqual(reservation.total_price, Decimal('1050.00'))


class CompanyUnavailabilityApiTests(VesselApiTestCase):
    """GET/POST /api/company/vessels/<id>/unavailabilities/ (UC-09, #213)."""

    def setUp(self):
        super().setUp()  # self.company je tvrtka A
        self.company_b = self.make_company('Tvrtka B', '12345678903')
        self.owner_a = self.make_user('vlasnik_a', User.Role.VLASNIK, self.company)
        self.owner_b = self.make_user('vlasnik_b', User.Role.VLASNIK, self.company_b)
        self.customer = self.make_user('korisnik', User.Role.KORISNIK)
        self.vessel = self.make_vessel()
        self.start = date.today() + timedelta(days=30)

    make_user = CompanyVesselApiTests.make_user

    def url(self, vessel=None):
        return f'/api/company/vessels/{(vessel or self.vessel).id}/unavailabilities/'

    def day(self, offset):
        return self.start + timedelta(days=offset)

    def post(self, start, end, reason='Servis motora', vessel=None):
        data = {'start_date': start.isoformat(), 'end_date': end.isoformat(), 'reason': reason}
        return self.client.post(self.url(vessel), data, format='json')

    def make_reservation(self, start, end, status=Reservation.Status.REQUESTED):
        return Reservation.objects.create(
            customer=self.customer,
            vessel=self.vessel,
            pickup_port=self.port,
            start_date=start,
            end_date=end,
            number_of_people=4,
            status=status,
            daily_price='150.00',
            total_price='1050.00',
        )

    def make_unavailability(self, start, end, vessel=None):
        return Unavailability.objects.create(
            vessel=vessel or self.vessel, start_date=start, end_date=end
        )

    def assert_field_error(self, response, field, message):
        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.json()['errors'][field], [message])
        self.assertFalse(Unavailability.objects.filter(vessel=self.vessel).exists())

    # Popis

    def test_list_ordered_by_start_without_pagination(self):
        later = self.make_unavailability(self.day(20), self.day(25))
        earlier = self.make_unavailability(self.day(0), self.day(5))
        self.make_unavailability(self.day(0), self.day(5), vessel=self.make_vessel())
        self.client.force_login(self.owner_a)

        response = self.client.get(self.url())

        self.assertEqual(response.status_code, 200)
        self.assertEqual(
            response.json(),
            [
                {
                    'id': earlier.id,
                    'start_date': self.day(0).isoformat(),
                    'end_date': self.day(5).isoformat(),
                    'reason': '',
                },
                {
                    'id': later.id,
                    'start_date': self.day(20).isoformat(),
                    'end_date': self.day(25).isoformat(),
                    'reason': '',
                },
            ],
        )

    def test_head_is_read_only(self):
        self.make_unavailability(self.day(20), self.day(25))
        self.client.force_login(self.owner_a)
        data = {'start_date': self.day(0).isoformat(), 'end_date': self.day(5).isoformat()}

        response = self.client.generic(
            'HEAD', self.url(), json.dumps(data), content_type='application/json'
        )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.content, b'')
        self.assertEqual(Unavailability.objects.filter(vessel=self.vessel).count(), 1)

    # Unos

    def test_owner_creates_unavailability(self):
        self.client.force_login(self.owner_a)

        response = self.post(self.day(0), self.day(5))

        self.assertEqual(response.status_code, 201)
        created = Unavailability.objects.get(vessel=self.vessel)
        self.assertEqual(
            response.json(),
            {
                'id': created.id,
                'start_date': self.day(0).isoformat(),
                'end_date': self.day(5).isoformat(),
                'reason': 'Servis motora',
            },
        )

    def test_reason_is_optional_and_starting_today_is_allowed(self):
        self.client.force_login(self.owner_a)
        data = {
            'start_date': date.today().isoformat(),
            'end_date': (date.today() + timedelta(days=1)).isoformat(),
        }

        response = self.client.post(self.url(), data, format='json')

        self.assertEqual(response.status_code, 201)
        self.assertEqual(response.json()['reason'], '')

    def test_inactive_vessel_can_get_unavailability(self):
        self.vessel.is_active = False
        self.vessel.save()
        self.client.force_login(self.owner_a)

        self.assertEqual(self.post(self.day(0), self.day(5)).status_code, 201)

    def test_runs_under_locked_vessel_row(self):
        self.client.force_login(self.owner_a)

        with CaptureQueriesContext(connection) as queries:
            self.assertEqual(self.post(self.day(0), self.day(5)).status_code, 201)

        locks = [q['sql'] for q in queries if 'FOR UPDATE' in q['sql']]
        self.assertEqual(len(locks), 1)
        self.assertIn('"fleet_vessel"', locks[0])
        self.assertIn('FOR UPDATE OF "fleet_vessel"', locks[0])

    # Preklapanje s rezervacijom (409)

    def test_overlap_with_active_reservation_returns_409(self):
        for status in (Reservation.Status.REQUESTED, Reservation.Status.CONFIRMED):
            with self.subTest(status=status):
                reservation = self.make_reservation(self.day(3), self.day(10), status)
                self.client.force_login(self.owner_a)

                response = self.post(self.day(0), self.day(5))

                self.assertEqual(response.status_code, 409)
                self.assertEqual(
                    response.json(),
                    {
                        'detail': f'Termin se preklapa s rezervacijom #R-{reservation.id:04d}.',
                        'code': 'period_unavailable',
                        'errors': None,
                        'reservation': {
                            'id': reservation.id,
                            'start_date': self.day(3).isoformat(),
                            'end_date': self.day(10).isoformat(),
                        },
                    },
                )
                self.assertFalse(Unavailability.objects.exists())
                reservation.delete()

    def test_reservation_number_is_padded_to_four_digits(self):
        reservation = self.make_reservation(self.day(0), self.day(5))
        Reservation.objects.filter(pk=reservation.pk).update(id=241)
        self.client.force_login(self.owner_a)

        response = self.post(self.day(1), self.day(2))

        self.assertEqual(response.json()['detail'], 'Termin se preklapa s rezervacijom #R-0241.')

    def test_touching_reservation_is_allowed(self):
        self.make_reservation(self.day(5), self.day(10), Reservation.Status.CONFIRMED)
        self.client.force_login(self.owner_a)

        # Kraj nedostupnosti = početak rezervacije, i obratno (poluotvoreni interval, 4.7).
        self.assertEqual(self.post(self.day(0), self.day(5)).status_code, 201)
        self.assertEqual(self.post(self.day(10), self.day(12)).status_code, 201)

    def test_rejected_and_cancelled_reservations_do_not_block(self):
        self.make_reservation(self.day(0), self.day(5), Reservation.Status.REJECTED)
        self.make_reservation(self.day(0), self.day(5), Reservation.Status.CANCELLED)
        self.client.force_login(self.owner_a)

        self.assertEqual(self.post(self.day(0), self.day(5)).status_code, 201)

    def test_reservation_of_another_vessel_does_not_block(self):
        other = self.make_vessel()
        Reservation.objects.create(
            customer=self.customer,
            vessel=other,
            pickup_port=self.port,
            start_date=self.day(0),
            end_date=self.day(5),
            number_of_people=4,
            daily_price='150.00',
            total_price='750.00',
        )
        self.client.force_login(self.owner_a)

        self.assertEqual(self.post(self.day(0), self.day(5)).status_code, 201)

    # Preklapanje s nedostupnošću (400)

    def test_overlap_with_existing_unavailability_returns_400(self):
        self.make_unavailability(self.day(3), self.day(10))
        self.client.force_login(self.owner_a)

        response = self.post(self.day(0), self.day(5))

        self.assertEqual(response.status_code, 400)
        self.assertEqual(
            response.json()['errors'],
            {'start_date': ['Razdoblje se preklapa s postojećom nedostupnošću.']},
        )
        self.assertEqual(Unavailability.objects.count(), 1)

    def test_touching_unavailability_is_allowed(self):
        self.make_unavailability(self.day(5), self.day(10))
        self.client.force_login(self.owner_a)

        self.assertEqual(self.post(self.day(0), self.day(5)).status_code, 201)
        self.assertEqual(self.post(self.day(10), self.day(12)).status_code, 201)

    # Provjere datuma (400)

    def test_end_must_be_after_start(self):
        self.client.force_login(self.owner_a)

        for end in (self.day(0), self.day(-1)):
            with self.subTest(end=end):
                response = self.post(self.day(0), end)
                self.assert_field_error(response, 'end_date', 'Kraj mora biti nakon početka.')

    def test_start_in_past_rejected(self):
        self.client.force_login(self.owner_a)
        yesterday = date.today() - timedelta(days=1)

        response = self.post(yesterday, self.day(0))

        self.assert_field_error(response, 'start_date', 'Početak ne može biti u prošlosti.')

    def test_missing_dates_rejected(self):
        self.client.force_login(self.owner_a)

        response = self.client.post(self.url(), {}, format='json')

        self.assertEqual(response.status_code, 400)
        self.assertEqual(set(response.json()['errors']), {'start_date', 'end_date'})

    # Pristup i izolacija tvrtki

    def test_other_company_vessel_returns_404(self):
        foreign = self.make_vessel(company=self.company_b)
        self.make_unavailability(self.day(0), self.day(5), vessel=foreign)
        self.client.force_login(self.owner_a)

        self.assertEqual(self.client.get(self.url(foreign)).status_code, 404)
        self.assertEqual(self.post(self.day(10), self.day(12), vessel=foreign).status_code, 404)
        self.assertEqual(Unavailability.objects.filter(vessel=foreign).count(), 1)

    def test_owner_b_does_not_see_company_a_periods(self):
        self.make_unavailability(self.day(0), self.day(5))
        self.client.force_login(self.owner_b)

        self.assertEqual(self.client.get(self.url()).status_code, 404)

    def test_employee_forbidden(self):
        employee = self.make_user('djelatnik', User.Role.DJELATNIK, self.company)
        self.client.force_login(employee)

        self.assertEqual(self.client.get(self.url()).status_code, 403)
        self.assertEqual(self.post(self.day(0), self.day(5)).status_code, 403)

    def test_anonymous_unauthorized(self):
        self.assertEqual(self.client.get(self.url()).status_code, 401)
        self.assertEqual(self.post(self.day(0), self.day(5)).status_code, 401)


class CompanyServiceApiTests(VesselApiTestCase):
    URL = '/api/company/services/'

    def setUp(self):
        super().setUp()
        self.other_company = self.make_company('Tvrtka B', '12345678903')
        self.owner = User.objects.create_user(
            username='owner',
            email='owner@example.com',
            role=User.Role.VLASNIK,
            company=self.company,
        )
        self.client.force_login(self.owner)
        self.service = Service.objects.create(company=self.company, name='Skiper', price='85.00')
        self.detail_url = f'{self.URL}{self.service.pk}/'

    def test_list_is_scoped_paginated_and_ordered_including_inactive_services(self):
        inactive = Service.objects.create(
            company=self.company, name='Gorivo', price='12.50', is_active=False
        )
        Service.objects.create(company=self.other_company, name='Dostava', price='30.00')

        first = self.client.get(self.URL, {'page_size': 1})
        self.assertEqual(first.status_code, 200)
        self.assertEqual(first.json()['count'], 2)
        self.assertIsNotNone(first.json()['next'])
        self.assertEqual(first.json()['results'][0]['id'], self.service.pk)
        second = self.client.get(self.URL, {'page_size': 1, 'page': 2})
        self.assertEqual(
            second.json()['results'],
            [
                {
                    'id': inactive.pk,
                    'name': 'Gorivo',
                    'description': '',
                    'price': '12.50',
                    'is_active': False,
                }
            ],
        )

    def test_duplicate_service_requires_review_of_current_company_matches(self):
        Service.objects.create(company=self.other_company, name='Skiper', price='95.00')
        data = {'name': '  skiper ', 'price': '105.00', 'description': 'Druga smjena'}
        conflict = self.client.post(self.URL, data, format='json')
        self.assertEqual(conflict.status_code, 409)
        matches = conflict.json()['matches']
        self.assertEqual([m['id'] for m in matches], [self.service.pk])
        self.assertEqual(matches[0]['price'], '85.00')
        self.service.is_active = False
        self.service.save()
        data['reviewed_services'] = matches
        changed = self.client.post(self.URL, data, format='json')
        self.assertEqual(changed.status_code, 409)
        self.assertEqual(Service.objects.filter(company=self.company).count(), 1)
        data['reviewed_services'] = changed.json()['matches']
        self.assertEqual(self.client.post(self.URL, data, format='json').status_code, 201)

    def test_create_uses_owner_company_and_defaults_to_active(self):
        response = self.client.post(
            self.URL,
            {'name': 'Wi-Fi', 'price': '0.00'},
            format='json',
        )
        self.assertEqual(response.status_code, 201)
        created = Service.objects.get(pk=response.json()['id'])
        self.assertEqual(created.company, self.company)
        self.assertTrue(created.is_active)
        self.assertEqual(response.json()['price'], '0.00')

        own_response = self.client.post(
            self.URL,
            {'name': 'Gumenjak', 'price': '40.00', 'company': self.company.pk},
            format='json',
        )
        self.assertEqual(own_response.status_code, 201)
        self.assertEqual(Service.objects.get(pk=own_response.json()['id']).company, self.company)

    def test_create_and_patch_reject_mismatched_company_identifiers(self):
        other_id = self.other_company.pk
        cases = [
            ({'company': other_id}, 'company'),
            ({'company_id': other_id}, 'company_id'),
            ({'company': 'abc'}, 'company'),
            ({'company': True}, 'company'),
            ({'company': None}, 'company'),
        ]
        for extra, field in cases:
            with self.subTest(method='POST', extra=extra):
                response = self.client.post(
                    self.URL, {'name': 'Wi-Fi', 'price': '10.00', **extra}, format='json'
                )
                self.assertEqual(response.status_code, 400)
                self.assertEqual(response.json()['errors'], {field: [COMPANY_MISMATCH_ERROR]})
        self.assertEqual(Service.objects.count(), 1)

        post_query = self.client.post(
            f'{self.URL}?company={other_id}', {'name': 'Wi-Fi', 'price': '10.00'}, format='json'
        )
        self.assertEqual(post_query.status_code, 400)
        self.assertEqual(post_query.json()['errors'], {'company': [COMPANY_MISMATCH_ERROR]})
        self.assertEqual(Service.objects.count(), 1)

        for extra, field in cases:
            with self.subTest(method='PATCH', extra=extra):
                response = self.client.patch(
                    self.detail_url, {'price': '1.00', **extra}, format='json'
                )
                self.assertEqual(response.status_code, 400)
                self.assertEqual(response.json()['errors'], {field: [COMPANY_MISMATCH_ERROR]})
                self.service.refresh_from_db()
                self.assertEqual(self.service.company, self.company)
                self.assertEqual(self.service.price, Decimal('85.00'))

        patch_query = self.client.patch(
            f'{self.detail_url}?company={other_id}', {'price': '1.00'}, format='json'
        )
        self.assertEqual(patch_query.status_code, 400)
        self.assertEqual(patch_query.json()['errors'], {'company': [COMPANY_MISMATCH_ERROR]})
        self.service.refresh_from_db()
        self.assertEqual(self.service.price, Decimal('85.00'))

        own_patch = self.client.patch(
            self.detail_url, {'company': self.company.pk, 'price': '90.00'}, format='json'
        )
        self.assertEqual(own_patch.status_code, 200)
        self.assertEqual(own_patch.json()['price'], '90.00')

    def test_empty_patch_returns_unchanged_service_without_update_query(self):
        with CaptureQueriesContext(connection) as queries:
            response = self.client.patch(self.detail_url, {}, format='json')
        self.assertEqual(response.status_code, 200)
        self.assertEqual(
            response.json(),
            {
                'id': self.service.pk,
                'name': 'Skiper',
                'description': '',
                'price': '85.00',
                'is_active': True,
            },
        )
        self.assertFalse(any(q['sql'].lstrip().upper().startswith('UPDATE ') for q in queries))

    def test_patch_deactivates_from_public_list_and_reactivates(self):
        vessel = self.make_vessel()
        public_url = f'/api/vessels/{vessel.pk}/services/'
        changes = {'name': 'Skiper s licencom', 'description': 'Do 8 osoba', 'is_active': False}
        response = self.client.patch(self.detail_url, changes, format='json')
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {'id': self.service.pk, 'price': '85.00', **changes})
        self.service.refresh_from_db()
        self.assertFalse(self.service.is_active)

        self.client.logout()
        self.assertEqual(self.client.get(public_url).json(), [])

        self.client.force_login(self.owner)
        response = self.client.patch(self.detail_url, {'is_active': True}, format='json')
        self.assertTrue(response.json()['is_active'])

        self.client.logout()
        self.assertEqual(
            self.client.get(public_url).json(),
            [
                {
                    'id': self.service.pk,
                    'name': 'Skiper s licencom',
                    'description': 'Do 8 osoba',
                    'price': '85.00',
                }
            ],
        )

    def test_price_edit_does_not_overwrite_concurrent_deactivation(self):
        edit = CompanyServiceSerializer(self.service, data={'price': '90.00'}, partial=True)
        edit.is_valid(raise_exception=True)
        Service.objects.filter(pk=self.service.pk).update(is_active=False)
        edit.save()
        self.assertFalse(edit.data['is_active'])
        self.assertFalse(Service.objects.get(pk=self.service.pk).is_active)

    def test_other_company_service_returns_404(self):
        other = Service.objects.create(company=self.other_company, name='Skiper', price='95.00')
        response = self.client.patch(f'{self.URL}{other.pk}/', {'price': '1.00'}, format='json')
        self.assertEqual(response.status_code, 404)
        other.refresh_from_db()
        self.assertEqual(other.price, Decimal('95.00'))

    def test_only_authenticated_owners_of_active_companies_have_access(self):
        def assert_denied(status):
            self.assertEqual(self.client.get(self.URL).status_code, status)
            self.assertEqual(self.client.post(self.URL, {}, format='json').status_code, status)
            self.assertEqual(
                self.client.patch(self.detail_url, {}, format='json').status_code, status
            )

        self.client.logout()
        assert_denied(401)
        employee = User.objects.create_user(
            username='staff',
            email='staff@example.com',
            role=User.Role.DJELATNIK,
            company=self.company,
        )
        self.client.force_login(employee)
        assert_denied(403)
        self.company.is_active = False
        self.company.save()
        self.client.force_login(self.owner)
        assert_denied(403)

    def test_put_and_delete_are_not_allowed(self):
        self.assertEqual(self.client.put(self.detail_url, {}, format='json').status_code, 405)
        self.assertEqual(self.client.delete(self.detail_url).status_code, 405)
        self.assertTrue(Service.objects.filter(pk=self.service.pk).exists())

    def test_invalid_input_returns_field_errors(self):
        missing = self.client.post(self.URL, {}, format='json')
        self.assertEqual(missing.status_code, 400)
        self.assertEqual(set(missing.json()['errors']), {'name', 'price'})
        for field, value in [
            ('name', '  '),
            ('price', '-0.01'),
            ('price', '1.234'),
            ('price', '100000000.00'),
        ]:
            with self.subTest(field=field, value=value):
                response = self.client.patch(self.detail_url, {field: value}, format='json')
                self.assertEqual(response.status_code, 400)
                self.assertIn(field, response.json()['errors'])

    def test_price_change_preserves_booking_total_and_selected_service_price(self):
        customer = User.objects.create_user(username='customer', email='customer@example.com')
        start = date.today() + timedelta(days=10)
        reservation = default_service().create_request(
            customer=customer,
            vessel_id=self.make_vessel().pk,
            period=RentalPeriod(start, start + timedelta(days=2)),
            number_of_people=2,
            service_ids=[self.service.pk],
            expected_total='385.00',
        )
        response = self.client.patch(self.detail_url, {'price': '99.50'}, format='json')
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()['price'], '99.50')
        self.service.refresh_from_db()
        self.assertEqual(self.service.price, Decimal('99.50'))
        reservation.refresh_from_db()
        self.assertEqual(reservation.total_price, Decimal('385.00'))
        self.assertEqual(reservation.selected_services.get().price_at_booking, Decimal('85.00'))

    def test_create_request_locks_services_and_rejects_deactivated_service(self):
        customer = User.objects.create_user(username='customer', email='customer@example.com')
        vessel = self.make_vessel()
        start = date.today() + timedelta(days=10)
        with CaptureQueriesContext(connection) as queries:
            default_service().create_request(
                customer=customer,
                vessel_id=vessel.pk,
                period=RentalPeriod(start, start + timedelta(days=2)),
                number_of_people=2,
                service_ids=[self.service.pk],
                expected_total='385.00',
            )
        self.assertTrue(
            any('fleet_service' in q['sql'] and 'FOR UPDATE' in q['sql'].upper() for q in queries)
        )

        self.service.is_active = False
        self.service.save(update_fields=['is_active'])
        with self.assertRaises(exceptions.ValidationError) as ctx:
            default_service().create_request(
                customer=customer,
                vessel_id=vessel.pk,
                period=RentalPeriod(start + timedelta(days=10), start + timedelta(days=12)),
                number_of_people=2,
                service_ids=[self.service.pk],
                expected_total='385.00',
            )
        self.assertIn('services', ctx.exception.detail)


class PublicVesselServicesApiTests(VesselApiTestCase):
    """GET /api/vessels/<id>/services/ (#156, #212)."""

    def setUp(self):
        super().setUp()
        self.other_company = self.make_company('Tvrtka B', '12345678903')
        self.vessel = self.make_vessel()
        self.url = f'/api/vessels/{self.vessel.pk}/services/'

    def test_lists_only_active_services_of_vessel_company_without_pagination(self):
        first = Service.objects.create(
            company=self.company, name='Autopilot', description='Pomoć', price='25.00'
        )
        second = Service.objects.create(
            company=self.company, name='Skiper', description='Iskusni skiper', price='85.00'
        )
        Service.objects.create(company=self.company, name='Gorivo', price='12.50', is_active=False)
        Service.objects.create(company=self.other_company, name='Dostava', price='30.00')

        response = self.client.get(self.url)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(
            response.json(),
            [
                {'id': first.pk, 'name': 'Autopilot', 'description': 'Pomoć', 'price': '25.00'},
                {
                    'id': second.pk,
                    'name': 'Skiper',
                    'description': 'Iskusni skiper',
                    'price': '85.00',
                },
            ],
        )

    def test_inactive_vessel_or_company_returns_404(self):
        inactive_vessel = self.make_vessel(name='Neaktivni', is_active=False)
        self.assertEqual(
            self.client.get(f'/api/vessels/{inactive_vessel.pk}/services/').status_code, 404
        )

        self.company.is_active = False
        self.company.save(update_fields=['is_active'])
        self.assertEqual(self.client.get(self.url).status_code, 404)

    def test_write_methods_are_not_allowed(self):
        self.assertEqual(self.client.post(self.url, {}, format='json').status_code, 405)
        self.assertEqual(self.client.patch(self.url, {}, format='json').status_code, 405)
        self.assertEqual(self.client.delete(self.url).status_code, 405)


class PublicBusyPeriodsApiTests(VesselApiTestCase):
    """GET /api/vessels/<id>/busy-periods/ (#156)."""

    def setUp(self):
        super().setUp()
        self.vessel = self.make_vessel()
        self.url = f'/api/vessels/{self.vessel.pk}/busy-periods/'
        self.today = timezone.localdate()
        self.customer = User.objects.create_user(
            username='kupac', email='kupac@example.com', first_name='Iva', last_name='Horvat'
        )

    def day(self, offset):
        return self.today + timedelta(days=offset)

    def period(self, start, end):
        return {'start_date': self.day(start).isoformat(), 'end_date': self.day(end).isoformat()}

    def reserve(self, start, end, status=Reservation.Status.CONFIRMED, vessel=None):
        return Reservation.objects.create(
            customer=self.customer,
            vessel=vessel or self.vessel,
            pickup_port=self.port,
            start_date=self.day(start),
            end_date=self.day(end),
            number_of_people=2,
            status=status,
            status_note='Tajna napomena',
            daily_price=Decimal('150.00'),
            total_price=Decimal('150.00'),
        )

    def block(self, start, end, vessel=None):
        return Unavailability.objects.create(
            vessel=vessel or self.vessel,
            start_date=self.day(start),
            end_date=self.day(end),
            reason='Popravak motora',
        )

    def get(self):
        response = self.client.get(self.url)
        self.assertEqual(response.status_code, 200)
        return response.json()

    def test_lists_requests_confirmed_and_unavailability_ordered_by_start(self):
        self.reserve(20, 27, Reservation.Status.CONFIRMED)
        self.block(10, 12)
        self.reserve(1, 8, Reservation.Status.REQUESTED)

        # Exact comparison: no other keys, so no status, customer, note or reason.
        self.assertEqual(self.get(), [self.period(1, 8), self.period(10, 12), self.period(20, 27)])

    def test_response_reveals_no_customer_or_reason(self):
        self.reserve(1, 8)
        self.block(10, 12)

        content = self.client.get(self.url).content.decode()

        for secret in ('kupac@example.com', 'Iva', 'Horvat', 'Popravak', 'Tajna', 'CONFIRMED'):
            self.assertNotIn(secret, content)

    def test_inactive_statuses_are_left_out(self):
        Status = Reservation.Status
        for status in (Status.REJECTED, Status.CANCELLED, Status.COMPLETED):
            self.reserve(1, 8, status)

        self.assertEqual(self.get(), [])

    def test_other_vessels_are_left_out(self):
        other = self.make_vessel()
        self.reserve(1, 8, vessel=other)
        self.block(10, 12, vessel=other)

        self.assertEqual(self.get(), [])

    def test_window_starts_today_and_ends_a_year_ahead(self):
        self.block(-10, -5)  # past
        self.block(-5, 0)  # ends today, so today is free
        self.block(0, 2)  # starts today
        self.block(365, 370)  # last day inside the window
        self.block(366, 370)  # too far ahead

        self.assertEqual(self.get(), [self.period(0, 2), self.period(365, 370)])

    def test_until_param_extends_window_for_future_search(self):
        self.block(0, 2)
        self.block(450, 455)

        self.assertEqual(self.get(), [self.period(0, 2)])
        until = self.day(500).isoformat()
        response = self.client.get(self.url, {'until': until})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), [self.period(0, 2), self.period(450, 455)])

    def test_invalid_until_param_returns_400(self):
        for invalid in ('not-a-date', '20300101', '2030-W01-1', ''):
            with self.subTest(until=invalid):
                response = self.client.get(self.url, {'until': invalid})
                self.assertEqual(response.status_code, 400)

    def test_until_cannot_shorten_or_exceed_the_supported_window(self):
        self.block(364, 365)
        self.block(1824, 1825)
        self.block(1826, 1827)
        for days, expected in (
            (10, [self.period(364, 365)]),
            (1900, [self.period(364, 365), self.period(1824, 1825)]),
        ):
            with self.subTest(days=days):
                response = self.client.get(self.url, {'until': self.day(days).isoformat()})
                self.assertEqual(response.json(), expected)

    def test_running_period_keeps_its_start(self):
        self.reserve(-3, 4)

        self.assertEqual(self.get(), [self.period(-3, 4)])

    def test_equal_periods_are_not_merged_away(self):
        # Only possible through the admin or direct writes; UNION ALL keeps both rows.
        self.block(1, 3)
        self.block(1, 3)

        self.assertEqual(self.get(), [self.period(1, 3), self.period(1, 3)])

    def test_inactive_vessel_or_company_returns_404(self):
        self.vessel.is_active = False
        self.vessel.save(update_fields=['is_active'])
        self.assertEqual(self.client.get(self.url).status_code, 404)

        self.vessel.is_active = True
        self.vessel.save(update_fields=['is_active'])
        self.company.is_active = False
        self.company.save(update_fields=['is_active'])
        self.assertEqual(self.client.get(self.url).status_code, 404)

    def test_write_methods_are_not_allowed(self):
        self.assertEqual(self.client.post(self.url, {}, format='json').status_code, 405)
        self.assertEqual(self.client.delete(self.url).status_code, 405)


class VesselPeriodFilterApiTests(VesselApiTestCase):
    """GET /api/vessels/?start_date=&end_date= (F-01)."""

    URL = '/api/vessels/'

    def setUp(self):
        super().setUp()
        self.customer = User.objects.create_user(username='kupac', email='kupac@example.com')
        self.vessel = self.make_vessel(name='Bonaca')

    def reserve(self, vessel, status=Reservation.Status.CONFIRMED):
        """A reservation from 1 to 8 July."""
        return Reservation.objects.create(
            customer=self.customer,
            vessel=vessel,
            pickup_port=self.port,
            start_date=date(2027, 7, 1),
            end_date=date(2027, 7, 8),
            number_of_people=2,
            status=status,
            daily_price=Decimal('150.00'),
            total_price=Decimal('1050.00'),
        )

    def block(self, vessel):
        return Unavailability.objects.create(
            vessel=vessel, start_date=date(2027, 7, 1), end_date=date(2027, 7, 8)
        )

    def names(self, start_date, end_date, **params):
        response = self.client.get(
            self.URL, {'start_date': start_date, 'end_date': end_date, **params}
        )
        self.assertEqual(response.status_code, 200, response.content)
        return [item['name'] for item in response.json()['results']]

    def test_confirmed_reservation_hides_vessel_only_for_overlapping_periods(self):
        self.reserve(self.vessel)

        cases = [
            ('2027-07-03', '2027-07-05', []),  # inside
            ('2027-06-28', '2027-07-02', []),  # over the start
            ('2027-07-07', '2027-07-10', []),  # over the end
            ('2027-06-28', '2027-07-10', []),  # around
            ('2027-07-08', '2027-07-10', ['Bonaca']),  # starts on the return day
            ('2027-06-28', '2027-07-01', ['Bonaca']),  # returns on the start day
        ]
        for start, end, expected in cases:
            with self.subTest(start=start, end=end):
                self.assertEqual(self.names(start, end), expected)

    def test_request_and_unavailability_hide_vessel(self):
        requested = self.make_vessel(name='Zahtjev')
        blocked = self.make_vessel(name='Servis')
        self.reserve(requested, Reservation.Status.REQUESTED)
        self.block(blocked)

        self.assertEqual(self.names('2027-07-03', '2027-07-05'), ['Bonaca'])

    def test_inactive_statuses_do_not_hide_vessel(self):
        Status = Reservation.Status
        for status in (Status.REJECTED, Status.CANCELLED, Status.COMPLETED):
            self.reserve(self.vessel, status)

        self.assertEqual(self.names('2027-07-03', '2027-07-05'), ['Bonaca'])

    def test_combines_with_other_filters_and_keeps_count(self):
        busy = self.make_vessel(name='Zauzeto', max_people=10)
        self.make_vessel(name='Veliko', max_people=10)
        self.reserve(busy)

        response = self.client.get(
            self.URL, {'start_date': '2027-07-03', 'end_date': '2027-07-05', 'people': 10}
        )

        self.assertEqual(response.json()['count'], 1)
        self.assertEqual(response.json()['results'][0]['name'], 'Veliko')

    def test_empty_parameters_are_ignored(self):
        self.reserve(self.vessel)

        self.assertEqual(self.names('', ''), ['Bonaca'])

    def test_bad_period_returns_400(self):
        cases = [
            ({'start_date': '2027-07-01'}, 'end_date'),
            ({'end_date': '2027-07-08'}, 'start_date'),
            ({'start_date': '2027-07-01', 'end_date': ''}, 'end_date'),
            ({'start_date': '2027-07-08', 'end_date': '2027-07-08'}, 'end_date'),
            ({'start_date': '2027-07-09', 'end_date': '2027-07-08'}, 'end_date'),
            ({'start_date': 'sutra', 'end_date': '2027-07-08'}, 'start_date'),
            ({'start_date': '2027-07-01', 'end_date': '2027-02-30'}, 'end_date'),
        ]
        for params, field in cases:
            with self.subTest(params=params):
                response = self.client.get(self.URL, params)

                self.assertEqual(response.status_code, 400)
                body = response.json()
                self.assertEqual(body['code'], 'invalid')
                self.assertEqual(list(body['errors']), [field])

    def test_period_parameters_do_not_affect_details(self):
        response = self.client.get(f'{self.URL}{self.vessel.pk}/', {'start_date': 'sutra'})

        self.assertEqual(response.status_code, 200)

    def test_query_count_does_not_grow_with_vessels(self):
        def count_queries():
            with CaptureQueriesContext(connection) as queries:
                self.names('2027-07-03', '2027-07-05')
            return len(queries)

        baseline = count_queries()
        for _ in range(5):
            free = self.make_vessel()
            self.make_photo(free)
            self.reserve(self.make_vessel())
            self.block(self.make_vessel())

        self.assertEqual(count_queries(), baseline)
