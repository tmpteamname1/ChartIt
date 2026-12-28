from django.urls import path
from rest_framework.routers import SimpleRouter

from .views import (
    CompanyReservationViewSet,
    CompanyStatisticsExportView,
    CompanyStatisticsView,
    CustomerLookupView,
    MyReservationViewSet,
    ReservationQuoteView,
    ReservationRequestView,
    ReservationVesselListView,
    ScheduleView,
)

router = SimpleRouter()
router.register('my-reservations', MyReservationViewSet, basename='my-reservation')
router.register('company/reservations', CompanyReservationViewSet, basename='company-reservation')

urlpatterns = [
    path('company/statistics/', CompanyStatisticsView.as_view(), name='company-statistics'),
    path(
        'company/statistics/export/',
        CompanyStatisticsExportView.as_view(),
        name='company-statistics-export',
    ),
    path('reservation-requests/', ReservationRequestView.as_view(), name='reservation-request'),
    path('reservation-quotes/', ReservationQuoteView.as_view(), name='reservation-quote'),
    path(
        'company/reservation-vessels/',
        ReservationVesselListView.as_view(),
        name='reservation-vessels',
    ),
    path('company/customers/lookup/', CustomerLookupView.as_view(), name='customer-lookup'),
    path('company/schedule/', ScheduleView.as_view(), name='company-schedule'),
    *router.urls,
]
