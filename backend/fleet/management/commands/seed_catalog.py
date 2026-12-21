from django.conf import settings
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction

from fleet.models import CatalogSeed
from fleet.seed import reset_catalog, seed_catalog


class Command(BaseCommand):
    help = 'Creates the demo catalog: companies, ports, categories, vessels, photos, services and unavailability periods.'

    def add_arguments(self, parser):
        parser.add_argument(
            '--extended',
            action='store_true',
            help='Add 72 demo vessels for testing search filters and pagination.',
        )
        parser.add_argument(
            '--once',
            action='store_true',
            help='Run the extended demo import only once per database, without resetting data.',
        )
        parser.add_argument(
            '--reset',
            action='store_true',
            help='Delete the catalog data created by this command and create it again.',
        )
        parser.add_argument(
            '--force',
            action='store_true',
            help='Allow running when DEBUG is off. External photo storage is required.',
        )

    def handle(self, *args, **options):
        if options['once'] and (options['reset'] or not options['extended']):
            raise CommandError('--once zahtijeva --extended i ne može se koristiti uz --reset.')

        if not settings.DEBUG and not options['force']:
            raise CommandError('DEBUG je isključen. Za pokretanje koristi --force.')

        storage = settings.STORAGES['default']['BACKEND']
        local_storage = storage == 'django.core.files.storage.FileSystemStorage'
        if local_storage and (options['once'] or not settings.DEBUG):
            raise CommandError(
                'Pohrana fotografija je lokalni disk. Postavi vanjsku pohranu za fotografije.'
            )

        with transaction.atomic():
            if options['once']:
                # The unique key serializes concurrent starts. A failed import rolls it back.
                _, created = CatalogSeed.objects.get_or_create(name='extended-v1')
                if not created:
                    self.stdout.write('Prošireni demo katalog već je učitan.')
                    return
            if options['reset']:
                reset_catalog()
            counts = seed_catalog(extended=options['extended'])

        self.stdout.write(
            self.style.SUCCESS(
                'Stvoreno: {companies} tvrtke, {ports} luka, {categories} kategorije, '
                '{vessels} plovila, {photos} fotografija, {services} usluga, '
                '{unavailabilities} razdoblja nedostupnosti'.format(**counts)
            )
        )
