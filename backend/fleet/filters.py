from functools import lru_cache

from django import forms
from django.db import connection
from django.db.models import Exists, F, Func, OuterRef, Q, Value
from django.db.models.functions import Collate, Lower
from django_filters import rest_framework as filters
from rest_framework import filters as drf_filters

from reservations.domain import ACTIVE_STATUSES
from reservations.models import Reservation

from .models import Unavailability, Vessel

_DIACRITIC_FROM = 'čćđšžàáâãäåèéêëìíîïòóôõöùúûüý'
_DIACRITIC_TO = 'ccdszaaaaaaeeeeiiiiooooouuuuy'
_DIACRITIC_TRANS = str.maketrans(_DIACRITIC_FROM, _DIACRITIC_TO)
_CROATIAN_COLLATIONS = ('hr-HR-x-icu', 'hr-x-icu', 'hr_HR.utf8')


@lru_cache(maxsize=1)
def _croatian_collation():
    if connection.vendor != 'postgresql':
        return None
    with connection.cursor() as cursor:
        cursor.execute(
            'SELECT collname FROM pg_collation WHERE collname = ANY(%s)',
            [list(_CROATIAN_COLLATIONS)],
        )
        available = {row[0] for row in cursor.fetchall()}
    for name in _CROATIAN_COLLATIONS:
        if name in available:
            return name
    return None


def _normalize_search_text(value: str) -> str:
    return value.casefold().translate(_DIACRITIC_TRANS)


def _fold_expression(field_name: str):
    return Func(
        Lower(field_name),
        Value(_DIACRITIC_FROM),
        Value(_DIACRITIC_TO),
        function='translate',
    )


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


class DiacriticInsensitiveSearchFilter(drf_filters.SearchFilter):
    """SearchFilter that matches Croatian diacritics with plain ASCII letters."""

    def filter_queryset(self, request, queryset, view):
        search_fields = self.get_search_fields(view, request)
        search_terms = self.get_search_terms(request)
        if not search_fields or not search_terms:
            return queryset

        if connection.vendor != 'postgresql':
            return super().filter_queryset(request, queryset, view)

        annotations = {}
        folded_fields = []
        compact_fields = []
        for index, field_name in enumerate(search_fields):
            # Support only plain fields for diacritic folding; fall back otherwise.
            if field_name[:1] in ('^', '=', '@', '$'):
                return super().filter_queryset(request, queryset, view)
            alias = f'_search_fold_{index}'
            folded = _fold_expression(field_name)
            annotations[alias] = folded
            folded_fields.append(alias)
            compact_alias = f'_search_compact_{index}'
            annotations[compact_alias] = Func(folded, Value(' '), Value(''), function='replace')
            compact_fields.append(compact_alias)

        queryset = queryset.annotate(**annotations)
        raw_query = request.query_params.get(self.search_param, '')
        compact_term = _normalize_search_text(raw_query).replace(' ', '')
        if len(search_terms) > 1 and all(len(t) == 1 for t in search_terms) and compact_term:
            compact_query = Q()
            for alias in compact_fields:
                compact_query |= Q(**{f'{alias}__contains': compact_term})
            return queryset.filter(compact_query)

        for term in search_terms:
            normalized = _normalize_search_text(term)
            term_query = Q()
            for alias in folded_fields:
                term_query |= Q(**{f'{alias}__contains': normalized})
            queryset = queryset.filter(term_query)
        return queryset


class StableOrderingFilter(drf_filters.OrderingFilter):
    """OrderingFilter koji uvijek dodaje 'id' kao zadnji ključ, da straničenje bude stabilno."""

    def get_ordering(self, request, queryset, view):
        ordering = super().get_ordering(request, queryset, view)
        if ordering and 'id' not in ordering and '-id' not in ordering:
            ordering = [*ordering, 'id']
        return ordering

    def filter_queryset(self, request, queryset, view):
        ordering = self.get_ordering(request, queryset, view)
        if not ordering:
            return queryset

        if any(field in ('name', '-name') for field in ordering):
            collation = _croatian_collation()
            expressions = []
            for field in ordering:
                if field == 'name':
                    expr = Collate('name', collation) if collation else Lower('name')
                    expressions.append(expr.asc())
                elif field == '-name':
                    expr = Collate('name', collation) if collation else Lower('name')
                    expressions.append(expr.desc())
                elif field.startswith('-'):
                    expressions.append(F(field[1:]).desc())
                else:
                    expressions.append(F(field).asc())
            return queryset.order_by(*expressions)

        return queryset.order_by(*ordering)
