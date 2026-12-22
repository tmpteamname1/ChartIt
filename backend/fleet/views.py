from django_filters.rest_framework import DjangoFilterBackend
from drf_spectacular.utils import OpenApiResponse, extend_schema, extend_schema_view
from rest_framework import mixins, status, viewsets
from rest_framework.decorators import action
from rest_framework.filters import SearchFilter
from rest_framework.permissions import AllowAny
from rest_framework.response import Response

from accounts.permissions import IsCompanyOwner
from companies.mixins import CompanyScopedMixin

from . import services
from .filters import StableOrderingFilter, VesselFilter
from .models import Category, Port, Vessel
from .serializers import (
    CategorySerializer,
    CompanyVesselCreateSerializer,
    CompanyVesselSerializer,
    CompanyVesselUpdateSerializer,
    PortSerializer,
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


@extend_schema_view(
    list=extend_schema(
        summary='Popis plovila',
        description=(
            'Javni popis aktivnih plovila aktivnih tvrtki za početnu stranicu i pretragu. '
            'Podržava filtre, pretragu po nazivu (`search`), sortiranje (`ordering`) i straničenje.'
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

    def get_serializer_class(self):
        if self.action == 'retrieve':
            return VesselDetailSerializer
        return VesselListSerializer

    def filter_queryset(self, queryset):
        # Filteri, pretraga i sortiranje vrijede samo za popis; inače bi
        # /api/vessels/5/?port=abc vraćao 400, a ?port=2 bi dao 404.
        if self.action != 'list':
            return queryset
        return super().filter_queryset(queryset)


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
