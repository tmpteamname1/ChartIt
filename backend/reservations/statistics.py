import csv
import json
from decimal import ROUND_HALF_UP, Decimal

from django.db import connection

from .models import Reservation


def company_statistics(company, start, end):
    """Razdoblje uključuje oba datuma (from i to), od 1 do 366 dana.

    Broj rezervacija, ugovorena vrijednost (zbroj spremljenih total_price u EUR kao tekst),
    broj odabira po usluzi i broj rezervacija po kategoriji odnose se na potvrđene
    i završene najmove tvrtke s početkom u razdoblju, uključujući naknadno deaktivirana
    plovila. Istoimene usluge broje se odvojeno. Popisi su poredani silazno po broju.
    Zauzetost se računa samo za trenutačno aktivna plovila i uključuje i ranije
    započete potvrđene i završene najmove. Svaki dan najma unutar razdoblja broji se
    samo jednom po plovilu, bez dana povrata. Zbroj se dijeli umnoškom
    broja aktivnih plovila tvrtke i broja dana razdoblja te zaokružuje na cijeli
    postotak. Bez aktivnih plovila zauzetost je 0 %.
    """
    # Jedna SQL naredba daje svim pokazateljima isti PostgreSQL snimak podataka,
    # čak i ako druga veza tijekom izračuna promijeni flotu ili potvrdi zahtjev.
    with connection.cursor() as cursor:
        cursor.execute(
            """
            WITH fleet AS (
                SELECT id, category_id, is_active
                FROM fleet_vessel WHERE company_id = %(company)s
            ), rentals AS (
                SELECT r.id, r.vessel_id, r.start_date, r.end_date, r.total_price,
                       f.category_id, f.is_active
                FROM reservations_reservation r
                JOIN fleet f ON f.id = r.vessel_id
                WHERE r.status IN (%(confirmed)s, %(completed)s)
                  AND r.start_date <= %(end)s AND r.end_date > %(start)s
            ), started AS (
                SELECT * FROM rentals WHERE start_date >= %(start)s
            ), occupied AS (
                SELECT vessel_id, range_agg(
                    daterange(start_date, end_date, '[)') * daterange(%(start)s, %(end)s, '[]')
                ) AS periods
                FROM rentals WHERE is_active GROUP BY vessel_id
            ), services AS (
                SELECT s.id, s.name, count(*) AS count
                FROM started r
                JOIN reservations_selectedservice ss ON ss.reservation_id = r.id
                JOIN fleet_service s ON s.id = ss.service_id
                WHERE s.company_id = %(company)s
                GROUP BY s.id
            ), categories AS (
                SELECT c.name, count(*) AS count
                FROM started r JOIN fleet_category c ON c.id = r.category_id
                GROUP BY c.id
            )
            SELECT count(*), coalesce(sum(total_price), 0),
                   (SELECT count(*) FROM fleet WHERE is_active),
                   (SELECT coalesce(sum(upper(period) - lower(period)), 0)
                    FROM occupied CROSS JOIN LATERAL unnest(periods) AS p(period)),
                   (SELECT json_agg(json_build_object('name', name, 'count', count)
                                    ORDER BY count DESC, name, id) FROM services)::text,
                   (SELECT json_agg(categories ORDER BY count DESC, name) FROM categories)::text
            FROM started
            """,
            {
                'company': company.pk,
                'start': start,
                'end': end,
                'confirmed': Reservation.Status.CONFIRMED,
                'completed': Reservation.Status.COMPLETED,
            },
        )
        count, revenue, active, occupied, services, categories = cursor.fetchone()

    capacity = active * ((end - start).days + 1)
    percent = Decimal(occupied * 100) / capacity if capacity else Decimal(0)
    return {
        'from': start.isoformat(),
        'to': end.isoformat(),
        'active_vessels': active,
        'occupied_days': int(occupied),
        'period_days': (end - start).days + 1,
        'occupancy_percent': int(percent.quantize(1, rounding=ROUND_HALF_UP)),
        'reservation_count': count,
        'revenue': format(revenue, '.2f'),
        'services': json.loads(services or '[]'),
        'categories': json.loads(categories or '[]'),
    }


def _csv_name(name):
    # Prevent names from being interpreted as formulas by a spreadsheet.
    return "'" + name if name.lstrip().startswith(('=', '+', '-', '@')) else name


def write_statistics_csv(output, report, company):
    output.write('\ufeff')
    writer = csv.writer(output, delimiter=';')
    writer.writerow(['Pokazatelj', 'Vrijednost'])
    writer.writerow(['Zauzetost plovila (%)', report['occupancy_percent']])
    writer.writerow(['Početci najma', report['reservation_count']])
    writer.writerow(['Ugovorena vrijednost (EUR)', report['revenue'].replace('.', ',')])
    for key, header in [
        ('services', ['Usluga', 'Broj odabira']),
        ('categories', ['Kategorija', 'Broj rezervacija']),
    ]:
        writer.writerow([])
        writer.writerow(header)
        for row in report[key]:
            writer.writerow([_csv_name(row['name']), row['count']])
    writer.writerow([])
    writer.writerow(['Tvrtka', _csv_name(company.name)])
    writer.writerow(['ID tvrtke', company.pk])
    writer.writerow(['Od', report['from']])
    writer.writerow(['Do (uključivo)', report['to']])
    writer.writerow(['Plovila u ponudi', report['active_vessels']])
    writer.writerow(['Dani razdoblja', report['period_days']])
    writer.writerow(['Zauzeti dani plovila', report['occupied_days']])
    writer.writerow(['Ukupni dani plovila', report['active_vessels'] * report['period_days']])
    writer.writerow(['Zauzetost', 'Uključuje i ranije započete najmove, bez dana povrata.'])
    writer.writerow(['Ostali pokazatelji', 'Potvrđeni i završeni najmovi s početkom u razdoblju.'])
    writer.writerow(['Usluge', 'Jedan najam može uključiti više usluga.'])
