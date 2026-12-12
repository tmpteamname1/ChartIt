from datetime import date, timedelta

from django.shortcuts import get_object_or_404
from django.utils import timezone
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import (
    OpenApiParameter,
    OpenApiResponse,
    extend_schema,
    inline_serializer,
)
from rest_framework import serializers
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.views import APIView

from fleet.models import Vessel

from . import services
from .providers import WeatherUnavailable

MAX_DAYS = 31

# Serijalizatori služe samo za dokumentaciju (/api/docs/), ne za izračun odgovora.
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

ErrorSerializer = inline_serializer(
    'WeatherError',
    {
        'detail': serializers.CharField(),
        'code': serializers.CharField(),
        'errors': serializers.JSONField(allow_null=True),
    },
)


def _error(code, detail, http_status):
    # Oblik greške prema 4.9: detail, code, errors.
    return Response({'detail': detail, 'code': code, 'errors': None}, status=http_status)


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
        parameters=[
            OpenApiParameter(
                'start_date',
                OpenApiTypes.DATE,
                description='Prvi dan (GGGG-MM-DD). Obavezan uz end_date.',
            ),
            OpenApiParameter('end_date', OpenApiTypes.DATE, description='Zadnji dan, uključivo.'),
        ],
        responses={
            200: WeatherSerializer,
            400: OpenApiResponse(ErrorSerializer, description='Neispravni datumi.'),
            404: OpenApiResponse(description='Plovilo ne postoji ili nije aktivno.'),
            503: OpenApiResponse(
                ErrorSerializer,
                description='weather_unavailable: servis prognoze nije dostupan.',
            ),
        },
    )
    def get(self, request, pk):
        vessel = get_object_or_404(
            Vessel.objects.select_related('home_port'), pk=pk, is_active=True
        )

        start_raw = request.query_params.get('start_date')
        end_raw = request.query_params.get('end_date')
        if (start_raw is None) != (end_raw is None):
            return _error('invalid', 'Navedite oba datuma ili nijedan.', 400)

        if start_raw is None:
            start = timezone.localdate()
            end = start + timedelta(days=6)
        else:
            try:
                start = date.fromisoformat(start_raw)
                end = date.fromisoformat(end_raw)
            except ValueError:
                return _error('invalid', 'Datum mora biti u obliku GGGG-MM-DD.', 400)
            if start > end:
                return _error('invalid', 'start_date ne smije biti nakon end_date.', 400)
            if (end - start).days + 1 > MAX_DAYS:
                return _error('invalid', f'Razdoblje je najviše {MAX_DAYS} dana.', 400)

        try:
            body = services.get_forecast(vessel.home_port, start, end)
        except WeatherUnavailable:
            return _error('weather_unavailable', 'Prognoza trenutačno nije dostupna.', 503)
        return Response(body)
