from datetime import date
from unittest.mock import MagicMock, patch

import requests
from django.core.cache import cache
from django.test import TestCase

from companies.models import Company
from fleet.models import Category, Port, Vessel

from .providers import OpenMeteoProvider, WeatherUnavailable, condition_from_wmo

TODAY = date(2027, 6, 10)  # zadnji dan dosega je 2027-06-25 (danas + 15)


def make_vessel(port, **kwargs):
    company, _ = Company.objects.get_or_create(name='Test d.o.o.', defaults={'oib': '12345678903'})
    category, _ = Category.objects.get_or_create(name='Jedrilica')
    defaults = {
        'company': company,
        'category': category,
        'home_port': port,
        'name': 'Test plovilo',
        'length_m': '12.00',
        'max_people': 8,
        'cabins': 3,
        'year_built': 2015,
        'daily_price': '200.00',
    }
    defaults.update(kwargs)
    return Vessel.objects.create(**defaults)


class FakeProvider:
    """Lažni pružatelj: za svaki traženi dan vraća isti zapis i broji pozive."""

    def __init__(self):
        self.calls = []

    def get_daily(self, lat, lon, start, end):
        self.calls.append((start, end))
        days = {}
        d = start
        while d <= end:
            days[d] = {
                'temperature_max': 27.0,
                'temperature_min': 19.0,
                'wind_speed_max': 12.0,
                'condition': 'sunčano',
            }
            d = date.fromordinal(d.toordinal() + 1)
        return days


class WeatherApiTests(TestCase):
    def setUp(self):
        cache.clear()
        self.port = Port.objects.create(name='Split', latitude='43.508133', longitude='16.440193')
        self.vessel = make_vessel(self.port)
        self.url = f'/api/vessels/{self.vessel.id}/weather/'
        self.provider = FakeProvider()

        today_patch = patch('weather.services.timezone.localdate', return_value=TODAY)
        provider_patch = patch('weather.services.get_provider', return_value=self.provider)
        today_patch.start()
        provider_patch.start()
        self.addCleanup(today_patch.stop)
        self.addCleanup(provider_patch.stop)

    def get(self, start=None, end=None):
        params = {}
        if start:
            params['start_date'] = start
        if end:
            params['end_date'] = end
        return self.client.get(self.url, params)

    # --- oblik odgovora ---

    def test_response_shape(self):
        response = self.get('2027-06-12', '2027-06-14')
        self.assertEqual(response.status_code, 200)
        body = response.json()
        self.assertEqual(body['port'], {'id': self.port.id, 'name': 'Split'})
        self.assertEqual(body['forecast_until'], '2027-06-14')
        self.assertEqual(len(body['days']), 3)  # uključivo start i end
        self.assertEqual(
            body['days'][0],
            {
                'date': '2027-06-12',
                'temperature_max': '27.0',
                'temperature_min': '19.0',
                'wind_speed_max': '12.0',
                'condition': 'sunčano',
            },
        )

    def test_without_dates_returns_seven_days_from_today(self):
        body = self.get().json()
        self.assertEqual(len(body['days']), 7)
        self.assertEqual(body['days'][0]['date'], '2027-06-10')
        self.assertEqual(body['days'][-1]['date'], '2027-06-16')

    def test_endpoint_is_public(self):
        # self.client nije prijavljen
        self.assertEqual(self.get('2027-06-12', '2027-06-13').status_code, 200)

    # --- doseg ---

    def test_days_outside_range_are_null(self):
        body = self.get('2027-06-24', '2027-06-27').json()
        self.assertEqual(body['forecast_until'], '2027-06-25')
        days = {d['date']: d for d in body['days']}
        self.assertEqual(days['2027-06-25']['temperature_max'], '27.0')
        for day in ('2027-06-26', '2027-06-27'):
            self.assertEqual(
                days[day],
                {
                    'date': day,
                    'temperature_max': None,
                    'temperature_min': None,
                    'wind_speed_max': None,
                    'condition': None,
                },
            )
        # pružatelju se ne šalju dani izvan dosega
        self.assertEqual(self.provider.calls, [(date(2027, 6, 24), date(2027, 6, 25))])

    def test_period_completely_outside_range(self):
        body = self.get('2027-07-01', '2027-07-03').json()
        self.assertIsNone(body['forecast_until'])
        self.assertTrue(all(d['condition'] is None for d in body['days']))
        self.assertEqual(self.provider.calls, [])

    # --- nedostupnost servisa ---

    def test_timeout_returns_503(self):
        with (
            patch('weather.services.get_provider', return_value=OpenMeteoProvider()),
            patch('weather.providers.requests.get', side_effect=requests.Timeout),
        ):
            response = self.get('2027-06-12', '2027-06-13')
        self.assertEqual(response.status_code, 503)
        self.assertEqual(response.json()['code'], 'weather_unavailable')
        self.assertEqual(response.json()['detail'], 'Prognoza trenutačno nije dostupna.')

    def test_server_error_returns_503(self):
        bad = MagicMock()
        bad.raise_for_status.side_effect = requests.HTTPError('500')
        with (
            patch('weather.services.get_provider', return_value=OpenMeteoProvider()),
            patch('weather.providers.requests.get', return_value=bad),
        ):
            response = self.get('2027-06-12', '2027-06-13')
        self.assertEqual(response.status_code, 503)
        self.assertEqual(response.json()['code'], 'weather_unavailable')

    def test_unexpected_response_shape_returns_503(self):
        weird = MagicMock()
        weird.json.return_value = {'nesto': 'drugo'}
        with (
            patch('weather.services.get_provider', return_value=OpenMeteoProvider()),
            patch('weather.providers.requests.get', return_value=weird),
        ):
            response = self.get('2027-06-12', '2027-06-13')
        self.assertEqual(response.status_code, 503)

    def test_failed_call_is_not_cached(self):
        with (
            patch('weather.services.get_provider', return_value=OpenMeteoProvider()),
            patch('weather.providers.requests.get', side_effect=requests.Timeout),
        ):
            self.assertEqual(self.get('2027-06-12', '2027-06-13').status_code, 503)
        # servis se oporavio: novi zahtjev mora ponovno pozvati pružatelja
        self.assertEqual(self.get('2027-06-12', '2027-06-13').status_code, 200)
        self.assertEqual(len(self.provider.calls), 1)

    # --- privremena pohrana ---

    def test_second_request_does_not_call_provider(self):
        self.get('2027-06-12', '2027-06-14')
        self.get('2027-06-12', '2027-06-14')
        self.assertEqual(len(self.provider.calls), 1)

    def test_other_vessel_in_same_port_uses_cache(self):
        other = make_vessel(self.port, name='Drugo plovilo')
        self.get('2027-06-12', '2027-06-14')
        self.client.get(
            f'/api/vessels/{other.id}/weather/',
            {
                'start_date': '2027-06-12',
                'end_date': '2027-06-14',
            },
        )
        self.assertEqual(len(self.provider.calls), 1)

    def test_only_missing_days_are_fetched(self):
        self.get('2027-06-12', '2027-06-13')
        self.get('2027-06-12', '2027-06-15')
        self.assertEqual(self.provider.calls[1], (date(2027, 6, 14), date(2027, 6, 15)))

    # --- validacija ---

    def test_invalid_dates_return_400(self):
        cases = [
            ('2027-06-15', '2027-06-12'),  # start nakon end
            ('2027-06-12', None),  # samo jedan datum
            (None, '2027-06-12'),
            ('12.06.2027', '2027-06-14'),  # neispravan oblik
            ('2027-06-01', '2027-07-02'),  # 32 dana
        ]
        for start, end in cases:
            with self.subTest(start=start, end=end):
                response = self.get(start, end)
                self.assertEqual(response.status_code, 400)
                # format iz 4.9: greške validacije idu po poljima
                body = response.json()
                self.assertEqual(body['code'], 'invalid')
                self.assertTrue(body['errors'])

    def test_period_of_31_days_is_allowed(self):
        self.assertEqual(self.get('2027-06-01', '2027-07-01').status_code, 200)

    def test_inactive_vessel_returns_404(self):
        self.vessel.is_active = False
        self.vessel.save()
        self.assertEqual(self.get('2027-06-12', '2027-06-13').status_code, 404)

    def test_nonexistent_vessel_returns_404(self):
        response = self.client.get('/api/vessels/999999/weather/')
        self.assertEqual(response.status_code, 404)


class ProviderTests(TestCase):
    def test_wmo_codes_to_croatian(self):
        self.assertEqual(condition_from_wmo(0), 'sunčano')
        self.assertEqual(condition_from_wmo(2), 'djelomično oblačno')
        self.assertEqual(condition_from_wmo(3), 'oblačno')
        self.assertEqual(condition_from_wmo(45), 'magla')
        self.assertEqual(condition_from_wmo(61), 'kiša')
        self.assertEqual(condition_from_wmo(80), 'pljusak')
        self.assertEqual(condition_from_wmo(73), 'snijeg')
        self.assertEqual(condition_from_wmo(95), 'grmljavina')

    def test_unknown_wmo_code_is_none(self):
        self.assertIsNone(condition_from_wmo(1234))
        self.assertIsNone(condition_from_wmo(None))

    def test_open_meteo_response_is_parsed(self):
        ok = MagicMock()
        ok.json.return_value = {
            'daily': {
                'time': ['2027-06-12', '2027-06-13'],
                'temperature_2m_max': [27.0, 25.5],
                'temperature_2m_min': [19.0, 18.0],
                'wind_speed_10m_max': [12.0, 20.1],
                'weather_code': [0, 61],
            }
        }
        with patch('weather.providers.requests.get', return_value=ok) as mock_get:
            result = OpenMeteoProvider().get_daily(43.5, 16.4, date(2027, 6, 12), date(2027, 6, 13))
        self.assertEqual(result[date(2027, 6, 12)]['condition'], 'sunčano')
        self.assertEqual(result[date(2027, 6, 13)]['condition'], 'kiša')
        self.assertEqual(result[date(2027, 6, 13)]['wind_speed_max'], 20.1)
        self.assertEqual(mock_get.call_args.kwargs['timeout'], 3)

    def test_provider_raises_weather_unavailable(self):
        with (
            patch('weather.providers.requests.get', side_effect=requests.ConnectionError),
            self.assertRaises(WeatherUnavailable),
        ):
            OpenMeteoProvider().get_daily(43.5, 16.4, date(2027, 6, 12), date(2027, 6, 13))
