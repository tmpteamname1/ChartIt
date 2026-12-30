from django.utils import timezone
from rest_framework import serializers

from accounts.models import User
from companies.models import Company
from fleet.models import Port, Vessel

from .domain import can_customer_cancel, can_staff_cancel
from .models import Reservation, SelectedService

MAX_ID = 2**63 - 1


class OfferedServiceSerializer(serializers.Serializer):
    id = serializers.IntegerField(min_value=1, max_value=MAX_ID)
    name = serializers.CharField(trim_whitespace=False, max_length=255)
    description = serializers.CharField(trim_whitespace=False, allow_blank=True)
    price = serializers.DecimalField(max_digits=10, decimal_places=2, min_value=0)


class ExpectedOfferSerializer(serializers.Serializer):
    vessel_name = serializers.CharField(trim_whitespace=False, max_length=255)
    pickup_port = serializers.IntegerField(min_value=1, max_value=MAX_ID)
    port_name = serializers.CharField(trim_whitespace=False, max_length=100)
    daily_price = serializers.DecimalField(max_digits=10, decimal_places=2, min_value=0)
    services = OfferedServiceSerializer(many=True)


def _field_errors(errors, prefix=''):
    # Nested serializers and lists report paths such as expected_offer.services.0.description.
    if isinstance(errors, dict):
        items = errors.items()
    elif isinstance(errors, list) and any(isinstance(item, (list, dict)) for item in errors):
        items = enumerate(errors)
    else:
        yield prefix, errors if isinstance(errors, list) else [errors]
        return
    for key, value in items:
        if value:
            yield from _field_errors(value, f'{prefix}.{key}' if prefix else str(key))


class ReservationCreateSerializer(serializers.Serializer):
    vessel = serializers.IntegerField(min_value=1, max_value=MAX_ID)
    start_date = serializers.DateField()
    end_date = serializers.DateField()
    number_of_people = serializers.IntegerField(min_value=1)
    services = serializers.ListField(
        child=serializers.IntegerField(min_value=1, max_value=MAX_ID), required=False, default=list
    )
    expected_total = serializers.DecimalField(max_digits=10, decimal_places=2, min_value=0)
    expected_offer = ExpectedOfferSerializer()

    def to_internal_value(self, data):
        try:
            return super().to_internal_value(data)
        except serializers.ValidationError as exc:
            raise serializers.ValidationError(dict(_field_errors(exc.detail))) from exc


class ReservationRequestSerializer(ReservationCreateSerializer):
    expected_customer_id = serializers.IntegerField(min_value=1, max_value=MAX_ID)


class ReservationQuoteQuerySerializer(serializers.Serializer):
    """Query parameters of GET /api/reservation-quotes/."""

    vessel = serializers.IntegerField(min_value=1, max_value=MAX_ID)
    start_date = serializers.DateField()
    end_date = serializers.DateField()
    services = serializers.CharField(
        required=False,
        allow_blank=True,
        default='',
        help_text='Identifikatori usluga odvojeni zarezom, npr. 3,5.',
    )

    def validate_services(self, value):
        parts = [part.strip() for part in value.split(',') if part.strip()]
        if not all(
            part.isascii() and part.isdigit() and len(part) <= 18 and int(part) > 0
            for part in parts
        ):
            raise serializers.ValidationError('Unesite identifikatore usluga odvojene zarezom.')
        return [int(part) for part in parts]


class ReservationQuoteSerializer(serializers.Serializer):
    available = serializers.BooleanField()
    days = serializers.IntegerField()
    daily_price = serializers.DecimalField(max_digits=10, decimal_places=2)
    services_total = serializers.DecimalField(max_digits=10, decimal_places=2)
    total = serializers.DecimalField(max_digits=10, decimal_places=2)


class PendingRequestCountSerializer(serializers.Serializer):
    count = serializers.IntegerField(min_value=0)


class CustomerLookupQuerySerializer(serializers.Serializer):
    email = serializers.EmailField()


class CustomerLookupSerializer(serializers.ModelSerializer):
    """Only what the panel shows before saving; no other account data."""

    class Meta:
        model = User
        fields = ['id', 'first_name', 'last_name', 'email']
        read_only_fields = fields


class CancelReservationSerializer(serializers.Serializer):
    reason = serializers.CharField(required=False, allow_blank=True, default='')
    expected_status = serializers.ChoiceField(
        choices=(Reservation.Status.REQUESTED, Reservation.Status.CONFIRMED)
    )


class BookedVesselSerializer(serializers.Serializer):
    id = serializers.IntegerField(source='vessel_id')
    name = serializers.CharField(source='vessel_name_at_booking')
    current_name = serializers.CharField(source='vessel.name')


class BookedPortSerializer(serializers.Serializer):
    id = serializers.IntegerField(source='pickup_port_id')
    name = serializers.CharField(source='port_name_at_booking')


class ReservationPortSerializer(serializers.ModelSerializer):
    class Meta:
        model = Port
        fields = ['id', 'name']


class ReservationVesselOptionSerializer(serializers.ModelSerializer):
    home_port = ReservationPortSerializer(read_only=True)

    class Meta:
        model = Vessel
        fields = ['id', 'name', 'home_port', 'max_people', 'daily_price']


class ReservationCompanySerializer(serializers.ModelSerializer):
    class Meta:
        model = Company
        fields = ['id', 'name', 'email', 'phone']


class ReservationServiceSerializer(serializers.ModelSerializer):
    id = serializers.IntegerField(source='service_id')
    name = serializers.CharField(source='name_at_booking')

    class Meta:
        model = SelectedService
        fields = ['id', 'name', 'price_at_booking']


class ReservationSerializer(serializers.ModelSerializer):
    vessel = BookedVesselSerializer(source='*', read_only=True)
    pickup_port = BookedPortSerializer(source='*', read_only=True)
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
            'withdrawn',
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


class StatisticsPeriodSerializer(serializers.Serializer):
    to = serializers.DateField()

    def get_fields(self):
        # "from" je ključna riječ u Pythonu.
        return {'from': serializers.DateField(), **super().get_fields()}

    def validate(self, attrs):
        days = (attrs['to'] - attrs['from']).days + 1
        if days < 1:
            raise serializers.ValidationError({'to': 'Kraj ne može biti prije početka.'})
        if days > 366:
            raise serializers.ValidationError({'to': 'Razdoblje može trajati najviše 366 dana.'})
        return attrs


class StatisticsCountSerializer(serializers.Serializer):
    name = serializers.CharField()
    count = serializers.IntegerField()


class CompanyStatisticsSerializer(StatisticsPeriodSerializer):
    active_vessels = serializers.IntegerField()
    occupied_days = serializers.IntegerField()
    period_days = serializers.IntegerField()
    occupancy_percent = serializers.IntegerField()
    reservation_count = serializers.IntegerField()
    revenue = serializers.CharField()
    services = StatisticsCountSerializer(many=True)
    categories = StatisticsCountSerializer(many=True)


class PersonNameSerializer(serializers.ModelSerializer):
    class Meta:
        model = User
        fields = ['first_name', 'last_name']
        read_only_fields = fields


class CompanyBookedPortSerializer(BookedPortSerializer):
    current_name = serializers.CharField(source='pickup_port.name')


class CompanyReservationSerializer(ReservationSerializer):
    """Rezervacija u panelu tvrtke: isti oblik kao #157 plus korisnik i tko je obradio."""

    pickup_port = CompanyBookedPortSerializer(source='*', read_only=True)
    customer = CustomerLookupSerializer(read_only=True)
    processed_by = PersonNameSerializer(read_only=True, allow_null=True)

    class Meta(ReservationSerializer.Meta):
        fields = [*ReservationSerializer.Meta.fields, 'customer', 'processed_by']
        read_only_fields = fields

    def get_can_cancel(self, obj) -> bool:
        # Djelatnik i vlasnik otkazuju do evidentiranog preuzimanja, ne po pravilu korisnika.
        return can_staff_cancel(obj)


class RejectReservationSerializer(serializers.Serializer):
    """Odbijanje zahtjeva: razlog je obavezan (prikazuje se korisniku u e-poruci)."""

    reason = serializers.CharField(allow_blank=False)


class CompanyReservationCreateSerializer(ReservationCreateSerializer):
    expected_customer_id = serializers.IntegerField(min_value=1, max_value=MAX_ID)
    customer_email = serializers.EmailField()


class ScheduleQuerySerializer(serializers.Serializer):
    """Query parameters for an inclusive range of up to 31 days."""

    MAX_DAYS = 31

    to = serializers.DateField(help_text='Zadnji dan razdoblja (uključivo).')

    def get_fields(self):
        # "from" is a Python keyword.
        return {
            'from': serializers.DateField(help_text='Prvi dan razdoblja (uključivo).'),
            **super().get_fields(),
        }

    def validate(self, attrs):
        start, end = attrs['from'], attrs['to']
        if start > end:
            raise serializers.ValidationError({'to': 'Kraj razdoblja ne smije biti prije početka.'})
        if (end - start).days + 1 > self.MAX_DAYS:
            raise serializers.ValidationError({'to': 'Razdoblje može imati najviše 31 dan.'})
        return attrs


class ScheduleVesselSerializer(serializers.Serializer):
    # The schedule uses the home port at booking, even if the vessel has since moved.
    id = serializers.IntegerField(source='vessel_id')
    name = serializers.CharField(source='vessel.name')
    home_port = ReservationPortSerializer(source='pickup_port', read_only=True)


class ScheduleCustomerSerializer(serializers.Serializer):
    first_name = serializers.CharField()
    last_name = serializers.CharField()
    email = serializers.EmailField()


class ScheduleReservationSerializer(serializers.Serializer):
    id = serializers.IntegerField()
    status = serializers.ChoiceField(choices=Reservation.Status.choices)
    start_date = serializers.DateField()
    end_date = serializers.DateField()
    number_of_people = serializers.IntegerField()
    picked_up_at = serializers.DateTimeField(allow_null=True)
    returned_at = serializers.DateTimeField(allow_null=True)
    vessel = ScheduleVesselSerializer(source='*')
    customer = ScheduleCustomerSerializer()


class ScheduleEventSerializer(serializers.Serializer):
    date = serializers.DateField()
    type = serializers.ChoiceField(choices=['pickup', 'return'])
    reservation = ScheduleReservationSerializer()
