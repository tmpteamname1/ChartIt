from rest_framework import serializers

from .models import Company


class CompanySerializer(serializers.ModelSerializer):
    class Meta:
        model = Company
        fields = ['id', 'name', 'address', 'email', 'phone']  # OIB namjerno nije ovdje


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

    def update(self, instance, validated_data):
        # A partial update must not overwrite concurrent changes by an administrator.
        for field, value in validated_data.items():
            setattr(instance, field, value)
        instance.save(update_fields=validated_data.keys())
        return instance
