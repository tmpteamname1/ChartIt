from datetime import datetime
from zoneinfo import ZoneInfo

from django.core.management.base import BaseCommand, CommandError
from django.db import transaction
from django.db.models import F
from django.db.models.functions import TruncDate

from reservations.models import Reservation


class Command(BaseCommand):
    help = 'Pronađi otvorena preuzimanja evidentirana prije početka najma.'

    def add_arguments(self, parser):
        parser.add_argument('--clear', type=int, help='ID provjerene rezervacije')
        parser.add_argument('--expected-pickup', help='Točno vrijeme iz izvještaja, sa zonom')

    def handle(self, *args, **options):
        pk = options['clear']
        expected = options['expected_pickup']
        if (pk is None) != (expected is None):
            raise CommandError('Za ispravak zajedno navedite --clear i --expected-pickup.')

        early = (
            Reservation.objects.filter(
                status=Reservation.Status.CONFIRMED,
                picked_up_at__isnull=False,
                returned_at__isnull=True,
            )
            .annotate(pickup_day=TruncDate('picked_up_at', tzinfo=ZoneInfo('Europe/Zagreb')))
            .filter(pickup_day__lt=F('start_date'))
        )
        if pk is None:
            for row in early.order_by('pk').iterator():
                self.stdout.write(
                    f'ID={row.pk} plovilo={row.vessel_id} početak={row.start_date} '
                    f'preuzeto={row.picked_up_at.isoformat()}'
                )
            return

        try:
            timestamp = datetime.fromisoformat(expected)
        except ValueError as exc:
            raise CommandError('Neispravno vrijeme preuzimanja.') from exc
        if timestamp.tzinfo is None or not 1 <= pk < 2**63:
            raise CommandError('Provjerite ID i vremensku zonu preuzimanja.')
        with transaction.atomic():
            row = early.select_for_update().filter(pk=pk, picked_up_at=timestamp).first()
            if row is None:
                raise CommandError('Zapis se promijenio ili nije prerano preuzimanje.')
            row.picked_up_at = None
            row.save(update_fields=['picked_up_at'])
        self.stdout.write(f'Uklonjeno prerano preuzimanje za rezervaciju {pk} ({expected}).')
