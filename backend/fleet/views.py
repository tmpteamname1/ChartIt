from datetime import date

from django.db import transaction
from django.db.models import Count, Max, ProtectedError
from django.shortcuts import get_object_or_404
from django_filters.rest_framework import DjangoFilterBackend
from drf_spectacular.utils import (
    OpenApiParameter,
    OpenApiResponse,
    extend_schema,
    extend_schema_view,
)
from rest_framework import exceptions, mixins, status, viewsets
from rest_framework.decorators import action
from rest_framework.parsers import MultiPartParser
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.views import APIView

from accounts.permissions import HasActiveCompany, IsCompanyOwner, IsPlatformAdmin
from companies.mixins import CompanyScopedMixin
from config.api import DomainError

from . import services
from .filters import DiacriticInsensitiveSearchFilter, StableOrderingFilter, VesselFilter
from .models import Category, Photo, Port, Service, Vessel
from .serializers import (
    MAX_PHOTOS,
    BusyPeriodSerializer,
    CategorySerializer,
    CompanyPhotoSerializer,
    CompanyPhotoUploadSerializer,
    CompanyServiceSerializer,
    CompanyVesselCreateSerializer,
    CompanyVesselDetailSerializer,
    CompanyVesselSearchSerializer,
    CompanyVesselSerializer,
    CompanyVesselUpdateSerializer,
    PhotoOrderSerializer,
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
    filter_backends = [DjangoFilterBackend, DiacriticInsensitiveSearchFilter, StableOrderingFilter]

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
            'i nedostupnost), od danas do godinu dana unaprijed (ili do zadanog `until`, najviše '
            '5 godina unaprijed), poredan po početku i bez straničenja. `end_date` je prvi dan '
            'ponovne dostupnosti. Razdoblje koje je u tijeku zadržava stvarni početak, koji može '
            'biti u prošlosti. Susjedna se razdoblja ne spajaju. Ne sadrži status, korisnika ni '
            'razlog nedostupnosti. Neaktivno plovilo ili plovilo neaktivne tvrtke vraća 404.'
        ),
        parameters=[
            OpenApiParameter(
                name='until',
                type=str,
                required=False,
                description='Produljuje zadani raspon od 365 dana do najviše 1825 dana (GGGG-MM-DD).',
            )
        ],
        responses={
            200: BusyPeriodSerializer(many=True),
            400: OpenApiResponse(description='Neispravan datum.'),
        },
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
        until = None
        raw_until = request.query_params.get('until')
        if raw_until is not None:
            try:
                until = date.fromisoformat(raw_until)
                if until.isoformat() != raw_until:
                    raise ValueError
            except ValueError as exc:
                raise exceptions.ValidationError(
                    {'until': ['Neispravan format datuma. Očekuje se GGGG-MM-DD.']}
                ) from exc
        periods = services.busy_periods(vessel.pk, until=until)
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
        parameters=[CompanyVesselSearchSerializer],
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
            'mijenjaju i njihove izvorne vrijednosti u `expected` (ID za luku i kategoriju). '
            'Za samu promjenu statusa `expected` nije potreban. `is_active: false` uklanja plovilo iz javne ponude, a '
            '`is_active: true` ga vraća. Deaktivacija ne mijenja postojeće rezervacije, '
            'a promjena dnevne cijene ne mijenja iznos postojećih rezervacija (ADR-04). '
            '`company` se ne prima. Plovilo druge tvrtke vraća 404.'
        ),
        responses={
            200: CompanyVesselSerializer,
            409: OpenApiResponse(
                description=(
                    'Polja su promijenjena. U current su nove vrijednosti, '
                    'a u current_labels nazivi luke i kategorije ako se razlikuju.'
                )
            ),
        },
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

    @transaction.atomic
    def partial_update(self, request, *args, **kwargs):
        return super().partial_update(request, *args, **kwargs)

    def get_queryset(self):
        queryset = super().get_queryset()
        if self.action == 'list':
            params = CompanyVesselSearchSerializer(data=self.request.query_params)
            params.is_valid(raise_exception=True)
            if term := params.validated_data.get('search'):
                return queryset.filter(name__icontains=term)
        if self.action == 'partial_update':
            return queryset.select_for_update(of=('self',))
        if self.action == 'retrieve':
            return queryset.prefetch_related('photos')  # order from Photo.Meta.ordering
        return queryset

    def get_serializer_class(self):
        if self.action == 'create':
            return CompanyVesselCreateSerializer
        if self.action == 'partial_update':
            return CompanyVesselUpdateSerializer
        if self.action == 'unavailabilities':
            return UnavailabilitySerializer
        if self.action == 'retrieve':
            return CompanyVesselDetailSerializer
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
            'Vlasnik vidi aktivne i neaktivne usluge svoje tvrtke poredane po aktivnosti pa po nazivu. '
            'Cijena u eurima naplaćuje se jednom po najmu.'
        ),
    ),
    create=extend_schema(
        summary='Dodavanje usluge u cjenik',
        description=(
            'Usluga vrijedi za sva plovila tvrtke prijavljenog vlasnika. '
            'Obvezni su naziv i nenegativna cijena. Nova je usluga zadano aktivna. '
            'Nakon usporedbe istoimenih usluga pošaljite matches u reviewed_services.'
        ),
        responses={
            201: CompanyServiceSerializer,
            409: OpenApiResponse(description='Istoimene usluge u polju matches.'),
        },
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
    queryset = Service.objects.order_by('-is_active', 'name', 'id')
    serializer_class = CompanyServiceSerializer
    permission_classes = [IsCompanyOwner]
    http_method_names = ['get', 'post', 'patch', 'head', 'options']
    filter_backends = []


# Najveća vrijednost stupca Photo.sort_order (PostgreSQL smallint).
MAX_SORT_ORDER = 32767


def _own_vessels(request):
    # Bez filtra is_active: fotografije se uređuju i za neaktivno plovilo.
    # Plovilo druge tvrtke ne postoji u ovom querysetu, pa daje 404 (ADR-02).
    return Vessel.objects.filter(company=request.user.company)


def _compact(photos):
    """Preslikava redoslijed u 0..n-1 (relativni redoslijed ostaje); piše samo promijenjene retke."""
    changed = []
    for position, photo in enumerate(photos):
        if photo.sort_order != position:
            photo.sort_order = position
            changed.append(photo)
    if changed:
        Photo.objects.bulk_update(changed, ['sort_order'])


def _delete_stored_files(photo):
    """Briše datoteke koje je Photo.save() već zapisao u storage, a redak nije nastao."""
    for field in (photo.image, photo.thumbnail):
        if field and field._committed:  # _committed: datoteka je stvarno u storageu
            field.delete(save=False)


class _CompanyPhotoView(APIView):
    permission_classes = [IsCompanyOwner, HasActiveCompany]


class VesselPhotoUploadView(_CompanyPhotoView):
    parser_classes = [MultiPartParser]

    @extend_schema(
        summary='Prenesi fotografiju plovila',
        request={'multipart/form-data': CompanyPhotoUploadSerializer},
        responses={
            201: CompanyPhotoSerializer,
            400: OpenApiResponse(
                description='Neispravna ili oštećena slika, nedopušten format ili više od 10 fotografija.'
            ),
            404: OpenApiResponse(description='Plovilo ne postoji ili nije vaše.'),
        },
    )
    def post(self, request, id):
        get_object_or_404(_own_vessels(request), pk=id)  # 404 prije validacije
        body = CompanyPhotoUploadSerializer(data=request.data)
        body.is_valid(raise_exception=True)

        photo = None
        try:
            with transaction.atomic():
                # Zaključani redak plovila: dva istodobna prijenosa ne mogu prijeći
                # granicu od 10 ni dobiti isti sort_order.
                vessel = get_object_or_404(_own_vessels(request).select_for_update(), pk=id)
                if vessel.photos.count() >= MAX_PHOTOS:
                    raise exceptions.ValidationError(
                        {'image': [f'Plovilo može imati najviše {MAX_PHOTOS} fotografija.']}
                    )
                last = vessel.photos.aggregate(last=Max('sort_order'))['last']
                position = 0 if last is None else last + 1
                if last == MAX_SORT_ORDER:
                    # Stupac ne prima veći broj (npr. unos u adminu), pa preslagujemo na 0..n-1.
                    photos = list(vessel.photos.all())
                    _compact(photos)
                    position = len(photos)
                photo = Photo(
                    vessel=vessel,
                    image=body.validated_data['image'],
                    sort_order=position,
                )
                photo.save()  # zapisuje original i minijaturu u storage, pa INSERT
        except Exception:
            # Ako transakcija padne nakon zapisa u storage, datoteke ne smiju ostati bez retka.
            if photo is not None:
                _delete_stored_files(photo)
            raise
        return Response(
            CompanyPhotoSerializer(photo, context={'request': request}).data,
            status=status.HTTP_201_CREATED,
        )


class VesselPhotoDetailView(_CompanyPhotoView):
    @extend_schema(
        summary='Obriši fotografiju plovila',
        responses={
            204: None,
            404: OpenApiResponse(description='Plovilo ili fotografija ne postoje ili nisu vaši.'),
        },
    )
    def delete(self, request, id, photo_id):
        with transaction.atomic():
            # Isti redak se zaključava kao pri prijenosu i promjeni redoslijeda, pa se
            # brisanje i promjena redoslijeda međusobno isključuju.
            vessel = get_object_or_404(_own_vessels(request).select_for_update(), pk=id)
            photo = get_object_or_404(vessel.photos.all(), pk=photo_id)
            photo.delete()  # signal post_delete briše original i minijaturu
            # Bez praznina, pa sort_order ne raste bez granice (max + 1 pri prijenosu).
            _compact(list(vessel.photos.all()))
        return Response(status=status.HTTP_204_NO_CONTENT)


class VesselPhotoOrderView(_CompanyPhotoView):
    @extend_schema(
        summary='Postavi redoslijed fotografija plovila',
        request=PhotoOrderSerializer,
        responses={
            200: CompanyPhotoSerializer(many=True),
            400: OpenApiResponse(description='Popis ne sadrži točno sve fotografije plovila.'),
            404: OpenApiResponse(description='Plovilo ne postoji ili nije vaše.'),
        },
    )
    def put(self, request, id):
        get_object_or_404(_own_vessels(request), pk=id)  # 404 prije validacije
        body = PhotoOrderSerializer(data=request.data)
        body.is_valid(raise_exception=True)
        ids = body.validated_data['ids']
        with transaction.atomic():
            vessel = get_object_or_404(_own_vessels(request).select_for_update(), pk=id)
            photos = {photo.pk: photo for photo in vessel.photos.all()}
            if len(ids) != len(set(ids)) or set(ids) != set(photos):
                raise exceptions.ValidationError(
                    {'ids': ['Popis mora sadržavati sve fotografije plovila, svaku točno jednom.']}
                )
            ordered = []
            for position, photo_id in enumerate(ids):
                photos[photo_id].sort_order = position
                ordered.append(photos[photo_id])
            Photo.objects.bulk_update(ordered, ['sort_order'])
        return Response(
            CompanyPhotoSerializer(ordered, many=True, context={'request': request}).data
        )
