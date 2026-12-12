from django.urls import path

from .views import VesselWeatherView

urlpatterns = [
    path('vessels/<int:pk>/weather/', VesselWeatherView.as_view(), name='vessel-weather'),
]
