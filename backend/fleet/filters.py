from django import forms
from django.db.models import Exists, OuterRef
from django_filters import rest_framework as filters
from rest_framework import filters as drf_filters

from reservations.domain import ACTIVE_STATUSES
from reservations.models import Reservation

from .models import Unavailability, Vessel


class VesselFilterForm(forms.Form):
    """Rules that involve both ends of the searched period."""

    def clean(self):
        data = super().clean()
        # An invalid date already has its own error and is missing from cleaned_data.
        if 'start_date' not in data or 'end_date' not in data:
            return data
        start, end = data['start_date'], data['end_date']
        if start and not end:
            self.add_error('end_date', 'Uz početak termina unesite i kraj.')
        elif end and not start:
            self.add_error('start_date', 'Uz kraj termina unesite i početak.')
        elif start and end and start >= end:
            self.add_error('end_date', 'Kraj mora biti nakon početka.')
        return data


class VesselFilter(filters.FilterSet):
    port = filters.NumberFilter(field_name='home_port_id', help_text='Id matične luke.')
    category = filters.NumberFilter(field_name='category_id', help_text='Id kategorije plovila.')
    company = filters.NumberFilter(field_name='company_id', help_text='Id charter tvrtke.')
    people = filters.NumberFilter(
        field_name='max_people',
        lookup_expr='gte',
        help_text='Broj osoba; vraća plovila kojima je najveći broj osoba najmanje toliki.',
    )
    min_price = filters.NumberFilter(
        field_name='daily_price', lookup_expr='gte', help_text='Najmanja dnevna cijena (EUR).'
    )
    max_price = filters.NumberFilter(
        field_name='daily_price', lookup_expr='lte', help_text='Najveća dnevna cijena (EUR).'
    )
    # The two dates only work together, so filter_queryset applies them.
    start_date = filters.DateFilter(
        method='_keep',
        help_text=(
            'Početak termina (GGGG-MM-DD). Zadaje se zajedno s `end_date`; izostavlja plovila '
            'zauzeta u razdoblju [start_date, end_date).'
        ),
    )
    end_date = filters.DateFilter(
        method='_keep',
        help_text=('Kraj termina (GGGG-MM-DD), dan povrata plovila. Mora biti nakon `start_date`.'),
    )

    class Meta:
        model = Vessel
        fields = []
        form = VesselFilterForm

    def _keep(self, queryset, name, value):
        return queryset

    def filter_queryset(self, queryset):
        queryset = super().filter_queryset(queryset)
        start = self.form.cleaned_data.get('start_date')
        end = self.form.cleaned_data.get('end_date')
        if not (start and end):
            return queryset
        # Subqueries, so the number of queries does not grow with the number of vessels.
        overlapping = {'vessel': OuterRef('pk'), 'start_date__lt': end, 'end_date__gt': start}
        return queryset.filter(
            ~Exists(Reservation.objects.filter(status__in=ACTIVE_STATUSES, **overlapping)),
            ~Exists(Unavailability.objects.filter(**overlapping)),
        )


class StableOrderingFilter(drf_filters.OrderingFilter):
    """OrderingFilter koji uvijek dodaje 'id' kao zadnji ključ, da straničenje bude stabilno."""

    def get_ordering(self, request, queryset, view):
        ordering = super().get_ordering(request, queryset, view)
        if ordering and 'id' not in ordering and '-id' not in ordering:
            ordering = [*ordering, 'id']
        return ordering
