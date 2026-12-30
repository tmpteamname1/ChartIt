from django.db.models import Exists, OuterRef, Prefetch
from django_filters.rest_framework import DjangoFilterBackend
from drf_spectacular.utils import (
    OpenApiParameter,
    OpenApiResponse,
    extend_schema,
    extend_schema_view,
)
from rest_framework import generics, mixins, viewsets
from rest_framework.decorators import action
from rest_framework.filters import SearchFilter
from rest_framework.permissions import AllowAny
from rest_framework.response import Response

from accounts.models import User
from accounts.permissions import IsCompanyOwner, IsPlatformAdmin

from . import services
from .mixins import CompanyScopedMixin
from .models import Company
from .serializers import (
    AssignOwnerSerializer,
    CompanyDeactivationSerializer,
    CompanyProfileSerializer,
    CompanySerializer,
    DeactivationInputSerializer,
    PlatformCompanyDetailSerializer,
    PlatformCompanySerializer,
)


@extend_schema_view(
    list=extend_schema(summary='Popis aktivnih tvrtki'),
    retrieve=extend_schema(summary='Detalji aktivne tvrtke'),
)
class CompanyViewSet(viewsets.ReadOnlyModelViewSet):
    queryset = Company.objects.filter(is_active=True)
    serializer_class = CompanySerializer
    permission_classes = [AllowAny]


@extend_schema_view(
    get=extend_schema(
        summary='Podaci tvrtke prijavljenog vlasnika',
        description='Vraća naziv, OIB i kontaktne podatke aktivne tvrtke iz sesije vlasnika.',
    ),
    patch=extend_schema(
        summary='Izmjena kontaktnih podataka vlastite tvrtke',
        description=(
            'Vlasnik može promijeniti adresu, e-poštu i telefon. Naziv i OIB su samo za čitanje.'
        ),
    ),
)
class CompanyProfileView(CompanyScopedMixin, generics.RetrieveUpdateAPIView):
    serializer_class = CompanyProfileSerializer
    permission_classes = [IsCompanyOwner]
    http_method_names = ['get', 'patch', 'head', 'options']

    def get_object(self):
        # The profile is the company itself, already loaded by HasActiveCompany.
        company = self._user_company()
        self.check_object_permissions(self.request, company)
        return company


@extend_schema_view(
    list=extend_schema(
        summary='Popis svih tvrtki (pretraga po nazivu ili OIB-u)',
        parameters=[
            OpenApiParameter(
                'without_owner', bool, description='Samo tvrtke bez aktivnog vlasnika.'
            )
        ],
    ),
    create=extend_schema(summary='Stvaranje tvrtke bez vlasnika'),
    retrieve=extend_schema(
        summary='Detalji tvrtke s brojem zahtjeva na čekanju i budućih potvrđenih rezervacija'
    ),
    partial_update=extend_schema(summary='Izmjena podataka tvrtke'),
)
class PlatformCompanyViewSet(
    mixins.ListModelMixin,
    mixins.CreateModelMixin,
    mixins.RetrieveModelMixin,
    mixins.UpdateModelMixin,
    viewsets.GenericViewSet,
):
    queryset = Company.objects.order_by('name', 'id')
    permission_classes = [IsPlatformAdmin]
    # No PUT and no DELETE: companies are deactivated, not deleted.
    http_method_names = ['get', 'post', 'patch', 'head', 'options']
    filter_backends = [DjangoFilterBackend, SearchFilter]
    filterset_fields = ['is_active']
    search_fields = ['name', 'oib']

    def get_queryset(self):
        queryset = super().get_queryset()
        if self.action == 'list':
            owners = User.objects.filter(role=User.Role.VLASNIK, is_active=True)
            if self.request.query_params.get('without_owner') == 'true':
                queryset = queryset.filter(~Exists(owners.filter(company_id=OuterRef('pk'))))
            return queryset.prefetch_related(
                Prefetch('employees', queryset=owners, to_attr='active_owners')
            )
        return queryset

    def get_serializer_class(self):
        if self.action in ('retrieve', 'partial_update'):
            return PlatformCompanyDetailSerializer
        return PlatformCompanySerializer

    def filter_queryset(self, queryset):
        # Filters belong to the list; ?search= must not turn a detail into a 404.
        return super().filter_queryset(queryset) if self.action == 'list' else queryset

    @extend_schema(
        summary='Dodjela ili zamjena vlasnika tvrtke',
        request=AssignOwnerSerializer,
        responses={
            200: PlatformCompanySerializer,
            400: OpenApiResponse(description='Račun ne može biti vlasnik (polje email).'),
            409: OpenApiResponse(
                description='Vlasnik već postoji ili se promijenio. Za zamjenu pošaljite replace i expected_owner_id trenutačnog vlasnika.'
            ),
        },
    )
    @action(detail=True, methods=['post'])
    def owner(self, request, pk=None):
        company = self.get_object()
        body = AssignOwnerSerializer(data=request.data)
        body.is_valid(raise_exception=True)
        company = services.assign_owner(company.pk, **body.validated_data)
        return Response(self.get_serializer(company).data)

    @extend_schema(
        summary='Deaktivacija tvrtke i odbijanje zahtjeva na čekanju',
        request=DeactivationInputSerializer,
        responses={
            200: CompanyDeactivationSerializer,
            409: OpenApiResponse(description='Broj zahtjeva na čekanju se promijenio.'),
        },
    )
    @action(detail=True, methods=['post'])
    def deactivate(self, request, pk=None):
        company = self.get_object()
        body = DeactivationInputSerializer(data=request.data)
        body.is_valid(raise_exception=True)
        rejected = services.deactivate_company(request.user, company.pk, **body.validated_data)
        company.refresh_from_db()
        company.rejected_requests_count = rejected
        return Response(CompanyDeactivationSerializer(company).data)

    @extend_schema(
        summary='Ponovna aktivacija tvrtke',
        request=None,
        responses={200: PlatformCompanySerializer},
    )
    @action(detail=True, methods=['post'])
    def activate(self, request, pk=None):
        company = self.get_object()
        services.activate_company(company.pk)
        company.refresh_from_db()
        return Response(self.get_serializer(company).data)
