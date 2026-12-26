from django.db import transaction
from django.db.models import Count, ProtectedError
from django_filters.rest_framework import DjangoFilterBackend
from drf_spectacular.utils import OpenApiResponse, extend_schema, extend_schema_view
from rest_framework import mixins, status, viewsets
from rest_framework.decorators import action
from rest_framework.filters import SearchFilter
from rest_framework.permissions import AllowAny
from rest_framework.response import Response

from accounts.permissions import IsCompanyOwner, IsPlatformAdmin
from companies.mixins import CompanyScopedMixin
from config.api import DomainError

from . import services
from .filters import StableOrderingFilter, VesselFilter
from .models import Category, Port, Service, Vessel
from .serializers import (
    BusyPeriodSerializer,
    CategorySerializer,
    CompanyServiceSerializer,
    CompanyVesselCreateSerializer,
    CompanyVesselSerializer,
    CompanyVesselUpdateSerializer,
    PlatformCategorySerializer,
    PlatformPortSerializer,
    PortSerializer,
    PublicServiceSerializer,
    UnavailabilitySerializer,
    VesselDetailSerializer,
    VesselListSerializer,
)


@extend_schema_view(
    list=extend_schema(summary='Popis kategorija plovila'),
    retrieve=extend_schema(summary='Detalji kategorije plovila'),
)
class CategoryViewSet(viewsets.ReadOnlyModelViewSet):
    queryset = Category.objects.all()
    serializer_class = CategorySerializer
    permission_classes = [AllowAny]
    pagination_class = None


@extend_schema_view(
    list=extend_schema(summary='Popis luka'),
    retrieve=extend_schema(summary='Detalji luke'),
)
class PortViewSet(viewsets.ReadOnlyModelViewSet):
    queryset = Port.objects.all()
    serializer_class = PortSerializer
    permission_classes = [AllowAny]
    pagination_class = None


class PlatformCatalogViewSet(viewsets.ModelViewSet):
    """Zajednički šifrarnik svih tvrtki. Dostupno samo administratoru platforme."""

    permission_classes = [IsPlatformAdmin]
    http_method_names = ['get', 'post', 'patch', 'delete', 'head', 'options']
    pagination_class = None
    filter_backends = []

    def get_queryset(self):
        queryset = super().get_queryset()
        if self.action in ('partial_update', 'destroy'):
            # Serialize edits and deletion, including Django's PROTECT check.
            return queryset.select_for_update()
        return queryset.annotate(vessel_count=Count('vessels')).order_by('name')

    @transaction.atomic
    def partial_update(self, request, *args, **kwargs):
        return super().partial_update(request, *args, **kwargs)

    @transaction.atomic
    @extend_schema(
        responses={
            204: None,
            400: OpenApiResponse(
                description=(
                    '`in_use` — zapis koristi barem jedno plovilo. '
                    'Klijent prikazuje poruku iz `detail`. Polje `errors` je `null`.'
                )
            ),
        },
    )
    def destroy(self, request, *args, **kwargs):
        try:
            return super().destroy(request, *args, **kwargs)
        except ProtectedError as exc:
            count = len(exc.protected_objects)
            noun = 'plovilo' if count % 10 == 1 and count % 100 != 11 else 'plovila'
            raise DomainError(
                f'{self.object_label} koristi {count} {noun} pa se ne može obrisati.',
                'in_use',
                status_code=status.HTTP_400_BAD_REQUEST,
            ) from exc


@extend_schema_view(
    list=extend_schema(summary='Popis kategorija s brojem plovila'),
    retrieve=extend_schema(summary='Detalji kategorije s brojem plovila'),
    create=extend_schema(summary='Dodavanje kategorije plovila'),
    partial_update=extend_schema(summary='Izmjena naziva kategorije plovila'),
    destroy=extend_schema(summary='Brisanje nekorištene kategorije plovila'),
)
class PlatformCategoryViewSet(PlatformCatalogViewSet):
    queryset = Category.objects.all()
    serializer_class = PlatformCategorySerializer
    object_label = 'Kategoriju'


@extend_schema_view(
    list=extend_schema(summary='Popis luka s brojem plovila'),
    retrieve=extend_schema(summary='Detalji luke s brojem plovila'),
    create=extend_schema(summary='Dodavanje luke'),
    partial_update=extend_schema(summary='Izmjena naziva ili koordinata luke'),
    destroy=extend_schema(summary='Brisanje nekorištene luke'),
)
class PlatformPortViewSet(PlatformCatalogViewSet):
    queryset = Port.objects.all()
    serializer_class = PlatformPortSerializer
    object_label = 'Luku'


@extend_schema_view(
    list=extend_schema(
        summary='Popis plovila',
        description=(
            'Javni popis aktivnih plovila aktivnih tvrtki za početnu stranicu i pretragu. '
            'Podržava filtre, pretragu po nazivu (`search`), sortiranje (`ordering`) i straničenje. '
            'Uz `start_date` i `end_date` izostavlja plovila s aktivnom rezervacijom ili '
            'nedostupnošću koja se preklapa s [start_date, end_date). Samo jedan od ta dva '
            'parametra ili `start_date` koji nije prije `end_date` vraća 400.'
        ),
    ),
    retrieve=extend_schema(
        summary='Detalji plovila',
        description=(
            'Javni endpoint s punim podacima za stranicu plovila: opis, oprema, godina '
            'izgradnje, sve fotografije (poredane po `sort_order`), matična luka s '
            'koordinatama za kartu i kontakt tvrtke. Neaktivno plovilo ili plovilo '
            'neaktivne tvrtke vraća 404, kao da ne postoji.'
        ),
    ),
)
class VesselViewSet(mixins.ListModelMixin, mixins.RetrieveModelMixin, viewsets.GenericViewSet):
    queryset = (
        Vessel.objects.filter(is_active=True, company__is_active=True)
        .select_related('company', 'category', 'home_port')
        .prefetch_related('photos')
    )
    serializer_class = VesselListSerializer
    permission_classes = [AllowAny]
    filterset_class = VesselFilter
    search_fields = ['name']
    ordering_fields = ['daily_price', 'length_m', 'name']
    ordering = ['name', 'id']  # id kao drugi ključ da straničenje bude stabilno
    filter_backends = [DjangoFilterBackend, SearchFilter, StableOrderingFilter]

    def get_queryset(self):
        if self.action in ('services', 'busy_periods'):
            # Only the vessel's existence and company are needed, not the card's relations.
            return Vessel.objects.filter(is_active=True, company__is_active=True)
        return super().get_queryset()

    def get_serializer_class(self):
        if self.action == 'retrieve':
            return VesselDetailSerializer
        if self.action == 'services':
            return PublicServiceSerializer
        if self.action == 'busy_periods':
            return BusyPeriodSerializer
        return VesselListSerializer

    def filter_queryset(self, queryset):
        # Filteri, pretraga i sortiranje vrijede samo za popis; inače bi
        # /api/vessels/5/?port=abc vraćao 400, a ?port=2 bi dao 404.
        if self.action != 'list':
            return queryset
        return super().filter_queryset(queryset)

    @extend_schema(
        summary='Zauzeta razdoblja plovila',
        description=(
            'Javni popis razdoblja u kojima je plovilo zauzeto (zahtjevi, potvrđene rezervacije '
            'i nedostupnost), od danas do godinu dana unaprijed, poredan po početku i bez '
            'straničenja. `end_date` je prvi dan ponovne dostupnosti. Razdoblje koje je u tijeku '
            'zadržava stvarni početak, koji može biti u prošlosti. Susjedna se razdoblja ne '
            'spajaju. Ne sadrži status, korisnika ni razlog nedostupnosti. '
            'Neaktivno plovilo ili plovilo neaktivne tvrtke vraća 404.'
        ),
        responses={200: BusyPeriodSerializer(many=True)},
    )
    @action(
        detail=True,
        methods=['get'],
        url_path='busy-periods',
        filter_backends=[],
        pagination_class=None,
    )
    def busy_periods(self, request, pk=None):
        vessel = self.get_object()
        periods = services.busy_periods(vessel.pk)
        return Response(self.get_serializer(periods, many=True).data)

    @extend_schema(
        summary='Aktivne dodatne usluge plovila',
        description=(
            'Javni popis aktivnih dodatnih usluga tvrtke kojoj plovilo pripada, bez straničenja. '
            'Neaktivno plovilo ili plovilo neaktivne tvrtke vraća 404.'
        ),
        responses={200: PublicServiceSerializer(many=True)},
    )
    @action(
        detail=True,
        methods=['get'],
        url_path='services',
        filter_backends=[],
        pagination_class=None,
    )
    def services(self, request, pk=None):
        vessel = self.get_object()
        active_services = Service.objects.filter(
            company_id=vessel.company_id, is_active=True
        ).order_by('name', 'id')
        return Response(self.get_serializer(active_services, many=True).data)


@extend_schema_view(
    list=extend_schema(
        summary='Popis plovila tvrtke',
        description=(
            'Sva plovila tvrtke prijavljenog vlasnika, aktivna i neaktivna (ekran Flota). '
            'Zahtijeva ulogu vlasnika i aktivnu tvrtku.'
        ),
    ),
    retrieve=extend_schema(
        summary='Detalji plovila tvrtke',
        description=(
            'Plovilo tvrtke prijavljenog vlasnika. Plovilo druge tvrtke vraća 404, '
            'kao da ne postoji.'
        ),
    ),
    create=extend_schema(
        summary='Stvaranje plovila',
        description=(
            'Vlasnik dodaje novo aktivno plovilo svojoj tvrtki. Tvrtka se uzima iz '
            'prijavljenog korisnika, a `company` u tijelu zahtjeva se zanemaruje.'
        ),
        responses={201: CompanyVesselSerializer},
    ),
    partial_update=extend_schema(
        summary='Izmjena i deaktivacija plovila',
        description=(
            'Vlasnik djelomično mijenja plovilo svoje tvrtke: šalju se samo polja koja se '
            'mijenjaju. `is_active: false` uklanja plovilo iz javne ponude, a '
            '`is_active: true` ga vraća. Deaktivacija ne mijenja postojeće rezervacije, '
            'a promjena dnevne cijene ne mijenja iznos postojećih rezervacija (ADR-04). '
            '`company` se ne prima. Plovilo druge tvrtke vraća 404.'
        ),
        responses={200: CompanyVesselSerializer},
    ),
)
class CompanyVesselViewSet(
    CompanyScopedMixin,
    mixins.ListModelMixin,
    mixins.CreateModelMixin,
    mixins.RetrieveModelMixin,
    mixins.UpdateModelMixin,
    viewsets.GenericViewSet,
):
    queryset = Vessel.objects.select_related('category', 'home_port')
    serializer_class = CompanyVesselSerializer
    permission_classes = [IsCompanyOwner]
    # Only partial updates: PUT and DELETE return 405 (vessels are deactivated, not deleted).
    http_method_names = ['get', 'post', 'patch', 'head', 'options']
    filter_backends = [StableOrderingFilter]
    ordering_fields = ['name']
    ordering = ['name', 'id']

    def get_serializer_class(self):
        if self.action == 'create':
            return CompanyVesselCreateSerializer
        if self.action == 'partial_update':
            return CompanyVesselUpdateSerializer
        if self.action == 'unavailabilities':
            return UnavailabilitySerializer
        return CompanyVesselSerializer

    @extend_schema(
        methods=['GET'],
        summary='Razdoblja nedostupnosti plovila',
        description=(
            'Sva razdoblja nedostupnosti plovila tvrtke prijavljenog vlasnika, poredana po '
            'početku, bez straničenja. Razdoblje je poluotvoreni interval: `end_date` je prvi '
            'dan ponovne dostupnosti. Plovilo druge tvrtke vraća 404.'
        ),
        responses={200: UnavailabilitySerializer(many=True)},
    )
    @extend_schema(
        methods=['POST'],
        summary='Unos razdoblja nedostupnosti',
        description=(
            'Vlasnik unosi razdoblje u kojem se plovilo ne može iznajmiti (UC-09). Unos se '
            'izvodi pod zaključanim retkom plovila, kao spremanje rezervacije (ADR-03). '
            'Preklapanje sa zahtjevom ili potvrđenom rezervacijom vraća 409 '
            '`period_unavailable` s poljem `reservation` (`id`, `start_date`, `end_date`), a '
            'preklapanje s postojećom nedostupnošću 400 uz polje `start_date`. Dodir na '
            'granici (kraj jednog razdoblja jednak je početku drugog) je dopušten.'
        ),
        request=UnavailabilitySerializer,
        responses={
            201: UnavailabilitySerializer,
            409: OpenApiResponse(description='Razdoblje se preklapa s aktivnom rezervacijom.'),
        },
    )
    @action(
        detail=True,
        methods=['get', 'post'],
        url_path='unavailabilities',
        filter_backends=[],
        pagination_class=None,
    )
    def unavailabilities(self, request, pk=None):
        vessel = self.get_object()  # another company's vessel is a 404 (ADR-02)
        # DRF routes HEAD to this action too, so only POST may reach the write below.
        if request.method in ('GET', 'HEAD'):
            serializer = self.get_serializer(vessel.unavailabilities.all(), many=True)
            return Response(serializer.data)

        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        unavailability = services.add_unavailability(
            company_id=vessel.company_id, vessel_id=vessel.pk, **serializer.validated_data
        )
        return Response(self.get_serializer(unavailability).data, status=status.HTTP_201_CREATED)


@extend_schema_view(
    list=extend_schema(
        summary='Cjenik dodatnih usluga tvrtke',
        description=(
            'Vlasnik vidi aktivne i neaktivne usluge svoje tvrtke poredane po nazivu. '
            'Cijena u eurima naplaćuje se jednom po najmu.'
        ),
    ),
    create=extend_schema(
        summary='Dodavanje usluge u cjenik',
        description=(
            'Usluga vrijedi za sva plovila tvrtke prijavljenog vlasnika. '
            'Obvezni su naziv i nenegativna cijena. Nova je usluga zadano aktivna.'
        ),
    ),
    partial_update=extend_schema(
        summary='Izmjena cijene, podataka ili aktivnosti usluge',
        description=(
            'Vlasnik šalje samo polja koja mijenja. Za deaktivaciju šalje `is_active: false`. '
            'Promjena cijene ne utječe na postojeće rezervacije. '
            'Za uslugu druge tvrtke odgovor je 404.'
        ),
    ),
)
class CompanyServiceViewSet(
    CompanyScopedMixin,
    mixins.ListModelMixin,
    mixins.CreateModelMixin,
    mixins.UpdateModelMixin,
    viewsets.GenericViewSet,
):
    queryset = Service.objects.order_by('name', 'id')
    serializer_class = CompanyServiceSerializer
    permission_classes = [IsCompanyOwner]
    http_method_names = ['get', 'post', 'patch', 'head', 'options']
    filter_backends = []
