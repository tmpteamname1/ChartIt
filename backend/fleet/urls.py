from django.urls import path
from rest_framework.routers import SimpleRouter

from .views import (
    CategoryViewSet,
    CompanyServiceViewSet,
    CompanyVesselViewSet,
    PlatformCategoryViewSet,
    PlatformPortViewSet,
    PortViewSet,
    VesselPhotoDetailView,
    VesselPhotoOrderView,
    VesselPhotoUploadView,
    VesselViewSet,
)

router = SimpleRouter()
router.register('categories', CategoryViewSet, basename='category')
router.register('ports', PortViewSet, basename='port')
router.register('platform/categories', PlatformCategoryViewSet, basename='platform-category')
router.register('platform/ports', PlatformPortViewSet, basename='platform-port')
router.register('vessels', VesselViewSet, basename='vessel')
router.register('company/vessels', CompanyVesselViewSet, basename='company-vessel')
router.register('company/services', CompanyServiceViewSet, basename='company-service')

urlpatterns = [
    path(
        'company/vessels/<int:vessel_id>/photos/',
        VesselPhotoUploadView.as_view(),
        name='company-vessel-photo-upload',
    ),
    path(
        'company/vessels/<int:vessel_id>/photos/order/',
        VesselPhotoOrderView.as_view(),
        name='company-vessel-photo-order',
    ),
    path(
        'company/vessels/<int:vessel_id>/photos/<int:photo_id>/',
        VesselPhotoDetailView.as_view(),
        name='company-vessel-photo-detail',
    ),
    *router.urls,
]
