"""E-mail notifications sent by ReservationService (F-07, #160)."""

from decimal import Decimal
from unittest import mock

from django.core import mail
from django.test import TestCase, override_settings

from .models import Reservation
from .notifications import EmailReservationNotifier
from .services import (
    DjangoCustomerDirectory,
    DjangoFleetCatalog,
    DjangoReservationRepository,
    ReservationService,
)
from .test_services import JULY, NOW, DjangoFixtureMixin

Status = Reservation.Status


@override_settings(SITE_URL='https://chartit.example/')
class EmailNotificationTests(DjangoFixtureMixin, TestCase):
    def setUp(self):
        self.make_data()
        self.service = ReservationService(
            repository=DjangoReservationRepository(),
            catalog=DjangoFleetCatalog(),
            customers=DjangoCustomerDirectory(),
            notifier=EmailReservationNotifier(),
            now=lambda: NOW,
        )

    def request(self):
        return self.service.create_request(
            self.customer, self.vessel.pk, JULY, 4, [self.skipper.pk], Decimal('850.00')
        )

    def run_committed(self, action, *args):
        with self.captureOnCommitCallbacks(execute=True):
            return action(*args)

    def only_message(self):
        self.assertEqual(len(mail.outbox), 1)
        message = mail.outbox[0]
        self.assertEqual(message.to, ['ana@example.com'])
        return message

    def assert_common(self, message, reservation):
        self.assertIn('Bura', message.subject)
        self.assertIn('od 1. 7. 2027. do 8. 7. 2027.', message.body)
        self.assertIn(f'https://chartit.example/moje-rezervacije/{reservation.pk}', message.body)

    def assert_confirmation(self, message, reservation):
        self.assert_common(message, reservation)
        self.assertIn('potvrđena', message.subject)
        for text in (
            'Luka preuzimanja: Split',
            'Skiper (150,00 EUR)',
            'Ukupni iznos: 850,00 EUR',
            'Jadran d.o.o.',
            'jadran@example.com',
            '+38521000000',
        ):
            self.assertIn(text, message.body)

    def test_new_request_sends_nothing(self):
        self.run_committed(self.request)
        self.assertEqual(mail.outbox, [])

    def test_confirmation(self):
        reservation = self.request()
        self.run_committed(self.service.confirm, self.employee, reservation.pk)
        self.assert_confirmation(self.only_message(), reservation)

    def test_reservation_created_in_company_panel(self):
        reservation = self.run_committed(
            self.service.create_for_customer,
            self.employee,
            'ana@example.com',
            self.vessel.pk,
            JULY,
            4,
            [self.skipper.pk],
        )
        self.assert_confirmation(self.only_message(), reservation)

    def test_rejection(self):
        reservation = self.request()
        self.run_committed(
            self.service.reject, self.employee, reservation.pk, 'Plovilo je na servisu.'
        )
        message = self.only_message()
        self.assert_common(message, reservation)
        self.assertIn('odbijen', message.subject)
        self.assertIn('Razlog: Plovilo je na servisu.', message.body)

    def test_cancellation_by_customer(self):
        reservation = self.request()
        self.run_committed(self.service.cancel, self.customer, reservation.pk)
        message = self.only_message()
        self.assert_common(message, reservation)
        self.assertIn('otkazana', message.subject)
        self.assertIn('Otkazali ste je vi.', message.body)
        self.assertNotIn('Razlog', message.body)  # no reason given

    def test_cancellation_by_company(self):
        reservation = self.request()
        self.run_committed(self.service.cancel, self.employee, reservation.pk, 'Kvar motora.')
        message = self.only_message()
        self.assert_common(message, reservation)
        self.assertIn('Otkazala ju je charter tvrtka Jadran d.o.o.', message.body)
        self.assertIn('Razlog: Kvar motora.', message.body)

    def test_provider_error_keeps_status_and_is_logged(self):
        reservation = self.request()
        error = RuntimeError('provider rejected ana@example.com')
        with (
            mock.patch('reservations.notifications.send_mail', side_effect=error),
            self.assertLogs('reservations.notifications', level='ERROR') as logs,
        ):
            self.run_committed(self.service.confirm, self.employee, reservation.pk)
        reservation.refresh_from_db()
        self.assertEqual(reservation.status, Status.CONFIRMED)
        expected = (
            'ERROR:reservations.notifications:Reservation e-mail failed: '
            f'reservation={reservation.pk} kind=confirmed error=RuntimeError'
        )
        self.assertEqual(logs.output, [expected])  # no address or message content in the log
