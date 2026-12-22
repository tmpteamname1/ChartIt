from django.db.models import Prefetch
from drf_spectacular.utils import OpenApiResponse, extend_schema
from rest_framework import mixins, status, viewsets
from rest_framework.decorators import action
from rest_framework.response import Response
from rest_framework.views import APIView

from accounts.permissions import IsCustomer

from .domain import RentalPeriod
from .models import Reservation, SelectedService
from .serializers import (
    CancelReservationSerializer,
    ReservationRequestSerializer,
    ReservationSerializer,
)
from .services import default_service


def reservations_with_details():
    """Queryset s unaprijed učitanim vezama: broj upita ne ovisi o broju rezervacija."""
    return Reservation.objects.select_related('vessel__company', 'pickup_port').prefetch_related(
        Prefetch(
            'selected_services',
            queryset=SelectedService.objects.select_related('service').order_by('id'),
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
                description='period_unavailable ili price_changed (uz polje new_total).'
            ),
        },
    )
    def post(self, request):
        body = ReservationRequestSerializer(data=request.data)
        body.is_valid(raise_exception=True)
        data = body.validated_data
        reservation = default_service().create_request(
            customer=request.user,
            vessel_id=data['vessel'],
            period=RentalPeriod(data['start_date'], data['end_date']),  # 400 uz polje
            number_of_people=data['number_of_people'],
            service_ids=data['services'],
            expected_total=data['expected_total'],
        )
        reservation = reservations_with_details().get(pk=reservation.pk)
        return Response(ReservationSerializer(reservation).data, status=status.HTTP_201_CREATED)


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
        return (
            reservations_with_details()
            .filter(customer=self.request.user)
            .order_by('-created_at', '-id')
        )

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
        default_service().cancel(request.user, reservation.pk, body.validated_data['reason'])
        return Response(ReservationSerializer(self.get_object()).data)
