from django.db.models import Case, Prefetch, When
from django.http import HttpResponse
from django.utils import timezone
from django_filters.rest_framework import DjangoFilterBackend
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import (
    OpenApiParameter,
    OpenApiResponse,
    extend_schema,
    extend_schema_view,
)
from rest_framework import mixins, status, viewsets
from rest_framework.decorators import action
from rest_framework.generics import GenericAPIView, ListAPIView
from rest_framework.permissions import AllowAny
from rest_framework.renderers import JSONRenderer
from rest_framework.response import Response
from rest_framework.views import APIView

from accounts.permissions import HasActiveCompany, IsCompanyEmployee, IsCompanyOwner, IsCustomer
from companies.mixins import CompanyScopedMixin
from config.api import DomainError
from fleet.filters import StableOrderingFilter
from fleet.models import Vessel

from .domain import ACTIVE_STATUSES, RentalPeriod
from .filters import CompanyReservationFilter
from .models import Reservation, SelectedService
from .schedule import schedule_events
from .serializers import (
    CancelReservationSerializer,
    CompanyReservationCreateSerializer,
    CompanyReservationSerializer,
    CompanyStatisticsSerializer,
    CustomerLookupQuerySerializer,
    CustomerLookupSerializer,
    PendingRequestCountSerializer,
    RejectReservationSerializer,
    ReservationQuoteQuerySerializer,
    ReservationQuoteSerializer,
    ReservationRequestSerializer,
    ReservationSerializer,
    ReservationVesselOptionSerializer,
    ScheduleEventSerializer,
    ScheduleQuerySerializer,
    StatisticsPeriodSerializer,
)
from .services import default_service
from .statistics import company_statistics, write_statistics_csv


class CompanyStatisticsView(APIView):
    permission_classes = [IsCompanyOwner, HasActiveCompany]

    def get_report(self, request):
        query = StatisticsPeriodSerializer(data=request.query_params)
        query.is_valid(raise_exception=True)
        dates = query.validated_data
        return company_statistics(request.user.company, dates['from'], dates['to'])

    @extend_schema(
        summary='Statistika tvrtke',
        description=company_statistics.__doc__,
        parameters=[StatisticsPeriodSerializer],
        responses={
            200: CompanyStatisticsSerializer,
            400: OpenApiResponse(description='Neispravno razdoblje (greške po poljima).'),
            401: OpenApiResponse(description='Potrebna je prijava.'),
            403: OpenApiResponse(description='Potreban je vlasnik aktivne tvrtke.'),
        },
    )
    def get(self, request):
        return Response(self.get_report(request))


class StatisticsCsvRenderer(JSONRenderer):
    """Prihvati Accept: text/csv. Uspješan izvoz vraća HttpResponse, a greške ostaju JSON."""

    media_type = 'text/csv'
    format = 'csv'

    def render(self, data, accepted_media_type=None, renderer_context=None):
        renderer_context['response']['Content-Type'] = 'application/json'
        return super().render(data, accepted_media_type, renderer_context)


class CompanyStatisticsExportView(CompanyStatisticsView):
    renderer_classes = [JSONRenderer, StatisticsCsvRenderer]

    @extend_schema(
        summary='Izvezi statistiku tvrtke u CSV',
        description=company_statistics.__doc__
        + '\nCSV u UTF-8 s BOM-om, razdjelnikom ; i decimalnim zarezom.',
        parameters=[StatisticsPeriodSerializer],
        responses={
            (200, 'text/csv'): OpenApiTypes.BINARY,
            400: OpenApiResponse(description='Neispravno razdoblje (greške po poljima).'),
            401: OpenApiResponse(description='Potrebna je prijava.'),
            403: OpenApiResponse(description='Potreban je vlasnik aktivne tvrtke.'),
        },
    )
    def get(self, request):
        report = self.get_report(request)
        filename = f'statistika-{report["from"]}-{report["to"]}.csv'
        response = HttpResponse(content_type='text/csv; charset=utf-8')
        response['Content-Disposition'] = f'attachment; filename="{filename}"'
        write_statistics_csv(response, report, request.user.company)
        return response


def reservations_with_details():
    """Queryset s unaprijed učitanim vezama: broj upita ne ovisi o broju rezervacija."""
    return Reservation.objects.select_related('vessel__company', 'pickup_port').prefetch_related(
        Prefetch(
            'selected_services',
            queryset=SelectedService.objects.order_by('id'),
        )
    )


class ReservationRequestView(APIView):
    """Korisnik šalje zahtjev za rezervaciju (UC-02)."""

    permission_classes = [IsCustomer]

    @extend_schema(
        summary='Pošalji zahtjev za rezervaciju',
        request=ReservationRequestSerializer,
        responses={
            201: ReservationSerializer,
            400: OpenApiResponse(description='Neispravni podaci (greške po poljima).'),
            409: OpenApiResponse(
                description='period_unavailable, account_changed, offer_changed ili price_changed (uz new_total).'
            ),
        },
    )
    def post(self, request):
        body = ReservationRequestSerializer(data=request.data)
        body.is_valid(raise_exception=True)
        data = body.validated_data
        # A login in another tab can change the session after the form was opened.
        if data['expected_customer_id'] != request.user.pk:
            raise DomainError(
                'Prijavljeni račun se promijenio. Zahtjev nije poslan. Provjerite račun.',
                'account_changed',
            )
        reservation = default_service().create_request(
            customer=request.user,
            vessel_id=data['vessel'],
            period=RentalPeriod(data['start_date'], data['end_date']),  # 400 uz polje
            number_of_people=data['number_of_people'],
            service_ids=data['services'],
            expected_total=data['expected_total'],
            expected_offer=data['expected_offer'],
        )
        reservation = reservations_with_details().get(pk=reservation.pk)
        return Response(ReservationSerializer(reservation).data, status=status.HTTP_201_CREATED)


def prioritize_rentals(queryset):
    today = timezone.localdate()
    return queryset.alias(
        rental_priority=Case(
            When(
                status=Reservation.Status.CONFIRMED,
                picked_up_at__isnull=False,
                returned_at__isnull=True,
                then=0,
            ),
            When(status__in=ACTIVE_STATUSES, start_date__lte=today, end_date__gte=today, then=0),
            When(status__in=ACTIVE_STATUSES, start_date__gt=today, then=1),
            default=2,
        ),
        upcoming_start=Case(When(rental_priority__lt=2, then='start_date')),
    )


class MyReservationViewSet(
    mixins.ListModelMixin, mixins.RetrieveModelMixin, viewsets.GenericViewSet
):
    """Rezervacije prijavljenog korisnika (UC-03). Tuđa rezervacija daje 404."""

    permission_classes = [IsCustomer]
    serializer_class = ReservationSerializer
    filterset_fields = ['status']

    def get_queryset(self):
        if getattr(self, 'swagger_fake_view', False):  # generiranje sheme, bez korisnika
            return Reservation.objects.none()
        return prioritize_rentals(
            reservations_with_details().filter(customer=self.request.user)
        ).order_by('rental_priority', 'upcoming_start', '-created_at', '-id')

    @extend_schema(
        summary='Otkaži vlastitu rezervaciju',
        request=CancelReservationSerializer,
        responses={
            200: ReservationSerializer,
            404: OpenApiResponse(description='Rezervacija ne postoji ili nije vaša.'),
            409: OpenApiResponse(
                description='invalid_status_transition: otkazivanje nije dopušteno.'
            ),
        },
    )
    @action(detail=True, methods=['post'])
    def cancel(self, request, pk=None):
        reservation = self.get_object()  # samo vlastite rezervacije, inače 404
        body = CancelReservationSerializer(data=request.data)
        body.is_valid(raise_exception=True)
        default_service().cancel(
            request.user,
            reservation.pk,
            body.validated_data['reason'],
            expected_status=body.validated_data['expected_status'],
        )
        return Response(ReservationSerializer(self.get_object()).data)


class ReservationQuoteView(APIView):
    """Iznos i dostupnost termina prije slanja i spremanja. Javno, kao cijene i zauzetost."""

    permission_classes = [AllowAny]

    @extend_schema(
        summary='Izračunaj iznos i provjeri dostupnost termina',
        parameters=[ReservationQuoteQuerySerializer],
        responses={
            200: ReservationQuoteSerializer,
            400: OpenApiResponse(description='Neispravni datumi ili usluge (greške po poljima).'),
            404: OpenApiResponse(description='Plovilo ne postoji ili nije aktivno.'),
        },
    )
    def get(self, request):
        query = ReservationQuoteQuerySerializer(data=request.query_params)
        query.is_valid(raise_exception=True)
        data = query.validated_data
        quote = default_service().quote(
            vessel_id=data['vessel'],
            period=RentalPeriod(data['start_date'], data['end_date']),
            service_ids=data['services'],
        )
        return Response(ReservationQuoteSerializer(quote).data)


@extend_schema_view(
    get=extend_schema(
        summary='Plovila tvrtke za rezervacije',
        parameters=[
            OpenApiParameter(
                'include_inactive',
                bool,
                description='Uključi deaktivirana plovila za filtar povijesti.',
            )
        ],
        responses={
            200: ReservationVesselOptionSerializer(many=True),
            401: OpenApiResponse(description='Potrebna je prijava.'),
            403: OpenApiResponse(description='Samo djelatnik ili vlasnik aktivne tvrtke.'),
        },
    )
)
class ReservationVesselListView(CompanyScopedMixin, ListAPIView):
    permission_classes = [IsCompanyEmployee]
    filter_backends = []
    serializer_class = ReservationVesselOptionSerializer
    pagination_class = None
    queryset = Vessel.objects.select_related('home_port').order_by('name', 'id')

    def get_queryset(self):
        vessels = super().get_queryset()
        if self.request.query_params.get('include_inactive') == 'true':
            return vessels
        return vessels.filter(is_active=True)


class CustomerLookupView(APIView):
    """Korisnik po točnoj adresi e-pošte, za dijalog "Dodaj rezervaciju" (UC-05)."""

    permission_classes = [IsCompanyEmployee, HasActiveCompany]

    @extend_schema(
        summary='Pronađi korisnika po adresi e-pošte',
        parameters=[CustomerLookupQuerySerializer],
        responses={
            200: CustomerLookupSerializer,
            400: OpenApiResponse(
                description='Adresa nije registrirana ili račun nije korisnički (polje email).'
            ),
            401: OpenApiResponse(description='Potrebna je prijava.'),
            403: OpenApiResponse(description='Samo djelatnik ili vlasnik aktivne tvrtke.'),
        },
    )
    def get(self, request):
        query = CustomerLookupQuerySerializer(data=request.query_params)
        query.is_valid(raise_exception=True)
        customer = default_service().find_customer(request.user, query.validated_data['email'])
        return Response(CustomerLookupSerializer(customer).data)


@extend_schema_view(
    list=extend_schema(
        summary='Popis rezervacija tvrtke',
        description=(
            'Rezervacije plovila tvrtke prijavljenog vlasnika ili djelatnika. Filtri: '
            '`status`, `search`, `vessel`, `start_date_from`, `start_date_to`. Sortiranje: '
            '`ordering` po `start_date` ili `created_at`. Zadano prvo aktualni i idući najmovi.'
        ),
    ),
    retrieve=extend_schema(
        summary='Detalji rezervacije tvrtke',
        description='Rezervacija druge tvrtke vraća 404, kao da ne postoji.',
    ),
    create=extend_schema(
        summary='Nova rezervacija za korisnika',
        description=(
            'Djelatnik unosi potvrđenu rezervaciju za registriranog korisnika (UC-05). '
            'Tvrtka se uzima iz prijavljenog korisnika. Plovilo druge tvrtke vraća 400 '
            'uz polje `vessel`, a nepostojeći ili nekorisnički račun 400 uz '
            '`customer_email`. Zauzet termin vraća 409 `period_unavailable`.'
        ),
        request=CompanyReservationCreateSerializer,
        responses={
            201: CompanyReservationSerializer,
            400: OpenApiResponse(description='Neispravni podaci (greške po poljima).'),
            409: OpenApiResponse(
                description='period_unavailable, offer_changed ili price_changed (uz new_total).'
            ),
        },
    ),
)
class CompanyReservationViewSet(
    CompanyScopedMixin,
    mixins.ListModelMixin,
    mixins.RetrieveModelMixin,
    viewsets.GenericViewSet,
):
    """Rezervacije tvrtke u panelu (UC-05, UC-12). Tuđa rezervacija daje 404."""

    company_field = 'vessel__company'
    permission_classes = [IsCompanyEmployee]
    serializer_class = CompanyReservationSerializer
    queryset = reservations_with_details().select_related('customer', 'processed_by')
    http_method_names = ['get', 'post', 'head', 'options']
    filter_backends = [DjangoFilterBackend, StableOrderingFilter]
    filterset_class = CompanyReservationFilter
    ordering_fields = ['start_date', 'created_at']
    ordering = ['rental_priority', 'upcoming_start', '-start_date']

    def get_queryset(self):
        return prioritize_rentals(super().get_queryset())

    def filter_queryset(self, queryset):
        # Filteri i sortiranje vrijede samo za popis, ne za detalje i akcije.
        if self.action != 'list':
            return queryset
        return super().filter_queryset(queryset)

    @extend_schema(
        summary='Broj zahtjeva na čekanju',
        responses={200: PendingRequestCountSerializer},
        filters=False,
    )
    @action(detail=False, methods=['get'], url_path='pending-count', pagination_class=None)
    def pending_count(self, request):
        count = self.get_queryset().filter(status=Reservation.Status.REQUESTED).count()
        return Response({'count': count})

    def _data(self, reservation):
        """Ponovno učitana rezervacija (sa svim vezama) nakon promjene."""
        return CompanyReservationSerializer(self.get_queryset().get(pk=reservation.pk)).data

    def create(self, request, *args, **kwargs):
        body = CompanyReservationCreateSerializer(data=request.data)
        body.is_valid(raise_exception=True)
        data = body.validated_data
        reservation = default_service().create_for_customer(
            employee=request.user,
            customer_email=data['customer_email'],
            expected_customer_id=data['expected_customer_id'],
            vessel_id=data['vessel'],
            period=RentalPeriod(data['start_date'], data['end_date']),
            number_of_people=data['number_of_people'],
            service_ids=data['services'],
            expected_total=data['expected_total'],
            expected_offer=data['expected_offer'],
        )
        return Response(self._data(reservation), status=status.HTTP_201_CREATED)

    @extend_schema(
        summary='Potvrdi zahtjev za rezervaciju',
        request=None,
        responses={
            200: CompanyReservationSerializer,
            404: OpenApiResponse(description='Rezervacija ne postoji ili nije vaše tvrtke.'),
            409: OpenApiResponse(description='invalid_status_transition.'),
        },
    )
    @action(detail=True, methods=['post'])
    def confirm(self, request, pk=None):
        reservation = self.get_object()  # tuđa tvrtka: 404
        default_service().confirm(request.user, reservation.pk)
        return Response(self._data(reservation))

    @extend_schema(
        summary='Odbij zahtjev za rezervaciju',
        request=RejectReservationSerializer,
        responses={
            200: CompanyReservationSerializer,
            400: OpenApiResponse(description='Razlog je obavezan (polje `reason`).'),
            404: OpenApiResponse(description='Rezervacija ne postoji ili nije vaše tvrtke.'),
            409: OpenApiResponse(description='invalid_status_transition.'),
        },
    )
    @action(detail=True, methods=['post'])
    def reject(self, request, pk=None):
        reservation = self.get_object()
        body = RejectReservationSerializer(data=request.data)
        body.is_valid(raise_exception=True)
        default_service().reject(request.user, reservation.pk, body.validated_data['reason'])
        return Response(self._data(reservation))

    @extend_schema(
        summary='Otkaži rezervaciju',
        request=CancelReservationSerializer,
        responses={
            200: CompanyReservationSerializer,
            404: OpenApiResponse(description='Rezervacija ne postoji ili nije vaše tvrtke.'),
            409: OpenApiResponse(description='invalid_status_transition.'),
        },
    )
    @action(detail=True, methods=['post'])
    def cancel(self, request, pk=None):
        reservation = self.get_object()
        body = CancelReservationSerializer(data=request.data)
        body.is_valid(raise_exception=True)
        default_service().cancel(
            request.user,
            reservation.pk,
            body.validated_data['reason'],
            expected_status=body.validated_data['expected_status'],
        )
        return Response(self._data(reservation))

    @extend_schema(
        summary='Evidentiraj preuzimanje plovila',
        description=(
            'Vrijeme preuzimanja postavlja poslužitelj. Preuzimanje je moguće od početka '
            'potvrđenog najma po vremenu u Zagrebu. Prerani upis, pogrešan status i '
            'preuzimanje plovila koje još nije vraćeno daju 409, bez promjene stanja.'
        ),
        request=None,
        responses={
            200: CompanyReservationSerializer,
            401: OpenApiResponse(description='Potrebna je prijava.'),
            403: OpenApiResponse(description='Potreban je djelatnik ili vlasnik aktivne tvrtke.'),
            404: OpenApiResponse(description='Rezervacija ne postoji ili nije vaše tvrtke.'),
            409: OpenApiResponse(description='invalid_status_transition.'),
        },
    )
    @action(detail=True, methods=['post'])
    def pickup(self, request, pk=None):
        reservation = self.get_object()
        default_service().record_pickup(request.user, reservation.pk)
        return Response(self._data(reservation))

    @extend_schema(
        summary='Evidentiraj povrat plovila',
        description=(
            'Vrijeme povrata postavlja poslužitelj, a rezervacija postaje „završeni najam”. '
            'Povrat prije početka najma, bez preuzimanja, prije vremena preuzimanja ili '
            'ponovljeni povrat vraća 409, bez promjene stanja.'
        ),
        request=None,
        responses={
            200: CompanyReservationSerializer,
            401: OpenApiResponse(description='Potrebna je prijava.'),
            403: OpenApiResponse(description='Potreban je djelatnik ili vlasnik aktivne tvrtke.'),
            404: OpenApiResponse(description='Rezervacija ne postoji ili nije vaše tvrtke.'),
            409: OpenApiResponse(description='invalid_status_transition.'),
        },
    )
    @action(detail=True, methods=['post'], url_path='return', url_name='return')
    def record_return(self, request, pk=None):
        reservation = self.get_object()
        default_service().record_return(request.user, reservation.pk)
        return Response(self._data(reservation))


class ScheduleView(CompanyScopedMixin, GenericAPIView):
    company_field = 'vessel__company'
    queryset = Reservation.objects.all()
    permission_classes = [IsCompanyEmployee]
    serializer_class = ScheduleEventSerializer
    filter_backends = []
    pagination_class = None

    @extend_schema(
        summary='Raspored preuzimanja i povrata',
        description=(
            'Događaji tvrtke po datumu, od `from` do `to` uključivo (najviše 31 dan). '
            'Preuzimanje se prikazuje na početku potvrđene rezervacije, a povrat na kraju '
            'potvrđene ili završene rezervacije. Polje `vessel.home_port` prikazuje luku '
            'preuzimanja spremljenu na rezervaciji.'
        ),
        parameters=[ScheduleQuerySerializer],
        responses={
            200: ScheduleEventSerializer(many=True),
            400: OpenApiResponse(
                description='Neispravno razdoblje: najviše 31 dan, početak ne nakon kraja.'
            ),
            401: OpenApiResponse(description='Potrebna je prijava.'),
            403: OpenApiResponse(description='Potreban je djelatnik ili vlasnik aktivne tvrtke.'),
        },
    )
    def get(self, request):
        query = ScheduleQuerySerializer(data=request.query_params)
        query.is_valid(raise_exception=True)
        dates = query.validated_data
        events = schedule_events(self.get_queryset(), dates['from'], dates['to'])
        return Response(self.get_serializer(events, many=True).data)
