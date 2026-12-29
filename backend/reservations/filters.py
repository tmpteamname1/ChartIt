from django.db.models import Value
from django.db.models.functions import Concat
from django_filters import rest_framework as filters

from .models import Reservation


class CompanyReservationFilter(filters.FilterSet):
    search = filters.CharFilter(
        method='search_reservations', help_text='Broj rezervacije ili ime korisnika.'
    )

    def search_reservations(self, queryset, name, value):
        number = value.removeprefix('#').strip()
        if number.isascii() and number.isdigit():
            if len(number) > 19 or int(number) >= 2**63:
                return queryset.none()
            return queryset.filter(pk=int(number))
        return queryset.alias(
            full_name=Concat('customer__first_name', Value(' '), 'customer__last_name')
        ).filter(full_name__icontains=value)

    status = filters.ChoiceFilter(
        choices=Reservation.Status.choices, help_text='Status rezervacije.'
    )
    vessel = filters.NumberFilter(field_name='vessel_id', help_text='Id plovila.')
    start_date_from = filters.DateFilter(
        field_name='start_date', lookup_expr='gte', help_text='Početak od (uključivo).'
    )
    start_date_to = filters.DateFilter(
        field_name='start_date', lookup_expr='lte', help_text='Početak do (uključivo).'
    )

    class Meta:
        model = Reservation
        fields = []
