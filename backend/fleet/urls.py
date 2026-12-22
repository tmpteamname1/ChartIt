from rest_framework.routers import SimpleRouter

from .views import (
    CategoryViewSet,
    CompanyServiceViewSet,
    CompanyVesselViewSet,
    PortViewSet,
    VesselViewSet,
)

router = SimpleRouter()
router.register('categories', CategoryViewSet, basename='category')
router.register('ports', PortViewSet, basename='port')
router.register('vessels', VesselViewSet, basename='vessel')
router.register('company/vessels', CompanyVesselViewSet, basename='company-vessel')
router.register('company/services', CompanyServiceViewSet, basename='company-service')

urlpatterns = router.urls
