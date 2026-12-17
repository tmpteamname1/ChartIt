from datetime import date

from django.contrib import admin
from django.db import IntegrityError, connection, transaction
from django.db.models.deletion import ProtectedError
from django.test import RequestFactory, TestCase

from accounts.models import User
from companies.models import Company
from fleet.models import Category, Port, Service, Vessel

from .admin import ReservationAdmin, SelectedServiceInline
from .models import Reservation, SelectedService

Status = Reservation.Status


class DatabaseExtensionTests(TestCase):
    def test_btree_gist_extension_is_enabled(self):
        with connection.cursor() as cursor:
            cursor.execute("SELECT 1 FROM pg_extension WHERE extname = 'btree_gist'")
            self.assertIsNotNone(cursor.fetchone())


class ReservationTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.company = Company.objects.create(name='Testna tvrtka d.o.o.')
        cls.customer = User.objects.create_user(username='kupac', email='kupac@example.com')
        cls.port = Port.objects.create(name='Split', latitude='43.508133', longitude='16.440193')
        cls.category = Category.objects.create(name='Jedrilica')
        cls.vessel = cls.make_vessel('Bura')
        cls.other_vessel = cls.make_vessel('Jugo')

    @classmethod
    def make_vessel(cls, name):
        return Vessel.objects.create(
            company=cls.company,
            category=cls.category,
            home_port=cls.port,
            name=name,
            length_m='10.50',
            max_people=6,
            cabins=3,
            year_built=2018,
            daily_price='100.00',
        )

    def make_reservation(self, start, end, status=Reservation.Status.REQUESTED, vessel=None):
        return Reservation.objects.create(
            customer=self.customer,
            vessel=vessel or self.vessel,
            pickup_port=self.port,
            start_date=start,
            end_date=end,
            number_of_people=4,
            status=status,
            daily_price='100.00',
            total_price='700.00',
        )

    def assert_rejected(self, start, end, status):
        # atomic - after an error the test transaction stays usable
        with self.assertRaises(IntegrityError), transaction.atomic():
            self.make_reservation(start, end, status)


class ReservationOverlapTests(ReservationTests):
    def test_overlap_of_two_requests_rejected(self):
        self.make_reservation(date(2027, 7, 1), date(2027, 7, 8), Status.REQUESTED)
        self.assert_rejected(date(2027, 7, 5), date(2027, 7, 12), Status.REQUESTED)

    def test_overlap_of_two_confirmed_rejected(self):
        self.make_reservation(date(2027, 7, 1), date(2027, 7, 8), Status.CONFIRMED)
        self.assert_rejected(date(2027, 7, 5), date(2027, 7, 12), Status.CONFIRMED)

    def test_overlap_of_request_with_confirmed_rejected(self):
        self.make_reservation(date(2027, 7, 1), date(2027, 7, 8), Status.CONFIRMED)
        self.assert_rejected(date(2027, 7, 7), date(2027, 7, 9), Status.REQUESTED)

    def test_overlap_of_confirmed_with_request_rejected(self):
        self.make_reservation(date(2027, 7, 1), date(2027, 7, 8), Status.REQUESTED)
        self.assert_rejected(date(2027, 7, 7), date(2027, 7, 9), Status.CONFIRMED)

    def test_period_inside_another_rejected(self):
        self.make_reservation(date(2027, 7, 1), date(2027, 7, 15), Status.CONFIRMED)
        self.assert_rejected(date(2027, 7, 3), date(2027, 7, 5), Status.REQUESTED)

    def test_identical_period_rejected(self):
        self.make_reservation(date(2027, 7, 1), date(2027, 7, 8), Status.CONFIRMED)
        self.assert_rejected(date(2027, 7, 1), date(2027, 7, 8), Status.REQUESTED)

    def test_overlap_with_rejected_allowed(self):
        self.make_reservation(date(2027, 7, 1), date(2027, 7, 8), Status.REJECTED)
        self.make_reservation(date(2027, 7, 5), date(2027, 7, 12), Status.REQUESTED)

    def test_overlap_with_cancelled_allowed(self):
        self.make_reservation(date(2027, 7, 1), date(2027, 7, 8), Status.CANCELLED)
        self.make_reservation(date(2027, 7, 5), date(2027, 7, 12), Status.CONFIRMED)

    def test_overlap_with_completed_allowed(self):
        # a completed rental in the past must not block the vessel
        self.make_reservation(date(2027, 7, 1), date(2027, 7, 8), Status.COMPLETED)
        self.make_reservation(date(2027, 7, 5), date(2027, 7, 12), Status.REQUESTED)

    def test_inactive_reservations_do_not_block_each_other(self):
        self.make_reservation(date(2027, 7, 1), date(2027, 7, 8), Status.REJECTED)
        self.make_reservation(date(2027, 7, 1), date(2027, 7, 8), Status.CANCELLED)

    def test_starting_on_end_date_of_another_allowed(self):
        # half-open interval [start, end): the return day is free for the next rental
        self.make_reservation(date(2027, 7, 1), date(2027, 7, 8), Status.CONFIRMED)
        self.make_reservation(date(2027, 7, 8), date(2027, 7, 15), Status.CONFIRMED)

    def test_ending_on_start_date_of_another_allowed(self):
        self.make_reservation(date(2027, 7, 8), date(2027, 7, 15), Status.CONFIRMED)
        self.make_reservation(date(2027, 7, 1), date(2027, 7, 8), Status.CONFIRMED)

    def test_same_period_for_other_vessel_allowed(self):
        self.make_reservation(date(2027, 7, 1), date(2027, 7, 8), Status.CONFIRMED)
        self.make_reservation(
            date(2027, 7, 1), date(2027, 7, 8), Status.CONFIRMED, vessel=self.other_vessel
        )

    def test_reactivating_overlapping_reservation_rejected(self):
        # the constraint also guards updates, not only inserts
        self.make_reservation(date(2027, 7, 1), date(2027, 7, 8), Status.CONFIRMED)
        cancelled = self.make_reservation(date(2027, 7, 5), date(2027, 7, 12), Status.CANCELLED)
        with self.assertRaises(IntegrityError), transaction.atomic():
            cancelled.status = Status.REQUESTED
            cancelled.save()


class ReservationCheckConstraintTests(ReservationTests):
    def test_start_after_end_rejected(self):
        with self.assertRaises(IntegrityError), transaction.atomic():
            self.make_reservation(date(2027, 7, 8), date(2027, 7, 1))

    def test_start_equal_to_end_rejected(self):
        with self.assertRaises(IntegrityError), transaction.atomic():
            self.make_reservation(date(2027, 7, 8), date(2027, 7, 8))

    def test_zero_people_rejected(self):
        with self.assertRaises(IntegrityError), transaction.atomic():
            Reservation.objects.create(
                customer=self.customer,
                vessel=self.vessel,
                pickup_port=self.port,
                start_date=date(2027, 7, 1),
                end_date=date(2027, 7, 8),
                number_of_people=0,
                daily_price='100.00',
                total_price='700.00',
            )

    def test_negative_daily_price_rejected(self):
        with self.assertRaises(IntegrityError), transaction.atomic():
            Reservation.objects.create(
                customer=self.customer,
                vessel=self.vessel,
                pickup_port=self.port,
                start_date=date(2027, 7, 1),
                end_date=date(2027, 7, 8),
                number_of_people=2,
                daily_price='-1.00',
                total_price='700.00',
            )

    def test_negative_total_price_rejected(self):
        with self.assertRaises(IntegrityError), transaction.atomic():
            Reservation.objects.create(
                customer=self.customer,
                vessel=self.vessel,
                pickup_port=self.port,
                start_date=date(2027, 7, 1),
                end_date=date(2027, 7, 8),
                number_of_people=2,
                daily_price='100.00',
                total_price='-1.00',
            )

    def test_defaults(self):
        reservation = self.make_reservation(date(2027, 7, 1), date(2027, 7, 8))
        self.assertEqual(reservation.status, Status.REQUESTED)
        self.assertEqual(reservation.status_note, '')
        self.assertIsNone(reservation.processed_by)
        self.assertIsNone(reservation.picked_up_at)
        self.assertIsNone(reservation.returned_at)
        self.assertIsNotNone(reservation.created_at)

    def test_status_labels_are_croatian(self):
        self.assertEqual(
            [label for _, label in Reservation.Status.choices],
            ['Zahtjev', 'Potvrđena', 'Odbijena', 'Otkazana', 'Završeni najam'],
        )

    def test_customer_with_reservation_cannot_be_deleted(self):
        self.make_reservation(date(2027, 7, 1), date(2027, 7, 8))
        with self.assertRaises(ProtectedError), transaction.atomic():
            self.customer.delete()


class SelectedServiceTests(ReservationTests):
    def setUp(self):
        self.reservation = self.make_reservation(date(2027, 7, 1), date(2027, 7, 8))
        self.service = Service.objects.create(company=self.company, name='Skiper', price='150.00')

    def test_service_can_be_selected(self):
        selected = SelectedService.objects.create(
            reservation=self.reservation, service=self.service, price_at_booking='150.00'
        )
        self.assertEqual(list(self.reservation.selected_services.all()), [selected])

    def test_same_service_twice_rejected(self):
        SelectedService.objects.create(
            reservation=self.reservation, service=self.service, price_at_booking='150.00'
        )
        with self.assertRaises(IntegrityError), transaction.atomic():
            SelectedService.objects.create(
                reservation=self.reservation, service=self.service, price_at_booking='150.00'
            )

    def test_same_service_on_other_reservation_allowed(self):
        other = self.make_reservation(date(2027, 8, 1), date(2027, 8, 8))
        SelectedService.objects.create(
            reservation=self.reservation, service=self.service, price_at_booking='150.00'
        )
        SelectedService.objects.create(
            reservation=other, service=self.service, price_at_booking='150.00'
        )

    def test_negative_price_rejected(self):
        with self.assertRaises(IntegrityError), transaction.atomic():
            SelectedService.objects.create(
                reservation=self.reservation, service=self.service, price_at_booking='-1.00'
            )

    def test_used_service_cannot_be_deleted(self):
        SelectedService.objects.create(
            reservation=self.reservation, service=self.service, price_at_booking='150.00'
        )
        with self.assertRaises(ProtectedError), transaction.atomic():
            self.service.delete()


class ReservationAdminTests(ReservationTests):
    def setUp(self):
        self.admin_user = User.objects.create_superuser(
            username='admin', email='admin@example.com', password='x'
        )
        self.client.force_login(self.admin_user)
        self.reservation = self.make_reservation(date(2027, 7, 1), date(2027, 7, 8))

    def test_superuser_can_only_view(self):
        # checked through permissions, so the test doesn't depend on rendering admin templates
        request = RequestFactory().get('/')
        request.user = self.admin_user
        for model_admin in (
            ReservationAdmin(Reservation, admin.site),
            SelectedServiceInline(Reservation, admin.site),
        ):
            self.assertTrue(model_admin.has_view_permission(request))
            self.assertFalse(model_admin.has_add_permission(request))
            self.assertFalse(model_admin.has_change_permission(request))
            self.assertFalse(model_admin.has_delete_permission(request))

    def test_status_cannot_be_changed_even_by_superuser(self):
        url = f'/admin/reservations/reservation/{self.reservation.pk}/change/'
        response = self.client.post(url, {'status': Status.CONFIRMED})
        # first the response, otherwise a 404 or 500 would leave the status unchanged too
        self.assertEqual(response.status_code, 403)
        self.reservation.refresh_from_db()
        self.assertEqual(self.reservation.status, Status.REQUESTED)

    def test_add_and_delete_are_forbidden(self):
        self.assertEqual(self.client.get('/admin/reservations/reservation/add/').status_code, 403)
        url = f'/admin/reservations/reservation/{self.reservation.pk}/delete/'
        self.assertEqual(self.client.post(url, {'post': 'yes'}).status_code, 403)
        self.assertTrue(Reservation.objects.filter(pk=self.reservation.pk).exists())

    def test_inline_loads_services_with_one_query(self):
        for name in ('Skiper', 'Čišćenje', 'Gorivo'):
            service = Service.objects.create(company=self.company, name=name, price='10.00')
            SelectedService.objects.create(
                reservation=self.reservation, service=service, price_at_booking='10.00'
            )
        request = RequestFactory().get('/')
        request.user = self.admin_user
        queryset = SelectedServiceInline(Reservation, admin.site).get_queryset(request)
        with self.assertNumQueries(1):
            # str(service) reads service.company, which must not cost a query per row
            labels = [str(selected.service) for selected in queryset]
        self.assertEqual(len(labels), 3)

    def test_list_loads_vessel_company_with_one_query(self):
        self.make_reservation(date(2027, 8, 1), date(2027, 8, 8), vessel=self.other_vessel)
        request = RequestFactory().get('/')
        request.user = self.admin_user
        model_admin = ReservationAdmin(Reservation, admin.site)
        queryset = model_admin.get_changelist_instance(request).get_queryset(request)
        with self.assertNumQueries(1):
            labels = [str(reservation.vessel) for reservation in queryset]
        self.assertEqual(len(labels), 2)
