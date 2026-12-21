"""E-mail notifications about reservations (F-07, external system D-3).

EmailReservationNotifier implements ReservationNotifier from services.py. The service calls it
only after the change is committed (transaction.on_commit), and a failed send never undoes the
change: the error is logged with the reservation ID and the notification kind, without the
address or the message (4.6, technical debt in 4.7). The provider is chosen with EMAIL_BACKEND
(docs chapter 6): the console locally, memory in tests, Brevo's HTTP API on Render.
"""

import logging

from django.conf import settings
from django.core.mail import send_mail
from django.template.loader import render_to_string

logger = logging.getLogger(__name__)

SUBJECTS = {
    'confirmed': 'Rezervacija potvrđena: {vessel}',
    'rejected': 'Zahtjev za rezervaciju odbijen: {vessel}',
    'cancelled': 'Rezervacija otkazana: {vessel}',
}


class EmailReservationNotifier:
    def notify_confirmed(self, reservation):
        self._send('confirmed', reservation)

    def notify_rejected(self, reservation):
        self._send('rejected', reservation)

    def notify_cancelled(self, reservation, by_customer):
        self._send('cancelled', reservation, by_customer=by_customer)

    def _send(self, kind, reservation, **extra):
        try:
            recipient = reservation.customer.email
            if not recipient:
                logger.warning(
                    'Reservation e-mail skipped (no address): reservation=%s kind=%s',
                    reservation.pk,
                    kind,
                )
                return
            context = {
                'reservation': reservation,
                'vessel': reservation.vessel,
                'company': reservation.vessel.company,
                'selected_services': reservation.selected_services.select_related('service'),
                'link': f'{settings.SITE_URL.rstrip("/")}/moje-rezervacije/{reservation.pk}',
                **extra,
            }
            send_mail(
                subject=SUBJECTS[kind].format(vessel=reservation.vessel.name),
                message=render_to_string(f'reservations/email/{kind}.txt', context),
                from_email=None,  # DEFAULT_FROM_EMAIL
                recipient_list=[recipient],
            )
        except Exception as exc:  # noqa: BLE001 - any failure must leave the change saved
            # Only the exception type: provider errors may quote the address or the message.
            logger.error(
                'Reservation e-mail failed: reservation=%s kind=%s error=%s',
                reservation.pk,
                kind,
                type(exc).__name__,
            )
