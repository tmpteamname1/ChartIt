from django.urls import path
from rest_framework.routers import SimpleRouter

from .views import (
    CustomerLookupView,
    MyReservationViewSet,
    ReservationQuoteView,
    ReservationRequestView,
)

router = SimpleRouter()
router.register('my-reservations', MyReservationViewSet, basename='my-reservation')

urlpatterns = [
    path('reservation-requests/', ReservationRequestView.as_view(), name='reservation-request'),
    path('reservation-quotes/', ReservationQuoteView.as_view(), name='reservation-quote'),
    path('company/customers/lookup/', CustomerLookupView.as_view(), name='customer-lookup'),
    *router.urls,
]
