import logging
from abc import ABC, abstractmethod
from datetime import date

import requests
from django.conf import settings

logger = logging.getLogger(__name__)

TIMEOUT_SECONDS = 3


class WeatherUnavailable(Exception):
    """Servis prognoze je nedostupan ili je vratio neočekivan odgovor."""


# WMO kodovi vremena (tablica iz Open-Meteo dokumentacije), na jednom mjestu.
WMO_CONDITIONS = {
    0: 'sunčano',
    1: 'pretežno sunčano',
    2: 'djelomično oblačno',
    3: 'oblačno',
    45: 'magla',
    48: 'magla',
    51: 'rominjanje',
    53: 'rominjanje',
    55: 'rominjanje',
    56: 'ledeno rominjanje',
    57: 'ledeno rominjanje',
    61: 'kiša',
    63: 'kiša',
    65: 'jaka kiša',
    66: 'ledena kiša',
    67: 'ledena kiša',
    71: 'snijeg',
    73: 'snijeg',
    75: 'jak snijeg',
    77: 'snježna zrnca',
    80: 'pljusak',
    81: 'pljusak',
    82: 'jak pljusak',
    85: 'snježni pljusak',
    86: 'snježni pljusak',
    95: 'grmljavina',
    96: 'grmljavina s tučom',
    99: 'grmljavina s tučom',
}


def condition_from_wmo(code):
    return WMO_CONDITIONS.get(code)


class WeatherProvider(ABC):
    @abstractmethod
    def get_daily(self, lat: float, lon: float, start: date, end: date) -> dict[date, dict]:
        """Vraća {datum: {temperature_max, temperature_min, wind_speed_max, condition}}.

        Baca WeatherUnavailable kad servis ne odgovori ispravno.
        """


class OpenMeteoProvider(WeatherProvider):
    def get_daily(self, lat, lon, start, end):
        try:
            response = requests.get(
                settings.WEATHER_API_URL,
                timeout=TIMEOUT_SECONDS,
                params={
                    'latitude': lat,
                    'longitude': lon,
                    'daily': 'temperature_2m_max,temperature_2m_min,wind_speed_10m_max,weather_code',
                    'timezone': 'Europe/Zagreb',
                    'start_date': start.isoformat(),
                    'end_date': end.isoformat(),
                },
            )
            response.raise_for_status()
            daily = response.json()['daily']
            return {
                date.fromisoformat(day): {
                    'temperature_max': daily['temperature_2m_max'][i],
                    'temperature_min': daily['temperature_2m_min'][i],
                    'wind_speed_max': daily['wind_speed_10m_max'][i],
                    'condition': condition_from_wmo(daily['weather_code'][i]),
                }
                for i, day in enumerate(daily['time'])
            }
        except (requests.RequestException, KeyError, IndexError, ValueError, TypeError) as exc:
            # U log ide samo vrsta greške, bez URL-a i tehničkih detalja.
            logger.warning('Weather provider failed: %s', type(exc).__name__)
            raise WeatherUnavailable from exc
