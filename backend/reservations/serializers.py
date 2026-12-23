from django.utils import timezone
from rest_framework import serializers

from companies.models import Company
from fleet.models import Port, Vessel

from .domain import can_customer_cancel
from .models import Reservation, SelectedService


class ReservationRequestSerializer(serializers.Serializer):
    """Tijelo POST /api/reservation-requests/. Provjerava samo oblik; pravila su u servisu."""

    vessel = serializers.IntegerField(min_value=1)
    start_date = serializers.DateField()
    end_date = serializers.DateField()
    number_of_people = serializers.IntegerField(min_value=1)
    services = serializers.ListField(
        child=serializers.IntegerField(min_value=1), required=False, default=list
    )
    expected_total = serializers.DecimalField(max_digits=10, decimal_places=2, min_value=0)


class CancelReservationSerializer(serializers.Serializer):
    reason = serializers.CharField(required=False, allow_blank=True, default='')


class ReservationVesselSerializer(serializers.ModelSerializer):
    class Meta:
        model = Vessel
        fields = ['id', 'name']


class ReservationPortSerializer(serializers.ModelSerializer):
    class Meta:
        model = Port
        fields = ['id', 'name']


class ReservationCompanySerializer(serializers.ModelSerializer):
    class Meta:
        model = Company
        fields = ['id', 'name', 'email', 'phone']


class ReservationServiceSerializer(serializers.ModelSerializer):
    id = serializers.IntegerField(source='service_id')
    name = serializers.CharField(source='service.name')

    class Meta:
        model = SelectedService
        fields = ['id', 'name', 'price_at_booking']


class ReservationSerializer(serializers.ModelSerializer):
    vessel = ReservationVesselSerializer(read_only=True)
    pickup_port = ReservationPortSerializer(read_only=True)
    company = ReservationCompanySerializer(source='vessel.company', read_only=True)
    services = ReservationServiceSerializer(source='selected_services', many=True, read_only=True)
    can_cancel = serializers.SerializerMethodField()

    class Meta:
        model = Reservation
        fields = [
            'id',
            'status',
            'start_date',
            'end_date',
            'number_of_people',
            'daily_price',
            'total_price',
            'status_note',
            'created_at',
            'picked_up_at',
            'returned_at',
            'vessel',
            'pickup_port',
            'company',
            'services',
            'can_cancel',
        ]
        read_only_fields = fields

    def get_can_cancel(self, obj) -> bool:
        # Isto pravilo kao u servisu (domain.can_customer_cancel), iz već učitanih polja.
        return can_customer_cancel(obj, timezone.localdate())
