from django.db import transaction
from rest_framework import serializers

from .models import User

EMPLOYEE_NOT_REGISTERED_ERROR = (
    'Korisnik s tom adresom nije registriran. Osoba se prvo mora prijaviti Google računom.'
)
EMPLOYEE_UNAVAILABLE_ERROR = 'Račun već pripada tvrtki ili je administrator.'


class CompanyEmployeeSerializer(serializers.ModelSerializer):
    """Employee shown in the company panel ("Djelatnici" screen)."""

    class Meta:
        model = User
        fields = ['id', 'first_name', 'last_name', 'email', 'is_active']
        read_only_fields = fields


class CompanyEmployeeCreateSerializer(serializers.Serializer):
    """Input for POST /api/company/employees/ (UC-08).

    Promotes an existing active KORISNIK account to DJELATNIK in the owner's company.
    """

    email = serializers.EmailField()

    def _resolve_candidate(self, email, *, for_update=False):
        queryset = User.objects.select_for_update() if for_update else User.objects
        user = queryset.filter(email__iexact=email.strip()).first()
        if user is None or not user.is_active:
            return None, EMPLOYEE_NOT_REGISTERED_ERROR
        if user.role != User.Role.KORISNIK or user.company_id is not None:
            return None, EMPLOYEE_UNAVAILABLE_ERROR
        return user, None

    def validate_email(self, value):
        cleaned = value.strip()
        _, error = self._resolve_candidate(cleaned)
        if error:
            raise serializers.ValidationError(error)
        return cleaned

    def create(self, validated_data):
        with transaction.atomic():
            user, error = self._resolve_candidate(validated_data['email'], for_update=True)
            if error:
                raise serializers.ValidationError({'email': [error]})
            user.role = User.Role.DJELATNIK
            user.company = validated_data['company']
            user.save(update_fields=['role', 'company'])
        return user

    def to_representation(self, instance):
        return CompanyEmployeeSerializer(instance, context=self.context).data


class CompanyEmployeeUpdateSerializer(serializers.ModelSerializer):
    """Input for PATCH /api/company/employees/<id>/ (UC-08).

    Only first name, last name and active status are writable; e-mail and role are not.
    """

    class Meta:
        model = User
        fields = ['first_name', 'last_name', 'is_active']

    def update(self, instance, validated_data):
        if validated_data:
            for attr, value in validated_data.items():
                setattr(instance, attr, value)
            instance.save(update_fields=list(validated_data.keys()))
        instance.refresh_from_db()
        return instance

    def to_representation(self, instance):
        return CompanyEmployeeSerializer(instance, context=self.context).data
