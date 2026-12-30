from django.contrib.auth import login, logout
from django.db import transaction
from django.views.decorators.csrf import ensure_csrf_cookie
from django_filters.rest_framework import DjangoFilterBackend
from drf_spectacular.utils import (
    OpenApiResponse,
    extend_schema,
    extend_schema_view,
    inline_serializer,
)
from rest_framework import mixins, serializers, status, viewsets
from rest_framework.decorators import api_view, permission_classes
from rest_framework.exceptions import PermissionDenied
from rest_framework.filters import SearchFilter
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response

from companies.mixins import CompanyScopedMixin

from .models import User
from .permissions import IsCompanyOwner, IsPlatformAdmin
from .seed import TEST_USERS
from .serializers import (
    CompanyEmployeeCreateSerializer,
    CompanyEmployeeSerializer,
    CompanyEmployeeUpdateSerializer,
    PlatformUserSerializer,
    PlatformUserUpdateSerializer,
)


class TestUserSerializer(serializers.ModelSerializer):
    name = serializers.CharField(source='get_full_name')
    company_name = serializers.CharField(source='company.name', read_only=True, allow_null=True)

    class Meta:
        model = User
        fields = ['username', 'name', 'role', 'company_name']


# Only reachable when ENABLE_TEST_LOGIN is on (config/urls.py, docs 4.7).
@extend_schema(
    summary='Testna prijava bez OAuth-a (samo lokalni razvoj)',
    methods=['GET'],
    responses=TestUserSerializer(many=True),
)
@extend_schema(
    methods=['POST'],
    request=inline_serializer('TestLogin', {'username': serializers.CharField()}),
    responses=TestUserSerializer,
)
@api_view(['GET', 'HEAD', 'POST'])
@permission_classes([AllowAny])
def test_login(request):
    """GET lists the seeded test users, HEAD returns only headers, and POST logs one in."""
    # Only users from the seed list, so a real account can never be logged in this way.
    test_users = (
        User.objects.select_related('company')
        .filter(username__in=TEST_USERS, is_active=True)
        .order_by('username')
    )
    if request.method in ('GET', 'HEAD'):
        return Response(TestUserSerializer(test_users, many=True).data)

    user = test_users.filter(username=request.data.get('username')).first()
    if user is None:
        raise serializers.ValidationError(
            {'username': ['Nepoznat testni korisnik. Pokrenite python manage.py seed_test_users.']}
        )
    login(request, user, backend='django.contrib.auth.backends.ModelBackend')
    return Response(TestUserSerializer(user).data)


class CurrentUserSerializer(serializers.ModelSerializer):
    company_id = serializers.IntegerField(read_only=True, allow_null=True)
    company_name = serializers.CharField(source='company.name', read_only=True, allow_null=True)

    class Meta:
        model = User
        fields = ['id', 'first_name', 'last_name', 'email', 'role', 'company_id', 'company_name']


# Also sets the CSRF cookie, even on 401: the React app sends it with the Google login form
# (#47). In local development Vite serves index.html, so spa_index never sets it.
@ensure_csrf_cookie
@extend_schema(summary='Prijavljeni korisnik', responses=CurrentUserSerializer)
@api_view(['GET'])
@permission_classes([IsAuthenticated])
def me(request):
    """Not logged in: 401 (config.authentication.SessionAuthentication)."""
    return Response(CurrentUserSerializer(request.user).data)


@extend_schema(summary='Odjava', request=None, responses={204: None})
@api_view(['POST'])
@permission_classes([AllowAny])
def logout_view(request):
    logout(request)  # flushes the session
    return Response(status=status.HTTP_204_NO_CONTENT)


@extend_schema_view(
    list=extend_schema(
        summary='Popis korisničkih računa',
        description=(
            'Administrator pretražuje račune po imenu, prezimenu ili adresi e-pošte. '
            'Popis obuhvaća sve tvrtke i može se filtrirati po ulozi, aktivnosti računa i tvrtki.'
        ),
    ),
    partial_update=extend_schema(
        summary='Promjena uloge ili aktivnosti korisničkog računa',
        description=(
            'Administrator može mijenjati ulogu samo između KORISNIK i ADMINISTRATOR, '
            'a promocija u ADMINISTRATOR odbija se dok korisnik ima aktivne rezervacije '
            'ili zahtjeve na čekanju (REQUESTED/CONFIRMED). '
            'Aktivacija i deaktivacija računa čuvaju pripadnost tvrtki; deaktivacija '
            'jedinog vlasnika tvrtke je dopuštena (tvrtka ostaje bez aktivnog vlasnika '
            'dok administrator ne dodijeli novog ili deaktivira tvrtku). '
            'Deaktivacija od strane administratora ima prednost: vlasnik tvrtke ne može '
            'ponovno aktivirati djelatnika kojeg je deaktivirao administrator. '
            'Administrator ne može promijeniti vlastitu ulogu, deaktivirati vlastiti račun '
            'ni ostaviti platformu bez barem jednog aktivnog administratora. '
            'Promjene vrijede od sljedećeg zahtjeva.'
        ),
        responses={
            200: PlatformUserSerializer,
            409: OpenApiResponse(description='Uloga računa u međuvremenu se promijenila.'),
        },
    ),
)
class PlatformUserViewSet(mixins.ListModelMixin, mixins.UpdateModelMixin, viewsets.GenericViewSet):
    queryset = User.objects.select_related('company').order_by('last_name', 'first_name', 'id')
    serializer_class = PlatformUserSerializer
    permission_classes = [IsPlatformAdmin]
    http_method_names = ['get', 'patch', 'head', 'options']
    filter_backends = [DjangoFilterBackend, SearchFilter]
    filterset_fields = ['role', 'is_active', 'company']
    search_fields = ['first_name', 'last_name', 'email']

    def get_queryset(self):
        queryset = super().get_queryset()
        if self.action == 'partial_update' and not getattr(self, 'swagger_fake_view', False):
            # Lock only the user, not the nullable company join.
            return queryset.select_for_update(of=('self',))
        return queryset

    def partial_update(self, request, *args, **kwargs):
        with transaction.atomic():
            active_admin_ids = set(
                User.objects.filter(role=User.Role.ADMINISTRATOR, is_active=True)
                .order_by('pk')
                .select_for_update()
                .values_list('pk', flat=True)
            )
            if request.user.pk not in active_admin_ids:
                raise PermissionDenied()
            return super().partial_update(request, *args, **kwargs)

    def get_serializer_class(self):
        if self.action == 'partial_update':
            return PlatformUserUpdateSerializer
        return PlatformUserSerializer


@extend_schema_view(
    list=extend_schema(
        summary='Popis djelatnika tvrtke',
        description=(
            'Svi djelatnici tvrtke prijavljenog vlasnika (uloga DJELATNIK), aktivni i '
            'neaktivni, poredani po prezimenu sa straničenjem i pretragom po imenu, prezimenu i e-pošti. Vlasnik se ne prikazuje. '
            'Zahtijeva ulogu vlasnika i aktivnu tvrtku.'
        ),
    ),
    create=extend_schema(
        summary='Dodavanje djelatnika tvrtke',
        description=(
            'Pronalazi aktivan račun s navedenom adresom e-pošte bez razlike u velikim i '
            'malim slovima. Ako je račun u ulozi KORISNIK, dodjeljuje mu ulogu DJELATNIK '
            'i tvrtku prijavljenog vlasnika (UC-08).'
        ),
        responses={201: CompanyEmployeeSerializer},
    ),
    partial_update=extend_schema(
        summary='Izmjena ili deaktivacija djelatnika tvrtke',
        description=(
            'Djelomična izmjena imena, prezimena i statusa aktivnosti djelatnika vlastite '
            'tvrtke. Adresa e-pošte i uloga nisu za pisanje. Deaktiviran djelatnik ostaje '
            'povezan s tvrtkom i gubi pristup panelu. Djelatnika kojeg je deaktivirao '
            'administrator platforme vlasnik ne može ponovno aktivirati (može samo '
            'administrator platforme). Djelatnik druge tvrtke i sam vlasnik vraćaju 404.'
        ),
        responses={200: CompanyEmployeeSerializer},
    ),
)
class CompanyEmployeeViewSet(
    CompanyScopedMixin,
    mixins.ListModelMixin,
    mixins.CreateModelMixin,
    mixins.UpdateModelMixin,
    viewsets.GenericViewSet,
):
    queryset = User.objects.filter(role=User.Role.DJELATNIK).order_by(
        'last_name', 'first_name', 'id'
    )
    serializer_class = CompanyEmployeeSerializer
    permission_classes = [IsCompanyOwner]
    # Only partial updates: PUT and DELETE return 405 (employees are deactivated, not deleted).
    http_method_names = ['get', 'post', 'patch', 'head', 'options']
    filter_backends = [SearchFilter]
    search_fields = ['first_name', 'last_name', 'email']

    def filter_queryset(self, queryset):
        return super().filter_queryset(queryset) if self.action == 'list' else queryset

    def get_queryset(self):
        queryset = super().get_queryset()
        if self.action == 'partial_update' and not getattr(self, 'swagger_fake_view', False):
            return queryset.select_for_update()
        return queryset

    def partial_update(self, request, *args, **kwargs):
        with transaction.atomic():
            return super().partial_update(request, *args, **kwargs)

    def get_serializer_class(self):
        if self.action == 'create':
            return CompanyEmployeeCreateSerializer
        if self.action == 'partial_update':
            return CompanyEmployeeUpdateSerializer
        return CompanyEmployeeSerializer
