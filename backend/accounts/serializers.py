from django.db import transaction
from rest_framework import serializers

from config.api import DomainError
from fleet.serializers import CompanyBriefSerializer
from reservations.domain import ACTIVE_STATUSES
from reservations.models import Reservation

from .models import User

PLATFORM_ROLES = (User.Role.KORISNIK, User.Role.ADMINISTRATOR)
ROLE_ERROR = 'Vlasnika dodjeljuje obrazac tvrtke, a djelatnika vlasnik u panelu tvrtke.'
LAST_ADMIN_ERROR = 'Sustav mora imati barem jednog aktivnog administratora.'
ACTIVE_RESERVATIONS_ROLE_ERROR = (
    'Korisnik ima aktivne rezervacije ili zahtjeve na čekanju i ne može postati administrator.'
)
ADMIN_DEACTIVATED_EMPLOYEE_ERROR = (
    'Račun je deaktivirao administrator platforme i samo ga administrator može ponovno aktivirati.'
)
EMPLOYEE_NOT_REGISTERED_ERROR = (
    'Korisnik s tom adresom nije registriran. Osoba se prvo mora prijaviti Google računom.'
)
SECOND_OWNER_ERROR = 'Tvrtka već ima aktivnog vlasnika.'
EMPLOYEE_UNAVAILABLE_ERROR = 'Račun već pripada tvrtki ili je administrator.'


class PlatformUserSerializer(serializers.ModelSerializer):
    company = CompanyBriefSerializer(read_only=True, allow_null=True)

    class Meta:
        model = User
        fields = ['id', 'first_name', 'last_name', 'email', 'role', 'company', 'is_active']
        read_only_fields = fields


class PlatformUserUpdateSerializer(serializers.Serializer):
    expected_role = serializers.ChoiceField(
        choices=User.Role.choices, required=False, write_only=True
    )
    role = serializers.ChoiceField(
        choices=PLATFORM_ROLES, error_messages={'invalid_choice': ROLE_ERROR, 'null': ROLE_ERROR}
    )
    is_active = serializers.BooleanField()

    def validate_expected_role(self, value):
        if value != self.instance.role:
            raise DomainError('Uloga se promijenila. Provjerite račun.', 'role_changed')
        return value

    def _other_active_admin_exists(self):
        return (
            User.objects.filter(role=User.Role.ADMINISTRATOR, is_active=True)
            .exclude(pk=self.instance.pk)
            .exists()
        )

    def validate_role(self, value):
        if self.instance.role not in PLATFORM_ROLES:
            raise serializers.ValidationError(ROLE_ERROR)
        if self.instance.pk == self.context['request'].user.pk and value != self.instance.role:
            raise serializers.ValidationError('Ne možete promijeniti vlastitu ulogu.')
        if (
            self.instance.role == User.Role.ADMINISTRATOR
            and self.instance.is_active
            and value != User.Role.ADMINISTRATOR
            and not self._other_active_admin_exists()
        ):
            raise serializers.ValidationError(LAST_ADMIN_ERROR)
        if (
            self.instance.role == User.Role.KORISNIK
            and value == User.Role.ADMINISTRATOR
            and Reservation.objects.filter(
                customer=self.instance, status__in=ACTIVE_STATUSES
            ).exists()
        ):
            raise serializers.ValidationError(ACTIVE_RESERVATIONS_ROLE_ERROR)
        return value

    def validate_is_active(self, value):
        if (
            value
            and self.instance.role == User.Role.VLASNIK
            and User.objects.filter(
                role=User.Role.VLASNIK, is_active=True, company_id=self.instance.company_id
            )
            .exclude(pk=self.instance.pk)
            .exists()
        ):
            raise serializers.ValidationError(SECOND_OWNER_ERROR)
        if not value and self.instance.pk == self.context['request'].user.pk:
            raise serializers.ValidationError('Ne možete deaktivirati vlastiti račun.')
        if (
            not value
            and self.instance.role == User.Role.ADMINISTRATOR
            and self.instance.is_active
            and not self._other_active_admin_exists()
        ):
            raise serializers.ValidationError(LAST_ADMIN_ERROR)
        return value

    def validate(self, attrs):
        attrs.pop('expected_role', None)
        if not attrs:
            raise serializers.ValidationError('Navedite ulogu ili status aktivnosti računa.')
        return attrs

    def update(self, instance, validated_data):
        update_fields = list(validated_data)
        for field, value in validated_data.items():
            setattr(instance, field, value)
        if 'is_active' in validated_data:
            instance.deactivated_by_admin = not validated_data['is_active']
            update_fields.append('deactivated_by_admin')
        instance.save(update_fields=update_fields)
        return instance

    def to_representation(self, instance):
        return PlatformUserSerializer(instance, context=self.context).data


class CompanyEmployeeSerializer(serializers.ModelSerializer):
    """Employee shown in the company panel ("Djelatnici" screen)."""

    class Meta:
        model = User
        fields = ['id', 'first_name', 'last_name', 'email', 'is_active', 'deactivated_by_admin']
        read_only_fields = fields


class CompanyEmployeeCreateSerializer(serializers.Serializer):
    """Input for POST /api/company/employees/ (UC-08).

    Promotes an existing active KORISNIK account to DJELATNIK in the owner's company.
    """

    email = serializers.EmailField()

    def _resolve_candidate(self, email, *, for_update=False):
        queryset = User.objects.select_for_update() if for_update else User.objects
        user = queryset.filter(email__iexact=email.strip()).first()
        if user and user.role == User.Role.DJELATNIK and not user.is_active:
            if user.company_id != self.context['request'].user.company_id:
                return None, EMPLOYEE_UNAVAILABLE_ERROR
            if user.deactivated_by_admin:
                return None, ADMIN_DEACTIVATED_EMPLOYEE_ERROR
            return None, 'Djelatnik je već na popisu. Za povratak pristupa odaberite Aktiviraj.'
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

    def validate_is_active(self, value):
        if (
            value
            and self.instance is not None
            and not self.instance.is_active
            and self.instance.deactivated_by_admin
        ):
            raise serializers.ValidationError(ADMIN_DEACTIVATED_EMPLOYEE_ERROR)
        return value

    def update(self, instance, validated_data):
        if validated_data:
            for attr, value in validated_data.items():
                setattr(instance, attr, value)
            instance.save(update_fields=list(validated_data.keys()))
        instance.refresh_from_db()
        return instance

    def to_representation(self, instance):
        return CompanyEmployeeSerializer(instance, context=self.context).data
