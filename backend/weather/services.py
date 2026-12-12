from datetime import date, timedelta
from decimal import Decimal

from django.core.cache import cache
from django.utils import timezone

from .providers import OpenMeteoProvider, WeatherProvider

FORECAST_DAYS = 16  # Open-Meteo: danas + 15 dana (potvrditi u dokumentaciji)
CACHE_SECONDS = 3600
EMPTY_DAY = {
    'temperature_max': None,
    'temperature_min': None,
    'wind_speed_max': None,
    'condition': None,
}


def get_provider() -> WeatherProvider:
    return OpenMeteoProvider()


def _key(port_id: int, day: date) -> str:
    return f'weather:{port_id}:{day.isoformat()}'


def _fmt(value):
    if value is None:
        return None
    return str(Decimal(str(value)).quantize(Decimal('0.1')))


def _days(start: date, end: date) -> list[date]:
    return [start + timedelta(days=i) for i in range((end - start).days + 1)]


def get_forecast(port, start: date, end: date, today: date | None = None) -> dict:
    today = today or timezone.localdate()
    last_day = today + timedelta(days=FORECAST_DAYS - 1)
    all_days = _days(start, end)
    in_range = [d for d in all_days if today <= d <= last_day]

    cached = cache.get_many([_key(port.id, d) for d in in_range])
    data = {d: cached[_key(port.id, d)] for d in in_range if _key(port.id, d) in cached}

    missing = [d for d in in_range if d not in data]
    if missing:
        # Jedan poziv za cijeli raspon koji nedostaje. Ako baci WeatherUnavailable,
        # do cache.set_many ne dolazi, pa se neuspjeli pozivi ne pohranjuju.
        fetched = get_provider().get_daily(
            float(port.latitude), float(port.longitude), missing[0], missing[-1]
        )
        to_cache = {}
        for d in missing:
            raw = fetched.get(d)
            day = (
                {
                    'temperature_max': _fmt(raw['temperature_max']),
                    'temperature_min': _fmt(raw['temperature_min']),
                    'wind_speed_max': _fmt(raw['wind_speed_max']),
                    'condition': raw['condition'],
                }
                if raw
                else dict(EMPTY_DAY)
            )
            data[d] = day
            to_cache[_key(port.id, d)] = day
        cache.set_many(to_cache, CACHE_SECONDS)

    return {
        'port': {'id': port.id, 'name': port.name},
        'forecast_until': min(end, last_day).isoformat() if in_range else None,
        'days': [{'date': d.isoformat(), **data.get(d, EMPTY_DAY)} for d in all_days],
    }
