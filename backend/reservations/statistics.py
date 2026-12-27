import csv
from decimal import ROUND_HALF_UP, Decimal

from django.db import connection
from django.db.models import Count, F, Sum

from fleet.models import Vessel

from .models import Reservation, SelectedService

RENTAL_STATUSES = (Reservation.Status.CONFIRMED, Reservation.Status.COMPLETED)


def _occupied_days(company, start, end):
    """Spoji preklapanja po plovilu prije zbrajanja duljina presjeka s izvještajem."""
    with connection.cursor() as cursor:
        cursor.execute(
            """
            WITH rentals AS (
                SELECT r.vessel_id, range_agg(daterange(r.start_date, r.end_date, '[)')) AS periods
                FROM reservations_reservation r
                JOIN fleet_vessel v ON v.id = r.vessel_id
                WHERE v.company_id = %s AND v.is_active
                  AND r.status IN (%s, %s)
                  AND r.start_date <= %s AND r.end_date > %s
                GROUP BY r.vessel_id
            )
            SELECT COALESCE(SUM(upper(period) - lower(period)), 0)
            FROM rentals
            CROSS JOIN LATERAL unnest(periods * datemultirange(daterange(%s, %s, '[]'))) AS p(period)
            """,
            [company.pk, *RENTAL_STATUSES, end, start, start, end],
        )
        return cursor.fetchone()[0]


def company_statistics(company, start, end):
    """Razdoblje uključuje oba datuma (from i to), od 1 do 366 dana.

    Broj rezervacija, prihod (zbroj spremljenih total_price u EUR kao tekst),
    broj odabira po usluzi i broj rezervacija po kategoriji odnose se na potvrđene
    i završene najmove tvrtke s početkom u razdoblju, uključujući naknadno deaktivirana
    plovila. Istoimene usluge broje se odvojeno. Popisi su poredani silazno po broju.
    Zauzetost se računa samo za trenutačno aktivna plovila i uključuje i ranije
    započete potvrđene i završene najmove. Svaki dan najma unutar razdoblja broji se
    samo jednom po plovilu, bez dana povrata. Zbroj se dijeli umnoškom
    broja aktivnih plovila tvrtke i broja dana razdoblja te zaokružuje na cijeli
    postotak. Bez aktivnih plovila zauzetost je 0 %.
    """
    rentals = Reservation.objects.filter(
        vessel__company=company,
        status__in=RENTAL_STATUSES,
        start_date__lte=end,
    )
    started = rentals.filter(start_date__gte=start)
    totals = started.aggregate(reservation_count=Count('pk'), revenue=Sum('total_price', default=0))
    days = (end - start).days + 1
    capacity = Vessel.objects.filter(company=company, is_active=True).count() * days
    occupied = _occupied_days(company, start, end)
    percent = Decimal(occupied * 100) / capacity if capacity else Decimal(0)
    services = (
        SelectedService.objects.filter(reservation__in=started, service__company=company)
        .values('service_id', name=F('service__name'))
        .annotate(count=Count('pk'))
        .order_by('-count', 'name', 'service_id')
        .values('name', 'count')
    )
    categories = (
        started.values(name=F('vessel__category__name'))
        .annotate(count=Count('pk'))
        .order_by('-count', 'name')
    )
    return {
        'from': start.isoformat(),
        'to': end.isoformat(),
        'occupancy_percent': int(percent.quantize(1, rounding=ROUND_HALF_UP)),
        'reservation_count': totals['reservation_count'],
        'revenue': format(totals['revenue'], '.2f'),
        'services': list(services),
        'categories': list(categories),
    }


def write_statistics_csv(output, report):
    output.write('\ufeff')
    writer = csv.writer(output, delimiter=';')
    writer.writerow(['Pokazatelj', 'Vrijednost'])
    writer.writerow(['Zauzetost plovila (%)', report['occupancy_percent']])
    writer.writerow(['Broj rezervacija', report['reservation_count']])
    writer.writerow(['Ostvareni prihod (EUR)', report['revenue'].replace('.', ',')])
    for key, header in [
        ('services', ['Usluga', 'Broj odabira']),
        ('categories', ['Kategorija', 'Broj rezervacija']),
    ]:
        writer.writerow([])
        writer.writerow(header)
        for row in report[key]:
            name = row['name']
            # Spriječi tumačenje naziva kao formule pri otvaranju u tabličnom kalkulatoru.
            if name.lstrip().startswith(('=', '+', '-', '@')):
                name = "'" + name
            writer.writerow([name, row['count']])
