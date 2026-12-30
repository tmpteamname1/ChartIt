from collections.abc import Mapping
from datetime import date
from decimal import Decimal

from django import forms
from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import IntegrityError, transaction
from django.db.models import Value
from django.db.models.functions import Lower
from django.utils import timezone
from drf_spectacular.utils import OpenApiTypes, extend_schema_field
from PIL import Image
from rest_framework import serializers

from companies.models import Company
from companies.serializers import COMPANY_MISMATCH_ERROR, matches_company_id
from config.api import DomainError
from config.validators import IMAGE_VALIDATORS

from .models import Category, Photo, Port, Service, Unavailability, Vessel

MAX_PHOTOS = 10
ALLOWED_IMAGE_FORMATS = {'JPEG', 'PNG', 'WEBP'}
INVALID_EXTENSION_MESSAGE = 'Nedopušten nastavak datoteke. Dopušteni su jpg, jpeg, png i webp.'
INVALID_FORMAT_MESSAGE = 'Nedopušten format slike. Dopušteni su JPEG, PNG i WEBP.'
DAMAGED_IMAGE_MESSAGE = 'Slika je oštećena ili nepotpuna. Odaberite drugu fotografiju.'


class CategorySerializer(serializers.ModelSerializer):
    class Meta:
        model = Category
        fields = ['id', 'name']


class PortSerializer(serializers.ModelSerializer):
    class Meta:
        model = Port
        fields = ['id', 'name', 'latitude', 'longitude']


class PlatformCatalogSerializer(serializers.ModelSerializer):
    # New records have no vessels yet and do not carry the queryset annotation.
    vessel_count = serializers.IntegerField(
        read_only=True, default=0, help_text='Broj aktivnih i neaktivnih plovila svih tvrtki.'
    )

    def validate_name(self, value):
        # Match the database index, including its locale and case conversion.
        matches = self.Meta.model.objects.alias(lower_name=Lower('name')).filter(
            lower_name=Lower(Value(value))
        )
        if self.instance is not None:
            matches = matches.exclude(pk=self.instance.pk)
        if matches.exists():
            raise serializers.ValidationError(self.duplicate_message)
        return value

    def save(self, **kwargs):
        # Another request may have claimed the same name after validation.
        try:
            with transaction.atomic():
                return super().save(**kwargs)
        except IntegrityError as exc:
            diag = getattr(exc.__cause__, 'diag', None)
            if getattr(diag, 'constraint_name', None) != self.name_constraint:
                raise
            raise serializers.ValidationError({'name': [self.duplicate_message]}) from exc

    def update(self, instance, validated_data):
        for field, value in validated_data.items():
            setattr(instance, field, value)
        instance.save(update_fields=validated_data.keys())
        # PostgreSQL does not allow GROUP BY on the locked row used for PATCH.
        instance.vessel_count = instance.vessels.count()
        return instance


class PlatformCategorySerializer(PlatformCatalogSerializer):
    duplicate_message = 'Kategorija s tim nazivom već postoji.'
    name_constraint = 'fleet_category_name_ci_unique'

    class Meta:
        model = Category
        fields = ['id', 'name', 'vessel_count']


def coordinate_errors(message):
    return {'error_messages': {'min_value': message, 'max_value': message}}


class PlatformPortSerializer(PlatformCatalogSerializer):
    duplicate_message = 'Luka s tim nazivom već postoji.'
    name_constraint = 'fleet_port_name_ci_unique'

    class Meta:
        model = Port
        fields = ['id', 'name', 'latitude', 'longitude', 'vessel_count']
        extra_kwargs = {
            'latitude': coordinate_errors('Geografska širina mora biti između -90 i 90.'),
            'longitude': coordinate_errors('Geografska dužina mora biti između -180 i 180.'),
        }


class PortBriefSerializer(serializers.ModelSerializer):
    class Meta:
        model = Port
        fields = ['id', 'name']


class CompanyBriefSerializer(serializers.ModelSerializer):
    class Meta:
        model = Company
        fields = ['id', 'name']


class CategoryBriefSerializer(serializers.ModelSerializer):
    class Meta:
        model = Category
        fields = ['id', 'name']


class VesselListSerializer(serializers.ModelSerializer):
    """Vessel card on the home page and in search results."""

    category = CategoryBriefSerializer(read_only=True)
    home_port = PortBriefSerializer(read_only=True)
    company = CompanyBriefSerializer(read_only=True)
    thumbnail = serializers.SerializerMethodField()

    class Meta:
        model = Vessel
        fields = [
            'id',
            'name',
            'category',
            'home_port',
            'company',
            'max_people',
            'cabins',
            'length_m',
            'daily_price',
            'thumbnail',
        ]

    @extend_schema_field(serializers.URLField(allow_null=True))
    def get_thumbnail(self, obj):
        # Photos are already prefetched and ordered by sort_order, id; take the first one.
        photo = next(iter(obj.photos.all()), None)
        if photo is None or not photo.thumbnail:
            return None
        return self.context['request'].build_absolute_uri(photo.thumbnail.url)


class PhotoSerializer(serializers.ModelSerializer):
    """Vessel photo; image and thumbnail are absolute URLs."""

    class Meta:
        model = Photo
        fields = ['id', 'image', 'thumbnail', 'sort_order']


class CompanyContactSerializer(serializers.ModelSerializer):
    class Meta:
        model = Company
        fields = ['id', 'name', 'address', 'email', 'phone']


class VesselDetailSerializer(VesselListSerializer):
    """Vessel details for the /plovila/:id page."""

    home_port = PortSerializer(read_only=True)
    company = CompanyContactSerializer(read_only=True)
    photos = PhotoSerializer(many=True, read_only=True)
    # Declared explicitly: the model's MaxValueValidator(current_year) is a callable,
    # and drf-spectacular cannot turn it into a schema maximum.
    year_built = serializers.IntegerField(read_only=True)

    class Meta(VesselListSerializer.Meta):
        fields = [
            *VesselListSerializer.Meta.fields,
            'manufacturer',
            'model_name',
            'berths',
            'description',
            'equipment',
            'year_built',
            'photos',
        ]


class CompanyVesselSearchSerializer(serializers.Serializer):
    search = serializers.CharField(
        required=False, allow_blank=True, help_text='Dio naziva plovila u floti tvrtke.'
    )


class CompanyVesselSerializer(serializers.ModelSerializer):
    """Vessel in the company panel ("Flota" screen); includes inactive vessels."""

    category = CategoryBriefSerializer(read_only=True)
    home_port = PortBriefSerializer(read_only=True)
    # Same reason as in VesselDetailSerializer (callable MaxValueValidator).
    year_built = serializers.IntegerField(read_only=True)

    class Meta:
        model = Vessel
        fields = [
            'id',
            'name',
            'manufacturer',
            'model_name',
            'description',
            'equipment',
            'category',
            'home_port',
            'length_m',
            'max_people',
            'cabins',
            'berths',
            'year_built',
            'daily_price',
            'is_active',
        ]


class CompanyVesselCreateSerializer(serializers.ModelSerializer):
    """Input for POST /api/company/vessels/ (UC-04). Company and is_active are not input."""

    category = serializers.PrimaryKeyRelatedField(queryset=Category.objects.all())
    home_port = serializers.PrimaryKeyRelatedField(queryset=Port.objects.all())
    name = serializers.CharField(
        max_length=255, error_messages={'max_length': 'Unesite najviše 255 znakova.'}
    )
    # Declared explicitly: the model's year validator is a callable (see above).
    year_built = serializers.IntegerField(min_value=1900)
    length_m = serializers.DecimalField(max_digits=5, decimal_places=2, min_value=Decimal('0.01'))
    max_people = serializers.IntegerField(min_value=1, max_value=32767)
    cabins = serializers.IntegerField(min_value=0, max_value=32767)
    berths = serializers.IntegerField(min_value=0, max_value=32767, allow_null=True, required=False)
    daily_price = serializers.DecimalField(max_digits=10, decimal_places=2, min_value=0)

    class Meta:
        model = Vessel
        fields = [
            'name',
            'manufacturer',
            'model_name',
            'description',
            'equipment',
            'category',
            'home_port',
            'length_m',
            'max_people',
            'cabins',
            'berths',
            'year_built',
            'daily_price',
        ]

    def validate_year_built(self, value):
        if value > date.today().year:
            raise serializers.ValidationError('Godina proizvodnje ne može biti u budućnosti.')
        return value

    def to_representation(self, instance):
        # The response has the same shape as the details in the company panel.
        return CompanyVesselSerializer(instance, context=self.context).data


class UnavailabilitySerializer(serializers.ModelSerializer):
    """Vessel unavailability period [start_date, end_date) in the company panel (UC-09)."""

    class Meta:
        model = Unavailability
        fields = ['id', 'start_date', 'end_date', 'reason']

    def validate_start_date(self, value):
        if value < timezone.localdate():  # Europe/Zagreb; today is allowed
            raise serializers.ValidationError('Početak ne može biti u prošlosti.')
        return value

    def validate(self, attrs):
        # Same rule as the database constraint, so bad input is a 400, not a 500.
        if attrs['start_date'] >= attrs['end_date']:
            raise serializers.ValidationError({'end_date': 'Kraj mora biti nakon početka.'})
        return attrs


class CompanyVesselUpdateSerializer(CompanyVesselCreateSerializer):
    """Input for PATCH /api/company/vessels/<id>/ (UC-04): the create fields plus is_active."""

    expected = serializers.DictField(write_only=True, required=False)

    class Meta(CompanyVesselCreateSerializer.Meta):
        fields = [*CompanyVesselCreateSerializer.Meta.fields, 'is_active', 'expected']

    def validate(self, attrs):
        # The view holds the vessel lock through validation and save. Compare only
        # fields in this edit so that changes to other fields survive.
        expected = attrs.pop('expected', {})
        conflicts = {}
        for key in attrs.keys() - {'is_active'}:
            if key not in expected:
                raise serializers.ValidationError(
                    {'expected': 'Ponovno otvorite plovilo i provjerite podatke prije spremanja.'}
                )
            value = getattr(self.instance, key)
            current = self.fields[key].to_representation(value) if value is not None else None
            if expected[key] != current:
                conflicts[key] = current
        if conflicts:
            raise DomainError(
                'Netko je u međuvremenu izmijenio iste podatke plovila.',
                'vessel_changed',
                current=conflicts,
                current_labels={
                    key: getattr(self.instance, key).name
                    for key in ('category', 'home_port')
                    if key in conflicts
                },
            )
        return attrs


class BusyPeriodSerializer(serializers.Serializer):
    """Public busy period [start_date, end_date): dates only, never who or why."""

    start_date = serializers.DateField()
    end_date = serializers.DateField()


class PublicServiceSerializer(serializers.ModelSerializer):
    """Active additional service offered publicly for a vessel's company."""

    class Meta:
        model = Service
        fields = ['id', 'name', 'description', 'price']


class CompanyServiceSerializer(serializers.ModelSerializer):
    reviewed_services = serializers.ListField(
        child=serializers.DictField(), write_only=True, required=False
    )

    class Meta:
        model = Service
        fields = ['id', 'name', 'description', 'price', 'is_active', 'reviewed_services']
        extra_kwargs = {
            'price': {'min_value': Decimal('0.00')},
            'is_active': {'default': True},
        }

    def validate(self, attrs):
        attrs = super().validate(attrs)
        request = self.context.get('request')
        if request is not None:
            expected_id = request.user.company_id
        elif self.instance is not None:
            expected_id = self.instance.company_id
        else:
            expected_id = None

        if expected_id is not None:
            mismatch_errors = {}
            if isinstance(self.initial_data, Mapping):
                for field in ('company', 'company_id'):
                    if field in self.initial_data and not matches_company_id(
                        self.initial_data[field], expected_id
                    ):
                        mismatch_errors[field] = [COMPANY_MISMATCH_ERROR]
            if request is not None:
                for field in ('company', 'company_id'):
                    if field in request.query_params and not matches_company_id(
                        request.query_params[field], expected_id
                    ):
                        mismatch_errors.setdefault(field, [COMPANY_MISMATCH_ERROR])
            if mismatch_errors:
                raise serializers.ValidationError(mismatch_errors)

        return attrs

    @transaction.atomic
    def create(self, validated_data):
        # Serialize two simultaneous additions to the same catalogue. A second
        # submit acknowledges only the exact alternatives displayed to the owner.
        company = validated_data['company']
        Company.objects.select_for_update(no_key=True).get(pk=company.pk)
        reviewed = validated_data.pop('reviewed_services', [])
        same_name = (
            Service.objects.select_for_update()
            .filter(company=company, name__iexact=validated_data['name'])
            .order_by('pk')
        )
        matches = CompanyServiceSerializer(same_name, many=True).data
        if matches and matches != reviewed:
            raise DomainError(
                'U cjeniku već postoji usluga istog naziva.',
                'service_name_exists',
                matches=matches,
            )
        return super().create(validated_data)

    def update(self, instance, validated_data):
        validated_data.pop('reviewed_services', None)
        if not validated_data:
            return instance
        # A concurrent price edit must not undo a deactivation, or vice versa.
        for field, value in validated_data.items():
            setattr(instance, field, value)
        instance.save(update_fields=list(validated_data.keys()))
        instance.refresh_from_db()
        return instance


class CompanyPhotoSerializer(PhotoSerializer):
    """Fotografija u panelu: isti oblik kao u javnoj galeriji, samo za čitanje."""

    class Meta(PhotoSerializer.Meta):
        read_only_fields = PhotoSerializer.Meta.fields


class _ImageFieldWithoutDjangoExtensionCheck(forms.ImageField):
    # Djangov zadani validator odbija nastavke porukom na engleskom. Nastavak provjerava
    # validate_image_file, s hrvatskom porukom.
    default_validators = []


def validate_image_file(value):
    """IMAGE_VALIDATORS (nastavak i veličina) s hrvatskom porukom za nedopušten nastavak."""
    for validator in IMAGE_VALIDATORS:
        try:
            validator(value)
        except DjangoValidationError as exc:
            if exc.code == 'invalid_extension':
                raise serializers.ValidationError(INVALID_EXTENSION_MESSAGE) from exc
            raise


@extend_schema_field(OpenApiTypes.BINARY)
class _UploadImageField(serializers.ImageField):
    """ImageField koji se u OpenAPI shemi opisuje kao datoteka."""


class CompanyPhotoUploadSerializer(serializers.Serializer):
    """Tijelo zahtjeva POST .../photos/ (multipart/form-data). Samo za ulaz: odgovor je
    CompanyPhotoSerializer. Zasebna klasa zato što OpenAPI za ulaz opisuje datoteku
    (`format: binary`), a za izlaz URL (`format: uri`)."""

    image = _UploadImageField(
        _DjangoImageField=_ImageFieldWithoutDjangoExtensionCheck,
        validators=[validate_image_file],
        help_text='Fotografija plovila (JPEG, PNG ili WEBP, najviše 5 MB).',
        error_messages={
            'required': 'Odaberite fotografiju.',
            'invalid': 'Priložena datoteka nije ispravna.',
            'empty': 'Priložena datoteka je prazna.',
            'invalid_image': 'Datoteka nije ispravna slika.',
        },
    )

    def validate_image(self, value):
        try:
            image = Image.open(value)
            # Format se prepoznaje po sadržaju, ne po nastavku (GIF kao boat.jpg).
            if image.format not in ALLOWED_IMAGE_FORMATS:
                raise serializers.ValidationError(INVALID_FORMAT_MESSAGE)
            # verify() u Djangu ne hvata skraćene datoteke; load() dekodira cijelu sliku
            # i ovdje diže OSError, umjesto 500 pri izradi minijature.
            image.load()
        except (OSError, SyntaxError, ValueError, Image.DecompressionBombError) as exc:
            raise serializers.ValidationError(DAMAGED_IMAGE_MESSAGE) from exc
        finally:
            value.seek(0)  # Photo.save() čita datoteku ispočetka
        return value


class CompanyVesselDetailSerializer(CompanyVesselSerializer):
    """Detalji plovila u panelu: uz polja iz popisa i fotografije redom prikaza."""

    photos = CompanyPhotoSerializer(many=True, read_only=True)

    class Meta(CompanyVesselSerializer.Meta):
        fields = [*CompanyVesselSerializer.Meta.fields, 'photos']


class PhotoOrderSerializer(serializers.Serializer):
    ids = serializers.ListField(child=serializers.IntegerField(min_value=1), allow_empty=True)
