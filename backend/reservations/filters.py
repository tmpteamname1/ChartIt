from django_filters import rest_framework as filters

from .models import Reservation


class CompanyReservationFilter(filters.FilterSet):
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
