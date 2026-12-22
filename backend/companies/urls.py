from django.urls import path
from rest_framework.routers import SimpleRouter

from .views import CompanyProfileView, CompanyViewSet

router = SimpleRouter()
router.register('companies', CompanyViewSet, basename='company')

urlpatterns = [
    path('company/profile/', CompanyProfileView.as_view(), name='company-profile'),
    *router.urls,
]
