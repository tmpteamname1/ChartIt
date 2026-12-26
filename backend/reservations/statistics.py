import csv
from datetime import timedelta
from decimal import ROUND_HALF_UP, Decimal

from django.db.models import Count, F, Sum, Value
from django.db.models.functions import Greatest, Least

from fleet.models import Vessel

from .models import Reservation, SelectedService


def company_statistics(company, start, end):
    """Razdoblje uključuje oba datuma (from i to), od 1 do 366 dana.

    Broj rezervacija, prihod (zbroj spremljenih total_price u EUR kao tekst),
    broj odabira po usluzi i broj rezervacija po kategoriji odnose se na potvrđene
    i završene najmove tvrtke s početkom u razdoblju, uključujući naknadno deaktivirana
    plovila. Istoimene usluge broje se odvojeno. Popisi su poredani silazno po broju.
    Zauzetost se računa samo za trenutačno aktivna plovila i uključuje i ranije
    započete potvrđene i završene najmove. Računaju se
    samo dani najma unutar razdoblja, bez dana povrata. Zbroj se dijeli umnoškom
    broja aktivnih plovila tvrtke i broja dana razdoblja te zaokružuje na cijeli
    postotak. Bez aktivnih plovila zauzetost je 0 %.
    """
    rentals = Reservation.objects.filter(
        vessel__company=company,
        status__in=[Reservation.Status.CONFIRMED, Reservation.Status.COMPLETED],
        start_date__lte=end,
    )
    started = rentals.filter(start_date__gte=start)
    totals = started.aggregate(reservation_count=Count('pk'), revenue=Sum('total_price', default=0))
    days = (end - start).days + 1
    capacity = Vessel.objects.filter(company=company, is_active=True).count() * days
    # Oba intervala izražena su kao [početak, kraj) u odnosu na prvi dan izvještaja.
    overlap = Least(F('end_date') - Value(start), Value(timedelta(days=days))) - (
        Greatest('start_date', Value(start)) - Value(start)
    )
    occupied = (
        rentals.filter(vessel__is_active=True, end_date__gt=start)
        .aggregate(duration=Sum(overlap, default=timedelta()))['duration']
        .days
    )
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
