from django.urls import path
from rest_framework.routers import SimpleRouter

from .views import MyReservationViewSet, ReservationRequestView

router = SimpleRouter()
router.register('my-reservations', MyReservationViewSet, basename='my-reservation')

urlpatterns = [
    path('reservation-requests/', ReservationRequestView.as_view(), name='reservation-request'),
    *router.urls,
]
