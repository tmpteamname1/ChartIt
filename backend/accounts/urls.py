from django.urls import path
from rest_framework.routers import SimpleRouter

from . import views

router = SimpleRouter()
router.register('platform/users', views.PlatformUserViewSet, basename='platform-user')
router.register('company/employees', views.CompanyEmployeeViewSet, basename='company-employee')

urlpatterns = router.urls

# Included under /api/auth/ only when ENABLE_TEST_LOGIN is on (config/urls.py).
test_login_urlpatterns = [
    path('test-login/', views.test_login, name='test-login'),
]

# Always available, included under /api/auth/ (config/urls.py).
auth_urlpatterns = [
    path('me/', views.me, name='me'),
    path('logout/', views.logout_view, name='logout'),
]
