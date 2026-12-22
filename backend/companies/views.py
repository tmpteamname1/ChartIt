from drf_spectacular.utils import extend_schema, extend_schema_view
from rest_framework import generics, viewsets
from rest_framework.permissions import AllowAny

from accounts.permissions import IsCompanyOwner

from .mixins import CompanyScopedMixin
from .models import Company
from .serializers import CompanyProfileSerializer, CompanySerializer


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
