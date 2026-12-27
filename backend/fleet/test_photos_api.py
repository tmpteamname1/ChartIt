import os
import shutil
import tempfile
from io import BytesIO
from pathlib import Path
from unittest.mock import patch

from django.core.files.uploadedfile import SimpleUploadedFile
from django.db import OperationalError, connection
from django.test import TestCase, override_settings
from django.test.utils import CaptureQueriesContext
from PIL import Image

from accounts.models import User
from companies.models import Company

from .models import Category, Photo, Port, Vessel
from .serializers import (
    DAMAGED_IMAGE_MESSAGE,
    INVALID_EXTENSION_MESSAGE,
    INVALID_FORMAT_MESSAGE,
)


def gif_file(name):
    buffer = BytesIO()
    Image.new('RGB', (40, 30), 'blue').save(buffer, 'GIF')
    return SimpleUploadedFile(name, buffer.getvalue(), content_type='image/gif')


def truncated_jpeg(name='cut.jpg'):
    buffer = BytesIO()
    noise = Image.frombytes('RGB', (200, 180), os.urandom(200 * 180 * 3))
    noise.save(buffer, 'JPEG')
    return SimpleUploadedFile(name, buffer.getvalue()[:-20], content_type='image/jpeg')


def small_image(name='a.png'):
    buffer = BytesIO()
    Image.new('RGB', (40, 30), 'blue').save(buffer, 'PNG')
    return SimpleUploadedFile(name, buffer.getvalue(), content_type='image/png')


def make_company(name, oib):
    return Company.objects.create(
        name=name, oib=oib, address='Riva 1', email='t@example.com', phone='021123456'
    )


class VesselPhotoApiTests(TestCase):
    @classmethod
    def setUpClass(cls):
        cls._media = tempfile.mkdtemp()
        cls._override = override_settings(MEDIA_ROOT=cls._media)
        cls._override.enable()
        super().setUpClass()

    @classmethod
    def tearDownClass(cls):
        super().tearDownClass()
        cls._override.disable()
        shutil.rmtree(cls._media, ignore_errors=True)

    @classmethod
    def setUpTestData(cls):
        cls.company = make_company('Prva d.o.o.', '12345678903')
        cls.other_company = make_company('Druga d.o.o.', '69435151530')
        port = Port.objects.create(name='Split', latitude='43.508133', longitude='16.440193')
        category = Category.objects.create(name='Jedrilica')
        cls.vessel = cls.make_vessel(cls.company, port, category, 'Burin')
        cls.other_vessel = cls.make_vessel(cls.other_company, port, category, 'Tuđe')
        cls.owner = User.objects.create_user(
            username='vlasnik', email='v@example.com', role=User.Role.VLASNIK, company=cls.company
        )
        cls.employee = User.objects.create_user(
            username='djelatnik',
            email='d@example.com',
            role=User.Role.DJELATNIK,
            company=cls.company,
        )

    @staticmethod
    def make_vessel(company, port, category, name):
        return Vessel.objects.create(
            company=company,
            category=category,
            home_port=port,
            name=name,
            length_m='12.00',
            max_people=6,
            cabins=3,
            year_built=2015,
            daily_price='100.00',
        )

    def setUp(self):
        self.client.force_login(self.owner)
        self.base = f'/api/company/vessels/{self.vessel.id}/photos/'

    def add_photo(self, vessel=None, order=0):
        return Photo.objects.create(
            vessel=vessel or self.vessel, image=small_image(), sort_order=order
        )

    def upload(self, file=None, url=None):
        return self.client.post(url or self.base, {'image': file or small_image()})

    # --- prijenos ---

    def test_upload_creates_photo_with_thumbnail_visible_in_public_detail(self):
        response = self.upload()
        self.assertEqual(response.status_code, 201)
        photo = Photo.objects.get(pk=response.json()['id'])
        self.assertTrue(photo.thumbnail)
        self.assertTrue(photo.thumbnail.storage.exists(photo.thumbnail.name))
        self.assertEqual(response.json()['sort_order'], 0)
        public = self.client.get(f'/api/vessels/{self.vessel.id}/').json()
        self.assertEqual(len(public['photos']), 1)

    def test_new_photo_goes_to_the_end(self):
        self.add_photo(order=4)
        self.assertEqual(self.upload().json()['sort_order'], 5)

    def test_eleventh_photo_is_rejected(self):
        for position in range(10):
            self.add_photo(order=position)
        response = self.upload()
        self.assertEqual(response.status_code, 400)
        self.assertEqual(
            response.json()['errors']['image'], ['Plovilo može imati najviše 10 fotografija.']
        )
        self.assertEqual(Photo.objects.filter(vessel=self.vessel).count(), 10)

    def test_invalid_files_return_400_next_to_image(self):
        cases = {
            'tekst s nastavkom slike': SimpleUploadedFile('a.png', b'nije slika'),
            'pogrešna vrsta': SimpleUploadedFile('a.txt', b'tekst', content_type='text/plain'),
            'prevelika datoteka': SimpleUploadedFile('a.png', b'0' * (5 * 1024 * 1024 + 1)),
        }
        for name, file in cases.items():
            with self.subTest(name):
                response = self.upload(file)
                self.assertEqual(response.status_code, 400)
                self.assertIn('image', response.json()['errors'])
        self.assertEqual(Photo.objects.count(), 0)

    def test_missing_file_returns_400(self):
        response = self.client.post(self.base, {})
        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.json()['errors']['image'], ['Odaberite fotografiju.'])

    def test_inactive_vessel_still_works(self):
        Vessel.objects.filter(pk=self.vessel.pk).update(is_active=False)
        self.assertEqual(self.upload().status_code, 201)

    # --- brisanje ---

    def test_delete_removes_photo_and_files(self):
        photo = self.add_photo()
        image_name, thumbnail_name = photo.image.name, photo.thumbnail.name
        storage = photo.image.storage
        with self.captureOnCommitCallbacks(execute=True):
            response = self.client.delete(f'{self.base}{photo.id}/')
        self.assertEqual(response.status_code, 204)
        self.assertFalse(Photo.objects.filter(pk=photo.pk).exists())
        self.assertFalse(storage.exists(image_name))
        self.assertFalse(storage.exists(thumbnail_name))

    # --- redoslijed ---

    def test_reorder_matches_public_gallery(self):
        a, b, c = (self.add_photo(order=i) for i in range(3))
        response = self.client.put(
            f'{self.base}order/', {'ids': [c.id, a.id, b.id]}, content_type='application/json'
        )
        self.assertEqual(response.status_code, 200)
        self.assertEqual([p['id'] for p in response.json()], [c.id, a.id, b.id])
        public = self.client.get(f'/api/vessels/{self.vessel.id}/').json()
        self.assertEqual([p['id'] for p in public['photos']], [c.id, a.id, b.id])
        detail = self.client.get(f'/api/company/vessels/{self.vessel.id}/').json()
        self.assertEqual([p['id'] for p in detail['photos']], [c.id, a.id, b.id])

    def test_reorder_must_list_every_photo_exactly_once(self):
        a, b = self.add_photo(order=0), self.add_photo(order=1)
        foreign = self.add_photo(vessel=self.other_vessel)
        for ids in ([a.id], [a.id, a.id], [a.id, b.id, foreign.id], [a.id, b.id, 999999]):
            with self.subTest(ids=ids):
                response = self.client.put(
                    f'{self.base}order/', {'ids': ids}, content_type='application/json'
                )
                self.assertEqual(response.status_code, 400)
                self.assertIn('ids', response.json()['errors'])
        a.refresh_from_db()
        self.assertEqual(a.sort_order, 0)

    # --- tvrtke i uloge ---

    def test_other_companys_vessel_and_photo_are_404(self):
        foreign = self.add_photo(vessel=self.other_vessel)
        other_base = f'/api/company/vessels/{self.other_vessel.id}/photos/'
        self.assertEqual(self.upload(url=other_base).status_code, 404)
        self.assertEqual(self.client.delete(f'{other_base}{foreign.id}/').status_code, 404)
        # fotografija tuđeg plovila preko vlastitog plovila također je 404
        self.assertEqual(self.client.delete(f'{self.base}{foreign.id}/').status_code, 404)
        response = self.client.put(
            f'{other_base}order/', {'ids': [foreign.id]}, content_type='application/json'
        )
        self.assertEqual(response.status_code, 404)
        self.assertTrue(Photo.objects.filter(pk=foreign.pk).exists())

    def test_employee_gets_403_and_anonymous_401(self):
        photo = self.add_photo()
        self.client.force_login(self.employee)
        self.assertEqual(self.upload().status_code, 403)
        self.assertEqual(self.client.delete(f'{self.base}{photo.id}/').status_code, 403)
        self.client.logout()
        self.assertEqual(self.upload().status_code, 401)

    def stored_files(self):
        return {p for p in Path(self._media).rglob('*') if p.is_file()}

    def test_truncated_jpeg_returns_400_and_stores_nothing(self):
        before = self.stored_files()
        response = self.upload(truncated_jpeg())
        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.json()['errors']['image'], [DAMAGED_IMAGE_MESSAGE])
        self.assertEqual(Photo.objects.count(), 0)
        self.assertEqual(self.stored_files(), before)

    def test_gif_is_rejected_by_content_and_by_extension(self):
        cases = (('boat.jpg', INVALID_FORMAT_MESSAGE), ('boat.gif', INVALID_EXTENSION_MESSAGE))
        for name, message in cases:
            with self.subTest(name):
                response = self.upload(gif_file(name))
                self.assertEqual(response.status_code, 400)
                self.assertEqual(response.json()['errors']['image'], [message])
        self.assertEqual(Photo.objects.count(), 0)

    def test_failed_upload_leaves_no_files_behind(self):
        real_save = Photo.save

        def save_then_fail(self, *args, **kwargs):
            real_save(self, *args, **kwargs)  # datoteke su već u storageu
            raise RuntimeError('simulirani pad nakon zapisa u storage')

        before = self.stored_files()
        with patch.object(Photo, 'save', save_then_fail), self.assertRaises(RuntimeError):
            self.upload()
        self.assertEqual(Photo.objects.count(), 0)
        self.assertEqual(self.stored_files(), before)

    def test_delete_runs_under_locked_vessel_row(self):
        photo = self.add_photo()
        with CaptureQueriesContext(connection) as queries:
            self.assertEqual(self.client.delete(f'{self.base}{photo.id}/').status_code, 204)
        locks = [q['sql'] for q in queries if 'FOR UPDATE' in q['sql']]
        self.assertEqual(len(locks), 1)
        self.assertIn('"fleet_vessel"', locks[0])

    def test_delete_renumbers_remaining_photos(self):
        first, middle, last = (self.add_photo(order=o) for o in (3, 7, 9))
        self.client.delete(f'{self.base}{first.id}/')
        middle.refresh_from_db()
        last.refresh_from_db()
        self.assertEqual((middle.sort_order, last.sort_order), (0, 1))
        self.assertEqual(self.upload().json()['sort_order'], 2)

    def test_upload_is_binary_in_schema_and_uri_in_response(self):
        schemas = self.client.get('/api/schema/?format=json').json()['components']['schemas']
        self.assertEqual(schemas['CompanyPhotoUpload']['properties']['image']['format'], 'binary')
        self.assertEqual(schemas['CompanyPhoto']['properties']['image']['format'], 'uri')

    def test_rolled_back_delete_keeps_row_and_files(self):
        first = self.add_photo(order=0)
        self.add_photo(order=1)
        before = self.stored_files()

        with (
            patch('fleet.views._compact', side_effect=OperationalError('simulirani pad')),
            self.captureOnCommitCallbacks(execute=True),
            self.assertRaises(OperationalError),
        ):
            self.client.delete(f'{self.base}{first.id}/')

        self.assertTrue(Photo.objects.filter(pk=first.pk).exists())
        self.assertEqual(self.stored_files(), before)

    def test_upload_after_largest_sort_order(self):
        low = self.add_photo(order=5)
        high = self.add_photo(order=32767)

        response = self.upload()

        self.assertEqual(response.status_code, 201)
        public = self.client.get(f'/api/vessels/{self.vessel.id}/').json()
        self.assertEqual(
            [p['id'] for p in public['photos']], [low.id, high.id, response.json()['id']]
        )

    def test_reorder_on_foreign_or_missing_vessel_is_404_even_with_invalid_body(self):
        for vessel_id in (self.other_vessel.id, 999999):
            with self.subTest(vessel_id=vessel_id):
                response = self.client.put(
                    f'/api/company/vessels/{vessel_id}/photos/order/',
                    {},
                    content_type='application/json',
                )
                self.assertEqual(response.status_code, 404)
