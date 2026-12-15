from datetime import timedelta

from django.shortcuts import get_object_or_404
from django.utils import timezone
from drf_spectacular.utils import OpenApiResponse, extend_schema, inline_serializer
from rest_framework import serializers
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.views import APIView

from config.api import DomainError
from fleet.models import Vessel

from . import services
from .providers import WeatherUnavailable

MAX_DAYS = 31

# Serijalizatori odgovora služe samo za dokumentaciju (/api/docs/).
PortSerializer = inline_serializer(
    'WeatherPort',
    {'id': serializers.IntegerField(), 'name': serializers.CharField()},
)

WeatherDaySerializer = inline_serializer(
    'WeatherDay',
    {
        'date': serializers.DateField(),
        'temperature_max': serializers.CharField(allow_null=True),
        'temperature_min': serializers.CharField(allow_null=True),
        'wind_speed_max': serializers.CharField(allow_null=True),
        'condition': serializers.CharField(allow_null=True),
    },
    many=True,
)

WeatherSerializer = inline_serializer(
    'Weather',
    {
        'port': PortSerializer,
        'forecast_until': serializers.DateField(allow_null=True),
        'days': WeatherDaySerializer,
    },
)


class WeatherQuerySerializer(serializers.Serializer):
    """Parametri upita; greške idu u 400 po poljima (format iz 4.9)."""

    start_date = serializers.DateField(
        required=False,
        help_text='Prvi dan (GGGG-MM-DD). Obavezan uz end_date.',
        error_messages={'invalid': 'Datum mora biti u obliku GGGG-MM-DD.'},
    )
    end_date = serializers.DateField(
        required=False,
        help_text='Zadnji dan, uključivo.',
        error_messages={'invalid': 'Datum mora biti u obliku GGGG-MM-DD.'},
    )

    def validate(self, attrs):
        start = attrs.get('start_date')
        end = attrs.get('end_date')
        if start is None and end is None:
            return attrs
        if start is None:
            raise serializers.ValidationError({'start_date': ['Navedite oba datuma ili nijedan.']})
        if end is None:
            raise serializers.ValidationError({'end_date': ['Navedite oba datuma ili nijedan.']})
        if start > end:
            raise serializers.ValidationError(
                {'end_date': ['end_date ne smije biti prije start_date.']}
            )
        if (end - start).days + 1 > MAX_DAYS:
            raise serializers.ValidationError(
                {'end_date': [f'Razdoblje je najviše {MAX_DAYS} dana.']}
            )
        return attrs


class VesselWeatherView(APIView):
    permission_classes = [AllowAny]

    @extend_schema(
        summary='Prognoza vremena za matičnu luku plovila',
        description=(
            'Dnevna prognoza (temperatura u °C, vjetar u km/h) za matičnu luku plovila. '
            'Bez datuma vraća sedam dana od danas. Dani izvan dosega prognoze '
            '(danas + 15 dana) imaju vrijednosti null, a forecast_until je zadnji dan '
            'unutar dosega (null ako je cijelo razdoblje izvan dosega). '
            'Razdoblje je najviše 31 dan.'
        ),
        parameters=[WeatherQuerySerializer],
        responses={
            200: WeatherSerializer,
            400: OpenApiResponse(description='Neispravni datumi (greške po poljima).'),
            404: OpenApiResponse(description='Plovilo ne postoji ili nije aktivno.'),
            503: OpenApiResponse(description='weather_unavailable: servis prognoze nije dostupan.'),
        },
    )
    def get(self, request, pk):
        vessel = get_object_or_404(
            Vessel.objects.select_related('home_port'), pk=pk, is_active=True
        )

        query = WeatherQuerySerializer(data=request.query_params)
        query.is_valid(raise_exception=True)
        start = query.validated_data.get('start_date')
        end = query.validated_data.get('end_date')
        if start is None:
            start = timezone.localdate()
            end = start + timedelta(days=6)

        try:
            body = services.get_forecast(vessel.home_port, start, end)
        except WeatherUnavailable as exc:
            raise DomainError(
                'Prognoza trenutačno nije dostupna.',
                'weather_unavailable',
                status_code=503,
            ) from exc
        return Response(body)
