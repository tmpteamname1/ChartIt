from collections.abc import Mapping

from rest_framework import serializers

from .models import Company


class CompanySerializer(serializers.ModelSerializer):
    class Meta:
        model = Company
        fields = ['id', 'name', 'address', 'email', 'phone']  # OIB namjerno nije ovdje


COMPANY_IDENTIFIER_FIELDS = ('id', 'company', 'company_id')
COMPANY_MISMATCH_ERROR = 'Možete mijenjati samo podatke vlastite tvrtke.'


def _matches_company_id(value, expected_id):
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
                if field in self.initial_data and not _matches_company_id(
                    self.initial_data[field], expected_id
                ):
                    mismatch_errors[field] = [COMPANY_MISMATCH_ERROR]

        request = self.context.get('request')
        if request is not None:
            for field in COMPANY_IDENTIFIER_FIELDS:
                if field in request.query_params and not _matches_company_id(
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
