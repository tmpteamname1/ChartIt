from collections.abc import Mapping

from django.db import IntegrityError, transaction
from django.utils import timezone
from drf_spectacular.utils import extend_schema_field
from rest_framework import serializers
from rest_framework.validators import UniqueValidator

from accounts.models import User
from reservations.models import Reservation

from .models import Company

DUPLICATE_OIB_ERROR = 'Tvrtka s ovim OIB-om već postoji.'


class CompanySerializer(serializers.ModelSerializer):
    class Meta:
        model = Company
        fields = ['id', 'name', 'address', 'email', 'phone']  # OIB namjerno nije ovdje


COMPANY_IDENTIFIER_FIELDS = ('id', 'company', 'company_id')
COMPANY_MISMATCH_ERROR = 'Možete mijenjati samo podatke vlastite tvrtke.'


def matches_company_id(value, expected_id):
    if isinstance(value, bool):
        return False
    if isinstance(value, int):
        return value == expected_id
    if isinstance(value, str):
        stripped = value.strip()
        return stripped.isascii() and stripped.isdigit() and int(stripped) == expected_id
    return False


CONTACT_ERRORS = {
    'blank': 'Ovo polje ne smije biti prazno.',
    'null': 'Ovo polje ne smije biti prazno.',
    'invalid': 'Unesite tekst.',
    'max_length': 'Unesite najviše {max_length} znakova.',
}


class CompanyProfileSerializer(serializers.ModelSerializer):
    class Meta:
        model = Company
        fields = ['id', 'name', 'oib', 'address', 'email', 'phone']
        read_only_fields = ['id', 'name', 'oib']
        extra_kwargs = {
            'address': {'error_messages': CONTACT_ERRORS},
            'phone': {'error_messages': CONTACT_ERRORS},
            'email': {
                'error_messages': {
                    **CONTACT_ERRORS,
                    'invalid': 'Unesite valjanu adresu e-pošte.',
                }
            },
        }

    def validate(self, attrs):
        attrs = super().validate(attrs)
        if self.instance is None:
            return attrs

        expected_id = self.instance.pk
        mismatch_errors = {}

        if isinstance(self.initial_data, Mapping):
            for field in COMPANY_IDENTIFIER_FIELDS:
                if field in self.initial_data and not matches_company_id(
                    self.initial_data[field], expected_id
                ):
                    mismatch_errors[field] = [COMPANY_MISMATCH_ERROR]

        request = self.context.get('request')
        if request is not None:
            for field in COMPANY_IDENTIFIER_FIELDS:
                if field in request.query_params and not matches_company_id(
                    request.query_params[field], expected_id
                ):
                    mismatch_errors.setdefault(field, [COMPANY_MISMATCH_ERROR])

        if mismatch_errors:
            raise serializers.ValidationError(mismatch_errors)

        return attrs

    def update(self, instance, validated_data):
        # A partial update must not overwrite concurrent changes by an administrator.
        if validated_data:
            for field, value in validated_data.items():
                setattr(instance, field, value)
            instance.save(update_fields=list(validated_data.keys()))
        return instance


class CompanyOwnerSerializer(serializers.ModelSerializer):
    class Meta:
        model = User
        fields = ['id', 'first_name', 'last_name', 'email']


class PlatformCompanySerializer(serializers.ModelSerializer):
    # Declared so the duplicate message is ours; the model's OIB validators stay.
    oib = serializers.CharField(
        validators=[
            *Company._meta.get_field('oib').validators,
            UniqueValidator(queryset=Company.objects.all(), message=DUPLICATE_OIB_ERROR),
        ]
    )
    owner = serializers.SerializerMethodField()

    class Meta:
        model = Company
        fields = ['id', 'name', 'oib', 'address', 'email', 'phone', 'is_active', 'owner']
        read_only_fields = ['is_active']

    @extend_schema_field(CompanyOwnerSerializer(allow_null=True))
    def get_owner(self, company):
        # The list prefetches the owners, so it doesn't run a query per company.
        owners = getattr(company, 'active_owners', None)
        if owners is None:
            owners = User.objects.filter(company=company, role=User.Role.VLASNIK, is_active=True)[
                :1
            ]
        owner = next(iter(owners), None)
        return CompanyOwnerSerializer(owner).data if owner else None

    def create(self, validated_data):
        return self._save_unique_oib(
            lambda: super(PlatformCompanySerializer, self).create(validated_data)
        )

    def update(self, instance, validated_data):
        def save():
            for field, value in validated_data.items():
                setattr(instance, field, value)
            # Only the sent fields, so an edit can't undo a concurrent deactivation.
            instance.save(update_fields=list(validated_data))
            return instance

        return self._save_unique_oib(save)

    def _save_unique_oib(self, save):
        # Another request may have saved the same OIB after validation: 400, not 500.
        try:
            with transaction.atomic():
                return save()
        except IntegrityError as exc:
            raise serializers.ValidationError({'oib': [DUPLICATE_OIB_ERROR]}) from exc


class PlatformCompanyDetailSerializer(PlatformCompanySerializer):
    future_confirmed_count = serializers.SerializerMethodField()

    class Meta(PlatformCompanySerializer.Meta):
        fields = [*PlatformCompanySerializer.Meta.fields, 'future_confirmed_count']

    def get_future_confirmed_count(self, company) -> int:
        return Reservation.objects.filter(
            vessel__company=company,
            status=Reservation.Status.CONFIRMED,
            start_date__gte=timezone.localdate(),
        ).count()


class CompanyDeactivationSerializer(PlatformCompanySerializer):
    rejected_requests_count = serializers.IntegerField(read_only=True)

    class Meta(PlatformCompanySerializer.Meta):
        fields = [*PlatformCompanySerializer.Meta.fields, 'rejected_requests_count']


class AssignOwnerSerializer(serializers.Serializer):
    email = serializers.EmailField()
    replace = serializers.BooleanField(default=False)
