from rest_framework.routers import SimpleRouter

from .views import (
    CategoryViewSet,
    CompanyServiceViewSet,
    CompanyVesselViewSet,
    PlatformCategoryViewSet,
    PlatformPortViewSet,
    PortViewSet,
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

urlpatterns = router.urls
